import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deployInfo, readDeployVersion } from "../src/deploy-version.js";
import { auth, makeApp, setupAdmin } from "./helpers.js";

const win = process.platform === "win32";
const ROOT = join(import.meta.dirname, "..", "..", "..");

describe("version des fichiers d'installation (deploy/DEPLOY_VERSION)", () => {
  it("deploy/DEPLOY_VERSION existe et contient un entier positif seul", () => {
    const raw = readFileSync(join(ROOT, "deploy", "DEPLOY_VERSION"), "utf8");
    expect(raw).toMatch(/^[1-9]\d{0,5}\n$/);
  });

  it("lecture sûre : entier, sinon inconnu (absent, mal formé, trop gros, dossier)", () => {
    const d = mkdtempSync(join(tmpdir(), "dv-"));
    const f = (name: string, content: string) => {
      const p = join(d, name);
      writeFileSync(p, content);
      return p;
    };
    expect(readDeployVersion(f("ok", "3\n"))).toBe(3);
    expect(readDeployVersion(join(d, "absent"))).toBeNull();
    expect(readDeployVersion(f("texte", "trois"))).toBeNull();
    expect(readDeployVersion(f("negatif", "-1"))).toBeNull();
    expect(readDeployVersion(f("gros", "1".repeat(100)))).toBeNull();
    mkdirSync(join(d, "dossier"));
    expect(readDeployVersion(join(d, "dossier"))).toBeNull();
  });

  it.skipIf(win)("lien symbolique : jamais suivi", () => {
    const d = mkdtempSync(join(tmpdir(), "dv-"));
    writeFileSync(join(d, "vrai"), "2");
    symlinkSync(join(d, "vrai"), join(d, "lien"));
    expect(readDeployVersion(join(d, "lien"))).toBeNull();
  });

  it("comparaison : relance demandée si l'installé est plus ancien ou inconnu, jamais en développement", () => {
    const d = mkdtempSync(join(tmpdir(), "dv-"));
    const rel = join(d, "rel");
    const inst = join(d, "inst");
    writeFileSync(rel, "2\n");
    expect(deployInfo(rel, inst, "0.19.1")).toEqual({ release: 2, installed: null, rerunInstall: true });
    writeFileSync(inst, "1\n");
    expect(deployInfo(rel, inst, "0.19.1")).toEqual({ release: 2, installed: 1, rerunInstall: true });
    writeFileSync(inst, "2\n");
    expect(deployInfo(rel, inst, "0.19.1").rerunInstall).toBe(false);
    writeFileSync(inst, "3\n");
    expect(deployInfo(rel, inst, "0.19.1").rerunInstall).toBe(false);
    expect(deployInfo(join(d, "absent"), inst, "0.19.1")).toEqual({ release: null, installed: 3, rerunInstall: false });
  });

  it("premier passage depuis la 0.15.1 (dossier assemblé sans DEPLOY_VERSION) : relance demandée si l'installé est inconnu", () => {
    const d = mkdtempSync(join(tmpdir(), "dv-"));
    const rel = join(d, "absent-rel");
    const inst = join(d, "absent-inst");
    expect(deployInfo(rel, inst, "0.19.1")).toEqual({ release: null, installed: null, rerunInstall: true });
    expect(deployInfo(rel, inst, "0.20.0").rerunInstall).toBe(true);
    expect(deployInfo(rel, inst, "1.0.0").rerunInstall).toBe(true);
    // Versions antérieures et développement : rien.
    expect(deployInfo(rel, inst, "0.19.0").rerunInstall).toBe(false);
    expect(deployInfo(rel, inst, "0.15.1").rerunInstall).toBe(false);
    expect(deployInfo(rel, inst, "0.19.1-dev").rerunInstall).toBe(false);
    expect(deployInfo(rel, inst, "0.0.0-dev").rerunInstall).toBe(false);
    writeFileSync(inst, "1\n");
    expect(deployInfo(rel, inst, "0.19.1").rerunInstall).toBe(false);
  });

  it("API des mises à jour (admin) : info calculée par l'application, jamais reprise de l'updater", async () => {
    const status = { current: "0.19.1", latest: null, available: false, phase: "idle", message: "", checkedAt: null, autoUpdate: false, history: [] };
    const fake = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...status, deploy: { release: 99, installed: 99, rerunInstall: false } }));
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    try {
      const d = mkdtempSync(join(tmpdir(), "dv-"));
      writeFileSync(join(d, "DEPLOY_VERSION"), "2\n");
      writeFileSync(join(d, "deploy-version"), "1\n");
      const { app } = await makeApp({
        UPDATER_URL: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`,
        RELEASE_DEPLOY_VERSION_FILE: join(d, "DEPLOY_VERSION"),
        INSTALLED_DEPLOY_VERSION_FILE: join(d, "deploy-version"),
      });
      const s = await setupAdmin(app);
      const r = await app.inject({ url: "/api/admin/update", headers: auth(s) });
      expect(r.statusCode).toBe(200);
      expect(r.json().deploy).toEqual({ release: 2, installed: 1, rerunInstall: true });
      expect(r.json().current).toBe("0.19.1");
    } finally {
      fake.close();
    }
  });
});

describe("interface servie : fichier compilé disparu après une mise à jour", () => {
  it("/assets/* introuvable : 404 (jamais index.html) ; autre chemin : index.html", async () => {
    const web = mkdtempSync(join(tmpdir(), "web-"));
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<!doctype html><title>Vaeom</title>");
    writeFileSync(join(web, "assets", "index-abc.js"), "console.log(1)");
    const { app } = await makeApp({ WEB_DIR: web });
    const ok = await app.inject({ url: "/assets/index-abc.js" });
    expect(ok.statusCode).toBe(200);
    const gone = await app.inject({ url: "/assets/Agenda-ancien.js" });
    expect(gone.statusCode).toBe(404);
    expect(gone.body).not.toContain("<!doctype html>");
    expect(gone.headers["cache-control"]).toBe("no-store");
    const page = await app.inject({ url: "/agenda" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("<!doctype html>");
  });
});
