import { readFileSync } from "node:fs";

function env(name: string, def?: string): string {
  const file = process.env[`${name}_FILE`];
  const v = file ? readFileSync(file, "utf8").trim() : (process.env[name] ?? def);
  if (v === undefined || v === "") throw new Error(`Variable manquante : ${name}`);
  return v;
}

export function loadConfig() {
  const token = env("UPDATER_TOKEN");
  if (token.length < 32) throw new Error("UPDATER_TOKEN : 32 caractères minimum");
  const image = env("VAEOM_IMAGE", "ghcr.io/dracorix/task_manager");
  const [host, ...path] = image.split("/");
  if (!/^[a-z0-9.:-]+$/.test(host ?? "") || !path.length || !path.every((p) => /^[a-z0-9._-]+$/.test(p))) throw new Error("VAEOM_IMAGE invalide");
  return {
    port: Number(env("UPDATER_PORT", "8081")),
    token,
    image,
    registryUser: process.env.REGISTRY_USER ?? "",
    registryToken: process.env.REGISTRY_TOKEN_FILE ? readFileSync(process.env.REGISTRY_TOKEN_FILE, "utf8").trim() : (process.env.REGISTRY_TOKEN ?? ""),
    autoUpdate: env("AUTO_UPDATE", "true") === "true",
    checkIntervalHours: Number(env("CHECK_INTERVAL_HOURS", "6")),
    verifySignature: env("VERIFY_SIGNATURE", "true") === "true",
    signerIdentity: env("COSIGN_IDENTITY_REGEXP", "^https://github\\.com/DRACORIX/task_manager/\\.github/workflows/release\\.yml@refs/tags/v"),
    appLabel: env("APP_LABEL", "vaeom.role=app"),
    healthTimeoutSec: Number(env("HEALTH_TIMEOUT_SEC", "120")),
    dataDir: env("DATA_DIR", "/data"),
    stateFile: env("STATE_FILE", "/state/updater.json"),
  };
}
export type Config = ReturnType<typeof loadConfig>;
