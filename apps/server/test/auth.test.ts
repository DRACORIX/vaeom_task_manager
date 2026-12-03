import { describe, expect, it } from "vitest";
import { ORIGIN, auth, cookieOf, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const login = (app: App, username: string, password: string, ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password }, remoteAddress: ip });

// OWASP A07:2025 Identification et authentification
describe("authentification", () => {
  it("cookie de session : __Host-, HttpOnly, Secure, SameSite=Strict", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const r = await login(app, "admin", "motdepasse-solide-1");
    const c = String(r.headers["set-cookie"]);
    expect(c).toMatch(/^__Host-vaeom_sid=/);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
    expect(c).toContain("SameSite=Strict");
    expect(c).toContain("Path=/");
    expect(c).not.toContain("Domain=");
  });

  it("refuse un nouveau mot de passe de moins de 12 caractères", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/auth/password", headers: auth(s), payload: { current: "motdepasse-solide-1", next: "court" } });
    expect(r.statusCode).toBe(400);
  });

  it("message identique pour compte inconnu et mauvais mot de passe", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const a = await login(app, "inconnu", "motdepasse-solide-1");
    const b = await login(app, "admin", "mauvais-mot-de-passe");
    expect(a.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
  });

  it("ralentissement par couple (compte, adresse) : l'attaquant ne bloque pas la victime connectée depuis ailleurs (S-05)", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    // 5 échecs libres depuis l'adresse de l'attaquant, puis refus (429) avant tout calcul, même avec le bon mot de passe.
    for (let i = 0; i < 5; i++) expect((await login(app, "admin", "mauvais-mot-de-passe", "10.66.0.1")).statusCode).toBe(401);
    const bloque = await login(app, "admin", "motdepasse-solide-1", "10.66.0.1");
    expect(bloque.statusCode).toBe(429);
    expect(Number(bloque.headers["retry-after"])).toBeGreaterThan(0);
    expect(bloque.json().error).toContain("réessayez dans");
    // La victime, depuis son adresse (aucun échec récent) : connectée.
    expect((await login(app, "admin", "motdepasse-solide-1", "10.2.0.1")).statusCode).toBe(200);
    // Plus de verrouillage global en base.
    expect((db.prepare("SELECT locked_until l FROM users WHERE username='admin'").get() as { l: string | null }).l).toBeNull();
  });

  it("identifiant inconnu : ralenti exactement comme un compte existant (aucun indice d'existence)", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const codes = async (user: string, ip: string) => {
      const out: number[] = [];
      for (let i = 0; i < 6; i++) out.push((await login(app, user, "mauvais-mot-de-passe", ip)).statusCode);
      return out;
    };
    expect(await codes("personne", "10.67.0.1")).toEqual(await codes("admin", "10.67.0.2"));
  });

  it("IPv6 : un même /48 est une seule source pour le ralentissement (S-27)", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    for (let i = 1; i <= 5; i++) await login(app, "admin", "mauvais-mot-de-passe", `2001:db8:1:${i.toString(16)}::1`);
    // Autre /64 du même /48 : déjà ralenti.
    expect((await login(app, "admin", "motdepasse-solide-1", "2001:db8:1:ff::1")).statusCode).toBe(429);
    // Autre /48 : libre.
    expect((await login(app, "admin", "motdepasse-solide-1", "2001:db8:2::1")).statusCode).toBe(200);
  });

  it("déverrouillage par la gestion : les ralentissements du compte sont levés", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await createUser(app, db, "bob", "motdepasse-solide-2");
    const id = (db.prepare("SELECT id FROM users WHERE username='bob'").get() as { id: number }).id;
    for (let i = 0; i < 5; i++) await login(app, "bob", "mauvais", "10.68.0.1");
    const list = await app.inject({ url: "/api/admin/users?q=bob", headers: auth(admin) });
    expect(list.json().items[0].locked).toBe(true);
    const r = await app.inject({ method: "POST", url: `/api/admin/users/${id}/deverrouiller`, headers: auth(admin) });
    expect(r.json().locked).toBe(false);
    expect((await login(app, "bob", "motdepasse-solide-2", "10.68.0.1")).statusCode).toBe(200);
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

  it("changement de mot de passe : toutes les sessions supprimées, une nouvelle émise (cookie et jeton CSRF neufs, S-23)", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const a1 = await createUser(app, db, "alice");
    const a2 = await login(app, "alice", "motdepasse-solide-2");
    const r = await app.inject({ method: "POST", url: "/api/auth/password", headers: auth(a1), payload: { current: "motdepasse-solide-2", next: "Nouveau-mot-de-passe-3" } });
    expect(r.statusCode).toBe(200);
    const fresh = { cookie: cookieOf(r), csrf: r.json().csrfToken as string };
    expect(fresh.cookie).not.toBe(a1.cookie);
    expect(fresh.csrf).not.toBe(a1.csrf);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: cookieOf(a2) } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: a1.cookie } })).statusCode).toBe(401);
    const me = await app.inject({ url: "/api/auth/me", headers: { cookie: fresh.cookie } });
    expect(me.json().csrfToken).toBe(fresh.csrf);
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(fresh) })).statusCode).toBe(204);
  });

  it("nouveau mot de passe courant ou tiré du compte : refusé côté serveur (S-15)", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const a = await createUser(app, db, "alice");
    db.prepare("UPDATE users SET first_name='Alice', last_name='Fontaine', email='alice.f@exemple.fr' WHERE username='alice'").run();
    for (const next of ["Motdepasse-12!", "Fontaine-Claire-9!", "Mon-alice-2026!"]) {
      const r = await app.inject({ method: "POST", url: "/api/auth/password", headers: auth(a), payload: { current: "motdepasse-solide-2", next } });
      expect(r.statusCode, next).toBe(400);
    }
  });

  it("déconnexion : cache et stockage du site effacés (Clear-Site-Data, S-58)", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(s) });
    expect(r.headers["clear-site-data"]).toBe('"cache", "storage"');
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
    expect(actions).toEqual(["auth.connexion", "auth.echec"]);
  });
});
