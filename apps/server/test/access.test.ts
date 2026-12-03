import { describe, expect, it } from "vitest";
import { ORIGIN, auth, createUser, makeApp, setupAdmin } from "./helpers.js";

const PUBLIC = ["GET /healthz", "POST /api/auth/login", "POST /api/auth/login/code", "GET /api/auth/registration", "POST /api/auth/register"];

// OWASP A01:2025 Contrôle d'accès défaillant
describe("contrôle d'accès", () => {
  it("inventaire : seules les routes listées sont publiques", async () => {
    const { app } = await makeApp();
    const pub = app.routesList.filter((r) => r.public && r.method !== "HEAD").map((r) => `${r.method} ${r.url}`);
    expect(pub.sort()).toEqual([...PUBLIC].sort());
  });

  it("toute route /api non publique répond 401 sans session", async () => {
    const { app } = await makeApp();
    const prives = app.routesList.filter((r) => !r.public && r.url.startsWith("/api/") && r.method !== "HEAD");
    expect(prives.length).toBeGreaterThan(5);
    for (const r of prives) {
      const res = await app.inject({ method: r.method as "GET", url: r.url.replace(":id", "1"), headers: { origin: ORIGIN }, payload: r.method === "GET" ? undefined : {} });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
    }
  });

  it("routes admin : 403 pour un utilisateur standard", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const u = await createUser(app, db, "alice");
    const admin = app.routesList.filter((r) => r.role === "admin" && r.method !== "HEAD");
    expect(admin.length).toBeGreaterThan(2);
    for (const r of admin) {
      const res = await app.inject({ method: r.method as "GET", url: r.url, headers: auth(u), payload: r.method === "GET" ? undefined : {} });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
    }
  });

  it("IDOR : un utilisateur ne voit ni ne modifie la tâche d'un autre", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const a = await createUser(app, db, "alice");
    const b = await createUser(app, db, "bob");
    const t = (await app.inject({ method: "POST", url: "/api/tasks", headers: auth(a), payload: { title: "privé" } })).json();
    expect((await app.inject({ url: "/api/tasks", headers: auth(b) })).json()).toEqual([]);
    expect((await app.inject({ method: "PATCH", url: `/api/tasks/${t.id}`, headers: auth(b), payload: { title: "x" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/tasks/${t.id}`, headers: auth(b) })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/tasks", headers: auth(a) })).json()[0].title).toBe("privé");
  });

  it("refuse l'assignation de masse (champ role dans le corps)", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "x1x", password: "motdepasse-solide-1", role: "admin" } });
    expect(r.statusCode).toBe(400);
  });

  it("chemins encodés ou déguisés : jamais de contournement (/%61pi/...)", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    for (const url of ["/%61pi/admin/audit", "/%61%70%69/tasks", "/api/admin/%61udit", "/api//admin/audit", "/API/admin/audit"]) {
      const r = await app.inject({ url });
      expect([401, 404], url).toContain(r.statusCode);
      expect(r.body, url).not.toContain("auth.connexion");
    }
    const post = await app.inject({ method: "POST", url: "/%61pi/admin/update/apply", headers: { origin: ORIGIN }, payload: {} });
    expect(post.statusCode).toBe(401);
  });

  it("toute route hors /api est publique en lecture seule (santé, fichiers statiques)", async () => {
    const { app } = await makeApp();
    const hors = app.routesList.filter((r) => !r.url.startsWith("/api/"));
    for (const r of hors) expect(["GET", "HEAD"], `${r.method} ${r.url}`).toContain(r.method);
  });
});
