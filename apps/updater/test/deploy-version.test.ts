import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// deploy/ n'est PAS redéployé par le bouton « Mettre à jour » (unités systemd, polkit, Caddyfile, install.sh,
// composant de certificat) : seul install.sh le pose. Toute modification de deploy/ doit donc incrémenter
// deploy/DEPLOY_VERSION, pour que l'application demande de relancer install.sh (docs/MISE-A-JOUR.md).
// Ce test le vérifie : chaque valeur de DEPLOY_VERSION a son empreinte du contenu de deploy/ dans
// deploy-empreintes.json. Une empreinte publiée ne change jamais : on AJOUTE une entrée avec la nouvelle valeur.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const DEPLOY = join(ROOT, "deploy");

/** Empreinte de deploy/ (hors DEPLOY_VERSION) : chemins triés et contenus, fins de ligne normalisées. */
function deployFingerprint(dir = DEPLOY): string {
  const h = createHash("sha256");
  const files = readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replace(/\\/g, "/"))
    // install.sh.sig : signature détachée d'install.sh (publication, S-01), jamais posée sur un serveur.
    .filter((p) => p !== "DEPLOY_VERSION" && p !== "install.sh.sig")
    .sort();
  for (const p of files) h.update(`${p}\0${readFileSync(join(dir, p), "utf8").replace(/\r\n/g, "\n")}\0`);
  return h.digest("hex");
}

describe("deploy/DEPLOY_VERSION", () => {
  const version = readFileSync(join(DEPLOY, "DEPLOY_VERSION"), "utf8");
  const prints = JSON.parse(readFileSync(join(import.meta.dirname, "deploy-empreintes.json"), "utf8")) as Record<string, string>;

  it("un entier positif seul (lu par install.sh, l'updater et l'application)", () => {
    expect(version).toMatch(/^[1-9]\d{0,5}\n$/);
  });

  it("deploy/ modifié => DEPLOY_VERSION incrémenté (empreinte enregistrée pour la valeur actuelle)", () => {
    const n = Number(version.trim());
    const fp = deployFingerprint();
    const known = Object.entries(prints).find(([, v]) => v === fp)?.[0];
    expect(
      prints[String(n)],
      `deploy/ a changé : incrémenter deploy/DEPLOY_VERSION (${n + 1}) et ajouter "${n + 1}": "${fp}" à apps/updater/test/deploy-empreintes.json`,
    ).toBe(fp);
    expect(known).toBe(String(n));
  });

  it("install.sh connaît la version de ses fichiers (SCRIPT_DEPLOY_VERSION = DEPLOY_VERSION) : un ancien script refuse", () => {
    const sh = readFileSync(join(import.meta.dirname, "../../../deploy/install.sh"), "utf8");
    expect(sh.match(/^SCRIPT_DEPLOY_VERSION=(\d+)$/m)?.[1]).toBe(version.trim());
    expect(sh).toContain("(( 10#$dv > SCRIPT_DEPLOY_VERSION ))");
    expect(sh).toMatch(/^SCRIPT_PATH=.*\n(?:.*\n)?cd \/$/m); // chemin pris avant « cd / »
  });

  it("Caddyfile : agrafage OCSP désactivé (sinon « caddy validate » sans réseau reste bloqué sur un certificat de l'AD)", () => {
    const caddy = readFileSync(join(import.meta.dirname, "../../../deploy/Caddyfile"), "utf8");
    expect(caddy).toMatch(/^\tocsp_stapling off$/m);
  });

  it("valeurs croissantes, empreintes toutes différentes, la plus haute = la valeur actuelle", () => {
    const keys = Object.keys(prints).map(Number);
    expect(keys.every((k) => Number.isInteger(k) && k > 0)).toBe(true);
    expect(Math.max(...keys)).toBe(Number(version.trim()));
    expect(new Set(Object.values(prints)).size).toBe(keys.length);
  });
});
