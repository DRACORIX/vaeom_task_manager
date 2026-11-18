import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config.js";

// Signature sans clé Sigstore : seule l'image produite par release.yml pour le tag exact vX.Y.Z est acceptée
// (empêche de republier une ancienne image signée sous un numéro de version plus élevé).
export function cosignVerifier(cfg: Config) {
  return (ref: string, version: string) =>
    new Promise<void>((resolve, reject) => {
      const dir = mkdtempSync(join(tmpdir(), "cosign-"));
      if (cfg.registryToken) {
        const host = cfg.image.split("/")[0]!;
        const auth = Buffer.from(`${cfg.registryUser || "token"}:${cfg.registryToken}`).toString("base64");
        writeFileSync(join(dir, "config.json"), JSON.stringify({ auths: { [host]: { auth } } }), { mode: 0o600 });
      }
      execFile(
        "cosign",
        ["verify", "--certificate-identity-regexp", `${cfg.signerIdentity}${version.replace(/\./g, "\\.")}$`, "--certificate-oidc-issuer", "https://token.actions.githubusercontent.com", ref],
        { env: { ...process.env, DOCKER_CONFIG: dir, HOME: dir }, timeout: 120_000 },
        (err, _out, stderr) => {
          rmSync(dir, { recursive: true, force: true });
          if (err) reject(new Error(`signature invalide : ${stderr.trim().split("\n").pop() ?? err.message}`));
          else resolve();
        },
      );
    });
}
