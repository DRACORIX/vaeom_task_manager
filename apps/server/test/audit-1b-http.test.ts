import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONNECTION_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "../src/app.js";
import { auth, makeApp, ORIGIN, setupAdmin } from "./helpers.js";

// Audit de sécurité du 2026-12-03, lot 1b : en-têtes de cache, délais réseau, messages d'erreur de Fastify.
describe("S-16 : index.html jamais gardé en cache, fichiers compilés gardés un an", () => {
  it("GET /, route de l'application, /index.html : no-store ; assets : cache long ; autre fichier : revalidé", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-web-"));
    try {
      writeFileSync(join(dir, "index.html"), "<!doctype html><title>Vaeom</title>");
      writeFileSync(join(dir, "favicon.svg"), "<svg/>");
      mkdirSync(join(dir, "assets"));
      writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log(1)");
      const { app } = await makeApp({ WEB_DIR: dir });
      for (const url of ["/", "/agenda", "/equipes/3", "/index.html"]) {
        const r = await app.inject({ url });
        expect(r.statusCode, url).toBe(200);
        expect(r.headers["cache-control"], url).toBe("no-store");
      }
      const js = await app.inject({ url: "/assets/index-abc123.js" });
      expect(js.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect((await app.inject({ url: "/favicon.svg" })).headers["cache-control"]).toBe("no-cache");
      const gone = await app.inject({ url: "/assets/ancien-zzz.js" });
      expect(gone.statusCode).toBe(404);
      expect(gone.headers["cache-control"]).toBe("no-store");
      await app.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("S-35 : délais de réception des requêtes", () => {
  it("requestTimeout 30 s, connexion muette coupée après 2 min (au-delà du battement du flux temps réel)", async () => {
    const { app } = await makeApp();
    expect((app.initialConfig as { requestTimeout?: number }).requestTimeout).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(app.initialConfig.connectionTimeout).toBe(CONNECTION_TIMEOUT_MS);
    expect(CONNECTION_TIMEOUT_MS).toBeGreaterThan(72_000); // garde des connexions (keepAliveTimeout) et battement SSE (25 s)
  });
});

describe("S-57 : erreurs 4xx de Fastify sans message d'origine", () => {
  it("JSON illisible, type de contenu refusé, corps trop gros : message générique en français", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const bad = await app.inject({ method: "POST", url: "/api/tasks", headers: { ...auth(s), "content-type": "application/json" }, payload: "{pas du json" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: "Requête invalide" });
    const type = await app.inject({ method: "POST", url: "/api/tasks", headers: { ...auth(s), "content-type": "text/x-inconnu" }, payload: "x" });
    expect(type.statusCode).toBe(415);
    expect(type.json()).toEqual({ error: "Type de contenu non pris en charge" });
    const big = await app.inject({ method: "POST", url: "/api/tasks", headers: { ...auth(s), "content-type": "application/json" }, payload: JSON.stringify({ title: "x".repeat(70_000) }) });
    expect(big.statusCode).toBe(413);
    expect(big.json()).toEqual({ error: "Requête trop volumineuse" });
    // Un refus de l'application garde son message.
    const own = await app.inject({ method: "POST", url: "/api/tasks", headers: { origin: ORIGIN }, payload: {} });
    expect(own.json()).toEqual({ error: "Authentification requise" });
  });
});
