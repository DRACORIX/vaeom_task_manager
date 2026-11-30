import { PERM } from "@vaeom/shared";
import { describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { RIGHTS_MAX } from "../src/notifications.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/** Correctifs de la revue de sécurité de la v0.17.0. */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Item = { id: number; text: string; done: boolean };
type T = { id: number; title: string; checklist: Item[]; archivedAt: string | null };
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const texts = (t: T) => t.checklist.map((c) => `${c.text}${c.done ? "✓" : ""}`);
const notes = async (app: Ctx["app"], s: Session) => (await call(app, s, "GET", "/api/notifications")).json() as { items: { kind: string; text: string; link: string }[] };

/** Équipe Compta : alice (voir, ajouter, modifier), carl (voir seulement). */
async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const carl = await createUser(app, db, "carl");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.modifier });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "carl")}`, { role: "membre", perms: PERM.voir });
  return { ...ctx, admin, alice, carl, team };
}

describe("revue v0.17.0 : liste de contrôle périmée", () => {
  it("Alice renomme « b » avec une liste chargée avant la coche de Carl : « a » reste coché (done absent = inchangé)", async () => {
    const { app, db, alice, carl, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Clôture", teamId: team.id, assigneeIds: [idOf(db, "carl")], checklist: [{ text: "a" }, { text: "b" }] })).json() as T;
    const [a, b] = t.checklist as [Item, Item];
    expect(texts(t)).toEqual(["a", "b"]); // nouvel élément sans done = non coché
    // Carl, attribué, coche « a » pendant qu'Alice a la fenêtre ouverte.
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}/checklist/${a.id}`, { done: true })).statusCode).toBe(200);
    const stamp = db.prepare("SELECT done_at, done_by FROM task_checklist_items WHERE id=?").get(a.id) as { done_at: string; done_by: number };
    expect(stamp.done_by).toBe(idOf(db, "carl"));
    // Alice enregistre sa liste (chargée avant) : coches non touchées envoyées sans done.
    const u = (await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a" }, { id: b.id, text: "b renommé" }, { text: "c" }] })).json() as T;
    expect(texts(u)).toEqual(["a✓", "b renommé", "c"]);
    expect(db.prepare("SELECT done_at, done_by FROM task_checklist_items WHERE id=?").get(a.id)).toEqual(stamp);
    // Décocher reste possible, en l'envoyant explicitement.
    expect(texts((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a", done: false }, { id: b.id, text: "b renommé" }, { text: "c" }] })).json())).toEqual(["a", "b renommé", "c"]);
    expect(db.prepare("SELECT done_at, done_by FROM task_checklist_items WHERE id=?").get(a.id)).toEqual({ done_at: null, done_by: null });
  });

  it("règle gardée : une personne attribuée sans « modifier » ne change que des coches, done absent compris", async () => {
    const { app, db, alice, carl, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: [idOf(db, "carl")], checklist: [{ text: "a", done: true }, { text: "b" }] })).json() as T;
    const [a, b] = t.checklist as [Item, Item];
    // Liste identique sans done : rien ne change (ni coche ni contenu), permis, rien de journalisé.
    const before = (db.prepare("SELECT count(*) n FROM audit WHERE action='tache.liste_modifiee'").get() as { n: number }).n;
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a" }, { id: b.id, text: "b" }] })).statusCode).toBe(200);
    expect(db.prepare("SELECT count(*) n FROM audit WHERE action='tache.liste_modifiee'").get()).toEqual({ n: before });
    // Coche seule (b), a sans done : permis, a reste coché.
    expect(texts((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a" }, { id: b.id, text: "b", done: true }] })).json())).toEqual(["a✓", "b✓"]);
    // Contenu : refusé, done absent ou non.
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a" }, { id: b.id, text: "b2" }] })).statusCode).toBe(403);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a" }, { id: b.id, text: "b" }, { text: "c" }] })).statusCode).toBe(403);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: b.id, text: "b" }, { id: a.id, text: "a" }] })).statusCode).toBe(403);
    // done d'un autre type : 400 (strict).
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: a.id, text: "a", done: null }, { id: b.id, text: "b" }] })).statusCode).toBe(400);
  });
});

describe("revue v0.17.0 : migration 20 et « Gérer les étiquettes »", () => {
  /** Base au schéma 19 : migration 15 appliquée le 2025-01-01. */
  function base19() {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id <= 19)) {
      if (m.fkOff) db.exec("PRAGMA foreign_keys=OFF");
      db.exec(m.sql);
      if (m.fkOff) db.exec("PRAGMA foreign_keys=ON");
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, m.id < 15 ? "2024-01-01T00:00:00.000Z" : "2025-01-01T00:00:00.000Z", "0.16.0");
    }
    return db;
  }

  it("63 choisi exprès après la migration 15 (audit de droits de CETTE équipe) : pas promu ; sinon promu et audité", () => {
    const db = base19();
    const old = "2024-06-01T00:00:00.000Z";
    const users = ["a", "b", "c", "d", "e", "f"];
    for (const u of users) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(u, "h", "user", old);
    db.prepare("INSERT INTO teams(name,created_at) VALUES('Compta',?),('Achats',?)").run(old, old);
    const add = db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,'membre',63,?)");
    for (let u = 1; u <= 5; u++) add.run(1, u, old); // a..e dans Compta, avant la migration 15
    add.run(2, 3, old); // c aussi dans Achats
    add.run(1, 6, "2025-02-01T00:00:00.000Z"); // f : ajouté après la migration 15
    const aud = db.prepare("INSERT INTO audit(at,actor,action,ip,detail) VALUES(?,'admin','equipe.droits',NULL,?)");
    aud.run("2025-03-01T00:00:00.000Z", "Compta : a (membre, 63)"); // a : 63 choisi exprès dans Compta
    aud.run("2025-03-01T00:00:00.000Z", "Achats : c (membre, 63)"); // c : choisi dans Achats seulement
    aud.run("2024-12-01T00:00:00.000Z", "Compta : d (membre, 63)"); // d : avant la migration 15, ne compte pas
    aud.run("2025-03-01T00:00:00.000Z", "Ancien nom : e (membre, 63)"); // e : équipe renommée depuis, exclu par prudence
    aud.run("2025-03-01T00:00:00.000Z", "Compta : bb (membre, 63)"); // un autre compte dont le nom commence pareil : ne compte pas pour b

    expect(migrate(db, { dataDir: null, appVersion: "0.17.0", list: migrations.filter((m) => m.id <= 22) }).applied[0]).toBe(20); // puis les suivantes (21…)
    const perms = db.prepare("SELECT team_id, u.username, perms FROM team_members m JOIN users u ON u.id = m.user_id ORDER BY team_id, u.username").all();
    expect(perms).toEqual([
      { team_id: 1, username: "a", perms: 63 },
      { team_id: 1, username: "b", perms: 127 },
      { team_id: 1, username: "c", perms: 127 },
      { team_id: 1, username: "d", perms: 127 },
      { team_id: 1, username: "e", perms: 63 },
      { team_id: 1, username: "f", perms: 63 },
      { team_id: 2, username: "c", perms: 63 },
    ]);
    // Une ligne d'audit système par membre promu, sans auteur ni contenu de tâche.
    const rows = db.prepare("SELECT actor, action, ip, detail FROM audit WHERE action='equipe.droits_reprise' ORDER BY id").all() as { actor: null; detail: string }[];
    expect(rows.map((r) => r.detail)).toEqual(["b", "c", "d"].map((u) => `Compta : ${u} (membre, 127) : « Gérer les étiquettes » ajouté par la mise à jour`));
    for (const r of rows) expect(r).toMatchObject({ actor: null, ip: null });
    expect(db.prepare("SELECT count(*) n FROM sqlite_temp_master WHERE name='mig20_promus'").get()).toEqual({ n: 0 });
  });
});

describe("revue v0.17.0 : notifications « droits » distinctes, bornées", () => {
  it(`chaque changement reste distinct ; au plus ${RIGHTS_MAX} non lues par équipe, les plus anciennes supprimées`, async () => {
    const { app, db, admin, alice, team } = await setup();
    const aid = idOf(db, "alice");
    const unread = (teamId: number | null) =>
      (db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND kind='droits' AND read_at IS NULL AND team_id IS ?").get(aid, teamId) as { n: number }).n;
    const perms = [PERM.voir | PERM.ajouter, PERM.voir | PERM.ajouter | PERM.modifier];
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: perms[0] });
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: perms[1] });
    const two = (await notes(app, alice)).items.filter((x) => x.kind === "droits").map((x) => x.text);
    expect(two).toEqual([
      "Vos droits dans l'équipe Compta ont changé : ajoutés : modifier (par admin)",
      "Vos droits dans l'équipe Compta ont changé : retirés : modifier (par admin)",
    ]);
    for (let i = 0; i < RIGHTS_MAX + 3; i++) await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: perms[i % 2] });
    expect(unread(team.id)).toBe(RIGHTS_MAX);
    // Les plus récentes sont gardées.
    const ids = (db.prepare("SELECT id FROM notifications WHERE user_id=? AND kind='droits' ORDER BY id").all(aid) as { id: number }[]).map((r) => r.id);
    const maxId = (db.prepare("SELECT max(id) m FROM notifications").get() as { m: number }).m;
    expect(ids.at(-1)).toBe(maxId);
    // Autre équipe : sa propre borne, la première équipe n'est pas touchée.
    const other = (await call(app, admin, "POST", "/api/admin/teams", { name: "Achats" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${other.id}/members/${aid}`, { role: "membre", perms: perms[0] });
    await call(app, admin, "PUT", `/api/teams/${other.id}/members/${aid}`, { role: "membre", perms: perms[1] });
    expect([unread(team.id), unread(other.id)]).toEqual([RIGHTS_MAX, 1]);
    // Lues : hors de la borne.
    db.prepare("UPDATE notifications SET read_at='2026-01-01T00:00:00.000Z' WHERE user_id=?").run(aid);
    const now = (db.prepare("SELECT perms FROM team_members WHERE team_id=? AND user_id=?").get(team.id, aid) as { perms: number }).perms;
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: now === perms[0] ? perms[1] : perms[0] });
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND kind='droits' AND team_id=?").get(aid, team.id)).toEqual({ n: RIGHTS_MAX + 1 });
  });

  it("partage : borne par personne qui partage", async () => {
    const { app, db, alice, carl } = await setup();
    const cid = idOf(db, "carl");
    const sh = (await call(app, alice, "POST", "/api/shares", { userId: cid, perms: PERM.voir })).json() as { id: number };
    await call(app, carl, "POST", `/api/shares/${sh.id}/accepter`);
    for (let i = 0; i < RIGHTS_MAX + 2; i++) await call(app, alice, "PATCH", `/api/shares/${sh.id}`, { perms: i % 2 ? PERM.voir : PERM.voir | PERM.modifier });
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND kind='droits' AND read_at IS NULL").get(cid)).toEqual({ n: RIGHTS_MAX });
  });
});

describe("revue v0.17.0 : archivage manuel d'une tâche ouverte attribuée", () => {
  it("chaque personne attribuée est prévenue (sauf l'auteur), avec le titre ; temps réel ; l'audit reste sans titre", async () => {
    const { app, db, admin, alice, carl, team } = await setup();
    const dan = await createUser(app, db, "dan");
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "dan")}`, { role: "membre", perms: PERM.voir });
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Bilan secret", teamId: team.id, assigneeIds: [idOf(db, "carl"), idOf(db, "dan"), idOf(db, "alice")] })).json() as T;
    vi.spyOn(app.events, "size", "get").mockReturnValue(1);
    const spy = vi.spyOn(app.events, "publish");
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    const notified = spy.mock.calls.filter(([, e]) => e.type === "notifications").flatMap(([ids]) => [...ids]);
    expect(notified.sort()).toEqual([idOf(db, "carl"), idOf(db, "dan")].sort());
    for (const s of [carl, dan]) {
      const n = (await notes(app, s)).items.filter((x) => x.kind === "archivee");
      expect(n.map((x) => [x.text, x.link])).toEqual([["Tâche archivée par alice : « Bilan secret »", "/taches?vue=archives"]]);
    }
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND kind='archivee'").get(idOf(db, "alice"))).toEqual({ n: 0 });
    for (const r of db.prepare("SELECT detail FROM audit").all() as { detail: string }[]) expect(r.detail).not.toContain("secret");
    // 409 (déjà archivée) : aucune notification de plus.
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(409);
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE kind='archivee'").get()).toEqual({ n: 2 });
  });

  it("tâche terminée archivée à la main, ou sans attribution : personne n'est prévenu", async () => {
    const { app, db, alice, team } = await setup();
    const d = (await call(app, alice, "POST", "/api/tasks", { title: "Faite", teamId: team.id, assigneeIds: [idOf(db, "carl")] })).json() as T;
    await call(app, alice, "PATCH", `/api/tasks/${d.id}`, { status: "fait" });
    expect((await call(app, alice, "POST", `/api/tasks/${d.id}/archiver`)).statusCode).toBe(200);
    const p = (await call(app, alice, "POST", "/api/tasks", { title: "Seule", teamId: team.id })).json() as T;
    expect((await call(app, alice, "POST", `/api/tasks/${p.id}/archiver`)).statusCode).toBe(200);
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE kind='archivee'").get()).toEqual({ n: 0 });
  });
});
