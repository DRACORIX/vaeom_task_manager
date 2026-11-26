import { describe, expect, it } from "vitest";
import { RESTORE_GRACE_MS, sweepArchives } from "../src/archive.js";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const later = (ms: number) => new Date(Date.now() + ms);
const DAY = 86_400_000;
const ids = (list: { id: number }[]) => list.map((t) => t.id);
const col = (db: Ctx["db"], id: number) => db.prepare("SELECT archive_from, archived_at FROM tasks WHERE id=?").get(id) as { archive_from: string | null; archived_at: string | null };

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const bob = await createUser(app, db, "bob");
  const zoe = await createUser(app, db, "zoe");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: 1 | 2 | 4 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "zoe")}`, { role: "membre", perms: 1 }); // voir seulement
  return { ...ctx, alice, bob, zoe, team };
}

describe("archivage des tâches", () => {
  it("faite : archivée après le délai (balayage), absente des listes, présente dans les archives ; rouverte : elle revient", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Déclaration" })).json();
    expect(t.archivedAt).toBeNull();
    const done = (await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json();
    expect(done.archivedAt).toBeNull(); // délai par défaut : 1 semaine
    expect(col(db, t.id).archive_from).not.toBeNull();
    expect(sweepArchives(db, later(6 * DAY))).toBe(0);
    expect(sweepArchives(db, later(7 * DAY + 1000))).toBe(1);
    expect(sweepArchives(db, later(8 * DAY))).toBe(0); // idempotent
    expect(ids((await call(app, alice, "GET", "/api/tasks")).json())).not.toContain(t.id);
    expect(ids((await call(app, alice, "GET", `/api/tasks?owner=${idOf(db, "alice")}`)).json())).not.toContain(t.id);
    const page = (await call(app, alice, "GET", "/api/tasks/archives")).json();
    expect(ids(page.items)).toEqual([t.id]);
    expect(page.items[0]).toMatchObject({ status: "fait", archivedAt: expect.any(String) });
    expect(page.next).toBeNull();
    // Archivée = lecture seule : la rouvrir exige de la restaurer d'abord.
    const ro = await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "a_faire" });
    expect([ro.statusCode, ro.json().error]).toEqual([409, "Tâche archivée : restaurez-la d'abord"]);
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
    // Rouvrir (à faire) : plus de délai en cours.
    const back = (await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "a_faire" })).json();
    expect(back.archivedAt).toBeNull();
    expect(col(db, t.id)).toEqual({ archive_from: null, archived_at: null });
    expect(ids((await call(app, alice, "GET", "/api/tasks")).json())).toContain(t.id);
    expect((await call(app, alice, "GET", "/api/tasks/archives")).json().items).toEqual([]);
  });

  it("annulée : même règle ; « immédiatement » archive à la transition ; une tâche créée terminée aussi", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Annulée" })).json();
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { cancelled: true });
    expect(sweepArchives(db, later(7 * DAY + 1000))).toBe(1);
    await call(app, alice, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const u = (await call(app, alice, "POST", "/api/tasks", { title: "Vite" })).json();
    expect((await call(app, alice, "PATCH", `/api/tasks/${u.id}`, { status: "fait" })).json().archivedAt).not.toBeNull();
    expect(ids((await call(app, alice, "GET", "/api/tasks")).json())).not.toContain(u.id);
    const c = (await call(app, alice, "POST", "/api/tasks", { title: "Déjà faite", status: "fait" })).json();
    expect(c.archivedAt).not.toBeNull();
    // Rétablir une tâche annulée archivée : refusé tant qu'elle n'est pas restaurée, puis permis.
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { cancelled: false })).statusCode).toBe(409);
    await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { cancelled: false })).json()).toMatchObject({ archivedAt: null, cancelled: false });
    // Passer de « fait » à « annulée » ne relance pas le délai.
    const v = (await call(app, alice, "POST", "/api/tasks", { title: "Deux fois" })).json();
    await call(app, alice, "PATCH", "/api/auth/preferences", { archiveAfter: "1j" });
    await call(app, alice, "PATCH", `/api/tasks/${v.id}`, { status: "fait" });
    const from = col(db, v.id).archive_from;
    await call(app, alice, "PATCH", `/api/tasks/${v.id}`, { cancelled: true });
    expect(col(db, v.id).archive_from).toBe(from);
  });

  it("le délai vient des préférences du propriétaire ; une préférence illisible vaut 1 semaine ; le client ne fixe rien", async () => {
    const { app, db, alice, bob, team } = await setup();
    await call(app, alice, "PATCH", "/api/auth/preferences", { archiveAfter: "1mois" });
    await call(app, bob, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    // Tâche d'équipe d'Alice terminée par Bob : règle d'Alice (1 mois), pas celle de Bob.
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id })).json();
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json().archivedAt).toBeNull();
    expect(sweepArchives(db, later(8 * DAY))).toBe(0);
    expect(sweepArchives(db, later(30 * DAY + 1000))).toBe(1);
    // Champs serveur refusés à la création comme à la modification.
    expect((await call(app, alice, "POST", "/api/tasks", { title: "X", archivedAt: "2020-01-01T00:00:00.000Z" })).statusCode).toBe(400);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { archivedAt: null })).statusCode).toBe(400);
    // Préférences corrompues : défaut 1 semaine, le balayage ne casse pas.
    db.prepare("UPDATE user_prefs SET data='{pas du json' WHERE user_id=?").run(idOf(db, "alice"));
    const u = (await call(app, alice, "POST", "/api/tasks", { title: "Y", status: "fait" })).json();
    expect(sweepArchives(db, later(6 * DAY))).toBe(0);
    expect(sweepArchives(db, later(7 * DAY + 1000))).toBe(1);
    expect(col(db, u.id).archived_at).not.toBeNull();
  });

  it("restaurer : sort de l'archive sans changer l'état, le délai repart ; droits de la tâche, aucun accès croisé", async () => {
    const { app, db, alice, bob, zoe, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Perso", status: "fait" })).json();
    sweepArchives(db, later(8 * DAY));
    // Ni Bob ni Zoé ne voient ni ne restaurent la tâche personnelle d'Alice.
    expect((await call(app, bob, "GET", "/api/tasks/archives")).json().items).toEqual([]);
    expect((await call(app, bob, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(404);
    const r = (await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`)).json();
    expect(r).toMatchObject({ id: t.id, status: "fait", archivedAt: null });
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(409);
    expect(ids((await call(app, alice, "GET", "/api/tasks")).json())).toContain(t.id);
    // Nouveau délai depuis la restauration (pas depuis la fin d'origine).
    expect(sweepArchives(db, later(6 * DAY))).toBe(0);
    expect(sweepArchives(db, later(7 * DAY + 1000))).toBe(1);

    // Tâche d'équipe : archives visibles des membres avec « voir » ; restaurer = même droit qu'archiver (« Modifier » ne suffit plus pour la tâche d'un autre).
    const e = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, status: "fait" })).json();
    sweepArchives(db, later(8 * DAY));
    expect(ids((await call(app, zoe, "GET", `/api/tasks/archives?team=${team.id}`)).json().items)).toEqual([e.id]);
    expect((await call(app, zoe, "POST", `/api/tasks/${e.id}/restaurer`)).statusCode).toBe(403);
    const dehors = await createUser(app, db, "dehors");
    expect((await call(app, dehors, "GET", `/api/tasks/archives?team=${team.id}`)).json().items).toEqual([]);
    expect((await call(app, dehors, "POST", `/api/tasks/${e.id}/restaurer`)).statusCode).toBe(404);
    expect((await call(app, bob, "POST", `/api/tasks/${e.id}/restaurer`)).statusCode).toBe(403); // voir+ajouter+modifier, pas l'auteur
    expect((await call(app, alice, "POST", `/api/tasks/${e.id}/restaurer`)).json().archivedAt).toBeNull(); // l'autrice (« Ajouter »)
  });

  it("restaurer avec « immédiatement » : la tâche reste visible au moins une heure", async () => {
    const { app, db, alice } = await setup();
    await call(app, alice, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Vite", status: "fait" })).json();
    expect(t.archivedAt).not.toBeNull();
    await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`);
    expect(sweepArchives(db, later(RESTORE_GRACE_MS - 60_000))).toBe(0);
    expect(sweepArchives(db, later(RESTORE_GRACE_MS + 60_000))).toBe(1);
  });

  it("archives paginées par curseur ; paramètres bornés et validés", async () => {
    const { app, db, alice } = await setup();
    for (let i = 0; i < 5; i++) await call(app, alice, "POST", "/api/tasks", { title: `T${i}`, status: "fait" });
    sweepArchives(db, later(8 * DAY)); // même instant d'archivage pour toutes : départage par id
    const p1 = (await call(app, alice, "GET", "/api/tasks/archives?limit=2")).json();
    const p2 = (await call(app, alice, "GET", `/api/tasks/archives?limit=2&avant=${encodeURIComponent(p1.next)}`)).json();
    const p3 = (await call(app, alice, "GET", `/api/tasks/archives?limit=2&avant=${encodeURIComponent(p2.next)}`)).json();
    expect(p1.items).toHaveLength(2);
    expect(p3.next).toBeNull();
    const all = [...ids(p1.items), ...ids(p2.items), ...ids(p3.items)];
    expect(all).toEqual([...all].sort((a, b) => b - a));
    expect(new Set(all).size).toBe(5);
    for (const q of ["limit=0", "limit=101", "limit=abc", "avant=x", "avant=2026-01-01T00:00:00.000Z~0", "avant=2026-01-01~3", "team=-1", "inconnu=1"]) {
      expect((await call(app, alice, "GET", `/api/tasks/archives?${q}`)).statusCode, q).toBe(400);
    }
  });

  it("balayage par lots bornés : plusieurs lots en un passage, les tâches ouvertes ne bougent pas", async () => {
    const { db } = await setup();
    const owner = idOf(db, "alice");
    const old = new Date(Date.now() - 40 * DAY).toISOString();
    const ins = db.prepare("INSERT INTO tasks(owner_id,title,description,status,important,done_at,archive_from,created_at,updated_at) VALUES(?,?,'',?,0,?,?,?,?)");
    db.exec("BEGIN");
    for (let i = 0; i < 1200; i++) ins.run(owner, `F${i}`, "fait", old, old, old, old);
    for (let i = 0; i < 10; i++) ins.run(owner, `O${i}`, "a_faire", null, null, old, old);
    db.exec("COMMIT");
    expect(sweepArchives(db)).toBe(1200);
    expect((db.prepare("SELECT count(*) n FROM tasks WHERE archived_at IS NULL").get() as { n: number }).n).toBe(10);
    // Le balayage passe par l'index partiel des tâches à archiver.
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE archived_at IS NULL AND archive_from IS NOT NULL AND archive_from <= ?").all("x") as { detail: string }[];
    expect(plan.map((p) => p.detail).join(" ")).toContain("tasks_to_archive");
  });

  it("bilan de la semaine : commence au premier jour choisi", async () => {
    const { app, alice } = await setup();
    const today = (await call(app, alice, "GET", "/api/calendar/context")).json().today as string;
    const dow = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    await call(app, alice, "PATCH", "/api/auth/preferences", { firstDayOfWeek: dow });
    expect((await call(app, alice, "GET", "/api/tasks/semaine")).json().weekStart).toBe(today);
    await call(app, alice, "PATCH", "/api/auth/preferences", { firstDayOfWeek: (dow % 7) + 1 }); // demain : la semaine a commencé il y a 6 jours
    const w = (await call(app, alice, "GET", "/api/tasks/semaine")).json();
    expect(w.weekEnd).toBe(today);
  });
});

describe("migration 17 (archivage)", () => {
  it("date le début du délai des tâches déjà terminées ; les ouvertes restent sans délai", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id < 17)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "x", "0.15.2");
    }
    db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES('a','x','user','2026-01-01T00:00:00.000Z')").run();
    const ins = db.prepare("INSERT INTO tasks(owner_id,title,description,status,important,done_at,cancelled_at,created_at,updated_at) VALUES(1,?,'',?,0,?,?,'2026-01-01T00:00:00.000Z','2026-01-02T00:00:00.000Z')");
    ins.run("faite", "fait", "2026-03-01T10:00:00.000Z", null);
    ins.run("annulee", "a_faire", null, "2026-03-02T10:00:00.000Z");
    ins.run("ouverte", "en_cours", null, null);
    ins.run("faite puis annulee", "fait", "2026-03-01T10:00:00.000Z", "2026-03-05T10:00:00.000Z");
    expect(migrate(db, { dataDir: null, appVersion: "0.16.0" }).applied).toContain(17);
    const rows = db.prepare("SELECT title, archive_from, archived_at FROM tasks ORDER BY id").all();
    expect(rows).toEqual([
      { title: "faite", archive_from: "2026-03-01T10:00:00.000Z", archived_at: null },
      { title: "annulee", archive_from: "2026-03-02T10:00:00.000Z", archived_at: null },
      { title: "ouverte", archive_from: null, archived_at: null },
      { title: "faite puis annulee", archive_from: "2026-03-05T10:00:00.000Z", archived_at: null },
    ]);
  });
});
