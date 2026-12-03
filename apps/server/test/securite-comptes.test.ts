import { describe, expect, it } from "vitest";
import { LoginThrottle, WINDOW_MS } from "../src/login-throttle.js";
import { DUMMY_HASH, argonLoad, isCommonPassword, passwordProblem, verifyPassword } from "../src/passwords.js";
import { MAX_SESSIONS_PER_USER, purgeSessions } from "../src/security.js";
import { fromBase32, hotp, matchStep, stepAt } from "../src/totp.js";
import { ORIGIN, auth, cookieOf, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const login = (app: App, username: string, password: string, ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password }, remoteAddress: ip });
const sessionOf = (r: { headers: Record<string, unknown>; json: () => { csrfToken: string } }): Session => ({ cookie: cookieOf(r), csrf: r.json().csrfToken });
const post = (app: App, s: Session, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method: "POST", url, headers: auth(s), ...(payload ? { payload } : {}) });
const codeAt = (secret: string, step: number) => hotp(fromBase32(secret), step);

// ── Unitaires ───────────────────────────────────────────────────────────────────────────────────────────────────────
describe("TOTP (RFC 6238)", () => {
  it("vecteurs de test de la RFC 6238 (SHA-1, 6 derniers chiffres)", () => {
    const key = Buffer.from("12345678901234567890");
    const cases: [number, string][] = [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]];
    for (const [t, code] of cases) expect(hotp(key, Math.floor(t / 30)), String(t)).toBe(code);
  });

  it("tolérance d'un pas avant ou après, pas plus ; format strict", () => {
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const t = 1_700_000_000_000;
    const s = stepAt(t);
    expect(matchStep(secret, codeAt(secret, s), t)).toBe(s);
    expect(matchStep(secret, codeAt(secret, s - 1), t)).toBe(s - 1);
    expect(matchStep(secret, codeAt(secret, s + 1), t)).toBe(s + 1);
    expect(matchStep(secret, codeAt(secret, s - 2), t)).toBeNull();
    expect(matchStep(secret, codeAt(secret, s + 2), t)).toBeNull();
    for (const bad of ["", "12345", "1234567", "abcdef", " 123456"]) expect(matchStep(secret, bad, t)).toBeNull();
  });
});

describe("ralentissement des échecs de connexion (unitaire)", () => {
  it("5 échecs libres, puis délai croissant ; fenêtre glissante de 15 min ; succès = couple remis à zéro", () => {
    const th = new LoginThrottle();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(th.wait("u:1", "A", t0 + i)).toBe(0);
      th.fail("u:1", "A", t0 + i);
    }
    expect(th.wait("u:1", "A", t0 + 10)).toBeGreaterThan(25_000);
    expect(th.wait("u:1", "B", t0 + 10)).toBe(0); // autre source : libre
    th.fail("u:1", "A", t0 + 40_000);
    expect(th.wait("u:1", "A", t0 + 40_001)).toBeGreaterThan(55_000); // 6e échec : 1 min
    // Les échecs sortent de la fenêtre : plus rien.
    expect(th.wait("u:1", "A", t0 + 40_000 + WINDOW_MS + 1)).toBe(0);
    th.success("u:1", "A");
    expect(th.wait("u:1", "A", t0 + 40_002)).toBe(0);
  });

  it("attaque répartie : au-delà de 50 échecs sur un compte, une source qui a échoué n'a plus qu'un essai ; une source neuve passe ; rafales signalées", () => {
    const th = new LoginThrottle();
    const t = 5_000_000;
    const bursts: number[] = [];
    for (let i = 0; i < 60; i++) {
      const b = th.fail("u:7", `S${i}`, t + i);
      if (b) bursts.push(b.count);
    }
    expect(bursts).toEqual([20, 50]);
    expect(th.wait("u:7", "S3", t + 100)).toBeGreaterThan(0);
    expect(th.wait("u:7", "neuve", t + 100)).toBe(0);
    expect(th.slowed("u:7", t + 100)).toBe(true);
    th.clear("u:7");
    expect(th.slowed("u:7", t + 100)).toBe(false);
  });
});

describe("mots de passe refusés (S-15)", () => {
  it("liste locale d'au moins 10 000 mots de passe courants, avec variantes", () => {
    expect(isCommonPassword("Motdepasse-12!")).toBe(true);
    expect(isCommonPassword("P@ssw0rd!2024")).toBe(true);
    expect(isCommonPassword("Soleil-2026!")).toBe(true);
    expect(isCommonPassword("Hirondelle-Vive-Cent-7")).toBe(false);
    expect(passwordProblem("Tortue-Bleue-Martin-8", { lastName: "Martin" })).toContain("nom");
    expect(passwordProblem("Tortue-Bleue-Rapide-8", { username: "jo.li", firstName: "Jo", lastName: "Li" })).toBeNull(); // mots de moins de 3 lettres ignorés
  });

  it("revue : prénom de 3 lettres refusé seulement comme mot entier ; domaine de l'e-mail ignoré ; nom de l'application refusé", () => {
    const eva = { username: "eva.roy", firstName: "Éva", lastName: "Roy", email: "eva.roy@orange.fr" };
    expect(passwordProblem("Bleu-Evasion-Marteau-7", eva)).toBeNull();
    expect(passwordProblem("Orange-Kiwi-Marteau-7", eva)).toBeNull(); // domaine « orange » : rien à voir avec la personne
    expect(passwordProblem("Clavecin-Royal-Tuba-9!", { firstName: "Luc", lastName: "Roy" })).toBeNull();
    expect(passwordProblem("Eva-2026!Marteau", eva)).toContain("nom");
    expect(passwordProblem("Marteau7Eva!Kiwi", eva)).toContain("nom");
    expect(passwordProblem("Tortue-EvaRoy-Kiwi8", eva)).toContain("nom"); // « evaroy » : identifiant sans séparateur
    expect(passwordProblem("Mon-Vaeom-Kiwi-2026", {})).toContain("nom");
  });
});

describe("sémaphore argon2 (S-27)", () => {
  it("jamais plus de calculs simultanés que la limite ; les autres attendent leur tour", async () => {
    const all = Array.from({ length: 12 }, () => verifyPassword("x", DUMMY_HASH));
    const load = argonLoad();
    expect(load.running).toBeLessThanOrEqual(load.concurrency);
    expect(load.running + load.waiting).toBe(12);
    expect(await Promise.all(all)).toEqual(Array(12).fill(false));
    expect(argonLoad()).toMatchObject({ running: 0, waiting: 0 });
  });
});

// ── Origine des écritures (S-60) ────────────────────────────────────────────────────────────────────────────────────
describe("contrôle d'origine", () => {
  it("méthode non sûre sans Origin ni Sec-Fetch-Site : refusée ; Sec-Fetch-Site same-origin seul : accepté", async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const send = (headers: Record<string, string>) => app.inject({ method: "POST", url: "/api/auth/login", headers, payload: { username: "admin", password: "motdepasse-solide-1" } });
    expect((await send({})).statusCode).toBe(403);
    expect((await send({ "sec-fetch-site": "cross-site" })).statusCode).toBe(403);
    expect((await send({ "sec-fetch-site": "none" })).statusCode).toBe(403);
    expect((await send({ origin: "https://autre.test" })).statusCode).toBe(403);
    expect((await send({ "sec-fetch-site": "same-origin" })).statusCode).toBe(200);
    expect((await send({ origin: ORIGIN })).statusCode).toBe(200);
  });
});

// ── Sessions actives (S-26) ─────────────────────────────────────────────────────────────────────────────────────────
describe("sessions actives", () => {
  it("liste ses sessions (la courante marquée), ferme une autre, ferme toutes les autres ; jamais celles d'autrui", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const a1 = await createUser(app, db, "alice");
    const a2 = sessionOf(await login(app, "alice", "motdepasse-solide-2", "10.0.0.2"));
    const a3 = sessionOf(await login(app, "alice", "motdepasse-solide-2", "10.0.0.3"));
    const bob = await createUser(app, db, "bob");
    const list = (await app.inject({ url: "/api/auth/sessions", headers: auth(a1) })).json() as { ref: string; current: boolean; ip: string }[];
    expect(list).toHaveLength(3);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/id_hash|csrf/i);
    const other = list.find((s) => s.ip === "10.0.0.2")!;
    // Bob ne ferme pas une session d'Alice.
    expect((await app.inject({ method: "DELETE", url: `/api/auth/sessions/${other.ref}`, headers: auth(bob) })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/auth/sessions/${other.ref}`, headers: auth(a1) })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/auth/me", headers: auth(a2) })).statusCode).toBe(401);
    // La session courante ne se ferme pas par là (déconnexion).
    const cur = list.find((s) => s.current)!;
    expect((await app.inject({ method: "DELETE", url: `/api/auth/sessions/${cur.ref}`, headers: auth(a1) })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: "/api/auth/sessions/pas-une-ref", headers: auth(a1) })).statusCode).toBe(404);
    const r = await post(app, a1, "/api/auth/sessions/fermer-autres");
    expect(r.json()).toEqual({ closed: 1 });
    expect((await app.inject({ url: "/api/auth/me", headers: auth(a3) })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/me", headers: auth(a1) })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/auth/me", headers: auth(bob) })).statusCode).toBe(200);
  });

  it("plafond de sessions par compte : les plus anciennes sont fermées", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const first = await createUser(app, db, "alice");
    for (let i = 0; i < MAX_SESSIONS_PER_USER + 2; i++) await login(app, "alice", "motdepasse-solide-2", `10.1.${i}.1`);
    const n = (db.prepare("SELECT count(*) n FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.username='alice'").get() as { n: number }).n;
    expect(n).toBe(MAX_SESSIONS_PER_USER);
    expect((await app.inject({ url: "/api/auth/me", headers: auth(first) })).statusCode).toBe(401);
  });

  it("purge périodique : sessions expirées ou inactives supprimées", async () => {
    const { app, db, cfg } = await makeApp();
    await setupAdmin(app);
    const id = (db.prepare("SELECT id FROM users").get() as { id: number }).id;
    const ins = db.prepare("INSERT INTO sessions(id_hash,user_id,csrf_token,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?)");
    const t = Date.now();
    ins.run("expiree", id, "c", new Date(t - 864e5).toISOString(), new Date(t - 60e3).toISOString(), new Date(t - 1000).toISOString());
    ins.run("inactive", id, "c", new Date(t - 864e5).toISOString(), new Date(t - 2 * 3600e3).toISOString(), new Date(t + 3600e3).toISOString());
    expect(purgeSessions(db, cfg, t)).toBe(2);
    expect((db.prepare("SELECT count(*) n FROM sessions").get() as { n: number }).n).toBe(1); // celle de l'admin
  });
});

// ── Double authentification (S-14) ──────────────────────────────────────────────────────────────────────────────────
async function enable(app: App, s: Session, password: string) {
  const prep = await post(app, s, "/api/auth/totp/preparer", { password });
  expect(prep.statusCode).toBe(200);
  expect(prep.headers["cache-control"]).toBe("no-store");
  const { secret, uri } = prep.json() as { secret: string; uri: string };
  expect(uri).toMatch(/^otpauth:\/\/totp\/Vaeom:[^?]+\?secret=[A-Z2-7]+&issuer=Vaeom&algorithm=SHA1&digits=6&period=30$/);
  const step = stepAt();
  const act = await post(app, s, "/api/auth/totp/activer", { code: codeAt(secret, step) });
  expect(act.statusCode).toBe(200);
  return { secret, codes: act.json().recoveryCodes as string[], step };
}

describe("double authentification facultative", () => {
  it("activation : mot de passe exigé, code de vérification, 10 codes de secours stockés hachés", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    expect((await post(app, s, "/api/auth/totp/preparer", { password: "faux" })).statusCode).toBe(403);
    const prep = (await post(app, s, "/api/auth/totp/preparer", { password: "motdepasse-solide-2" })).json() as { secret: string };
    expect((await post(app, s, "/api/auth/totp/activer", { code: "000000" })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/auth/securite", headers: auth(s) })).json()).toEqual({ totp: false, recoveryLeft: 0 });
    const act = await post(app, s, "/api/auth/totp/activer", { code: codeAt(prep.secret, stepAt()) });
    const codes = act.json().recoveryCodes as string[];
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect((await app.inject({ url: "/api/auth/securite", headers: auth(s) })).json()).toEqual({ totp: true, recoveryLeft: 10 });
    const stored = JSON.stringify(db.prepare("SELECT * FROM totp_recovery").all());
    for (const c of codes) expect(stored).not.toContain(c.replaceAll("-", ""));
    // Déjà active : pas de seconde préparation.
    expect((await post(app, s, "/api/auth/totp/preparer", { password: "motdepasse-solide-2" })).statusCode).toBe(409);
  });

  it("connexion en deux étapes : aucun cookie avant le code ; code rejoué refusé ; code de secours à usage unique", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    const { secret, codes, step } = await enable(app, s, "motdepasse-solide-2");

    const one = await login(app, "alice", "motdepasse-solide-2");
    expect(one.statusCode).toBe(200);
    expect(one.headers["set-cookie"]).toBeUndefined();
    expect(one.json()).toEqual({ totpRequired: true, ticket: expect.any(String) });
    const code = (ticket: string, c: string, ip = "10.0.0.1") =>
      app.inject({ method: "POST", url: "/api/auth/login/code", headers: { origin: ORIGIN }, payload: { ticket, code: c }, remoteAddress: ip });
    // Le pas déjà utilisé à l'activation est refusé (anti-rejeu).
    expect((await code(one.json().ticket, codeAt(secret, step))).statusCode).toBe(401);
    // Étape liée à l'adresse : un autre réseau ne la reprend pas.
    expect((await code(one.json().ticket, codeAt(secret, step + 1), "10.99.0.1")).statusCode).toBe(401);
    const two = await login(app, "alice", "motdepasse-solide-2");
    const ok = await code(two.json().ticket, codeAt(secret, step + 1));
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ username: "alice", csrfToken: expect.any(String) });
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: cookieOf(ok) } })).statusCode).toBe(200);
    // Ticket consommé.
    expect((await code(two.json().ticket, codeAt(secret, step + 1))).statusCode).toBe(401);
    // Même code (même pas) sur une nouvelle étape : refusé.
    const three = await login(app, "alice", "motdepasse-solide-2");
    expect((await code(three.json().ticket, codeAt(secret, step + 1))).statusCode).toBe(401);
    // Code de secours : accepté une fois.
    const four = await login(app, "alice", "motdepasse-solide-2", "10.0.0.4");
    expect((await code(four.json().ticket, codes[0]!.toLowerCase(), "10.0.0.4")).statusCode).toBe(200);
    const five = await login(app, "alice", "motdepasse-solide-2", "10.0.0.5");
    expect((await code(five.json().ticket, codes[0]!, "10.0.0.5")).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/securite", headers: auth(s) })).json().recoveryLeft).toBe(9);
  });

  it("étape du code : 5 codes faux au plus par étape, puis tout recommencer ; les échecs ralentissent l'adresse", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    await enable(app, s, "motdepasse-solide-2");
    const t = (await login(app, "alice", "motdepasse-solide-2", "10.5.0.1")).json().ticket as string;
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await app.inject({ method: "POST", url: "/api/auth/login/code", headers: { origin: ORIGIN }, payload: { ticket: t, code: "000000" }, remoteAddress: "10.5.0.1" })).statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 401, 401, 401]);
    // 5 échecs depuis cette adresse sur ce compte : la connexion suivante attend.
    expect((await login(app, "alice", "motdepasse-solide-2", "10.5.0.1")).statusCode).toBe(429);
  });

  it("revue : codes faux comptés par compte, toutes adresses ; un mot de passe juste ne remet pas le compteur à zéro", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    const { secret, step } = await enable(app, s, "motdepasse-solide-2");
    const code = (ticket: string, c: string, ip: string) =>
      app.inject({ method: "POST", url: "/api/auth/login/code", headers: { origin: ORIGIN }, payload: { ticket, code: c }, remoteAddress: ip });
    // 5 adresses différentes, une reconnexion (mot de passe juste) et un code faux chacune.
    for (let i = 1; i <= 5; i++) {
      const t = (await login(app, "alice", "motdepasse-solide-2", `10.7.${i}.1`)).json().ticket as string;
      expect((await code(t, "000000", `10.7.${i}.1`)).statusCode).toBe(401);
    }
    // 6e adresse, mot de passe juste : l'étape est donnée, mais même le BON code attend.
    const t6 = (await login(app, "alice", "motdepasse-solide-2", "10.7.6.1")).json().ticket as string;
    const r = await code(t6, codeAt(secret, step + 1), "10.7.6.1");
    expect(r.statusCode).toBe(429);
    expect(r.json().error).toContain("codes incorrects");
    // Les autres routes qui vérifient un code partagent le compteur.
    expect((await post(app, s, "/api/auth/totp/desactiver", { password: "motdepasse-solide-2", code: codeAt(secret, step + 1) })).statusCode).toBe(429);
    // La gestion qui lève le ralentissement efface aussi ce compteur.
    const { throttleOf, userTarget } = await import("../src/login-throttle.js");
    throttleOf(db).clear(userTarget((db.prepare("SELECT id FROM users WHERE username='alice'").get() as { id: number }).id));
    expect((await code(t6, codeAt(secret, step + 1), "10.7.6.1")).statusCode).toBe(200);
  });

  it("revue : l'étape du code tombe si le mot de passe change entre les deux étapes", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    const { secret, step } = await enable(app, s, "motdepasse-solide-2");
    const t = (await login(app, "alice", "motdepasse-solide-2")).json().ticket as string;
    expect((await post(app, s, "/api/auth/password", { current: "motdepasse-solide-2", next: "Hirondelle-Vive-Cent-7" })).statusCode).toBe(200);
    const r = await app.inject({ method: "POST", url: "/api/auth/login/code", headers: { origin: ORIGIN }, payload: { ticket: t, code: codeAt(secret, step + 1) }, remoteAddress: "10.0.0.1" });
    expect(r.statusCode).toBe(401);
    expect(r.headers["set-cookie"]).toBeUndefined();
  });

  it("revue : compte désactivé, bon mot de passe compté comme un échec (pas d'oracle par le ralentissement)", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    await createUser(app, db, "bob");
    db.prepare("UPDATE users SET disabled_at=? WHERE username='bob'").run(new Date().toISOString());
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await login(app, "bob", "motdepasse-solide-2", "10.8.0.1")).statusCode);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("désactivation : mot de passe ET code exigés ; la gestion qui réinitialise le mot de passe retire aussi la double authentification", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    const { secret, codes, step } = await enable(app, s, "motdepasse-solide-2");
    expect((await post(app, s, "/api/auth/totp/desactiver", { password: "motdepasse-solide-2", code: "000000" })).statusCode).toBe(403);
    expect((await post(app, s, "/api/auth/totp/desactiver", { password: "faux", code: codeAt(secret, step + 1) })).statusCode).toBe(403);
    expect((await post(app, s, "/api/auth/totp/codes-secours", { password: "motdepasse-solide-2", code: codes[1]! })).json().recoveryCodes).toHaveLength(10);
    expect((await post(app, s, "/api/auth/totp/desactiver", { password: "motdepasse-solide-2", code: codeAt(secret, step + 1) })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/auth/securite", headers: auth(s) })).json().totp).toBe(false);

    await enable(app, s, "motdepasse-solide-2");
    const id = (db.prepare("SELECT id FROM users WHERE username='alice'").get() as { id: number }).id;
    const reset = await post(app, admin, `/api/admin/users/${id}/reinitialiser-mdp`);
    expect(reset.statusCode).toBe(200);
    const u = db.prepare("SELECT totp_secret t FROM users WHERE id=?").get(id) as { t: string | null };
    expect(u.t).toBeNull();
    expect((db.prepare("SELECT count(*) n FROM totp_recovery WHERE user_id=?").get(id) as { n: number }).n).toBe(0);
    const r = await login(app, "alice", reset.json().password);
    expect(r.json()).toMatchObject({ username: "alice", mustChangePassword: true });
  });
});

// ── Changement d'adresse e-mail (S-24) ──────────────────────────────────────────────────────────────────────────────
describe("profil : changer d'adresse e-mail", () => {
  it("exige le mot de passe actuel, et le code si la double authentification est active ; prénom et nom sans", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const s = await createUser(app, db, "alice");
    const put = (payload: Record<string, unknown>) => app.inject({ method: "PUT", url: "/api/auth/profile", headers: auth(s), payload });
    expect((await put({ firstName: "Alice", lastName: "Roy", email: "" })).statusCode).toBe(200);
    expect((await put({ firstName: "Alice", lastName: "Roy", email: "alice@x.fr" })).statusCode).toBe(403);
    expect((await put({ firstName: "Alice", lastName: "Roy", email: "alice@x.fr", currentPassword: "faux" })).statusCode).toBe(403);
    expect((await put({ firstName: "Alice", lastName: "Roy", email: "alice@x.fr", currentPassword: "motdepasse-solide-2" })).statusCode).toBe(200);
    expect((await put({ firstName: "Alicia", lastName: "Roy", email: "ALICE@x.fr" })).statusCode).toBe(200); // adresse inchangée
    const { secret, step } = await enable(app, s, "motdepasse-solide-2");
    expect((await put({ firstName: "Alicia", lastName: "Roy", email: "a2@x.fr", currentPassword: "motdepasse-solide-2" })).json().error).toContain("Code");
    expect((await put({ firstName: "Alicia", lastName: "Roy", email: "a2@x.fr", currentPassword: "motdepasse-solide-2", code: codeAt(secret, step + 1) })).statusCode).toBe(200);
    expect((db.prepare("SELECT action, detail FROM audit WHERE action='compte.email_change' ORDER BY id DESC").get() as { detail: string }).detail).toContain("alice@x.fr");
  });
});
