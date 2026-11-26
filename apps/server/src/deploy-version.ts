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

/**
 * Comparaison : relance d'install.sh demandée si la version en service connaît sa version de déploiement et que celle
 * installée est plus ancienne ou inconnue (installation antérieure à ce mécanisme). En développement (aucun fichier
 * dans le dossier de version) : rien n'est demandé.
 */
export function deployInfo(releaseFile: string, installedFile: string): DeployInfo {
  const release = readDeployVersion(releaseFile);
  const installed = readDeployVersion(installedFile);
  return { release, installed, rerunInstall: release !== null && (installed === null || installed < release) };
}
