import { existsSync } from "node:fs";
import { join } from "node:path";
import cookie from "@fastify/cookie";
import fstatic from "@fastify/static";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { auditRoutes } from "./audit.js";
import { authRoutes } from "./auth.js";
import { avatarRoutes } from "./avatars.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { safeEqual, security } from "./security.js";
import { taskRoutes } from "./tasks.js";
import { seriesRoutes } from "./recurrence.js";
import { appVersion, updateRoutes } from "./update.js";
import { userRoutes } from "./users.js";
import { teamRoutes } from "./teams.js";
import { calendarRoutes } from "./calendar.js";
import { labelRoutes } from "./labels.js";
import { supportRoutes } from "./support.js";
import { prefsRoutes } from "./prefs.js";
import { absenceRoutes } from "./absences.js";
import { notificationRoutes } from "./notifications.js";
import { shareRoutes } from "./shares.js";
import { attachJournal, journalHook, journalRoutes, openJournal, type Journal } from "./journal.js";
import { attachHub, EventHub, eventRoutes } from "./events.js";
import { journalExportRoutes } from "./journal-export.js";
import { liveSignals } from "./signals.js";
import { certRoutes } from "./certs.js";

type RouteInfo = { method: string; url: string; public: boolean; role?: string };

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
  });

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

  // Version donnée au seul updater (jeton partagé) : contrôle après bascule, rien de public.
  app.get("/healthz", { config: { public: true }, logLevel: "warn" }, async (req) =>
    safeEqual(req.headers.authorization ?? "", `Bearer ${cfg.UPDATER_TOKEN}`) ? { status: "ok", version: cfg.APP_VERSION } : { status: "ok" },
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
  await absenceRoutes(app, db);
  await notificationRoutes(app, db);
  await avatarRoutes(app, db);
  await journalRoutes(app, db, jr);
  await journalExportRoutes(app, db, jr);
  await certRoutes(app, db, cfg);
  await eventRoutes(app, hub, () => appVersion(cfg));

  if (existsSync(join(cfg.WEB_DIR, "index.html"))) {
    await app.register(fstatic, { root: cfg.WEB_DIR, wildcard: false, index: false, maxAge: "1y", immutable: true });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== "GET" || req.url.startsWith("/api/")) return reply.code(404).send({ error: "Introuvable" });
      // Fichier compilé absent (onglet resté sur l'interface d'avant une mise à jour : noms hachés disparus) : vrai 404,
      // jamais index.html servi à la place d'un script (le client détecte l'échec et recharge la page, main.tsx).
      if (req.url.startsWith("/assets/")) return reply.code(404).header("Cache-Control", "no-store").send({ error: "Introuvable" });
      return reply.header("Cache-Control", "no-store").sendFile("index.html");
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
