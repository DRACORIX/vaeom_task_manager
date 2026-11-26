import { assignmentTasksOf, sweepAssignments } from "./assignments.js";
import { hubOf } from "./events.js";
import type { FastifyInstance } from "fastify";
import { type AdminUser, CreateUserBody, RoleInput, PERM, type DeletionImpact, DeleteUserBody, type Profile, ProfileInput, RegisterBody } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import { adminFirstAccessPending, generatePassword } from "./bootstrap.js";
import type { Config } from "./config.js";
import { type Db, now, tx } from "./db.js";
import { seedLabels } from "./labels.js";
import { endSeriesOf } from "./recurrence.js";
import { HttpError, IdParam, parse } from "./http.js";
import { exportUser } from "./export.js";
import { hashPassword } from "./passwords.js";
import { createSession, dropBrowserSession, roleOf } from "./security.js";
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

// Admin local : créé à l'installation sans prénom ni nom, avec un identifiant technique (20 lettres) qui n'est pas un nom.
export const LOCAL_ADMIN_NAME = "Administrateur";
let localAdmin: string | null = null;
/** Retient l'identifiant de l'admin local (immuable, même après reset-admin). Appelé à la construction de l'application. */
export function rememberLocalAdmin(db: Db) {
  const r = db.prepare("SELECT username FROM users WHERE id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key='admin_local_id')").get() as { username: string } | undefined;
  localAdmin = r?.username ?? null;
}

/** Nom affiché d'une personne, calculé par le serveur : prénom nom ; sinon « Administrateur » pour l'admin local ; sinon l'identifiant. */
export const displayName = (u: { first_name: string; last_name: string; username: string }) =>
  `${u.first_name} ${u.last_name}`.trim() || (u.username === localAdmin ? LOCAL_ADMIN_NAME : u.username);

export const registrationOpen = (db: Db) => getSetting(db, "inscription_ouverte") !== "0";

type Row = { id: number; username: string; first_name: string; last_name: string; email: string | null; role: "admin" | "user"; sub_admin: number; locked_until: string | null; disabled_at: string | null; must_change_password: number; created_at: string };
const toAdminUser = (r: Row): AdminUser => ({
  id: r.id,
  username: r.username,
  displayName: displayName(r),
  email: r.email,
  role: roleOf(r),
  locked: !!r.locked_until && Date.parse(r.locked_until) > Date.now(),
  disabled: !!r.disabled_at,
  tempPassword: r.must_change_password === 1,
  createdAt: r.created_at,
});

/** Un sous-administrateur ne gère que les comptes « utilisateur » (ADR-004) ; l'administrateur, tous. */
function assertCanManage(req: { user?: { role: string } }, u: Row) {
  if (req.user!.role !== "admin" && roleOf(u) !== "user") throw new HttpError(403, "Compte d'administration : seul un administrateur le gère");
}

async function insertUser(db: Db, b: { firstName: string; lastName: string; email: string | null }, password: string, temporary: boolean) {
  if (b.email && db.prepare("SELECT 1 FROM users WHERE email=? COLLATE NOCASE").get(b.email)) throw new HttpError(409, "Adresse e-mail déjà utilisée");
  const hash = await hashPassword(password);
  const username = makeUsername(db, b.firstName, b.lastName);
  const id = tx(db, () => {
    const id = Number(
      db.prepare("INSERT INTO users(username,password_hash,role,created_at,first_name,last_name,email,must_change_password) VALUES(?,?,'user',?,?,?,?,?)")
        .run(username, hash, now(), b.firstName, b.lastName, b.email, temporary ? 1 : 0).lastInsertRowid,
    );
    seedLabels(db, id); // étiquettes proposées dès le départ
    return id;
  });
  return db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row;
}

export async function userRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  rememberLocalAdmin(db);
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

  app.get("/api/auth/registration", { config: { public: true } }, async () => ({ open: registrationOpen(db), firstAccess: adminFirstAccessPending(db) }));

  app.post("/api/auth/register", { config: { public: true, rateLimit: registerLimit } }, async (req, reply) => {
    if (!registrationOpen(db)) throw new HttpError(403, "Inscription fermée : demandez un compte à un administrateur");
    const b = parse(RegisterBody, req.body);
    const u = await insertUser(db, b, b.password, false);
    audit(db, req, "compte.inscription", "", u.username);
    // Comme à la connexion : une session déjà présente dans ce navigateur (autre compte) est supprimée, jamais réutilisée.
    dropBrowserSession(db, req);
    const csrfToken = createSession(db, cfg, req, reply, u.id);
    return { id: u.id, username: u.username, displayName: displayName(u), role: roleOf(u), csrfToken, mustChangePassword: false };
  });

  app.get("/api/admin/users", { config: { role: "gestion" } }, async (req) => {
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

  app.post("/api/admin/users", { config: { role: "gestion" } }, async (req, reply) => {
    const b = parse(CreateUserBody, req.body);
    const password = generatePassword();
    const u = await insertUser(db, b, password, true);
    audit(db, req, "admin.compte_cree", u.username);
    // Mot de passe temporaire renvoyé une seule fois ; seul son haché est conservé.
    return reply.code(201).header("Cache-Control", "no-store").send({ user: toAdminUser(u), password });
  });

  // Désactiver / réactiver un compte. Désactiver ferme ses sessions et retire ses invitations en attente.
  app.post("/api/admin/users/:id/:action", { config: { role: "gestion" } }, async (req) => {
    const id = IdParam(req.params);
    const action = parse(z.enum(["desactiver", "reactiver", "deverrouiller"]), (req.params as { action: string }).action);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row | undefined;
    if (!u) throw new HttpError(404, "Introuvable");
    assertCanManage(req, u);
    if (action === "desactiver") {
      if (id === req.user!.id) throw new HttpError(400, "Vous ne pouvez pas désactiver votre propre compte");
      if (u.role === "admin" && (db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND disabled_at IS NULL AND id<>?").get(id) as { n: number }).n === 0) {
        throw new HttpError(400, "Il doit rester au moins un administrateur actif");
      }
      tx(db, () => {
        db.prepare("UPDATE users SET disabled_at=coalesce(disabled_at, ?) WHERE id=?").run(now(), id);
        sweepAssignments(db, { taskIds: assignmentTasksOf(db, id) }); // seulement les tâches où le compte est partie
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
        db.prepare("DELETE FROM team_invitations WHERE user_id=?").run(id);
        endSeriesOf(db, req, { ownerId: id }, "compte désactivé"); // plus aucune occurrence créée en son nom
      });
      hubOf(db)?.closeUser(id); // flux temps réel coupés tout de suite
    } else if (action === "reactiver") {
      db.prepare("UPDATE users SET disabled_at=NULL, failed_logins=0, locked_until=NULL WHERE id=?").run(id);
    } else {
      db.prepare("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?").run(id);
    }
    audit(db, req, `admin.compte_${action === "desactiver" ? "desactive" : action === "reactiver" ? "reactive" : "deverrouille"}`, u.username);
    return toAdminUser(db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row);
  });

  const userOr404 = (id: number) => {
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(id) as Row | undefined;
    if (!u) throw new HttpError(404, "Introuvable");
    return u;
  };
  const isLocalAdmin = (id: number) => getSetting(db, "admin_local_id") === String(id);

  // Nouveau mot de passe temporaire, à changer à la prochaine connexion. Pas pour soi (Compte) ni pour l'admin
  // local (clé de récupération) : un admin compromis ne peut pas prendre la main sur le compte de secours.
  app.post("/api/admin/users/:id/reinitialiser-mdp", { config: { role: "gestion", rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req, reply) => {
    const id = IdParam(req.params);
    const u = userOr404(id);
    if (id === req.user!.id) throw new HttpError(400, "Changez votre propre mot de passe dans Compte");
    assertCanManage(req, u);
    if (isLocalAdmin(id)) throw new HttpError(400, "Administrateur local : réinitialisation par la clé de récupération (commande reset-admin)");
    const password = generatePassword();
    const hash = await hashPassword(password);
    tx(db, () => {
      db.prepare("UPDATE users SET password_hash=?, must_change_password=1, failed_logins=0, locked_until=NULL WHERE id=?").run(hash, id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
    });
    hubOf(db)?.closeUser(id);
    audit(db, req, "admin.mdp_reinitialise", u.username);
    return reply.header("Cache-Control", "no-store").send({ user: toAdminUser(userOr404(id)), password });
  });

  // Export RGPD : par la personne elle-même, ou par un administrateur (journalisé).
  app.get("/api/auth/export", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req, reply) => {
    audit(db, req, "compte.export");
    return reply.header("Cache-Control", "no-store").send(exportUser(db, req.user!.id));
  });
  app.get("/api/admin/users/:id/export", { config: { role: "gestion", rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req, reply) => {
    const id = IdParam(req.params);
    const u = userOr404(id);
    assertCanManage(req, u);
    audit(db, req, "admin.compte_exporte", u.username);
    return reply.header("Cache-Control", "no-store").send(exportUser(db, id));
  });

  // Suppression : ce qu'elle emporte, et qui peut reprendre les tâches d'équipe. Le repreneur en devient l'auteur (tous les droits) :
  // il doit donc être actif et avoir déjà le droit « modifier » dans chacune des équipes concernées (pas d'élévation de droits).
  const impact = (id: number): DeletionImpact => {
    const personalTasks = (db.prepare("SELECT count(*) n FROM tasks WHERE owner_id=? AND team_id IS NULL").get(id) as { n: number }).n;
    const teamTasks = db.prepare(
      "SELECT t.team_id teamId, tm.name team, count(*) count FROM tasks t JOIN teams tm ON tm.id=t.team_id WHERE t.owner_id=? GROUP BY t.team_id ORDER BY tm.name",
    ).all(id) as DeletionImpact["teamTasks"];
    const teams = teamTasks.map((x) => x.teamId);
    const rows = db.prepare(
      `SELECT u.* FROM users u WHERE u.id<>? AND u.disabled_at IS NULL
         AND (SELECT count(DISTINCT m.team_id) FROM team_members m WHERE m.user_id=u.id AND (m.perms & ?) = ? AND m.team_id IN (SELECT value FROM json_each(?))) = ?
       ORDER BY u.last_name, u.first_name, u.username LIMIT 500`,
    ).all(id, PERM.modifier, PERM.modifier, JSON.stringify(teams), teams.length) as Row[];
    return { personalTasks, teamTasks, candidates: teams.length ? rows.map((r) => ({ id: r.id, displayName: displayName(r) })) : [] };
  };
  const deletable = (req: { user?: { id: number; role: string } }, u: Row) => {
    if (u.id === req.user!.id) throw new HttpError(400, "Vous ne pouvez pas supprimer votre propre compte");
    assertCanManage(req, u);
    if (isLocalAdmin(u.id)) throw new HttpError(400, "L'administrateur local ne peut pas être supprimé");
    if (u.role === "admin" && (db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND disabled_at IS NULL AND id<>?").get(u.id) as { n: number }).n === 0) {
      throw new HttpError(400, "Il doit rester au moins un administrateur actif");
    }
  };
  app.get("/api/admin/users/:id/suppression", { config: { role: "gestion" } }, async (req) => {
    const u = userOr404(IdParam(req.params));
    deletable(req, u);
    return impact(u.id);
  });
  app.delete("/api/admin/users/:id", { config: { role: "gestion" } }, async (req, reply) => {
    const u = userOr404(IdParam(req.params));
    deletable(req, u);
    const b = parse(DeleteUserBody, req.body ?? {});
    if (b.confirm !== u.username) throw new HttpError(400, `Pour confirmer, saisissez l'identifiant « ${u.username} »`);
    const im = impact(u.id);
    const moved = im.teamTasks.reduce((n, x) => n + x.count, 0);
    if (moved > 0) {
      if (!b.transferTo) throw new HttpError(400, "Choisissez qui reprend ses tâches d'équipe");
      if (req.user!.role !== "admin" && b.transferTo === req.user!.id) throw new HttpError(403, "Un sous-administrateur ne se confie pas les tâches d'un compte supprimé");
      if (!im.candidates.some((c) => c.id === b.transferTo)) throw new HttpError(400, "Cette personne doit être active et avoir le droit « Modifier » dans chaque équipe concernée");
    } else if (b.transferTo) throw new HttpError(400, "Aucune tâche d'équipe à transférer");
    tx(db, () => {
      // Tâches où le compte est partie d'une attribution (relevées avant la suppression, qui efface ses lignes) : seules à revoir.
      const taskIds = assignmentTasksOf(db, u.id);
      if (moved) db.prepare("UPDATE tasks SET owner_id=?, updated_at=? WHERE owner_id=? AND team_id IS NOT NULL").run(b.transferTo!, now(), u.id);
      db.prepare("DELETE FROM users WHERE id=?").run(u.id); // le reste suit (ON DELETE CASCADE) ; tickets : auteur effacé
      sweepAssignments(db, { taskIds });
    });
    hubOf(db)?.closeUser(u.id);
    const to = b.transferTo ? displayName(userOr404(b.transferTo)) : "";
    audit(db, req, "admin.compte_supprime", `${u.username} : ${im.personalTasks} tâche(s) personnelle(s) supprimée(s)${moved ? `, ${moved} tâche(s) d'équipe confiée(s) à ${to} (sans ses étiquettes personnelles)` : ""}`);
    return reply.code(204).send();
  });

  // Nommer ou révoquer un sous-administrateur : administrateur seulement. Effet immédiat (le rôle est relu à chaque requête).
  app.post("/api/admin/users/:id/role", { config: { role: "admin" } }, async (req) => {
    const id = IdParam(req.params);
    const b = parse(RoleInput, req.body);
    const u = userOr404(id);
    if (id === req.user!.id) throw new HttpError(400, "Vous ne pouvez pas changer votre propre rôle");
    if (u.role === "admin") throw new HttpError(400, "Un administrateur garde son rôle");
    const sub = b.role === "sous_admin" ? 1 : 0;
    if (u.sub_admin !== sub) {
      db.prepare("UPDATE users SET sub_admin=? WHERE id=?").run(sub, id);
      audit(db, req, sub ? "admin.sous_admin_nomme" : "admin.sous_admin_revoque", u.username);
    }
    return toAdminUser(userOr404(id));
  });

  app.get("/api/admin/settings", { config: { role: "admin" } }, async () => ({ registrationOpen: registrationOpen(db), timezone: timezone(db) }));

  app.put("/api/admin/settings", { config: { role: "admin" } }, async (req) => {
    const b = parse(z.object({ registrationOpen: z.boolean() }).strict(), req.body);
    db.prepare("INSERT INTO settings(key,value) VALUES('inscription_ouverte',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(b.registrationOpen ? "1" : "0");
    audit(db, req, "admin.parametres", `inscription ${b.registrationOpen ? "ouverte" : "fermée"}`);
    return { registrationOpen: registrationOpen(db), timezone: timezone(db) };
  });
}
