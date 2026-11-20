import type { FastifyInstance } from "fastify";
import { type AdminUser, CreateUserBody, type Profile, ProfileInput, RegisterBody } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import { generatePassword } from "./bootstrap.js";
import type { Config } from "./config.js";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, parse } from "./http.js";
import { hashPassword } from "./passwords.js";
import { createSession } from "./security.js";
import { getSetting, timezone } from "./settings.js";

// Inscription : limitée par IP (anti-création de masse), en plus de la limite globale.
const registerLimit = { max: 5, timeWindow: "1 hour", keyGenerator: (req: { ip: string }) => `register:${req.ip}` };

const slug = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

/** Identifiant lisible « prenom.nom », suffixé (2, 3…) s'il est déjà pris. */
export function makeUsername(db: Db, firstName: string, lastName: string): string {
  const base = [slug(firstName), slug(lastName)].filter(Boolean).join(".") || "utilisateur";
  const taken = (u: string) => !!db.prepare("SELECT 1 FROM users WHERE username=?").get(u);
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`;
}

export const displayName = (u: { first_name: string; last_name: string; username: string }) =>
  `${u.first_name} ${u.last_name}`.trim() || u.username;

export const registrationOpen = (db: Db) => getSetting(db, "inscription_ouverte") !== "0";

type Row = { id: number; username: string; first_name: string; last_name: string; email: string | null; role: "admin" | "user"; locked_until: string | null; disabled_at: string | null; created_at: string };
const toAdminUser = (r: Row): AdminUser => ({
  id: r.id,
  username: r.username,
  displayName: displayName(r),
  email: r.email,
  role: r.role,
  locked: !!r.locked_until && Date.parse(r.locked_until) > Date.now(),
  disabled: !!r.disabled_at,
  createdAt: r.created_at,
});

async function insertUser(db: Db, b: { firstName: string; lastName: string; email: string | null }, password: string) {
  if (b.email && db.prepare("SELECT 1 FROM users WHERE email=? COLLATE NOCASE").get(b.email)) throw new HttpError(409, "Adresse e-mail déjà utilisée");
  const hash = await hashPassword(password);
  const username = makeUsername(db, b.firstName, b.lastName);
  const id = Number(
    db.prepare("INSERT INTO users(username,password_hash,role,created_at,first_name,last_name,email) VALUES(?,?,'user',?,?,?,?)")
      .run(username, hash, now(), b.firstName, b.lastName, b.email).lastInsertRowid,
  );
  return db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row;
}

export async function userRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  // Profil : chacun modifie son prénom, son nom et son e-mail (l'identifiant de connexion ne change pas).
  app.get("/api/auth/profile", async (req): Promise<Profile> => {
    const u = db.prepare("SELECT username, first_name, last_name, email FROM users WHERE id=?").get(req.user!.id) as { username: string; first_name: string; last_name: string; email: string | null };
    return { username: u.username, firstName: u.first_name, lastName: u.last_name, email: u.email };
  });

  app.put("/api/auth/profile", async (req): Promise<Profile> => {
    const b = parse(ProfileInput, req.body);
    if (b.email && db.prepare("SELECT 1 FROM users WHERE email=? COLLATE NOCASE AND id<>?").get(b.email, req.user!.id)) throw new HttpError(409, "Adresse e-mail déjà utilisée");
    db.prepare("UPDATE users SET first_name=?, last_name=?, email=? WHERE id=?").run(b.firstName, b.lastName, b.email, req.user!.id);
    audit(db, req, "compte.profil");
    return { username: req.user!.username, firstName: b.firstName, lastName: b.lastName, email: b.email };
  });

  app.get("/api/auth/registration", { config: { public: true } }, async () => ({ open: registrationOpen(db) }));

  app.post("/api/auth/register", { config: { public: true, rateLimit: registerLimit } }, async (req, reply) => {
    if (!registrationOpen(db)) throw new HttpError(403, "Inscription fermée : demandez un compte à un administrateur");
    const b = parse(RegisterBody, req.body);
    const u = await insertUser(db, b, b.password);
    audit(db, req, "compte.inscription", "", u.username);
    const csrfToken = createSession(db, cfg, req, reply, u.id);
    return { id: u.id, username: u.username, displayName: displayName(u), role: u.role, csrfToken };
  });

  app.get("/api/admin/users", { config: { role: "admin" } }, async (req) => {
    const q = parse(
      z.object({ q: z.string().trim().max(100).default(""), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(50) }),
      req.query,
    );
    const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const where = ["username", "first_name", "last_name", "email"].map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ");
    const total = (db.prepare(`SELECT count(*) n FROM users WHERE ${where}`).get(like, like, like, like) as { n: number }).n;
    const rows = db
      .prepare(`SELECT * FROM users WHERE ${where} ORDER BY last_name, first_name, username LIMIT ? OFFSET ?`)
      .all(like, like, like, like, q.limit, q.offset) as Row[];
    return { items: rows.map(toAdminUser), total };
  });

  app.post("/api/admin/users", { config: { role: "admin" } }, async (req, reply) => {
    const b = parse(CreateUserBody, req.body);
    const password = generatePassword();
    const u = await insertUser(db, b, password);
    audit(db, req, "admin.compte_cree", u.username);
    // Mot de passe temporaire renvoyé une seule fois ; seul son haché est conservé.
    return reply.code(201).header("Cache-Control", "no-store").send({ user: toAdminUser(u), password });
  });

  // Désactiver / réactiver un compte. Désactiver ferme ses sessions et retire ses invitations en attente.
  app.post("/api/admin/users/:id/:action", { config: { role: "admin" } }, async (req) => {
    const id = IdParam(req.params);
    const action = parse(z.enum(["desactiver", "reactiver", "deverrouiller"]), (req.params as { action: string }).action);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row | undefined;
    if (!u) throw new HttpError(404, "Introuvable");
    if (action === "desactiver") {
      if (id === req.user!.id) throw new HttpError(400, "Vous ne pouvez pas désactiver votre propre compte");
      if (u.role === "admin" && (db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND disabled_at IS NULL AND id<>?").get(id) as { n: number }).n === 0) {
        throw new HttpError(400, "Il doit rester au moins un administrateur actif");
      }
      tx(db, () => {
        db.prepare("UPDATE users SET disabled_at=coalesce(disabled_at, ?) WHERE id=?").run(now(), id);
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
        db.prepare("DELETE FROM team_invitations WHERE user_id=?").run(id);
      });
    } else if (action === "reactiver") {
      db.prepare("UPDATE users SET disabled_at=NULL, failed_logins=0, locked_until=NULL WHERE id=?").run(id);
    } else {
      db.prepare("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?").run(id);
    }
    audit(db, req, `admin.compte_${action === "desactiver" ? "desactive" : action === "reactiver" ? "reactive" : "deverrouille"}`, u.username);
    return toAdminUser(db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row);
  });

  app.get("/api/admin/settings", { config: { role: "admin" } }, async () => ({ registrationOpen: registrationOpen(db), timezone: timezone(db) }));

  app.put("/api/admin/settings", { config: { role: "admin" } }, async (req) => {
    const b = parse(z.object({ registrationOpen: z.boolean() }).strict(), req.body);
    db.prepare("INSERT INTO settings(key,value) VALUES('inscription_ouverte',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(b.registrationOpen ? "1" : "0");
    audit(db, req, "admin.parametres", `inscription ${b.registrationOpen ? "ouverte" : "fermée"}`);
    return { registrationOpen: registrationOpen(db), timezone: timezone(db) };
  });
}
