import { describe, expect, it } from "vitest";
import { ORIGIN, SETUP, auth, cookieOf, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const login = (app: App, username: string, password: string, ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password }, remoteAddress: ip });

// OWASP A07:2025 Identification et authentification
describe("authentification", () => {
  it("installation : jeton obligatoire, une seule fois", async () => {
    const { app } = await makeApp();
    const bad = await app.inject({ method: "POST", url: "/api/auth/setup", headers: { origin: ORIGIN }, payload: { setupToken: "x".repeat(40), username: "admin", password: "motdepasse-solide-1" } });
    expect(bad.statusCode).toBe(403);
    await setupAdmin(app);
    const again = await app.inject({ method: "POST", url: "/api/auth/setup", headers: { origin: ORIGIN }, payload: { setupToken: SETUP, username: "admin2", password: "motdepasse-solide-1" } });
    expect(again.statusCode).toBe(409);
  });

  it("refuse un mot de passe de moins de 12 caractères", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/setup", headers: { origin: ORIGIN }, payload: { setupToken: SETUP, username: "admin", password: "court" } });
    expect(r.statusCode).toBe(400);
  });

  it("cookie de session : __Host-, HttpOnly, Secure, SameSite=Strict", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/setup", headers: { origin: ORIGIN }, payload: { setupToken: SETUP, username: "admin", password: "motdepasse-solide-1" } });
    const c = String(r.headers["set-cookie"]);
    expect(c).toMatch(/^__Host-vaeom_sid=/);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
    expect(c).toContain("SameSite=Strict");
    expect(c).toContain("Path=/");
    expect(c).not.toContain("Domain=");
  });

  it("message identique pour compte inconnu et mauvais mot de passe", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const a = await login(app, "inconnu", "motdepasse-solide-1");
    const b = await login(app, "admin", "mauvais-mot-de-passe");
    expect(a.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
  });

  it("verrouille le compte après 10 échecs, même depuis des IP différentes", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    for (let i = 0; i < 10; i++) await login(app, "admin", "mauvais-mot-de-passe", `10.1.0.${i}`);
    expect((await login(app, "admin", "motdepasse-solide-1", "10.2.0.1")).statusCode).toBe(401);
  });

  it("limite le débit des tentatives par IP (429)", async () => {
    const { app } = await makeApp();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await login(app, "x1x", "y", "10.9.9.9")).statusCode;
    expect(last).toBe(429);
  });

  it("rotation de session à la connexion, révocation à la déconnexion", async () => {
    const { app } = await makeApp();
    const s1 = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, cookie: s1.cookie }, payload: { username: "admin", password: "motdepasse-solide-1" } });
    const c2 = cookieOf(r);
    expect(c2).not.toBe(s1.cookie);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: s1.cookie } })).statusCode).toBe(401);
    const s2 = { cookie: c2, csrf: r.json().csrfToken };
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(s2) })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: c2 } })).statusCode).toBe(401);
  });

  it("changement de mot de passe : révoque les autres sessions", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const a1 = await createUser(app, db, "alice");
    const a2 = await login(app, "alice", "motdepasse-solide-2");
    const r = await app.inject({ method: "POST", url: "/api/auth/password", headers: auth(a1), payload: { current: "motdepasse-solide-2", next: "nouveau-mot-de-passe-3" } });
    expect(r.statusCode).toBe(204);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: cookieOf(a2) } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: a1.cookie } })).statusCode).toBe(200);
  });

  it("le hash stocké est argon2id, jamais le mot de passe", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const h = (db.prepare("SELECT password_hash h FROM users").get() as { h: string }).h;
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(h).not.toContain("motdepasse");
  });

  it("journalise connexions et échecs (A09:2025)", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    await login(app, "admin", "mauvais-mot-de-passe");
    const actions = (db.prepare("SELECT action FROM audit ORDER BY id").all() as { action: string }[]).map((r) => r.action);
    expect(actions).toEqual(["setup.admin_cree", "auth.echec"]);
  });
});
