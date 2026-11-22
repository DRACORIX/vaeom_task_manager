import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
});
