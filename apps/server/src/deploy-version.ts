import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import type { DeployInfo } from "@vaeom/shared";

// Version des fichiers d'installation (deploy/DEPLOY_VERSION, entier incrémenté à chaque changement de deploy/) :
// - dans le dossier de la version en service (copiée par l'updater et par install.sh) ;
// - dans /etc/vaeom/deploy-version, écrit par install.sh seulement.
// Le bouton « Mettre à jour » ne redéploie pas deploy/ (unités systemd, polkit, Caddyfile, install.sh lui-même) :
// si la version en service attend des fichiers plus récents que ceux installés, il faut relancer install.sh.

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const MAX = 32;

/** Entier lu sans suivre de lien, fichier ordinaire et petit ; absent, illisible ou mal formé = null (inconnu). */
export function readDeployVersion(file: string): number | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX) return null;
    const buf = Buffer.alloc(MAX + 1);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const m = /^\s*(\d{1,6})\s*$/.exec(buf.subarray(0, n).toString("utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Première version qui porte deploy/DEPLOY_VERSION (valeur 1). */
const FIRST = [0, 19, 1] as const;

/** Version publiée X.Y.Z (sans suffixe « -dev ») au moins égale à la 0.19.1. */
function releasedSinceDeployVersion(appVersion: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(appVersion);
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== FIRST[i]) return v[i]! > FIRST[i]!;
  return true;
}

/**
 * Comparaison : relance d'install.sh demandée si la version en service attend des fichiers d'installation plus récents
 * que ceux installés, ou si ceux installés sont inconnus (installation antérieure à ce mécanisme).
 * Fichier du dossier de version absent : version assemblée par un updater antérieur à la 0.19.1, qui ne le copiait pas
 * (premier passage depuis la 0.15.1) ; une version publiée >= 0.19.1 attend alors au moins la valeur 1. En
 * développement (version « -dev », aucun fichier) : rien n'est demandé.
 */
export function deployInfo(releaseFile: string, installedFile: string, appVersion: string): DeployInfo {
  const release = readDeployVersion(releaseFile);
  const installed = readDeployVersion(installedFile);
  const wanted = release ?? (releasedSinceDeployVersion(appVersion) ? 1 : null);
  return { release, installed, rerunInstall: wanted !== null && (installed === null || installed < wanted) };
}
