import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Restauration de la base après un retour arrière (docs/adr/006) : l'updater (vaeom-maj) n'a aucun accès aux données.
// Il dépose une demande {"version":"X.Y.Z"} (X = version qui a échoué) dans le dossier des versions, puis relance
// la version précédente ; c'est l'application, propriétaire des données, qui remet la sauvegarde prise avant les
// migrations de X. Tout est vérifié ici (jamais de lien suivi, propriétaire, tailles, schéma) ; aucune anomalie ne
// bloque le démarrage : le contrôle de schéma de migrate() refuse ensuite une base trop récente (code 3).

const NOFOLLOW = constants.O_NOFOLLOW ?? 0; // absent sous Windows (développement seulement)
const NONBLOCK = constants.O_NONBLOCK ?? 0; // une FIFO piégée ne bloque pas l'ouverture
const MAX_JSON = 4096;
const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const BACKUP_RE = /^pre-\d+-[\w.-]+\.db$/;
const SQLITE_HEADER = "SQLite format 3\0";

type RestoreResult = { status: "aucune" | "restauree" | "ignoree"; detail: string };
type RestoreOptions = {
  /** Fichier de demande (RESTORE_REQUEST_FILE) ; non défini = fonction désactivée (développement). */
  requestFile: string | undefined;
  dataDir: string;
  /** Version de l'application qui démarre : elle ne restaure jamais pour sa propre version. */
  appVersion: string;
  /** Propriétaire attendu de la sauvegarde (défaut : compte du processus). */
  uid?: number;
};

class Refus extends Error {}
class Absent extends Refus {}

/** Lit un petit fichier JSON sans suivre de lien : fichier ordinaire, taille bornée. */
function readSmallJson(file: string, label: string): unknown {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Absent(`${label} : fichier absent`);
    if (code === "ELOOP" || code === "EMLINK") throw new Refus(`${label} : lien symbolique refusé`);
    throw new Refus(`${label} illisible (${code ?? "erreur"})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Refus(`${label} : fichier ordinaire attendu`);
    if (st.size > MAX_JSON) throw new Refus(`${label} trop volumineux`);
    const buf = Buffer.alloc(MAX_JSON + 1);
    const n = readSync(fd, buf, 0, buf.length, 0);
    if (n > MAX_JSON) throw new Refus(`${label} trop volumineux`);
    try {
      return JSON.parse(buf.subarray(0, n).toString("utf8"));
    } catch {
      throw new Refus(`${label} : JSON invalide`);
    }
  } finally {
    closeSync(fd);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Schéma (plus haute migration appliquée) de la base courante ; null si illisible. La fermeture vide le WAL. */
function currentSchema(file: string): number | null {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) return null;
  const db = new DatabaseSync(file);
  try {
    const row = db.prepare("SELECT max(id) AS m FROM schema_migrations").get() as { m: number | null } | undefined;
    return typeof row?.m === "number" ? row.m : null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** Copie depuis un descripteur déjà vérifié vers un nouveau fichier (jamais un existant ni un lien), synchronisé. */
function copyFromFd(src: number, dest: string) {
  rmSync(dest, { force: true }); // reste d'une tentative interrompue (rm ne suit pas les liens)
  const out = openSync(dest, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o640);
  try {
    const buf = Buffer.alloc(1 << 20);
    let pos = 0;
    for (;;) {
      const n = readSync(src, buf, 0, buf.length, pos);
      if (n === 0) break;
      let off = 0;
      while (off < n) off += writeSync(out, buf, off, n - off);
      pos += n;
    }
    fsyncSync(out);
  } catch (e) {
    closeSync(out);
    rmSync(dest, { force: true });
    throw e;
  }
  closeSync(out);
}

function fsyncDir(dir: string) {
  try {
    const fd = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Windows (développement) : pas de fsync de dossier.
  }
}

/**
 * À appeler AVANT d'ouvrir la base. Idempotent : une fois restaurée, last-migration.json est supprimé
 * et la base n'a plus le schéma de la version en échec, donc une relance ne fait plus rien.
 */
export function restoreIfRequested(opts: RestoreOptions): RestoreResult {
  if (!opts.requestFile) return { status: "aucune", detail: "restauration désactivée" };
  try {
    const req = readSmallJson(opts.requestFile, "demande de restauration");
    const version = isObject(req) ? req.version : undefined;
    if (typeof version !== "string" || !VERSION_RE.test(version)) throw new Refus("demande de restauration : version X.Y.Z attendue");
    if (version === opts.appVersion) throw new Refus(`demande pour la version en cours de démarrage (${version}) : ignorée`);

    const backups = join(opts.dataDir, "backups");
    if (!lstatSync(backups, { throwIfNoEntry: false })?.isDirectory()) throw new Refus("dossier backups absent ou lien symbolique");
    const metaFile = join(backups, "last-migration.json");
    const meta = readSmallJson(metaFile, "last-migration.json");
    if (!isObject(meta)) throw new Refus("last-migration.json : objet attendu");
    if (meta.appVersion !== version) throw new Refus(`dernière migration faite par ${typeof meta.appVersion === "string" ? meta.appVersion.slice(0, 40) : "?"}, pas par ${version}`);
    const toSchema = meta.toSchema;
    if (typeof toSchema !== "number" || !Number.isSafeInteger(toSchema) || toSchema < 1) throw new Refus("last-migration.json : toSchema invalide");
    // fromSchema (schéma de la sauvegarde) : facultatif ; retenu seulement s'il précède toSchema.
    const fromSchema = typeof meta.fromSchema === "number" && Number.isSafeInteger(meta.fromSchema) && meta.fromSchema >= 0 && meta.fromSchema < toSchema ? meta.fromSchema : null;
    const name = typeof meta.backup === "string" ? (meta.backup.split(/[\\/]/).pop() ?? "") : "";
    if (!BACKUP_RE.test(name)) throw new Refus("last-migration.json : nom de sauvegarde invalide");

    const dbFile = join(opts.dataDir, "vaeom.db");
    const backupFd = (() => {
      try {
        return openSync(join(backups, name), constants.O_RDONLY | NOFOLLOW | NONBLOCK);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        throw new Refus(code === "ELOOP" || code === "EMLINK" ? "sauvegarde : lien symbolique refusé" : `sauvegarde ${name} introuvable (${code ?? "erreur"})`);
      }
    })();
    try {
      const st = fstatSync(backupFd);
      if (!st.isFile()) throw new Refus("sauvegarde : fichier ordinaire attendu");
      const uid = opts.uid ?? process.getuid?.();
      if (uid !== undefined && st.uid !== uid) throw new Refus("sauvegarde : propriétaire inattendu");
      const head = Buffer.alloc(16);
      if (readSync(backupFd, head, 0, 16, 0) !== 16 || head.toString("latin1") !== SQLITE_HEADER) throw new Refus("sauvegarde : pas une base SQLite");

      const schema = currentSchema(dbFile);
      // Base migrée par la version en échec : schéma dans ]fromSchema ; toSchema]. Une base restée entre les deux
      // (migration interrompue par une version antérieure à la transaction unique) est aussi restaurée. Au schéma de
      // départ (ou, sans fromSchema valide, autre que toSchema) : déjà restaurée ou jamais migrée, rien à faire.
      const migrated = schema !== null && (fromSchema === null ? schema === toSchema : schema > fromSchema && schema <= toSchema);
      if (!migrated) {
        const attendu = fromSchema === null ? `${toSchema}` : `${fromSchema + 1} à ${toSchema}`;
        throw new Refus(`base au schéma ${schema ?? "inconnu"}, ${attendu} attendu : déjà restaurée ou autre cas, rien à faire`);
      }

      const tmp = `${dbFile}.restauration`;
      copyFromFd(backupFd, tmp);
      for (const f of [`${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });
      renameSync(tmp, dbFile);
      fsyncDir(opts.dataDir);
    } finally {
      closeSync(backupFd);
    }
    rmSync(metaFile, { force: true });
    return { status: "restauree", detail: `base restaurée depuis ${name} (échec de la version ${version})` };
  } catch (e) {
    if (e instanceof Refus) {
      return { status: e instanceof Absent && e.message.startsWith("demande") ? "aucune" : "ignoree", detail: e.message };
    }
    return { status: "ignoree", detail: `restauration impossible : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` };
  }
}
