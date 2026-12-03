import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { FastifyInstance } from "fastify";
import { UpdateStatus } from "@vaeom/shared";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { deployInfo } from "./deploy-version.js";
import { HttpError } from "./http.js";
import { safeEqual } from "./security.js";

/** Réponse de l'updater : quelques kilo-octets attendus ; au-delà, refusée (S-65). */
const MAX_REPLY = 64 * 1024;
const TIMEOUT_MS = 8000;

/** Destination de l'updater : socket local (unix:/chemin absolu) ou boucle locale en http (S-65). */
type Target = { socketPath: string } | { host: string; port: number };

/**
 * UPDATER_URL validée : `unix:/run/vaeom-maj/updater.sock` (installation : S-43, socket que seul vaeom-maj peut créer)
 * ou `http://127.0.0.1:<port>` / `http://[::1]:<port>` / `http://localhost:<port>` (développement, anciennes
 * installations). Tout autre hôte, protocole, identifiant, chemin ou paramètre est refusé : le jeton ne part jamais
 * ailleurs que sur la machine.
 */
export function updaterTarget(raw: string): Target {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("UPDATER_URL invalide");
  }
  if (u.protocol === "unix:") {
    const p = decodeURIComponent(u.pathname);
    // « .. » refusé dans la valeur brute (URL le résoudrait en silence).
    if (!p.startsWith("/") || p.includes("\0") || raw.split(/[/\\]/).includes("..") || u.search || u.hash || p.length > 100) {
      throw new Error("UPDATER_URL invalide : unix:/chemin/absolu attendu");
    }
    return { socketPath: p };
  }
  if (u.protocol !== "http:" || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) {
    throw new Error("UPDATER_URL invalide : http://127.0.0.1:<port> ou unix:/chemin attendu");
  }
  if (!["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)) throw new Error("UPDATER_URL invalide : boucle locale uniquement");
  return { host: u.hostname === "[::1]" ? "::1" : u.hostname === "localhost" ? "127.0.0.1" : u.hostname, port: Number(u.port || 80) };
}

/** Appel de l'updater : délai, aucune redirection suivie, réponse bornée en taille, JSON. */
export function callUpdater(target: Target, path: string, method: "GET" | "POST", token: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(
      { ...target, path, method, headers: { authorization: `Bearer ${token}`, "content-length": 0 }, timeout: TIMEOUT_MS },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_REPLY) {
            req.destroy(new Error("réponse de l'updater trop volumineuse"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          if (size > MAX_REPLY) return;
          if (!res.statusCode || res.statusCode < 200 || res.statusCode > 299) return reject(new Error(`réponse ${res.statusCode ?? "?"}`));
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("réponse illisible"));
          }
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("délai dépassé")));
    req.on("error", reject);
    req.end();
  });
}

/**
 * Jeton du contrôle de santé (S-43) : HMAC-SHA256(UPDATER_TOKEN, "vaeom-healthz"), en hexadécimal. C'est lui (et non le
 * jeton partagé, qui ouvre l'API de l'updater) que l'updater et install.sh envoient à /healthz, sur un port que n'importe
 * quel compte local peut prendre pendant un redémarrage. Même calcul : apps/updater/src/health.ts, deploy/install.sh.
 */
export const healthzToken = (token: string) => createHmac("sha256", token).update("vaeom-healthz").digest("hex");

/**
 * /healthz annonce la version à qui présente le jeton du contrôle de santé, ou le jeton partagé (updater d'une version
 * antérieure, pendant la mise à jour qui apporte ce changement). Comparaisons à temps constant.
 */
export function healthzAuthorized(header: string | undefined, token: string): boolean {
  const h = header ?? "";
  const derived = safeEqual(h, `Bearer ${healthzToken(token)}`);
  const legacy = safeEqual(h, `Bearer ${token}`);
  return derived || legacy;
}

// L'URL de l'updater est fixe (configuration) : aucune URL fournie par l'utilisateur, pas de SSRF (A01:2025).
export async function updateRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  // Configuration douteuse : l'application démarre quand même, mais n'envoie jamais le jeton (page « injoignable »).
  let target: Target | null = null;
  try {
    target = updaterTarget(cfg.UPDATER_URL);
  } catch (e) {
    app.log.error({ err: e instanceof Error ? e.message : String(e) }, "UPDATER_URL refusée : service de mise à jour désactivé");
  }
  const call = async (path: string, method: "GET" | "POST") => {
    try {
      if (!target) throw new Error("UPDATER_URL refusée");
      const body = await callUpdater(target, path, method, cfg.UPDATER_TOKEN);
      // deploy : toujours calculé ici (fichiers locaux), jamais repris de la réponse de l'updater.
      return { ...UpdateStatus.parse(body), deploy: deployInfo(cfg.RELEASE_DEPLOY_VERSION_FILE, cfg.INSTALLED_DEPLOY_VERSION_FILE, cfg.APP_VERSION) };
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
