import type { FastifyInstance } from "fastify";
import { LoginBody, Password, SetupBody } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import { type Db, now, tx } from "./db.js";
import { HttpError, noContent, parse } from "./http.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./passwords.js";
import { COOKIE, createSession, destroySession, safeEqual, sha256 } from "./security.js";

const MAX_FAILS = 10;
const LOCK_MINUTES = 15;
const loginLimit = { max: 10, timeWindow: "5 minutes", keyGenerator: (req: { ip: string }) => `login:${req.ip}` };

type UserRow = { id: number; username: string; password_hash: string; role: "admin" | "user"; failed_logins: number; locked_until: string | null };

export async function authRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  const hasUsers = () => !!db.prepare("SELECT 1 FROM users LIMIT 1").get();

  app.get("/api/auth/setup", { config: { public: true } }, async () => ({ required: !hasUsers() }));

  app.post("/api/auth/setup", { config: { public: true, rateLimit: loginLimit } }, async (req, reply) => {
    const body = parse(SetupBody, req.body);
    if (!safeEqual(body.setupToken, cfg.SETUP_TOKEN)) {
      audit(db, req, "setup.refuse", "", body.username);
      throw new HttpError(403, "Jeton d'installation invalide");
    }
    const hash = await hashPassword(body.password);
    const id = tx(db, () => {
      if (hasUsers()) throw new HttpError(409, "Installation déjà effectuée");
      return Number(
        db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,'admin',?)").run(body.username, hash, now()).lastInsertRowid,
      );
    });
    const csrfToken = createSession(db, cfg, req, reply, id);
    audit(db, req, "setup.admin_cree", "", body.username);
    return { id, username: body.username, role: "admin", csrfToken };
  });

  app.post("/api/auth/login", { config: { public: true, rateLimit: loginLimit } }, async (req, reply) => {
    const body = parse(LoginBody, req.body);
    const u = db.prepare("SELECT * FROM users WHERE username=?").get(body.username) as UserRow | undefined;
    const ok = await verifyPassword(body.password, u?.password_hash ?? DUMMY_HASH);
    const locked = !!u?.locked_until && Date.parse(u.locked_until) > Date.now();
    if (!u || !ok || locked) {
      if (u && !locked) {
        const until = new Date(Date.now() + LOCK_MINUTES * 60e3).toISOString();
        const r = db
          .prepare(`UPDATE users SET failed_logins = CASE WHEN failed_logins + 1 >= ? THEN 0 ELSE failed_logins + 1 END,
                    locked_until = CASE WHEN failed_logins + 1 >= ? THEN ? ELSE locked_until END
                    WHERE id = ? RETURNING locked_until`)
          .get(MAX_FAILS, MAX_FAILS, until, u.id) as { locked_until: string | null };
        if (r.locked_until === until) audit(db, req, "auth.verrouillage", `${MAX_FAILS} échecs`, u.username);
      }
      audit(db, req, "auth.echec", locked ? "compte verrouillé" : "", body.username);
      throw new HttpError(401, "Identifiants invalides");
    }
    db.prepare("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?").run(u.id);
    const old = req.cookies[COOKIE];
    if (old) db.prepare("DELETE FROM sessions WHERE id_hash=?").run(sha256(old));
    const csrfToken = createSession(db, cfg, req, reply, u.id);
    audit(db, req, "auth.connexion", "", u.username);
    return { id: u.id, username: u.username, role: u.role, csrfToken };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    audit(db, req, "auth.deconnexion");
    destroySession(db, reply, req.user!.sid);
    return noContent(reply);
  });

  app.get("/api/auth/me", async (req) => {
    const { sid: _sid, ...me } = req.user!;
    return me;
  });

  app.post("/api/auth/password", { config: { rateLimit: loginLimit } }, async (req, reply) => {
    const body = parse(z.object({ current: z.string().max(128), next: Password }).strict(), req.body);
    const u = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user!.id) as { password_hash: string };
    if (!(await verifyPassword(body.current, u.password_hash))) throw new HttpError(403, "Mot de passe actuel incorrect");
    const hash = await hashPassword(body.next);
    tx(db, () => {
      db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash, req.user!.id);
      db.prepare("DELETE FROM sessions WHERE user_id=? AND id_hash<>?").run(req.user!.id, sha256(req.user!.sid));
    });
    audit(db, req, "auth.mdp_change");
    return noContent(reply);
  });
}
