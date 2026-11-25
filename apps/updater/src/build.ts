import { type Run, run as defaultRun } from "./exec.js";

export type Builder = { install(dir: string): Promise<void>; build(dir: string): Promise<void> };

const LONG = 20 * 60_000;
const OUT = 16 << 20;
const ENV = { npm_config_update_notifier: "false" };
// Coupure réseau passagère pendant npm ci (ETIMEDOUT, ECONNRESET) : une seconde tentative après une pause.
// npm réessaie déjà chaque téléchargement (.npmrc : fetch-retries) ; ceci couvre une coupure plus longue.
const INSTALL_ATTEMPTS = 2;
const RETRY_DELAY_MS = 30_000;
const NPM_CI = ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--include=dev"];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Mêmes commandes que deploy/install.sh. --include=dev : outils de compilation requis même si NODE_ENV=production.
export function npmBuilder(run: Run = defaultRun, sleep: (ms: number) => Promise<void> = wait): Builder {
  return {
    async install(dir) {
      for (let attempt = 1; ; attempt++) {
        try {
          await run("npm", NPM_CI, { label: "npm ci", cwd: dir, timeoutMs: LONG, maxBytes: OUT, env: ENV });
          return;
        } catch (e) {
          // Délai de 20 min déjà épuisé : une seconde tentative doublerait l'attente pour rien.
          if (attempt >= INSTALL_ATTEMPTS || String((e as Error)?.message).includes("délai dépassé")) throw e;
          await sleep(RETRY_DELAY_MS);
        }
      }
    },
    async build(dir) {
      await run("npm", ["run", "build"], { label: "npm run build", cwd: dir, timeoutMs: LONG, maxBytes: OUT, env: ENV });
    },
  };
}
