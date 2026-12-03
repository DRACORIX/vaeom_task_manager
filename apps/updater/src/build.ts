import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { type Run, run as defaultRun, tail } from "./exec.js";

/**
 * Compilation isolée (S-04) : l'updater ne lance plus npm lui-même. Il démarre deux unités systemd « oneshot »
 * (deploy/systemd), exécutées sous le compte vaeom-compil, qui n'a aucun droit sur les versions en service :
 *  - DEPS_UNIT : extrait l'archive du tag (COMPILE_DIR/source/source.tar) dans travail/arbre puis « npm ci
 *    --ignore-scripts » (réseau sortant nécessaire, aucun code de dépendance exécuté) ;
 *  - BUILD_UNIT : « npm run build », SANS réseau (PrivateNetwork), seule étape qui exécute du code des dépendances.
 * systemd arrête tous les processus de l'unité à sa fin : rien ne reste en vie. Démarrage autorisé par polkit.
 */
export const DEPS_UNIT = "vaeom-dependances.service";
export const BUILD_UNIT = "vaeom-compilation.service";

export type Builder = { install(): Promise<void>; build(): Promise<void> };

const LONG = 21 * 60_000; // l'unité s'arrête d'elle-même à 20 min (TimeoutStartSec)
// Coupure réseau passagère pendant npm ci (ETIMEDOUT, ECONNRESET) : une seconde tentative après une pause.
// npm réessaie déjà chaque téléchargement (.npmrc : fetch-retries) ; ceci couvre une coupure plus longue.
const INSTALL_ATTEMPTS = 2;
const RETRY_DELAY_MS = 30_000;
const LOG_MAX = 64 * 1024;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fin du journal d'une unité (COMPILE_DIR/journal/<nom>.log, écrit par systemd), sans suivre de lien. */
export function logTail(file: string): string {
  try {
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) return "";
      const len = Math.min(st.size, LOG_MAX);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, Math.max(0, st.size - len));
      return tail(buf.toString("utf8"));
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
}

export function unitBuilder(compileDir: string, run: Run = defaultRun, sleep: (ms: number) => Promise<void> = wait): Builder {
  const start = async (unit: string, log: string, label: string) => {
    try {
      await run("systemctl", ["--no-ask-password", "start", unit], { label, timeoutMs: LONG });
    } catch (e) {
      // systemctl ne dit que « see systemctl status » : la vraie cause est dans le journal de l'unité.
      const detail = logTail(join(compileDir, "journal", log));
      const m = e instanceof Error ? e.message : String(e);
      throw new Error(detail ? `${label} : ${detail}` : m, { cause: e });
    }
  };
  return {
    async install() {
      for (let attempt = 1; ; attempt++) {
        try {
          await start(DEPS_UNIT, "dependances.log", "npm ci");
          return;
        } catch (e) {
          // Délai de 20 min déjà épuisé : une seconde tentative doublerait l'attente pour rien.
          if (attempt >= INSTALL_ATTEMPTS || /délai dépassé|timeout/i.test(String((e as Error)?.message))) throw e;
          await sleep(RETRY_DELAY_MS);
        }
      }
    },
    async build() {
      await start(BUILD_UNIT, "compilation.log", "npm run build");
    },
  };
}
