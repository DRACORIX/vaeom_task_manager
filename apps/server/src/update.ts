import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { UpdateStatus } from "@vaeom/shared";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { deployInfo } from "./deploy-version.js";
import { HttpError } from "./http.js";

// L'URL de l'updater est fixe (configuration) : aucune URL fournie par l'utilisateur, pas de SSRF (A01:2025).
export async function updateRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  const call = async (path: string, method: "GET" | "POST") => {
    try {
      const r = await fetch(new URL(path, cfg.UPDATER_URL), {
        method,
        headers: { authorization: `Bearer ${cfg.UPDATER_TOKEN}` },
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (!r.ok) throw new Error(String(r.status));
      // deploy : toujours calculé ici (fichiers locaux), jamais repris de la réponse de l'updater.
      return { ...UpdateStatus.parse(await r.json()), deploy: deployInfo(cfg.RELEASE_DEPLOY_VERSION_FILE, cfg.INSTALLED_DEPLOY_VERSION_FILE, cfg.APP_VERSION) };
    } catch (e) {
      logWarn(app, e);
      throw new HttpError(503, "Service de mise à jour injoignable");
    }
  };

  app.get("/api/admin/update", { config: { role: "admin" } }, () => call("/status", "GET"));

  app.post("/api/admin/update/check", { config: { role: "admin" } }, async (req) => {
    audit(db, req, "maj.verification");
    return call("/check", "POST");
  });

  app.post("/api/admin/update/apply", { config: { role: "admin", rateLimit: { max: 3, timeWindow: "10 minutes" } } }, async (req) => {
    audit(db, req, "maj.lancement");
    return call("/apply", "POST");
  });

  app.get("/api/version", async () => ({ version: appVersion(cfg) }));
}

/** Version servie par ce processus (APP_VERSION ; en développement, celle du package.json relu). */
export const appVersion = (cfg: Pick<Config, "APP_VERSION" | "DEV_VERSION_FILE">) => devVersion(cfg.DEV_VERSION_FILE) ?? cfg.APP_VERSION;

function logWarn(app: FastifyInstance, e: unknown) {
  app.log.warn({ err: e instanceof Error ? e.message : String(e) }, "updater injoignable");
}

/** En développement, la version suit le package.json sans redémarrer ; en production, APP_VERSION fait foi. */
function devVersion(file: string | undefined) {
  if (!file) return null;
  try {
    const v = (JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }).version;
    return typeof v === "string" ? `${v}-dev` : null;
  } catch {
    return null;
  }
}
