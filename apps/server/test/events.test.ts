import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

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
    expect(sb.text()).not.toContain("data:");
    // Rien que le type : ni nom d'équipe, ni identifiant.
    for (const line of sa.text().split("\n").filter((l) => l.startsWith("data:"))) expect(line).toMatch(/^data: \{"type":"(notifications|invitations|tasks)"\}$/);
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
    expect(s.text().match(/data: /g)).toHaveLength(1);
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

  it("fermé quand la session disparaît, expire ou que le compte est désactivé ou verrouillé (vérification groupée)", async () => {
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
    db.prepare("UPDATE users SET locked_until=? WHERE username='carol'").run(new Date(Date.now() + 15 * 60e3).toISOString());
    app.events.revalidate();
    await Promise.all([sa.ended, sb.ended, sc.ended]);
    await tick();
    expect(app.events.size).toBe(1); // dave
    // Compte verrouillé : pas de nouveau flux.
    expect((await stream(port, carol)).status).toBe(403);
    db.prepare("UPDATE users SET disabled_at=? WHERE username='dave'").run(new Date().toISOString());
    app.events.revalidate();
    await sd.ended;
  });

  it("limite par personne (la plus ancienne connexion est fermée) et limite globale (503)", async () => {
    const { app, db, port } = await live({ EVENTS_MAX_PER_USER: "2", EVENTS_MAX_TOTAL: "3" });
    await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const bob = await createUser(app, db, "bob");
    const s1 = await stream(port, alice);
    await s1.until(": connecte");
    const s2 = await stream(port, alice);
    await s2.until(": connecte");
    const s3 = await stream(port, alice);
    await s3.until(": connecte");
    await s1.ended; // la plus ancienne
    expect(app.events.size).toBe(2);
    const b1 = await stream(port, bob);
    expect(b1.status).toBe(200);
    const b2 = await stream(port, bob);
    expect(b2.status).toBe(503);
    expect(app.events.size).toBe(3);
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
