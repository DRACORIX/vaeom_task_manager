import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { VERSION_RE } from "./git.js";

/**
 * Trace persistante d'une mise à jour en cours (`en-cours.json`, à côté de STATE_FILE) : écrite juste avant la
 * bascule du lien, supprimée à la fin (succès, retour arrière terminé, erreur avant bascule). Si l'updater est
 * interrompu entre les deux (arrêt, coupure), elle permet au démarrage suivant de vérifier la version basculée
 * et, au besoin, de faire le retour arrière.
 */
type Pending = { from: string; target: string; previous: string; at: string };

export const PENDING_FILE = "en-cours.json";
export const PENDING_RELEASE_RE = /^\d+\.\d+\.\d+-[0-9a-f]{7}$/;
const MAX = 4096;

export const pendingPath = (stateFile: string) => join(dirname(stateFile), PENDING_FILE);

/** Validation stricte : tout champ manquant, en trop ou mal formé rend la trace invalide (null). */
export function validPending(v: unknown): Pending | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join(",") !== "at,from,previous,target") return null;
  const { from, target, previous, at } = o;
  if (typeof from !== "string" || !VERSION_RE.test(from)) return null;
  if (typeof target !== "string" || !VERSION_RE.test(target)) return null;
  if (typeof previous !== "string" || !PENDING_RELEASE_RE.test(previous)) return null;
  if (typeof at !== "string" || at.length > 40 || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(at) || Number.isNaN(Date.parse(at))) return null;
  return { from, target, previous, at };
}

/**
 * Écriture atomique (trace et état, S-66) : fichier temporaire exclusif à côté (jamais à travers un lien), fsync, puis
 * rename. Un arrêt brutal laisse l'ancien fichier ou le nouveau, jamais un fichier tronqué.
 */
export function writeFileAtomic(file: string, content: string, mode = 0o600) {
  const tmp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  rmSync(tmp, { force: true });
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), mode);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export function writePending(file: string, p: Pending) {
  writeFileAtomic(file, JSON.stringify({ from: p.from, target: p.target, previous: p.previous, at: p.at }));
}

/** Âge maximal d'une trace pour un retour arrière automatique (S-44) : au-delà, la base a pu vivre, rien d'automatique. */
export const PENDING_MAX_AGE_MS = 15 * 60_000;

/** Trace récente : moins de 15 min, et pas dans le futur (horloge reculée : prudence, traitée comme ancienne). */
export const pendingIsFresh = (at: string, now: number) => {
  const t = Date.parse(at);
  return Number.isFinite(t) && now - t <= PENDING_MAX_AGE_MS && t - now <= 60_000;
};

type PendingRead = { status: "absent" } | { status: "invalid"; reason: string } | { status: "ok"; pending: Pending };

/** Lecture sûre : fichier ordinaire uniquement (O_NOFOLLOW + fstat), taille bornée, JSON validé. */
export function readPending(file: string): PendingRead {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st) return { status: "absent" };
  if (!st.isFile()) return { status: "invalid", reason: "pas un fichier ordinaire" };
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (e) {
    return { status: "invalid", reason: `lecture impossible (${e instanceof Error ? e.message.slice(0, 120) : "?"})` };
  }
  try {
    const fst = fstatSync(fd);
    if (!fst.isFile()) return { status: "invalid", reason: "pas un fichier ordinaire" };
    if (fst.size > MAX) return { status: "invalid", reason: "taille excessive" };
    const buf = Buffer.alloc(MAX + 1);
    let n = 0;
    for (let r = 1; r > 0 && n <= MAX; n += r) r = readSync(fd, buf, n, MAX + 1 - n, null);
    if (n > MAX) return { status: "invalid", reason: "taille excessive" };
    let json: unknown;
    try {
      json = JSON.parse(buf.subarray(0, n).toString("utf8"));
    } catch {
      return { status: "invalid", reason: "JSON illisible" };
    }
    const pending = validPending(json);
    return pending ? { status: "ok", pending } : { status: "invalid", reason: "champs invalides" };
  } finally {
    closeSync(fd);
  }
}

/** Suppression (rm ne suit pas les liens) ; absente = rien à faire. */
export function removePending(file: string) {
  rmSync(file, { force: true });
}
