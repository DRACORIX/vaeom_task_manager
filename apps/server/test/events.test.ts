import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ORIGIN, auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const opened: App[] = [];
afterEach(async () => {
  for (const a of opened.splice(0)) await a.close();
});

/** Serveur réel (le flux SSE ne se termine pas : inject() ne convient pas). */
async function live(over: Record<string, string> = {}) {
  const r = await makeApp(over);
  await r.app.listen({ host: "127.0.0.1", port: 0 });
  opened.push(r.app);
  return { ...r, port: (r.app.server.address() as AddressInfo).port };
}

type Stream = { status: number; headers: Record<string, unknown>; text: () => string; ended: Promise<void>; until: (s: string) => Promise<void>; close: () => void };
function stream(port: number, s?: Session): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/events", headers: s ? { cookie: s.cookie } : {} }, (res) => {
      let buf = "";
      const waiters: { s: string; ok: () => void }[] = [];
      const ended = new Promise<void>((done) => res.on("close", done));
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        buf += c;
        for (const w of waiters.splice(0)) if (buf.includes(w.s)) w.ok(); else waiters.push(w);
      });
      resolve({
        status: res.statusCode!, headers: res.headers, text: () => buf, ended,
        until: (x) => (buf.includes(x) ? Promise.resolve() : new Promise((ok) => waiters.push({ s: x, ok }))),
        close: () => req.destroy(),
      });
    });
    req.on("error", reject);
    req.end();
  });
}
const tick = () => new Promise((r) => setTimeout(r, 30));

describe("temps réel : GET /api/events (SSE)", () => {
  it("exige une session ; flux text/event-stream sans cache, en-têtes de sécurité conservés", async () => {
    const { app, port } = await live();
    const admin = await setupAdmin(app);
    const anon = await stream(port);
    expect(anon.status).toBe(401);
    const s = await stream(port, admin);
    expect(s.status).toBe(200);
    expect(s.headers["content-type"]).toMatch(/^text\/event-stream/);
    expect(s.headers["cache-control"]).toBe("no-store, no-transform");
    expect(s.headers["x-accel-buffering"]).toBe("no");
    expect(String(s.headers["content-security-policy"])).toContain("connect-src 'self'");
    await s.until(": connecte");
    expect(app.events.size).toBe(1);
    s.close();
    await tick();
    expect(app.events.size).toBe(0);
  });

  it("invitation d'équipe : seul le navigateur de l'invité reçoit le signal, sans aucune donnée", async () => {
    const { app, db, port } = await live();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const sa = await stream(port, alice);
    const sb = await stream(port, bob);
    const team = (await app.inject({ method: "POST", url: "/api/admin/teams", headers: auth(admin), payload: { name: "Juridique" } })).json() as { id: number };
    const aliceId = (db.prepare("SELECT id FROM users WHERE username='alice'").get() as { id: number }).id;
    const inv = await app.inject({ method: "POST", url: `/api/teams/${team.id}/invitations`, headers: auth(admin), payload: { userId: aliceId, role: "membre", perms: 1 } });
    expect(inv.statusCode).toBe(201);
    await sa.until('data: {"type":"invitations"}');
    await sa.until('data: {"type":"notifications"}');
    await tick();
    expect(sb.text()).not.toContain('data: {"type"'); // seulement « hello » (version de l'application)
    // Rien que le type : ni nom d'équipe, ni identifiant (et la version, en tête de flux).
    for (const line of sa.text().split("\n").filter((l) => l.startsWith("data:"))) expect(line).toMatch(/^data: (\{"type":"(notifications|invitations|tasks)"\}|\{"version":"1\.0\.0"\})$/);
    expect(sa.text()).not.toContain("Juridique");
  });

  it("signaux dédoublonnés par tour ; battement « ping »", async () => {
    const { app, db, port } = await live();
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const s = await stream(port, alice);
    await s.until(": connecte");
    const id = (db.prepare("SELECT id FROM users WHERE username='alice'").get() as { id: number }).id;
    app.events.publish([id], { type: "tasks" });
    app.events.publish([id, id], { type: "tasks" });
    app.events.publish([id], { type: "inconnu" as never });
    await s.until('{"type":"tasks"}');
    await tick();
    expect(s.text().match(/data: \{"type"/g)).toHaveLength(1);
    app.events.heartbeat();
    await s.until("event: ping\ndata: {}\n\n");
  });

  it("fermé à la déconnexion, immédiatement ; les autres sessions de la personne restent ouvertes", async () => {
    const { app, db, port } = await live();
    await setupAdmin(app);
    const a1 = await createUser(app, db, "alice");
    const a2 = (await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: "https://vaeom.test" }, payload: { username: "alice", password: "motdepasse-solide-2" } }));
    const s2: Session = { cookie: String(a2.headers["set-cookie"]).split(";")[0]!, csrf: a2.json().csrfToken };
    const st1 = await stream(port, a1);
    const st2 = await stream(port, s2);
    await st1.until(": connecte");
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(a1) })).statusCode).toBe(204);
    await st1.ended;
    await tick();
    expect(app.events.size).toBe(1);
    st2.close();
  });

  it("fermé quand la session disparaît, expire ou que le compte est désactivé (vérification groupée) ; pas pour un verrouillage", async () => {
    const { app, db, port } = await live();
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const carol = await createUser(app, db, "carol");
    const dave = await createUser(app, db, "dave");
    const [sa, sb, sc, sd] = await Promise.all([stream(port, alice), stream(port, bob), stream(port, carol), stream(port, dave)]);
    await Promise.all([sa, sb, sc, sd].map((s) => s.until(": connecte")));
    db.prepare("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE username='alice')").run();
    db.prepare("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE user_id=(SELECT id FROM users WHERE username='bob')").run();
    // Verrouillage par les échecs de connexion d'un tiers : la session valide de carol garde son temps réel (comme l'API).
    for (let i = 0; i < 10; i++) await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, "x-forwarded-for": `10.1.0.${i}` }, payload: { username: "carol", password: "faux-mot-de-passe" } });
    // S-05 : plus de verrouillage global du compte, seuls les couples (compte, adresse) sont ralentis.
    app.events.revalidate();
    await Promise.all([sa.ended, sb.ended]);
    await tick();
    expect(app.events.size).toBe(2); // carol, dave
    expect((await app.inject({ url: "/api/notifications", headers: auth(carol) })).statusCode).toBe(200);
    const c2 = await stream(port, carol);
    expect(c2.status).toBe(200);
    c2.close();
    db.prepare("UPDATE users SET disabled_at=? WHERE username='dave'").run(new Date().toISOString());
    app.events.revalidate();
    await sd.ended;
    sc.close();
  });

  it("limite par personne : nouvelle session refusée (429), les ouvertes restent ; même session : la plus ancienne est remplacée ; limite globale (503)", async () => {
    const { app, db, port } = await live({ EVENTS_MAX_PER_USER: "2", EVENTS_MAX_TOTAL: "3" });
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const login = async () => {
      const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "alice", password: "motdepasse-solide-2" } });
      return { cookie: String(r.headers["set-cookie"]).split(";")[0]!, csrf: r.json().csrfToken } as Session;
    };
    const [alice2, alice3] = [await login(), await login()];
    const s1 = await stream(port, alice);
    await s1.until(": connecte");
    const s2 = await stream(port, alice2);
    await s2.until(": connecte");
    // Autre session (autre navigateur) au-delà de la limite : refus, sans fermer une connexion ouverte (pas de boucle).
    for (let i = 0; i < 3; i++) expect((await stream(port, alice3)).status).toBe(429);
    await tick();
    expect(app.events.size).toBe(2);
    app.events.heartbeat();
    await s1.until("event: ping");
    await s2.until("event: ping");
    // Même session (portable sorti de veille, connexion à demi ouverte restée côté serveur) : la plus ancienne est remplacée.
    const s1b = await stream(port, alice);
    expect(s1b.status).toBe(200);
    await s1.ended;
    await tick();
    expect(app.events.size).toBe(2);
    const b1 = await stream(port, bob);
    expect(b1.status).toBe(200);
    const b2 = await stream(port, bob);
    expect(b2.status).toBe(503);
    expect(app.events.size).toBe(3);
  });

  it("le flux ne prolonge pas la session : ses (re)connexions ne comptent pas comme activité", async () => {
    const { app, db, port } = await live();
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const old = new Date(Date.now() - 30 * 60e3).toISOString();
    const sql = "FROM sessions WHERE user_id=(SELECT id FROM users WHERE username='alice')";
    const seen = () => (db.prepare(`SELECT last_seen_at l ${sql}`).get() as { l: string }).l;
    db.prepare(`UPDATE sessions SET last_seen_at=? WHERE id_hash IN (SELECT id_hash ${sql})`).run(old);
    for (let i = 0; i < 3; i++) {
      const s = await stream(port, alice);
      expect(s.status).toBe(200);
      s.close();
      await tick();
    }
    expect(seen()).toBe(old);
    // Une vraie requête de l'API, elle, prolonge la session.
    await app.inject({ url: "/api/notifications", headers: auth(alice) });
    expect(seen() > old).toBe(true);
    // Session inactive au-delà du délai : le flux est refusé (401), comme l'API.
    db.prepare(`UPDATE sessions SET last_seen_at='2000-01-01T00:00:00.000Z' WHERE id_hash IN (SELECT id_hash ${sql})`).run();
    expect((await stream(port, alice)).status).toBe(401);
  });

  it("connexion ou inscription depuis un navigateur déjà connecté : les flux de l'ancienne session sont fermés aussitôt", async () => {
    const { app, db, port } = await live();
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    await createUser(app, db, "bob");
    const sa = await stream(port, alice);
    await sa.until(": connecte");
    const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, cookie: alice.cookie }, payload: { username: "bob", password: "motdepasse-solide-2" } });
    expect(login.statusCode).toBe(200);
    await sa.ended;
    const bob: Session = { cookie: String(login.headers["set-cookie"]).split(";")[0]!, csrf: login.json().csrfToken };
    const sb = await stream(port, bob);
    await sb.until(": connecte");
    db.prepare("INSERT INTO settings(key,value) VALUES('inscription_ouverte','1')").run(); // fermée par défaut (S-07)
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN, cookie: bob.cookie }, payload: { firstName: "Zoé", lastName: "Neuve", password: "Solide-Motdepasse-1" } });
    expect(reg.statusCode).toBe(200);
    await sb.ended;
    await tick();
    expect(app.events.size).toBe(0);
  });

  it("compte désactivé, supprimé ou mot de passe réinitialisé par l'administration : flux fermés aussitôt", async () => {
    const { app, db, port } = await live();
    const admin = await setupAdmin(app);
    const ids: Record<string, number> = {};
    const streams: Record<string, Stream> = {};
    for (const n of ["alice", "bob", "carol"]) {
      const s = await createUser(app, db, n);
      ids[n] = (db.prepare("SELECT id FROM users WHERE username=?").get(n) as { id: number }).id;
      streams[n] = await stream(port, s);
      await streams[n].until(": connecte");
    }
    expect((await app.inject({ method: "POST", url: `/api/admin/users/${ids.alice}/desactiver`, headers: auth(admin) })).statusCode).toBe(200);
    await streams.alice!.ended;
    expect((await app.inject({ method: "DELETE", url: `/api/admin/users/${ids.bob}`, headers: auth(admin), payload: { confirm: "bob" } })).statusCode).toBe(204);
    await streams.bob!.ended;
    expect((await app.inject({ method: "POST", url: `/api/admin/users/${ids.carol}/reinitialiser-mdp`, headers: auth(admin) })).statusCode).toBe(200);
    await streams.carol!.ended;
    await tick();
    expect(app.events.size).toBe(0);
  });

  it("mot de passe temporaire : pas de flux ; la connexion est journalisée à sa fermeture", async () => {
    const { app, db, port } = await live();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    db.prepare("UPDATE users SET must_change_password=1 WHERE username='alice'").run();
    expect((await stream(port, alice)).status).toBe(403);
    const s = await stream(port, admin);
    await s.until(": connecte");
    s.close();
    await tick();
    app.journal.flush();
    const rows = app.journal.read().prepare("SELECT status, user_id FROM requests WHERE route='/api/events' ORDER BY id").all();
    expect(rows).toEqual([{ status: 403, user_id: 2 }, { status: 200, user_id: 1 }]);
  });

  it("arrêt du serveur : les flux ouverts sont fermés", async () => {
    const { app, port } = await live();
    const admin = await setupAdmin(app);
    const s = await stream(port, admin);
    await s.until(": connecte");
    await app.close();
    opened.splice(0);
    await s.ended;
  });
});

describe("temps réel complet (v0.19.1b) : version annoncée, fin voulue, limite de débit", () => {
  it("« hello » en tête de flux : la version servie par ce processus, rien d'autre", async () => {
    const { app, port } = await live({ APP_VERSION: "9.8.7" });
    const admin = await setupAdmin(app);
    const s = await stream(port, admin);
    await s.until('event: hello\ndata: {"version":"9.8.7"}\n\n');
    s.close();
  });

  it("« event: fin » avant la fermeture voulue (déconnexion, compte désactivé) ; pas avant l'arrêt du serveur", async () => {
    const { app, db, port } = await live();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const sa = await stream(port, alice);
    const sb = await stream(port, bob);
    await Promise.all([sa.until(": connecte"), sb.until(": connecte")]);
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(alice) })).statusCode).toBe(204);
    await sa.ended;
    expect(sa.text()).toContain("event: fin\ndata: {}\n\n");
    const bobId = (db.prepare("SELECT id FROM users WHERE username='bob'").get() as { id: number }).id;
    expect((await app.inject({ method: "POST", url: `/api/admin/users/${bobId}/desactiver`, headers: auth(admin) })).statusCode).toBe(200);
    await sb.ended;
    expect(sb.text()).toContain("event: fin\ndata: {}\n\n");
    const sc = await stream(port, admin);
    await sc.until(": connecte");
    await app.close();
    opened.splice(0);
    await sc.ended;
    expect(sc.text()).not.toContain("event: fin");
  });

  it("limite de débit : par compte pour une session valide (même adresse IP, quotas distincts) ; cookie forgé : compté sur l'IP", async () => {
    const { app, db } = await makeApp();
    opened.push(app);
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const get = (cookie?: string, url = "/api/notifications") => app.inject({ url, headers: cookie ? { cookie } : {} });
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await get(alice.cookie)).statusCode;
    expect(last).toBe(429);
    // Même adresse (127.0.0.1), autre compte : son propre quota.
    expect((await get(bob.cookie)).statusCode).toBe(200);
    // Cookies forgés, tous différents, sur une route publique : comptés ensemble sur l'IP (pas de contournement).
    const forged = (i: number) => `__Host-vaeom_sid=${"f".repeat(40)}${i}`;
    for (let i = 0; i < 300; i++) last = (await get(forged(i), "/api/auth/registration")).statusCode;
    expect(last).toBe(200);
    expect((await get(forged(999), "/api/auth/registration")).statusCode).toBe(429);
    expect((await get(undefined, "/api/auth/registration")).statusCode).toBe(429);
    // Le compte, lui, garde son quota malgré l'IP saturée.
    expect((await get(bob.cookie)).statusCode).toBe(200);
  });
});

describe("revue v0.19.1b : refus comptés, clés par IP /64, limites de route", () => {
  it("refus du contrôle d'accès comptés : 301 GET sans session → 429 ; 301 POST avec un mauvais jeton CSRF → 429", async () => {
    const { app, db } = await makeApp();
    opened.push(app);
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    let codes = new Set<number>();
    for (let i = 0; i < 300; i++) codes.add((await app.inject({ url: "/api/notifications" })).statusCode);
    expect(codes).toEqual(new Set([401]));
    expect((await app.inject({ url: "/api/notifications" })).statusCode).toBe(429);
    codes = new Set<number>();
    const bad = { cookie: alice.cookie, origin: ORIGIN, "x-csrf-token": "faux" };
    for (let i = 0; i < 300; i++) codes.add((await app.inject({ method: "POST", url: "/api/notifications/lu", headers: bad })).statusCode);
    expect(codes).toEqual(new Set([403]));
    expect((await app.inject({ method: "POST", url: "/api/notifications/lu", headers: bad })).statusCode).toBe(429);
    // Routes publiques et fichiers hors /api : inchangés.
    expect((await app.inject({ url: "/api/auth/registration", remoteAddress: "10.9.9.9" })).statusCode).toBe(200);
  });

  it("connexion : limite par IP regroupée en /48 (11 tentatives depuis 2001:db8::1 à ::b → 429)", async () => {
    const { app } = await makeApp();
    opened.push(app);
    let last = 0;
    for (let i = 1; i <= 11; i++) {
      last = (await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: `2001:db8::${i.toString(16)}`, headers: { origin: ORIGIN }, payload: { username: "personne", password: "x".repeat(12) } })).statusCode;
    }
    expect(last).toBe(429);
    // Autre /64 du même /48 : même compteur (S-27) ; autre /48 : son propre compteur.
    expect((await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "2001:db8:0:1::1", headers: { origin: ORIGIN }, payload: { username: "personne", password: "x".repeat(12) } })).statusCode).toBe(429);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "2001:db8:1::1", headers: { origin: ORIGIN }, payload: { username: "personne", password: "x".repeat(12) } })).statusCode).toBe(401);
  });

  it("limites de route : ticket de support par IP (anti-spam multi-comptes) ; export par compte", async () => {
    const { app, db } = await makeApp();
    opened.push(app);
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const ticket = (s: Session, ip = "127.0.0.1") => app.inject({ method: "POST", url: "/api/support/tickets", remoteAddress: ip, headers: auth(s), payload: { subject: "Souci", category: "question", body: "Bonjour" } });
    for (let i = 0; i < 10; i++) expect((await ticket(alice)).statusCode).toBe(201);
    expect((await ticket(bob)).statusCode).toBe(429); // autre compte, même adresse : même compteur
    expect((await ticket(bob, "10.2.0.1")).statusCode).toBe(201);
    // Export (limite de route sans clé propre) : compté par compte.
    const exp = (s: Session) => app.inject({ url: "/api/auth/export", headers: auth(s) });
    for (let i = 0; i < 10; i++) expect((await exp(alice)).statusCode).toBe(200);
    expect((await exp(alice)).statusCode).toBe(429);
    expect((await exp(bob)).statusCode).toBe(200);
  });
});
