import { isStrongPassword, passwordChecks } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { generatePassword } from "../src/bootstrap.js";
import { verifyPassword } from "../src/passwords.js";
import { ORIGIN, auth, cookieOf, createUser, makeApp, setupAdmin } from "./helpers.js";

const STRONG = "Solide-Motdepasse-1";
const register = (app: Awaited<ReturnType<typeof makeApp>>["app"], payload: Record<string, unknown>, ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN }, remoteAddress: ip, payload });

describe("politique de mot de passe", () => {
  it("exige 12 caractères, minuscule, majuscule, chiffre, symbole", () => {
    expect(isStrongPassword(STRONG)).toBe(true);
    expect(isStrongPassword("Ébène-Forêt-2026")).toBe(true);
    for (const weak of ["Court-1a", "sans-majuscule-1", "SANS-MINUSCULE-1", "Sans-Chiffre-Ici", "SansSymbole12345", ""]) expect(isStrongPassword(weak), weak).toBe(false);
    expect(passwordChecks("abc").filter((c) => c.ok).map((c) => c.id)).toEqual(["minuscule"]);
  });

  it("les mots de passe générés respectent toujours la politique", () => {
    for (let i = 0; i < 500; i++) expect(isStrongPassword(generatePassword())).toBe(true);
  });
});

describe("inscription libre", () => {
  it("crée le compte prenom.nom, ouvre la session, journalise", async () => {
    const { app, db } = await makeApp();
    const r = await register(app, { firstName: "Hélène", lastName: "Le Gall", email: "Helene@Exemple.fr", password: STRONG });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ username: "helene.le-gall", displayName: "Hélène Le Gall", role: "user" });
    const me = await app.inject({ url: "/api/auth/me", headers: { cookie: cookieOf(r) } });
    expect(me.json().displayName).toBe("Hélène Le Gall");
    const row = db.prepare("SELECT email, password_hash h FROM users WHERE username='helene.le-gall'").get() as { email: string; h: string };
    expect(row.email).toBe("helene@exemple.fr");
    expect(await verifyPassword(STRONG, row.h)).toBe(true);
    expect((db.prepare("SELECT action FROM audit ORDER BY id DESC").get() as { action: string }).action).toBe("compte.inscription");
  });

  it("la session et le jeton CSRF rendus par l'inscription servent immédiatement (questionnaire « Compte créé »)", async () => {
    const { app } = await makeApp();
    const r = await register(app, { firstName: "Zoé", lastName: "Petit", password: STRONG });
    const s = { cookie: cookieOf(r), csrf: r.json().csrfToken as string };
    // Requêtes envoyées par le navigateur juste après la réponse : aucune attente nécessaire côté serveur.
    expect((await app.inject({ url: "/api/auth/preferences", headers: { cookie: s.cookie } })).json().onboarded).toBe(false);
    const p1 = await app.inject({ method: "PATCH", url: "/api/auth/preferences", headers: auth(s, { "sec-fetch-site": "same-origin" }), payload: { workdaysOnly: true, onboarded: true } });
    expect(p1.statusCode).toBe(200);
    expect(p1.json()).toMatchObject({ workdaysOnly: true, onboarded: true });
    // Double clic : le second envoi est idempotent.
    expect((await app.inject({ method: "PATCH", url: "/api/auth/preferences", headers: auth(s), payload: { workdaysOnly: true, onboarded: true } })).statusCode).toBe(200);
    // Sans le jeton rendu par l'inscription : refus (le client doit bien l'utiliser).
    expect((await app.inject({ method: "PATCH", url: "/api/auth/preferences", headers: auth({ ...s, csrf: "x" }), payload: { onboarded: true } })).statusCode).toBe(403);
  });

  it("une inscription depuis un navigateur déjà connecté supprime l'ancienne session", async () => {
    const { app, db } = await makeApp();
    const old = await createUser(app, db, "ancien");
    const r = await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN, cookie: old.cookie }, payload: { firstName: "N", lastName: "V", password: STRONG } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: old.cookie } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: cookieOf(r) } })).json().username).toBe("n.v");
  });

  it("homonymes : identifiant suffixé ; e-mail déjà pris : 409", async () => {
    const { app } = await makeApp();
    await register(app, { firstName: "Jean", lastName: "Martin", password: STRONG });
    const r2 = await register(app, { firstName: "Jean", lastName: "Martin", email: "", password: STRONG });
    expect(r2.json().username).toBe("jean.martin2");
    await register(app, { firstName: "A", lastName: "B", email: "a@x.fr", password: STRONG });
    expect((await register(app, { firstName: "C", lastName: "D", email: "A@X.FR", password: STRONG })).statusCode).toBe(409);
  });

  it("mot de passe faible : 400 ; rôle injecté : 400 (pas d'escalade)", async () => {
    const { app } = await makeApp();
    expect((await register(app, { firstName: "A", lastName: "B", password: "motdepasse-faible" })).statusCode).toBe(400);
    expect((await register(app, { firstName: "A", lastName: "B", password: STRONG, role: "admin" })).statusCode).toBe(400);
  });

  it("connexion par adresse e-mail", async () => {
    const { app } = await makeApp();
    await register(app, { firstName: "Léa", lastName: "Roux", email: "lea@x.fr", password: STRONG });
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "LEA@x.fr", password: STRONG } });
    expect(r.statusCode).toBe(200);
    expect(r.json().username).toBe("lea.roux");
  });

  it("inscription fermée par l'admin : 403", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    const put = await app.inject({ method: "PUT", url: "/api/admin/settings", headers: auth(s), payload: { registrationOpen: false } });
    expect(put.json()).toEqual({ registrationOpen: false, timezone: "Europe/Paris" });
    expect((await app.inject({ url: "/api/auth/registration" })).json()).toEqual({ open: false, firstAccess: false });
    expect((await register(app, { firstName: "A", lastName: "B", password: STRONG })).statusCode).toBe(403);
  });

  it("limite : 5 inscriptions par heure et par IP", async () => {
    const { app } = await makeApp();
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await register(app, { firstName: "N", lastName: `X${i}`, password: STRONG }, "10.9.9.9")).statusCode);
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it("refusée sans en-tête Origin valide (CSRF)", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: "https://evil.test" }, payload: { firstName: "A", lastName: "B", password: STRONG } });
    expect(r.statusCode).toBe(403);
  });
});

describe("comptes créés par l'admin", () => {
  it("mot de passe temporaire renvoyé une fois (no-store), utilisable, journalisé", async () => {
    const { app, db } = await makeApp();
    const s = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/admin/users", headers: auth(s), payload: { firstName: "Martin", lastName: "Durand", email: "m.durand@x.fr" } });
    expect(r.statusCode).toBe(201);
    expect(r.headers["cache-control"]).toBe("no-store");
    const { user, password } = r.json();
    expect(user).toMatchObject({ username: "martin.durand", displayName: "Martin Durand", role: "user", locked: false });
    expect(isStrongPassword(password)).toBe(true);
    const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "martin.durand", password } });
    expect(login.statusCode).toBe(200);
    expect(JSON.stringify(db.prepare("SELECT * FROM users").all())).not.toContain(password);
    expect((db.prepare("SELECT action FROM audit WHERE action LIKE 'admin.%'").get() as { action: string }).action).toBe("admin.compte_cree");
  });

  it("liste paginée avec recherche (jokers SQL neutralisés)", async () => {
    const { app } = await makeApp();
    const s = await setupAdmin(app);
    for (const [f, l] of [["Julien", "Bernard"], ["Julie", "Petit"], ["Paul", "Moreau"]]) await app.inject({ method: "POST", url: "/api/admin/users", headers: auth(s), payload: { firstName: f, lastName: l } });
    const q = (qs: string) => app.inject({ url: `/api/admin/users?${qs}`, headers: auth(s) }).then((r) => r.json());
    expect((await q("q=juli")).items.map((u: { username: string }) => u.username)).toEqual(["julien.bernard", "julie.petit"]);
    expect((await q("q=%25")).total).toBe(0);
    const page = await q("limit=2&offset=0");
    expect([page.items.length, page.total]).toEqual([2, 4]);
  });

  it("utilisateur standard : 403 sur création et liste", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const u = await createUser(app, db, "simple");
    expect((await app.inject({ method: "POST", url: "/api/admin/users", headers: auth(u), payload: { firstName: "X", lastName: "Y" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/admin/users", headers: auth(u) })).statusCode).toBe(403);
  });
});

describe("désactivation d'un compte par l'administrateur", () => {
  it("ferme les sessions, bloque la connexion, protège le dernier admin, réactivation", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const bob = await createUser(app, db, "bob", "motdepasse-solide-2");
    const id = (db.prepare("SELECT id FROM users WHERE username='bob'").get() as { id: number }).id;
    const adminId = (db.prepare("SELECT id FROM users WHERE username='admin'").get() as { id: number }).id;
    const post = (s: typeof admin, url: string) => app.inject({ method: "POST", url, headers: auth(s) });
    expect((await post(bob, `/api/admin/users/${id}/desactiver`)).statusCode).toBe(403); // pas admin
    expect((await post(admin, `/api/admin/users/${adminId}/desactiver`)).statusCode).toBe(400); // soi-même
    expect((await post(admin, `/api/admin/users/${id}/supprimer`)).statusCode).toBe(400); // action inconnue
    const r = await post(admin, `/api/admin/users/${id}/desactiver`);
    expect(r.json()).toMatchObject({ username: "bob", disabled: true });
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: auth(bob) })).statusCode).toBe(401); // session fermée
    const login = (password: string) => app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "bob", password } });
    expect((await login("mauvais-mot-de-passe-1")).statusCode).toBe(401); // aucun indice sans le bon mot de passe
    expect((await login("motdepasse-solide-2")).statusCode).toBe(403);
    expect((await post(admin, `/api/admin/users/${id}/reactiver`)).json().disabled).toBe(false);
    expect((await login("motdepasse-solide-2")).statusCode).toBe(200);
  });
});
