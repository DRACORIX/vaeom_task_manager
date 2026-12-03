import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { basename, dirname, isAbsolute } from "node:path";
import { assertRepoUrl } from "./git.js";
import { UNIT_RE } from "./systemd.js";

type Env = Record<string, string | undefined>;

const repoUrl = (v: string) => {
  assertRepoUrl(v);
  return v;
};

// Configuration lue une fois au démarrage, validée strictement : toute valeur douteuse empêche le démarrage.
export function loadConfig(e: Env = process.env) {
  const env = (name: string, def?: string): string => {
    const file = e[`${name}_FILE`];
    const v = file ? readFileSync(file, "utf8").trim() : (e[name] ?? def);
    if (v === undefined || v === "") throw new Error(`Variable manquante : ${name}`);
    return v;
  };
  const int = (name: string, def: number, min: number, max: number) => {
    const v = env(name, String(def));
    const n = Number(v);
    if (!/^\d+$/.test(v) || n < min || n > max) throw new Error(`${name} invalide : entier de ${min} à ${max} attendu`);
    return n;
  };
  const bool = (name: string, def: boolean) => {
    const v = env(name, String(def));
    if (v !== "true" && v !== "false") throw new Error(`${name} invalide : true ou false attendu`);
    return v === "true";
  };
  const path = (name: string, def: string) => {
    const v = env(name, def);
    if (!isAbsolute(v) || v.includes("\0") || v.split(/[\\/]/).includes("..")) throw new Error(`${name} invalide : chemin absolu attendu`);
    return v.length > 1 ? v.replace(/[\\/]+$/, "") : v;
  };
  const unit = (name: string, def: string) => {
    const v = env(name, def);
    if (!UNIT_RE.test(v)) throw new Error(`${name} invalide : unité systemd attendue (ex. vaeom.service)`);
    return v;
  };

  const token = env("UPDATER_TOKEN");
  if (token.length < 32) throw new Error("UPDATER_TOKEN : 32 caractères minimum");
  const host = env("UPDATER_HOST", "127.0.0.1");
  if (!isIP(host)) throw new Error("UPDATER_HOST invalide : adresse IP attendue");
  const health = env("HEALTH_URL", "http://127.0.0.1:8080");
  let healthUrl: URL;
  try {
    healthUrl = new URL(health);
  } catch {
    throw new Error("HEALTH_URL invalide");
  }
  if (!["http:", "https:"].includes(healthUrl.protocol) || healthUrl.username || healthUrl.password || healthUrl.pathname !== "/" || healthUrl.search || healthUrl.hash) {
    throw new Error("HEALTH_URL invalide : origine http(s) sans chemin attendue");
  }

  const cfg = {
    host,
    port: int("UPDATER_PORT", 8081, 1, 65535),
    token,
    repoDir: path("REPO_DIR", "/opt/vaeom/repo"),
    releasesDir: path("RELEASES_DIR", "/opt/vaeom/releases"),
    // Lien basculé par l'updater, DANS le dossier des versions (/opt/vaeom/current -> releases/courante, posé une fois par install.sh).
    currentLink: path("CURRENT_LINK", "/opt/vaeom/releases/courante"),
    // Compilation isolée (S-04) : source/ (archive du tag, écrite par l'updater), travail/ et journal/ (unités
    // vaeom-dependances et vaeom-compilation, compte vaeom-compil). L'ancien BUILD_DIR n'est plus utilisé.
    compileDir: path("COMPILE_DIR", "/var/lib/vaeom-compil"),
    // Clés autorisées à signer les tags (S-01), posées par install.sh (root:root 0644) ; jamais lues dans le dépôt.
    allowedSignersFile: path("ALLOWED_SIGNERS_FILE", "/etc/vaeom/signataires-autorises"),
    // Socket local de l'updater (S-43) : dossier de vaeom-maj (RuntimeDirectory), qu'aucun autre compte ne peut prendre.
    socketPath: path("UPDATER_SOCKET", "/run/vaeom-maj/updater.sock"),
    // Dépôt public miroir, lu en HTTPS anonyme (aucun identifiant sur le serveur).
    repoUrl: repoUrl(env("REPO_URL", "https://github.com/DRACORIX/vaeom_task_manager.git")),
    stateFile: path("STATE_FILE", "/var/lib/vaeom-maj/etat.json"),
    appUnit: unit("APP_UNIT", "vaeom.service"),
    selfUnit: unit("SELF_UNIT", "vaeom-maj.service"),
    healthUrl: healthUrl.origin,
    healthTimeoutSec: int("HEALTH_TIMEOUT_SEC", 120, 10, 3600),
    keepReleases: int("KEEP_RELEASES", 3, 1, 50),
    autoUpdate: bool("AUTO_UPDATE", false),
    checkIntervalHours: int("CHECK_INTERVAL_HOURS", 6, 1, 168),
    // Mise à jour AUTOMATIQUE seulement d'une version publiée (date du tag signé) depuis au moins ce délai (S-21).
    autoDelayHours: int("AUTO_UPDATE_DELAY_HOURS", 72, 72, 2160),
    // Version des fichiers d'installation posés par install.sh (lecture seule) : une mise à jour AUTOMATIQUE qui en
    // demande une plus récente est suspendue (relance d'install.sh requise) ; le bouton reste possible.
    installedDeployVersionFile: path("INSTALLED_DEPLOY_VERSION_FILE", "/etc/vaeom/deploy-version"),
  };
  if (cfg.appUnit === cfg.selfUnit) throw new Error("APP_UNIT et SELF_UNIT doivent différer");
  const dirs = [cfg.repoDir, cfg.releasesDir, cfg.currentLink, cfg.compileDir];
  if (new Set(dirs).size !== dirs.length) throw new Error("REPO_DIR, RELEASES_DIR, CURRENT_LINK et COMPILE_DIR doivent être distincts");
  const linkName = basename(cfg.currentLink);
  if (dirname(cfg.currentLink) !== cfg.releasesDir || !/^[a-z][a-z0-9_-]*$/.test(linkName) || linkName === "restauration") {
    throw new Error("CURRENT_LINK invalide : lien directement dans RELEASES_DIR attendu (ex. /opt/vaeom/releases/courante)");
  }
  // Le dossier des versions est lu par l'application : rien de l'updater (dépôt, compilation, état) ne doit s'y trouver.
  const inside = (p: string, dir: string) => p.startsWith(`${dir}/`) || p.startsWith(`${dir}\\`);
  for (const [name, p] of [["REPO_DIR", cfg.repoDir], ["COMPILE_DIR", cfg.compileDir], ["STATE_FILE", cfg.stateFile]] as const) {
    if (inside(p, cfg.releasesDir) || inside(cfg.releasesDir, p)) throw new Error(`${name} et RELEASES_DIR ne doivent pas s'imbriquer`);
  }
  // Le compte de compilation écrit dans COMPILE_DIR : ni le dépôt, ni l'état de l'updater ne doivent s'y trouver.
  for (const [name, p] of [["REPO_DIR", cfg.repoDir], ["STATE_FILE", cfg.stateFile]] as const) {
    if (inside(p, cfg.compileDir) || inside(cfg.compileDir, p)) throw new Error(`${name} et COMPILE_DIR ne doivent pas s'imbriquer`);
  }
  return cfg;
}
export type Config = ReturnType<typeof loadConfig>;
