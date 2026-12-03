import { describe, expect, it } from "vitest";
import { setSetting } from "../src/settings.js";
import { ORIGIN, auth, makeApp, setupAdmin } from "./helpers.js";

describe("CSRF", () => {
  it("rejette une écriture sans jeton CSRF", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/tasks", headers: { cookie: s.cookie, origin: ORIGIN }, payload: { title: "x" } });
    expect(r.statusCode).toBe(403);
  });

  it("rejette une origine étrangère, même avec le jeton", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/tasks", headers: auth(s, { origin: "https://evil.example" }), payload: { title: "x" } });
    expect(r.statusCode).toBe(403);
  });

  it("rejette une requête cross-site sans en-tête Origin", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { "sec-fetch-site": "cross-site" }, payload: { username: "admin", password: "x" } });
    expect(r.statusCode).toBe(403);
  });
});

// OWASP A05:2025 Injection
describe("injection et validation", () => {
  it("charges SQL stockées littéralement, sans effet", async () => {
    const { app, db } = await makeApp();
    const s = await setupAdmin(app);
    const payload = "x'); DROP TABLE users; --";
    const r = await app.inject({ method: "POST", url: "/api/tasks", headers: auth(s), payload: { title: payload } });
    expect(r.statusCode).toBe(201);
    expect(r.json().title).toBe(payload);
    expect(db.prepare("SELECT count(*) n FROM users").get()).toEqual({ n: 1 });
  });

  it("identifiant non numérique ou SQL dans l'URL : 404", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    for (const id of ["1%20OR%201=1", "abc", "-1", "0"]) {
      expect((await app.inject({ method: "DELETE", url: `/api/tasks/${id}`, headers: auth(s) })).statusCode).toBe(404);
    }
  });

  it("inscription : e-mail invalide ou balises dans l'e-mail : 400", async () => {
    const { app, db } = await makeApp();
    setSetting(db, "inscription_ouverte", "1");
    for (const email of ["<script>@x", "pas-un-email", "a@b".repeat(100)]) {
      const r = await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN }, payload: { firstName: "A", lastName: "B", email, password: "Solide-Motdepasse-1" } });
      expect(r.statusCode).toBe(400);
    }
  });

  it("corps trop volumineux : 413", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/tasks", headers: auth(s), payload: { title: "x", description: "a".repeat(70_000) } });
    expect(r.statusCode).toBe(413);
  });
});
