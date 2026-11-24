import { type Run, run as defaultRun } from "./exec.js";

export type Builder = { install(dir: string): Promise<void>; build(dir: string): Promise<void> };

const LONG = 20 * 60_000;
const OUT = 16 << 20;
const ENV = { npm_config_update_notifier: "false" };

// Mêmes commandes que deploy/install.sh. --include=dev : outils de compilation requis même si NODE_ENV=production.
export function npmBuilder(run: Run = defaultRun): Builder {
  return {
    async install(dir) {
      await run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--include=dev"], { label: "npm ci", cwd: dir, timeoutMs: LONG, maxBytes: OUT, env: ENV });
    },
    async build(dir) {
      await run("npm", ["run", "build"], { label: "npm run build", cwd: dir, timeoutMs: LONG, maxBytes: OUT, env: ENV });
    },
  };
}
