import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfig, webDirBeside } from "../src/config.js";
import { makeApp, setupAdmin } from "./helpers.js";

describe("version affichée", () => {
  it("production : APP_VERSION fait foi", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "GET", url: "/api/version", headers: { cookie: s.cookie } });
    expect(r.json()).toEqual({ version: "1.0.0" });
  });

  it("développement : package.json relu à chaque appel, sans redémarrage", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "vaeom-")), "package.json");
    writeFileSync(file, JSON.stringify({ version: "0.6.0" }));
    const { app } = await makeApp({ DEV_VERSION_FILE: file });
    const s = await setupAdmin(app);
    const get = async () => (await app.inject({ method: "GET", url: "/api/version", headers: { cookie: s.cookie } })).json();
    expect(await get()).toEqual({ version: "0.6.0-dev" });
    writeFileSync(file, JSON.stringify({ version: "0.7.0" }));
    expect(await get()).toEqual({ version: "0.7.0-dev" });
    writeFileSync(file, "illisible");
    expect(await get()).toEqual({ version: "1.0.0" });
  });

  it("/healthz : version donnée au seul porteur du jeton de l'updater", async () => {
    const { app } = await makeApp();
    expect((await app.inject({ url: "/healthz" })).json()).toEqual({ status: "ok" });
    expect((await app.inject({ url: "/healthz", headers: { authorization: "Bearer faux" } })).json()).toEqual({ status: "ok" });
    const r = await app.inject({ url: "/healthz", headers: { authorization: `Bearer ${"u".repeat(40)}` } });
    expect(r.json()).toEqual({ status: "ok", version: "1.0.0" });
  });

  it("défauts de l'installation native : boucle locale, version de développement hors compilation", () => {
    const c = loadConfig({ PUBLIC_ORIGIN: "https://vaeom.test", UPDATER_TOKEN: "u".repeat(40) });
    expect(c).toMatchObject({ HOST: "127.0.0.1", UPDATER_URL: "http://127.0.0.1:8081", TRUST_PROXY: "loopback", APP_VERSION: "0.0.0-dev" });
    expect(c.WEB_DIR.replace(/\\/g, "/")).toMatch(/\/web$/);
  });

  it("interface par défaut : web/ du dossier de version RÉEL, pas du lien basculé (/opt/vaeom/current)", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "vaeom-web-")));
    const v1 = join(root, "1.0.0-aaaaaaa");
    const v2 = join(root, "1.1.0-bbbbbbb");
    for (const d of [v1, v2]) {
      mkdirSync(join(d, "web"), { recursive: true });
      writeFileSync(join(d, "server.mjs"), "");
    }
    const link = join(root, "courante");
    // Jonction sous Windows (sans droit particulier), lien symbolique ailleurs.
    symlinkSync(v1, link, process.platform === "win32" ? "junction" : "dir");
    const web = webDirBeside(pathToFileURL(join(link, "server.mjs")).href);
    expect(web).toBe(join(v1, "web"));
    // Bascule du lien : le chemin déjà résolu reste celui de la version en cours d'exécution.
    rmSync(link);
    symlinkSync(v2, link, process.platform === "win32" ? "junction" : "dir");
    expect(web).toBe(join(v1, "web"));
    expect(webDirBeside(pathToFileURL(join(link, "server.mjs")).href)).toBe(join(v2, "web"));
  });
});
