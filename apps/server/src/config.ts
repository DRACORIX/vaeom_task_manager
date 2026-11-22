import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["production", "development", "test"]).default("production"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATA_DIR: z.string().default("/data").transform((p) => resolve(p)),
  WEB_DIR: z.string().default("/app/web").transform((p) => resolve(p)),
  PUBLIC_ORIGIN: z.url().transform((u) => new URL(u).origin),
  UPDATER_URL: z.url().default("http://updater:8081"),
  UPDATER_TOKEN: z.string().min(32),
  TRUST_PROXY: z.string().default("loopback,uniquelocal"),
  APP_VERSION: z.string().default("0.0.0-dev"),
  // Développement seulement : package.json relu à chaque appel de /api/version (suffixe « -dev »).
  DEV_VERSION_FILE: z.string().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
});
export type Config = z.infer<typeof Env>;

const SECRET_KEYS = ["UPDATER_TOKEN"] as const;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const merged: Record<string, string | undefined> = { ...env };
  for (const k of SECRET_KEYS) {
    const file = env[`${k}_FILE`];
    if (file) merged[k] = readFileSync(file, "utf8").trim();
  }
  const r = Env.safeParse(merged);
  if (!r.success) {
    const champs = r.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Configuration invalide : ${champs}`);
  }
  return r.data;
}
