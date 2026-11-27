import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Incident v0.19.2 (docs/exploitation/INCIDENTS.md) : sur Ubuntu récent (noyau 7.0, systemd 259, GNU tar 1.35),
// RestrictSUIDSGID=yes dans vaeom-maj.service refusait openat2 (ENOSYS) et tar ne savait pas s'en passer :
// aucune mise à jour par le bouton ne pouvait aboutir, alors que tous les tests passaient.
// Tant que l'updater extrait les versions avec tar (apps/updater/src/git.ts) et compile avec npm, esbuild et Vite,
// ces options ne doivent pas revenir sans une recette sur un vrai serveur (docs/MISE-A-JOUR.md, « Publier une version »).

const ROOT = join(import.meta.dirname, "..", "..", "..");
const unit = readFileSync(join(ROOT, "deploy", "systemd", "vaeom-maj.service"), "utf8").replace(/\r\n/g, "\n");
const active = unit.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const usesTar = /run\("tar"/.test(readFileSync(join(ROOT, "apps", "updater", "src", "git.ts"), "utf8"));

describe("vaeom-maj.service : bac à sable compatible avec l'extraction et la compilation", () => {
  it("pas de RestrictSUIDSGID tant que l'extraction passe par tar", () => {
    expect(usesTar).toBe(true); // si l'extraction change, revoir ce test (et l'exception de docs/securite/EXCEPTIONS.md)
    expect(active.filter((l) => /^RestrictSUIDSGID\s*=\s*(yes|true|1|on)\b/i.test(l))).toEqual([]);
  });
  it("ni filtre d'appels système ni MemoryDenyWriteExecute (tar, git, npm, esbuild, V8)", () => {
    expect(active.filter((l) => /^(SystemCallFilter|MemoryDenyWriteExecute)\s*=/i.test(l))).toEqual([]);
  });
});
