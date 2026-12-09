import { existsSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import cookie from "@fastify/cookie";
import fstatic from "@fastify/static";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { auditRoutes } from "./audit.js";
import { authRoutes } from "./auth.js";
import { avatarRoutes } from "./avatars.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { security } from "./security.js";
import { taskRoutes } from "./tasks.js";
import { seriesRoutes } from "./recurrence.js";
import { appVersion, healthzAuthorized, updateRoutes } from "./update.js";
import { userRoutes } from "./users.js";
import { teamRoutes } from "./teams.js";
import { calendarRoutes } from "./calendar.js";
import { labelRoutes } from "./labels.js";
import { supportRoutes } from "./support.js";
import { prefsRoutes } from "./prefs.js";
import { taskFilterRoutes } from "./task-filters.js";
import { absenceRoutes } from "./absences.js";
import { notificationRoutes } from "./notifications.js";
import { shareRoutes } from "./shares.js";
import { attachJournal, journalHook, journalRoutes, openJournal, type Journal } from "./journal.js";
import { attachHub, EventHub, eventRoutes } from "./events.js";
import { journalExportRoutes } from "./journal-export.js";
import { liveSignals } from "./signals.js";
import { certRoutes } from "./certs.js";
import { HttpError } from "./http.js";

type RouteInfo = { method: string; url: string; public: boolean; role?: string };

/**
 * Erreurs 4xx produites par Fastify lui-même (corps JSON illisible, type de contenu refusé, corps trop gros…) : leur
 * message anglais d'origine révèle le cadriciel et sa version (empreinte). Il est remplacé par un message générique en
 * français ; les refus de l'application (HttpError) gardent le leur. 429 : message posé par le gestionnaire d'erreurs.
 */
const GENERIC_4XX: Record<number, string> = {
  400: "Requête invalide",
  401: "Authentification requise",
  403: "Accès refusé",
  404: "Introuvable",
  405: "Méthode non permise",
  406: "Format de réponse non disponible",
  408: "Requête trop lente",
  411: "Longueur de la requête manquante",
  413: "Requête trop volumineuse",
  414: "Adresse trop longue",
  415: "Type de contenu non pris en charge",
  431: "En-têtes trop volumineux",
};
export function genericClientError(err: unknown): void {
  if (err instanceof HttpError || !(err instanceof Error)) return;
  const status = (err as { statusCode?: number }).statusCode;
  if (typeof status !== "number" || status < 400 || status >= 500 || status === 429) return;
  err.message = GENERIC_4XX[status] ?? "Requête refusée";
}

/** Durées réseau (S-35) : requête complète reçue en 30 s au plus ; connexion muette coupée après 2 min. */
export const REQUEST_TIMEOUT_MS = 30_000;
// Au-delà du battement du flux temps réel (25 s, events.ts) et de la durée de garde des connexions (72 s) : une
// connexion SSE vivante n'est jamais coupée, une connexion qui n'envoie ni ne reçoit plus rien l'est.
export const CONNECTION_TIMEOUT_MS = 120_000;

/** `journal` : fourni par index.ts (DATA_DIR/journal.db) ; à défaut (tests), journal en mémoire. */
export async function buildApp(cfg: Config, db: Db, journal?: Journal) {
  const app = Fastify({
    logger: cfg.NODE_ENV === "test" ? false : {
      level: cfg.LOG_LEVEL,
      redact: ["req.headers.cookie", "req.headers.authorization", "req.headers[\"x-csrf-token\"]", "res.headers[\"set-cookie\"]"],
    },
    trustProxy: cfg.TRUST_PROXY,
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
    routerOptions: { maxParamLength: 100 },
    // requestTimeout : temps pour RECEVOIR la requête (en-têtes et corps), pas pour y répondre : le flux temps réel,
    // réponse longue, n'est pas concerné. Coupe les connexions lentes (« slowloris ») sur les routes publiques.
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
  });
  // Avant le gestionnaire d'erreurs (security.ts) : le message est déjà générique quand il le lit.
  app.addHook("onError", async (_req, _reply, err) => genericClientError(err));

  const routes: RouteInfo[] = [];
  app.addHook("onRoute", (r) => {
    const methods = Array.isArray(r.method) ? r.method : [r.method];
    for (const m of methods) routes.push({ method: m, url: r.url, public: !!r.config?.public, role: r.config?.role });
  });
  app.decorate("routesList", routes);

  const jr = journal ?? openJournal(null, { days: cfg.JOURNAL_RETENTION_DAYS, maxRows: cfg.JOURNAL_MAX_ROWS, maxBytes: cfg.JOURNAL_MAX_MB * 1024 * 1024 });
  attachJournal(db, jr);
  const hub = new EventHub(db, cfg);
  attachHub(db, hub);
  app.decorate("journal", jr);
  app.decorate("events", hub);
  // Arrêt : flux temps réel fermés d'abord (sinon app.close() les attendrait), journal vidé et fermé en dernier.
  app.addHook("preClose", async () => hub.close());
  app.addHook("onClose", async () => jr.close());
  journalHook(app, jr);

  await app.register(cookie);
  await security(app, db, cfg);
  liveSignals(app, db); // temps réel : signal après chaque écriture réussie (signals.ts)

  // Version donnée au seul updater (jeton dérivé du jeton partagé, S-43) : contrôle après bascule, rien de public.
  app.get("/healthz", { config: { public: true }, logLevel: "warn" }, async (req) =>
    healthzAuthorized(req.headers.authorization, cfg.UPDATER_TOKEN) ? { status: "ok", version: cfg.APP_VERSION } : { status: "ok" },
  );
  await authRoutes(app, db, cfg);
  await taskRoutes(app, db);
  await seriesRoutes(app, db);
  await updateRoutes(app, db, cfg);
  await auditRoutes(app, db);
  await userRoutes(app, db, cfg);
  await shareRoutes(app, db);
  await teamRoutes(app, db, () => appVersion(cfg));
  await calendarRoutes(app, db);
  await labelRoutes(app, db);
  await supportRoutes(app, db);
  await prefsRoutes(app, db);
  await taskFilterRoutes(app, db);
  await absenceRoutes(app, db);
  await notificationRoutes(app, db);
  await avatarRoutes(app, db);
  await journalRoutes(app, db, jr);
  await journalExportRoutes(app, db, jr);
  await certRoutes(app, db, cfg);
  await eventRoutes(app, hub, () => appVersion(cfg));

  if (existsSync(join(cfg.WEB_DIR, "index.html"))) {
    // Cache : seuls les fichiers compilés de assets/ (nom haché, changé à chaque version) se gardent un an. index.html
    // n'est JAMAIS gardé (no-store), sinon un navigateur garderait l'ancienne interface et sa politique de sécurité
    // après une mise à jour ; les autres fichiers (icônes…) sont revalidés à chaque usage. setHeaders passe après
    // l'en-tête posé par maxAge : il le remplace.
    await app.register(fstatic, {
      root: cfg.WEB_DIR, wildcard: false, index: false, maxAge: "1y", immutable: true,
      setHeaders: (reply, path) => {
        const rel = relative(cfg.WEB_DIR, path).split(sep);
        if (basename(path) === "index.html") reply.header("Cache-Control", "no-store");
        else if (rel[0] !== "assets") reply.header("Cache-Control", "no-cache");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== "GET" || req.url.startsWith("/api/")) return reply.code(404).send({ error: "Introuvable" });
      // Fichier compilé absent (onglet resté sur l'interface d'avant une mise à jour : noms hachés disparus) : vrai 404,
      // jamais index.html servi à la place d'un script (le client détecte l'échec et recharge la page, main.tsx).
      if (req.url.startsWith("/assets/")) return reply.code(404).header("Cache-Control", "no-store").send({ error: "Introuvable" });
      return reply.header("Cache-Control", "no-store").sendFile("index.html", { cacheControl: false });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "Introuvable" }));
  }
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    routesList: RouteInfo[];
    journal: Journal;
    events: EventHub;
  }
}
