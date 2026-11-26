import {
  chmodSync, closeSync, constants, cpSync, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { compare, parse } from "./semver.js";

// Contenu d'un dossier de version (identique dans deploy/install.sh) :
// server.mjs, server.mjs.LEGAL.txt, healthcheck.mjs (apps/server/dist/*), updater.mjs (apps/updater/dist/*),
// web/ (apps/web/dist), VERSION (X.Y.Z), REVISION (sha complet), DEPLOY_VERSION (deploy/DEPLOY_VERSION, absent avant
// la 0.19.1 : version des fichiers d'installation attendue par cette version). Tout en lecture seule.
const REQUIRED = ["server.mjs", "healthcheck.mjs", "updater.mjs", "web/index.html", "VERSION", "REVISION"];
const RELEASE_RE = /^(\d+\.\d+\.\d+)-[0-9a-f]{7}$/;
const TMP_RE = /^\.\d+\.\d+\.\d+-[0-9a-f]{7}\.tmp$/;
/** Lien temporaire de bascule laissé par un arrêt brutal (`.courante.tmp-<pid>`). */
const TMP_LINK_RE = /^\.[a-z][a-z0-9_-]*\.tmp-\d+$/;
/** Demande de restauration de la base, lue par l'application au démarrage (apps/server/src/restore.ts). */
export const RESTORE_REQUEST = "restauration.json";

export const releaseName = (version: string, sha: string) => `${version}-${sha.slice(0, 7)}`;

const readTrim = (file: string) => {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
};
export const readVersion = (dir: string) => readTrim(join(dir, "VERSION"));

/**
 * Version des fichiers d'installation (entier) : fichier ordinaire et petit, jamais à travers un lien ;
 * absent, illisible ou mal formé = null (inconnu).
 */
export function readDeployVersion(file: string): number | null {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st?.isFile() || st.size > 32) return null;
  const m = /^\s*(\d{1,6})\s*$/.exec(readTrim(file) ?? "");
  return m ? Number(m[1]) : null;
}

export function isComplete(dir: string, version: string, sha: string) {
  return REQUIRED.every((f) => existsSync(join(dir, f))) && readVersion(dir) === version && readTrim(join(dir, "REVISION")) === sha;
}

/** Supprime une arborescence en lecture seule (droits d'écriture rendus d'abord, liens jamais suivis). */
export function removeTree(p: string) {
  const st = lstatSync(p, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) {
    chmodSync(p, 0o755);
    for (const e of readdirSync(p)) removeTree(join(p, e));
  } else if (st.isFile()) chmodSync(p, 0o644);
  rmSync(p, { recursive: true, force: true });
}

function readOnly(p: string) {
  const st = lstatSync(p);
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) readOnly(join(p, e));
    chmodSync(p, 0o555);
  } else if (st.isFile()) chmodSync(p, 0o444);
}

/** Assemble la version depuis l'arbre compilé : dossier temporaire puis rename (jamais de version à moitié copiée). */
export function assemble(src: string, dest: string, version: string, sha: string) {
  const tmp = join(dirname(dest), `.${basename(dest)}.tmp`);
  removeTree(tmp);
  mkdirSync(tmp, { recursive: true });
  try {
    cpSync(join(src, "apps/server/dist"), tmp, { recursive: true });
    cpSync(join(src, "apps/updater/dist"), tmp, { recursive: true });
    cpSync(join(src, "apps/web/dist"), join(tmp, "web"), { recursive: true });
    writeFileSync(join(tmp, "VERSION"), `${version}\n`);
    writeFileSync(join(tmp, "REVISION"), `${sha}\n`);
    // Facultatif (tags antérieurs à la 0.19.1) : copié tel quel s'il est valide.
    const deployVersion = readDeployVersion(join(src, "deploy", "DEPLOY_VERSION"));
    if (deployVersion !== null) writeFileSync(join(tmp, "DEPLOY_VERSION"), `${deployVersion}\n`);
    const missing = REQUIRED.filter((f) => !existsSync(join(tmp, f)));
    if (missing.length) throw new Error(`compilation incomplète (${missing.join(", ")} absent)`);
    readOnly(tmp);
    renameSync(tmp, dest);
  } catch (e) {
    removeTree(tmp);
    throw e;
  }
}

export type Links = {
  /** Dossier réel pointé par le lien, null s'il n'existe pas. */
  read(link: string): string | null;
  /** Bascule atomique : lien temporaire puis rename par-dessus l'ancien. */
  point(link: string, target: string): void;
};

export const fsLinks: Links = {
  read(link) {
    try {
      return realpathSync(link);
    } catch {
      return null;
    }
  },
  point(link, target) {
    // Lien temporaire dans le MÊME dossier que le lien (rename atomique) ; rm ne suit jamais un lien.
    const tmp = join(dirname(link), `.${basename(link)}.tmp-${process.pid}`);
    rmSync(tmp, { force: true });
    symlinkSync(relative(dirname(link), target), tmp);
    try {
      renameSync(tmp, link);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  },
};

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
export const sameDir = (a: string, b: string) => real(a) === real(b);

/**
 * Garde les `keep` versions les plus récentes (ordre semver) ; jamais les dossiers protégés (actuelle, précédente).
 * Seuls les vrais dossiers X.Y.Z-sha7 sont candidats : le lien `courante`, la demande de restauration et tout autre
 * nom sont ignorés ; aucun lien n'est suivi (lstat).
 */
export function prune(releasesDir: string, keep: number, protect: string[]) {
  const kept = new Set(protect.map(real));
  const releases = readdirSync(releasesDir)
    .flatMap((name) => {
      const v = parse(RELEASE_RE.exec(name)?.[1] ?? "");
      return v && lstatSync(join(releasesDir, name)).isDirectory() ? [{ name, v }] : [];
    })
    .sort((a, b) => compare(b.v, a.v));
  const removed: string[] = [];
  for (const [i, r] of releases.entries()) {
    const p = join(releasesDir, r.name);
    if (i < keep || kept.has(real(p))) continue;
    removeTree(p);
    removed.push(r.name);
  }
  for (const d of readdirSync(releasesDir)) {
    const p = join(releasesDir, d);
    if (TMP_RE.test(d)) removeTree(p);
    else if (TMP_LINK_RE.test(d) && lstatSync(p).isSymbolicLink()) rmSync(p);
  }
  return removed;
}

/**
 * Dépose la demande de restauration {"version":"X.Y.Z"} (X = version en échec) : création exclusive (O_EXCL),
 * jamais à travers un lien. Un reste ordinaire d'une demande précédente est remplacé ; un lien à ce nom est refusé.
 * Mode 0640 quand le fichier hérite du groupe du dossier (setgid, groupe vaeom), sinon 0644 : le dossier (0750)
 * ne laisse de toute façon entrer que vaeom-maj et le groupe vaeom.
 */
export function writeRestoreRequest(releasesDir: string, version: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version invalide : ${version.slice(0, 40)}`);
  const file = join(releasesDir, RESTORE_REQUEST);
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error(`${file} est un lien symbolique : refusé`);
  if (st && !st.isFile()) throw new Error(`${file} n'est pas un fichier ordinaire : refusé`);
  if (st) rmSync(file);
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o640);
  try {
    fchmodSync(fd, fstatSync(fd).gid === statSync(releasesDir).gid ? 0o640 : 0o644);
    writeSync(fd, JSON.stringify({ version }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Supprime la demande (rm ne suit pas les liens) ; absente = rien à faire. */
export function removeRestoreRequest(releasesDir: string) {
  rmSync(join(releasesDir, RESTORE_REQUEST), { force: true });
}
