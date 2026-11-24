import { execFile } from "node:child_process";

export type RunOptions = { label?: string; cwd?: string; timeoutMs?: number; maxBytes?: number; env?: Record<string, string> };
export type Run = (cmd: string, args: string[], opts?: RunOptions) => Promise<string>;

// Seules ces variables passent aux commandes : ni jeton ni configuration de l'updater.
const PASS = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "npm_config_cache"];

export const tail = (s: string) => s.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ").slice(-300);

// execFile sans shell : arguments en tableau, délai, sortie bornée (dépassement = processus tué).
export const run: Run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const env: Record<string, string> = {};
    for (const k of PASS) {
      const v = process.env[k];
      if (v) env[k] = v;
    }
    execFile(
      cmd,
      args,
      { cwd: opts.cwd, env: { ...env, ...opts.env }, timeout: opts.timeoutMs ?? 120_000, maxBuffer: opts.maxBytes ?? 1 << 20, encoding: "utf8", windowsHide: true },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
        const why =
          e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "sortie trop volumineuse"
          : e.code === "ENOENT" ? "commande introuvable"
          : e.killed ? "délai dépassé"
          : `code ${String(e.code ?? e.signal)}`;
        const detail = tail(stderr || stdout);
        reject(new Error(`${opts.label ?? cmd} : ${why}${detail ? ` (${detail})` : ""}`));
      },
    );
  });
