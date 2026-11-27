import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Version figée à la compilation (build.mjs, package.json racine) ; absente en développement et en test.
declare const __VAEOM_VERSION__: string | undefined;
const BUILD_VERSION = typeof __VAEOM_VERSION__ === "string" ? __VAEOM_VERSION__ : "0.0.0-dev";
// Interface compilée : dossier web/ à côté de server.mjs dans le dossier de version RÉEL (chemin résolu, liens suivis) :
// après une bascule de /opt/vaeom/current, le processus en cours continue de servir l'interface de SA version.
export function webDirBeside(moduleUrl: string): string {
  const file = fileURLToPath(moduleUrl);
  let real = file;
  try {
    real = realpathSync(file);
  } catch {
    // Module introuvable sur le disque (cas théorique) : chemin tel quel.
  }
  return join(dirname(real), "web");
}
const WEB_DEFAULT = webDirBeside(import.meta.url);
const absPath = (p: string) => isAbsolute(p) && !p.includes("\0");

const Env = z.object({
  NODE_ENV: z.enum(["production", "development", "test"]).default("production"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATA_DIR: z.string().default("/var/lib/vaeom").transform((p) => resolve(p)),
  WEB_DIR: z.string().default(WEB_DEFAULT).transform((p) => resolve(p)),
  PUBLIC_ORIGIN: z.url().transform((u) => new URL(u).origin),
  UPDATER_URL: z.url().default("http://127.0.0.1:8081"),
  UPDATER_TOKEN: z.string().min(32),
  TRUST_PROXY: z.string().default("loopback"),
  APP_VERSION: z.string().default(BUILD_VERSION),
  // Développement seulement : package.json relu à chaque appel de /api/version (suffixe « -dev »).
  DEV_VERSION_FILE: z.string().optional(),
  // Demande de restauration de la base déposée par l'updater lors d'un retour arrière (restore.ts) ; absente en développement.
  RESTORE_REQUEST_FILE: z
    .string()
    .refine((p) => isAbsolute(p) && !p.includes("\0"), "chemin absolu attendu")
    .optional(),
  // Certificat déposé depuis l'administration (ADR-008) : état écrit par le composant root, zone d'attente dans attente/.
  CERTS_DIR: z
    .string()
    .default("/var/lib/vaeom-certs")
    .refine((p) => isAbsolute(p) && !p.includes("\0"), "chemin absolu attendu"),
  // Version des fichiers d'installation (deploy/DEPLOY_VERSION) : RELEASE_ = celle qu'attend la version en service
  // (fichier DEPLOY_VERSION à côté de server.mjs) ; INSTALLED_ = celle des fichiers posés par install.sh
  // (/etc/vaeom/deploy-version). Comparées pour la page Mises à jour (deploy-version.ts).
  RELEASE_DEPLOY_VERSION_FILE: z.string().default(join(dirname(WEB_DEFAULT), "DEPLOY_VERSION")).refine(absPath, "chemin absolu attendu"),
  INSTALLED_DEPLOY_VERSION_FILE: z.string().default("/etc/vaeom/deploy-version").refine(absPath, "chemin absolu attendu"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  // Journal des requêtes (journal.db, base séparée) : rétention en jours ET plafond de lignes par table.
  JOURNAL_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  JOURNAL_MAX_ROWS: z.coerce.number().int().min(1000).max(20_000_000).default(2_000_000),
  // Taille maximale de journal.db (Mio) : au-delà, SQLite refuse d'écrire et les plus anciennes lignes sont purgées ; jamais le disque plein.
  JOURNAL_MAX_MB: z.coerce.number().int().min(16).max(65_536).default(512),
  // Temps réel (GET /api/events) : connexions simultanées par utilisateur et pour toute l'instance.
  EVENTS_MAX_PER_USER: z.coerce.number().int().min(1).max(20).default(5),
  // Une connexion = un descripteur de fichier : plafond 6000, sous LimitNOFILE=8192 (deploy/systemd/vaeom.service) avec
  // une marge pour la base, le journal, les fichiers servis et les autres requêtes. Relever les deux ensemble.
  EVENTS_MAX_TOTAL: z.coerce.number().int().min(1).max(6000).default(2000),
});
export type Config = z.infer<typeof Env>;

const SECRET_KEYS = ["UPDATER_TOKEN"] as const;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const merged: Record<string, string | undefined> = { ...env };
  for (const k of SECRET_KEYS) {
    const file = env[`${k}_FILE`];
    if (file) merged[k] = readFileSync(file, "utf8").trim();
  }
  const r = Env.safeParse(merged);
  if (!r.success) {
    const champs = r.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Configuration invalide : ${champs}`);
  }
  return r.data;
}
