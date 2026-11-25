import type { FastifyInstance } from "fastify";
import { LoginBody, Password } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import { type Db, tx } from "./db.js";
import { HttpError, noContent, parse } from "./http.js";
import { initFirstAccessFlag, noteLogin } from "./bootstrap.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./passwords.js";
import { createSession, destroySession, dropBrowserSession, sha256, roleOf } from "./security.js";
import { displayName } from "./users.js";

const MAX_FAILS = 10;
export const UNKNOWN_ACTOR = "(inconnu)";
const LOCK_MINUTES = 15;
const loginLimit = { max: 10, timeWindow: "5 minutes", keyGenerator: (req: { ip: string }) => `login:${req.ip}` };

type UserRow = { id: number; username: string; first_name: string; last_name: string; password_hash: string; role: "admin" | "user"; sub_admin: number; failed_logins: number; locked_until: string | null; disabled_at: string | null; must_change_password: number };

export async function authRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  initFirstAccessFlag(db);
  app.post("/api/auth/login", { config: { public: true, rateLimit: loginLimit } }, async (req, reply) => {
    const body = parse(LoginBody, req.body);
    const u = db.prepare("SELECT * FROM users WHERE username=? OR email=? COLLATE NOCASE").get(body.username, body.username) as UserRow | undefined;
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
      // Identifiant tenté conservé seulement s'il désigne un compte existant (alors sous son identifiant réel) : un
      // identifiant inconnu peut être un mot de passe saisi dans le mauvais champ.
      audit(db, req, "auth.echec", locked ? "compte verrouillé" : "", u ? u.username : UNKNOWN_ACTOR);
      throw new HttpError(401, "Identifiants invalides");
    }
    // Compte désactivé : dit seulement après un mot de passe correct (pas d'indice pour qui devine).
    if (u.disabled_at) {
      audit(db, req, "auth.echec", "compte désactivé", u.username);
      throw new HttpError(403, "Compte désactivé : contactez un administrateur");
    }
    db.prepare("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?").run(u.id);
    noteLogin(db, u.id);
    dropBrowserSession(db, req);
    const csrfToken = createSession(db, cfg, req, reply, u.id);
    audit(db, req, "auth.connexion", "", u.username);
    return { id: u.id, username: u.username, displayName: displayName(u), role: roleOf(u), csrfToken, mustChangePassword: u.must_change_password === 1 };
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
    if (body.next === body.current) throw new HttpError(400, "Le nouveau mot de passe doit être différent de l'actuel");
    const hash = await hashPassword(body.next);
    tx(db, () => {
      db.prepare("UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?").run(hash, req.user!.id);
      db.prepare("DELETE FROM sessions WHERE user_id=? AND id_hash<>?").run(req.user!.id, sha256(req.user!.sid));
    });
    audit(db, req, "auth.mdp_change");
    return noContent(reply);
  });
}
