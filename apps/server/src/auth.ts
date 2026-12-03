import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { LoginBody, Password } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import { type Db, tx } from "./db.js";
import { hubOf } from "./events.js";
import { HttpError, ipBlock, ipKey, noContent, parse } from "./http.js";
import { initFirstAccessFlag, noteLogin } from "./bootstrap.js";
import { nameTarget, throttleOf, userTarget } from "./login-throttle.js";
import { DUMMY_HASH, assertAcceptablePassword, hashPassword, verifyPassword } from "./passwords.js";
import { createSession, destroySession, dropBrowserSession, sessionRef, sha256, roleOf, token } from "./security.js";
import { checkSecondFactor, confirmIdentity, matchStep, newRecoveryCodes, newSecret, otpauthUri, recoveryLeft, removeTotp, storeRecoveryCodes } from "./totp.js";
import { displayName } from "./users.js";

const UNKNOWN_ACTOR = "(inconnu)";
// Connexion : 10 essais par 5 minutes et par source, IPv6 regroupée par /48 (S-27). S'y ajoute le ralentissement par
// couple (compte, source) de login-throttle.ts, qui limite aussi par identifiant visé.
const loginLimit = { max: 10, timeWindow: "5 minutes", keyGenerator: ipKey("login", 48) };
const totpLimit = { max: 10, timeWindow: "5 minutes", keyGenerator: ipKey("totp", 48) };
// Routes authentifiées qui vérifient le mot de passe ou un code : limite par COMPTE (l'identifiant visé), pas par IP.
const accountKey = (prefix: string) => (req: FastifyRequest) => `${prefix}:${req.user ? `u${req.user.id}` : ipBlock(req.ip)}`;
const reauthLimit = { max: 10, timeWindow: "5 minutes", keyGenerator: accountKey("reauth") };

/** Seconde étape de connexion (double authentification) : en mémoire, 5 minutes, 5 codes au plus. */
const TICKET_MS = 5 * 60_000;
const TICKET_TRIES = 5;
const TICKETS_MAX = 10_000;
// pwd : haché du mot de passe vérifié ; s'il change entre les deux étapes (changement, réinitialisation), l'étape tombe.
type Ticket = { userId: number; source: string; exp: number; tries: number; pwd: string };

type UserRow = { id: number; username: string; first_name: string; last_name: string; email: string | null; password_hash: string; role: "admin" | "user"; sub_admin: number; disabled_at: string | null; must_change_password: number; totp_secret: string | null };

const waitText = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`;
};

export async function authRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  initFirstAccessFlag(db);
  const throttle = throttleOf(db);
  const tickets = new Map<string, Ticket>();

  const slowDown = (reply: FastifyReply, wait: number, what = "Trop d'essais depuis votre adresse"): never => {
    reply.header("Retry-After", String(Math.ceil(wait / 1000)));
    throw new HttpError(429, `${what} : réessayez dans ${waitText(wait)}`);
  };
  /** Échec compté pour le couple (compte, source) ; rafale sur un compte : journalisée. */
  const failed = (req: FastifyRequest, target: string, source: string, actor: string) => {
    const burst = throttle.fail(target, source);
    if (burst) audit(db, req, "auth.rafale", `${burst.count} échecs en 15 min sur ce compte, depuis ${burst.sources} source(s)`, actor);
  };

  /** Connexion accordée : session créée (cookie HttpOnly), ancienne session de ce navigateur supprimée. */
  const grant = (req: FastifyRequest, reply: FastifyReply, u: UserRow) => {
    db.prepare("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?").run(u.id);
    noteLogin(db, u.id);
    dropBrowserSession(db, req);
    const csrfToken = createSession(db, cfg, req, reply, u.id);
    audit(db, req, "auth.connexion", "", u.username);
    return { id: u.id, username: u.username, displayName: displayName(u), role: roleOf(u), csrfToken, mustChangePassword: u.must_change_password === 1 };
  };

  app.post("/api/auth/login", { config: { public: true, rateLimit: loginLimit } }, async (req, reply) => {
    const body = parse(LoginBody, req.body);
    const source = ipBlock(req.ip, 48);
    const u = db.prepare("SELECT * FROM users WHERE username=? OR email=? COLLATE NOCASE").get(body.username, body.username) as UserRow | undefined;
    const target = u ? userTarget(u.id) : nameTarget(body.username);
    const actor = u ? u.username : UNKNOWN_ACTOR;
    // Couple ralenti : refusé AVANT tout calcul, que le compte existe ou non (même réponse, même durée).
    const wait = throttle.wait(target, source);
    if (wait > 0) {
      audit(db, req, "auth.echec", "essai refusé : trop d'échecs récents depuis cette adresse", actor);
      slowDown(reply, wait);
    }
    const ok = await verifyPassword(body.password, u?.password_hash ?? DUMMY_HASH);
    // Compte désactivé : même réponse qu'un mauvais mot de passe (S-50), la raison n'est écrite qu'au journal.
    if (!u || !ok || u.disabled_at) {
      // Compté aussi quand le mot de passe est juste sur un compte désactivé : sinon l'absence de ralentissement
      // révélerait le bon mot de passe (S-50).
      failed(req, target, source, actor);
      // Identifiant tenté conservé seulement s'il désigne un compte existant (alors sous son identifiant réel) : un
      // identifiant inconnu peut être un mot de passe saisi dans le mauvais champ.
      audit(db, req, "auth.echec", u?.disabled_at && ok ? "compte désactivé" : "", actor);
      throw new HttpError(401, "Identifiants invalides");
    }
    throttle.success(target, source);
    if (u.totp_secret) {
      // Mot de passe correct, double authentification active : aucun cookie tant que le code n'est pas donné.
      const t = token();
      if (tickets.size >= TICKETS_MAX) tickets.delete(tickets.keys().next().value!);
      tickets.set(sha256(t), { userId: u.id, source, exp: Date.now() + TICKET_MS, tries: 0, pwd: u.password_hash });
      return reply.header("Cache-Control", "no-store").send({ totpRequired: true, ticket: t });
    }
    return grant(req, reply, u);
  });

  // Seconde étape : code de l'application d'authentification, ou code de secours (consommé).
  app.post("/api/auth/login/code", { config: { public: true, rateLimit: totpLimit } }, async (req, reply) => {
    const b = parse(z.object({ ticket: z.string().min(1).max(100), code: z.string().trim().min(1).max(40) }).strict(), req.body);
    const key = sha256(b.ticket);
    const t = tickets.get(key);
    const source = ipBlock(req.ip, 48);
    const now = Date.now();
    for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k); // purge au fil de l'eau (taille bornée)
    if (!t || t.exp < now || t.source !== source) {
      tickets.delete(key);
      throw new HttpError(401, "Étape expirée : reconnectez-vous");
    }
    const target = userTarget(t.userId);
    const wait = throttle.wait(target, source);
    if (wait > 0) {
      tickets.delete(key);
      slowDown(reply, wait);
    }
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(t.userId) as UserRow | undefined;
    if (!u || u.disabled_at || !u.totp_secret || u.password_hash !== t.pwd) {
      tickets.delete(key);
      throw new HttpError(401, "Étape expirée : reconnectez-vous");
    }
    const r = checkSecondFactor(db, u.id, b.code);
    if (!r.ok && r.wait) slowDown(reply, r.wait, "Trop de codes incorrects sur ce compte"); // trop de codes faux sur ce compte, toutes adresses : l'étape reste valable
    if (!r.ok) {
      failed(req, target, source, u.username);
      audit(db, req, "auth.echec", "code de double authentification incorrect", u.username);
      if (++t.tries >= TICKET_TRIES) tickets.delete(key);
      throw new HttpError(401, t.tries >= TICKET_TRIES ? "Code incorrect : reconnectez-vous" : "Code incorrect");
    }
    tickets.delete(key);
    throttle.success(target, source);
    if (r.kind === "secours") audit(db, req, "auth.code_secours", `code de secours utilisé, ${recoveryLeft(db, u.id)} restant(s)`, u.username);
    return grant(req, reply, u);
  });

  app.post("/api/auth/logout", async (req, reply) => {
    audit(db, req, "auth.deconnexion");
    destroySession(db, reply, req.user!.sid);
    // Poste partagé : cache et stockage local du navigateur effacés pour ce site (S-58). Pas « cookies » : cette
    // directive viserait tout le domaine enregistrable (autres applications de l'intranet).
    reply.header("Clear-Site-Data", '"cache", "storage"');
    return noContent(reply);
  });

  app.get("/api/auth/me", async (req) => {
    const { sid: _sid, ...me } = req.user!;
    return me;
  });

  // Changement de mot de passe : TOUTES les sessions du compte sont supprimées (celle-ci comprise) et une nouvelle est
  // émise (nouveau cookie, nouveau jeton CSRF renvoyé) : une session volée ne survit pas au changement (S-23).
  app.post("/api/auth/password", { config: { rateLimit: reauthLimit } }, async (req, reply) => {
    const body = parse(z.object({ current: z.string().max(128), next: Password }).strict(), req.body);
    const id = req.user!.id;
    const u = db.prepare("SELECT username, first_name, last_name, email, password_hash FROM users WHERE id=?").get(id) as Pick<UserRow, "username" | "first_name" | "last_name" | "email" | "password_hash">;
    if (!(await verifyPassword(body.current, u.password_hash))) throw new HttpError(403, "Mot de passe actuel incorrect");
    if (body.next === body.current) throw new HttpError(400, "Le nouveau mot de passe doit être différent de l'actuel");
    assertAcceptablePassword(body.next, { username: u.username, firstName: u.first_name, lastName: u.last_name, email: u.email });
    const hash = await hashPassword(body.next);
    tx(db, () => {
      db.prepare("UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?").run(hash, id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
    });
    hubOf(db)?.closeUser(id);
    const csrfToken = createSession(db, cfg, req, reply, id);
    audit(db, req, "auth.mdp_change");
    return reply.header("Cache-Control", "no-store").send({ csrfToken });
  });

  // ── Sessions actives (S-26) ───────────────────────────────────────────────────────────────────────────────────────
  type SessionRow = { id_hash: string; ip: string | null; user_agent: string | null; created_at: string; last_seen_at: string; expires_at: string };
  const mySessions = (req: FastifyRequest) =>
    db.prepare("SELECT id_hash, ip, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC").all(req.user!.id) as SessionRow[];

  app.get("/api/auth/sessions", async (req) => {
    const cur = sha256(req.user!.sid);
    return mySessions(req).map((s) => ({
      ref: sessionRef(s.id_hash), current: s.id_hash === cur, ip: s.ip, userAgent: s.user_agent ?? "",
      createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at,
    }));
  });

  app.delete("/api/auth/sessions/:ref", async (req, reply) => {
    const ref = (req.params as { ref: string }).ref;
    if (!/^[0-9a-f]{24}$/.test(ref)) throw new HttpError(404, "Introuvable");
    const s = mySessions(req).find((x) => sessionRef(x.id_hash) === ref);
    if (!s) throw new HttpError(404, "Introuvable");
    if (s.id_hash === sha256(req.user!.sid)) throw new HttpError(400, "Pour fermer cette session-ci, déconnectez-vous");
    db.prepare("DELETE FROM sessions WHERE id_hash=? AND user_id=?").run(s.id_hash, req.user!.id);
    audit(db, req, "compte.session_fermee", s.ip ?? "");
    return noContent(reply);
  });

  app.post("/api/auth/sessions/fermer-autres", async (req) => {
    const n = Number(db.prepare("DELETE FROM sessions WHERE user_id=? AND id_hash<>?").run(req.user!.id, sha256(req.user!.sid)).changes);
    audit(db, req, "compte.sessions_fermees", `${n} autre(s) session(s)`);
    return { closed: n };
  });

  // ── Double authentification facultative (S-14) ──────────────────────────────────────────────────────────────────
  app.get("/api/auth/securite", async (req) => {
    const u = db.prepare("SELECT totp_secret IS NOT NULL on_ FROM users WHERE id=?").get(req.user!.id) as { on_: number };
    return { totp: u.on_ === 1, recoveryLeft: u.on_ === 1 ? recoveryLeft(db, req.user!.id) : 0 };
  });

  // 1. Préparer : mot de passe exigé (une session volée ne peut pas lier son propre téléphone au compte).
  app.post("/api/auth/totp/preparer", { config: { rateLimit: reauthLimit } }, async (req, reply) => {
    const b = parse(z.object({ password: z.string().min(1).max(128) }).strict(), req.body);
    const id = req.user!.id;
    const u = db.prepare("SELECT password_hash, totp_secret FROM users WHERE id=?").get(id) as { password_hash: string; totp_secret: string | null };
    if (!(await verifyPassword(b.password, u.password_hash))) throw new HttpError(403, "Mot de passe actuel incorrect");
    if (u.totp_secret) throw new HttpError(409, "La double authentification est déjà active");
    const secret = newSecret();
    db.prepare("UPDATE users SET totp_pending=? WHERE id=?").run(secret, id);
    return reply.header("Cache-Control", "no-store").send({ secret, uri: otpauthUri(secret, req.user!.username) });
  });

  // 2. Activer : un premier code prouve que l'application a bien enregistré le secret. Codes de secours montrés une fois.
  app.post("/api/auth/totp/activer", { config: { rateLimit: reauthLimit } }, async (req, reply) => {
    const b = parse(z.object({ code: z.string().trim().max(10) }).strict(), req.body);
    const id = req.user!.id;
    const u = db.prepare("SELECT totp_pending, totp_secret FROM users WHERE id=?").get(id) as { totp_pending: string | null; totp_secret: string | null };
    if (u.totp_secret) throw new HttpError(409, "La double authentification est déjà active");
    if (!u.totp_pending) throw new HttpError(400, "Recommencez l'activation depuis le début");
    const step = matchStep(u.totp_pending, b.code.replace(/\s/g, ""));
    if (step === null) throw new HttpError(400, "Code incorrect : vérifiez l'heure du téléphone et saisissez le code affiché");
    const codes = newRecoveryCodes();
    const done = tx(db, () => {
      const r = db.prepare("UPDATE users SET totp_secret=totp_pending, totp_pending=NULL, totp_last_step=? WHERE id=? AND totp_pending=? AND totp_secret IS NULL").run(step, id, u.totp_pending);
      if (r.changes !== 1) return false;
      storeRecoveryCodes(db, id, codes);
      return true;
    });
    if (!done) throw new HttpError(409, "Activation déjà faite ou recommencée ailleurs : rechargez la page");
    audit(db, req, "compte.double_auth_activee");
    return reply.header("Cache-Control", "no-store").send({ recoveryCodes: codes });
  });

  // Désactiver ou renouveler les codes de secours : mot de passe ET code (de l'application ou de secours).
  const Reauth = z.object({ password: z.string().min(1).max(128), code: z.string().trim().min(1).max(40) }).strict();
  app.post("/api/auth/totp/desactiver", { config: { rateLimit: reauthLimit } }, async (req, reply) => {
    const b = parse(Reauth, req.body);
    await confirmIdentity(db, req.user!.id, b.password, b.code);
    removeTotp(db, req.user!.id);
    audit(db, req, "compte.double_auth_desactivee");
    return noContent(reply);
  });

  app.post("/api/auth/totp/codes-secours", { config: { rateLimit: reauthLimit } }, async (req, reply) => {
    const b = parse(Reauth, req.body);
    await confirmIdentity(db, req.user!.id, b.password, b.code);
    const codes = newRecoveryCodes();
    tx(db, () => storeRecoveryCodes(db, req.user!.id, codes));
    audit(db, req, "compte.codes_secours_renouveles");
    return reply.header("Cache-Control", "no-store").send({ recoveryCodes: codes });
  });
}
