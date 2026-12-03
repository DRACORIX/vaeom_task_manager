import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import helmet from "@fastify/helmet";
import rateLimit, { normalizeIP } from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@vaeom/shared";
import type { Config } from "./config.js";
import { type Db, now } from "./db.js";
import { HttpError } from "./http.js";
import { hubOf } from "./events.js";
import { throttleOf } from "./login-throttle.js";
import { displayName } from "./users.js";

const COOKIE = "__Host-vaeom_sid";
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

type SessionUser = { id: number; username: string; displayName: string; role: Role; csrfToken: string; mustChangePassword: boolean; sid: string };
// Seules routes permises avec un mot de passe temporaire : se voir, le changer, se déconnecter.
// Flux temps réel : ses (re)connexions automatiques ne sont pas une activité de la personne.
const EVENTS_ROUTE = "/api/events";
const TEMP_OK = new Set(["/api/auth/me", "/api/auth/password", "/api/auth/logout", "/api/version"]);

declare module "fastify" {
  interface FastifyContextConfig {
    public?: boolean;
    /** admin : administrateur seulement ; gestion : administrateur ou sous-administrateur. */
    role?: "admin" | "gestion";
  }
  interface FastifyRequest {
    user?: SessionUser;
  }
}

/** Rôle d'instance calculé en SQL (users.role + users.sub_admin). */
const roleSql = (u = "u") => `CASE WHEN ${u}.role='admin' THEN 'admin' WHEN ${u}.sub_admin=1 THEN 'sous_admin' ELSE 'user' END`;
export const roleOf = (u: { role: string; sub_admin: number }): Role => (u.role === "admin" ? "admin" : u.sub_admin === 1 ? "sous_admin" : "user");

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Sessions ouvertes au plus par compte : au-delà, les moins récemment utilisées sont fermées (S-26). */
export const MAX_SESSIONS_PER_USER = 10;

export function createSession(db: Db, cfg: Config, req: FastifyRequest, reply: FastifyReply, userId: number) {
  const sid = token();
  const csrf = token();
  const t = new Date();
  const expires = new Date(t.getTime() + cfg.SESSION_TTL_HOURS * 3600e3);
  db.prepare(
    "INSERT INTO sessions(id_hash,user_id,csrf_token,ip,user_agent,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?,?)",
  ).run(sha256(sid), userId, csrf, req.ip, (req.headers["user-agent"] ?? "").slice(0, 200), t.toISOString(), t.toISOString(), expires.toISOString());
  // Plafond : la nouvelle session est gardée, les plus anciennes au-delà du plafond sont supprimées (leurs flux temps
  // réel sont fermés au prochain contrôle périodique du bus, EventHub.revalidate).
  db.prepare(
    `DELETE FROM sessions WHERE user_id=?1 AND id_hash NOT IN
       (SELECT id_hash FROM sessions WHERE user_id=?1 ORDER BY id_hash=?2 DESC, last_seen_at DESC, created_at DESC LIMIT ?3)`,
  ).run(userId, sha256(sid), MAX_SESSIONS_PER_USER);
  reply.setCookie(COOKIE, sid, { path: "/", httpOnly: true, secure: true, sameSite: "strict", expires });
  return csrf;
}

/** Référence publique d'une session (page « Sessions actives ») : dérivée du haché, ne permet pas de la reprendre. */
export const sessionRef = (idHash: string) => sha256(`ref:${idHash}`).slice(0, 24);

/** Sessions expirées (durée maximale ou inactivité) supprimées de la base. */
export function purgeSessions(db: Db, cfg: Config, t = Date.now()) {
  const idle = new Date(t - cfg.SESSION_IDLE_MINUTES * 60e3).toISOString();
  return Number(db.prepare("DELETE FROM sessions WHERE expires_at < ? OR last_seen_at < ?").run(new Date(t).toISOString(), idle).changes);
}

/** Purge toutes les 10 minutes (et plus seulement au démarrage). */
const PURGE_MS = 10 * 60_000;

/** Supprime la session portée par le cookie de ce navigateur (connexion, inscription) et ferme ses flux temps réel. */
export function dropBrowserSession(db: Db, req: FastifyRequest) {
  const old = req.cookies[COOKIE];
  if (!old || old.length >= 100) return;
  db.prepare("DELETE FROM sessions WHERE id_hash=?").run(sha256(old));
  hubOf(db)?.closeSession(old);
}

export function destroySession(db: Db, reply: FastifyReply, sid: string) {
  db.prepare("DELETE FROM sessions WHERE id_hash=?").run(sha256(sid));
  hubOf(db)?.closeSession(sid); // flux temps réel de cette session fermés tout de suite
  reply.clearCookie(COOKIE, { path: "/", httpOnly: true, secure: true, sameSite: "strict" });
}

/** `touch` : la requête compte comme activité (prolonge la session inactive) ; pas le flux temps réel, qui se reconnecte seul. */
function loadSession(db: Db, cfg: Config, sid: string, touch: boolean): SessionUser | null {
  const row = db
    .prepare(
      `SELECT s.user_id id, u.username, u.first_name, u.last_name, ${roleSql()} role, s.csrf_token csrfToken, u.must_change_password mcp, s.last_seen_at lastSeen, s.expires_at expires
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND u.disabled_at IS NULL`,
    )
    .get(sha256(sid)) as (Omit<SessionUser, "sid" | "mustChangePassword" | "displayName"> & { first_name: string; last_name: string; mcp: number; lastSeen: string; expires: string }) | undefined;
  if (!row) return null;
  const t = Date.now();
  if (Date.parse(row.expires) < t || Date.parse(row.lastSeen) + cfg.SESSION_IDLE_MINUTES * 60e3 < t) {
    db.prepare("DELETE FROM sessions WHERE id_hash=?").run(sha256(sid));
    return null;
  }
  if (touch && t - Date.parse(row.lastSeen) > 60e3) db.prepare("UPDATE sessions SET last_seen_at=? WHERE id_hash=?").run(now(), sha256(sid));
  return { id: row.id, username: row.username, displayName: displayName(row), role: row.role, csrfToken: row.csrfToken, mustChangePassword: row.mcp === 1, sid };
}

export async function security(app: FastifyInstance, db: Db, cfg: Config) {
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    // Même règle que frame-ancestors 'none' de la CSP, pour les navigateurs qui ne lisent que X-Frame-Options.
    xFrameOptions: { action: "deny" },
    referrerPolicy: { policy: "no-referrer" },
    crossOriginEmbedderPolicy: true,
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    reply.header("Cache-Control", reply.getHeader("Cache-Control") ?? "no-store");
  });

  /*
   * Ordre des crochets pour une route /api (Fastify : crochets d'instance, puis crochets de route, à chaque étape) :
   * 1. onRequest d'instance (ci-dessous) : résout seulement la session (req.user), sans rien refuser ;
   * 2. onRequest de route de @fastify/rate-limit : compte la requête et refuse au-delà (429) ;
   * 3. preParsing d'instance (ci-dessous) : contrôle d'accès (401, origine, CSRF, mot de passe temporaire, rôle), avant
   *    la lecture du corps. Une requête refusée (sans session, mauvais jeton…) est donc comptée comme les autres.
   *
   * Limite de débit : 300 requêtes par minute et par COMPTE quand la requête porte une session valide, sinon par adresse IP.
   * req.user n'existe que pour une session réelle (en base, non expirée, compte actif) : un cookie forgé, inconnu ou expiré
   * ne donne pas de nouvelle clé, la requête reste comptée sur l'IP. Clé = identifiant du compte (et non la session) :
   * ouvrir plusieurs sessions ne multiplie pas le quota ; des collègues derrière la même adresse (NAT, mandataire) ne se
   * partagent plus 300 requêtes. IP : regroupement IPv6 par /64 (normalizeIP), comme la clé par défaut du module.
   * Limites de route : elles héritent de la clé par compte, SAUF celles qui ont leur propre clé par IP, parce qu'elles
   * visent aussi l'abus sans compte ou par plusieurs comptes : connexion et code de double authentification (`login:`,
   * `totp:`, IPv6 par /48, auth.ts), inscription (`register:`, users.ts), invitation de partage de calendrier
   * (`partage:`, shares.ts) et ouverture de ticket de support (`ticket:`, support.ts). Voir ipKey(). Les routes qui
   * revérifient le mot de passe (changement de mot de passe, double authentification) comptent par compte (`reauth:`).
   * La connexion est en plus ralentie par couple (compte visé, source) : login-throttle.ts.
   */
  // cache : nombre de clés suivies (LRU). 5000 par défaut : une rotation d'adresses suffisait à évincer un compteur.
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute", cache: 100_000, keyGenerator: (req) => (req.user ? `compte:${req.user.id}` : normalizeIP(req.ip)) });

  const purge = () => {
    try {
      purgeSessions(db, cfg);
      throttleOf(db).prune();
    } catch (err) {
      app.log.error({ err }, "purge des sessions en échec");
    }
  };
  const timer = setInterval(purge, PURGE_MS);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));

  // Session : résolue avant la limite de débit (clé par compte), jamais refusée ici.
  app.addHook("onRequest", async (req) => {
    if (!req.routeOptions.url?.startsWith("/api/")) return;
    const sid = req.cookies[COOKIE];
    if (sid && sid.length < 100) req.user = loadSession(db, cfg, sid, req.routeOptions.url !== EVENTS_ROUTE) ?? undefined;
  });

  // Contrôle d'accès refusé par défaut : toute route /api exige une session, sauf config.public. Après la limite de débit,
  // avant la lecture du corps. Décision sur le motif de route résolu par le routeur (après décodage), jamais sur l'URL
  // brute : /%61pi/... = /api/...
  app.addHook("preParsing", async (req, _reply, payload) => {
    if (!req.routeOptions.url?.startsWith("/api/")) return payload;
    // Méthode non sûre : Origin, s'il est présent, doit être exactement l'origine publique ; sinon Sec-Fetch-Site doit
    // dire « same-origin ». Ni l'un ni l'autre : refusé (tout navigateur actuel envoie au moins Origin sur un POST).
    if (!SAFE.has(req.method)) {
      const origin = req.headers.origin;
      const site = req.headers["sec-fetch-site"];
      if (origin !== undefined ? origin !== cfg.PUBLIC_ORIGIN : site !== "same-origin") {
        throw new HttpError(403, "Origine refusée");
      }
    }

    const rc = req.routeOptions.config;
    if (rc.public) return payload;
    if (!req.user) throw new HttpError(401, "Authentification requise");
    if (!SAFE.has(req.method)) {
      const h = req.headers["x-csrf-token"];
      if (typeof h !== "string" || !safeEqual(h, req.user.csrfToken)) throw new HttpError(403, "Jeton CSRF invalide");
    }
    if (req.user.mustChangePassword && !TEMP_OK.has(req.routeOptions.url)) throw new HttpError(403, "Changez d'abord votre mot de passe temporaire");
    if (rc.role === "admin" && req.user.role !== "admin") throw new HttpError(403, "Accès refusé");
    if (rc.role === "gestion" && req.user.role === "user") throw new HttpError(403, "Accès refusé");
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    const e = err as { statusCode?: number; status?: number; message: string; code?: string };
    const status = e instanceof HttpError ? e.status : (e.statusCode ?? 500);
    if (status >= 500) req.log.error({ err }, "erreur interne");
    // 429 du module de limite de débit : message générique ; 429 levé par l'application (ralentissement de la connexion) : son message.
    const message = status >= 500 ? "Erreur interne" : status === 429 && !(e instanceof HttpError) ? "Trop de requêtes" : e.message;
    reply.code(status).send({ error: message });
  });
}
