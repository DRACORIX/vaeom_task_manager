import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveEvent } from "@vaeom/shared";
import { describe, expect, it, vi } from "vitest";
import { concernedBy, sweepArchives } from "../src/archive.js";
import { ensureAdmin, takeFirstAccess } from "../src/bootstrap.js";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { TASK_SQL } from "../src/tasks.js";
import { rememberLocalAdmin } from "../src/users.js";
import { ORIGIN, auth, cookieOf, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/*
 * Raccords entre les lots de la v0.16.0 : archivage (A1), attribution multiple (A2), journal et temps réel (B),
 * noms lisibles (C). Chaque raccord a son test ici.
 */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const ids = (list: { id: number }[]) => list.map((t) => t.id);
const DAY = 86_400_000;
const later = (ms: number) => new Date(Date.now() + ms);

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const names = ["julien.resp", "julie.m", "paul.m", "hors.equipe"];
  const sessions: Session[] = [];
  for (const u of names) sessions.push(await createUser(app, db, u));
  const [julien, julie, paul, dehors] = sessions as [Session, Session, Session, Session];
  const [jn, je, pl, hx] = names.map((u) => idOf(db, u)) as [number, number, number, number];
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jn}`, { role: "responsable", perms: 63 });
  for (const id of [je, pl]) await call(app, admin, "PUT", `/api/teams/${team.id}/members/${id}`, { role: "membre", perms: 3 }); // voir + ajouter
  return { ...ctx, admin, julien, julie, paul, dehors, jn, je, pl, hx, team };
}

/**
 * Espionne le bus temps réel. Une connexion fictive est ouverte : sans personne à l'écoute, l'archivage ne calcule
 * même pas les personnes concernées (économie). Renvoie, par appel, le type et les personnes visées.
 */
function spyBus(app: Ctx["app"]) {
  app.events.open(-1, "espion");
  const spy = vi.spyOn(app.events, "publish");
  const calls = () => spy.mock.calls.map(([users, ev]) => ({ type: (ev as LiveEvent).type, users: [...users] }));
  /** Personnes ayant reçu ce type de signal (tous appels confondus). */
  const got = (type: string) => new Set(calls().filter((c) => c.type === type).flatMap((c) => c.users));
  return { spy, calls, got };
}

/** Plan d'exécution : jamais de balayage complet d'une table métier (seules les tables virtuelles json_each sont parcourues). */
function fullScans(db: Ctx["db"], sql: string, ...args: unknown[]) {
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(args as never[])) as { detail: string }[];
  return plan.map((r) => r.detail).filter((d) => /^SCAN /.test(d) && !d.includes("json_each"));
}

describe("A1 × A2 : « à décider », mes tâches et bilan sans les tâches archivées", () => {
  it("une attribution en attente de réponse disparaît de « à décider » quand la tâche est archivée, et revient restaurée", async () => {
    const { app, julien, julie, team, je } = await setup();
    await call(app, julien, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Inventaire", teamId: team.id, assigneeIds: [je], date: "2026-12-07" })).json();
    expect(ids((await call(app, julie, "GET", "/api/tasks/a-decider")).json())).toEqual([t.id]);
    // Faite par l'auteur alors que Julie n'a pas répondu : archivée tout de suite (délai de l'auteur).
    expect((await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json().archivedAt).not.toBeNull();
    expect((await call(app, julie, "GET", "/api/tasks/a-decider")).json()).toEqual([]);
    expect(ids((await call(app, julie, "GET", "/api/tasks")).json())).not.toContain(t.id);
    expect(ids((await call(app, julie, "GET", `/api/tasks?team=${team.id}`)).json())).not.toContain(t.id);
    // Restaurée : de nouveau à décider pour Julie.
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
    expect(ids((await call(app, julie, "GET", "/api/tasks/a-decider")).json())).toEqual([t.id]);
  });

  it("bilan : « à faire » hors archives ; « faites » compte les tâches faites cette semaine même archivées aussitôt", async () => {
    const { app, julie } = await setup();
    await call(app, julie, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const today = new Date().toISOString().slice(0, 10);
    const a = (await call(app, julie, "POST", "/api/tasks", { title: "Faite", date: today })).json();
    await call(app, julie, "POST", "/api/tasks", { title: "Ouverte", date: today });
    await call(app, julie, "PATCH", `/api/tasks/${a.id}`, { status: "fait" });
    expect((await call(app, julie, "GET", "/api/tasks/archives")).json().items.map((x: { id: number }) => x.id)).toEqual([a.id]);
    expect((await call(app, julie, "GET", "/api/tasks/semaine")).json()).toMatchObject({ todo: 1, done: 1 });
  });

  it("plans d'exécution avec le filtre archived_at : « à décider », bilan, personnes concernées, balayage, tous indexés", async () => {
    const { db } = await setup();
    // Sans ANALYZE : heuristiques de SQLite pour de grandes tables (une base de test minuscule fausserait les plans).
    const { SELECT, MINE, MY_TURN } = TASK_SQL;
    expect(fullScans(db, `${SELECT} AND t.archived_at IS NULL AND ${MY_TURN} ORDER BY t.due_date LIMIT 100`, 1)).toEqual([]);
    const base = `SELECT count(*) n FROM tasks t WHERE ${MINE} AND t.cancelled_at IS NULL`;
    expect(fullScans(db, `${base} AND t.archived_at IS NULL AND t.status <> 'fait' AND t.due_date IS NOT NULL AND t.due_date <= ?`, 1, "2026-12-01")).toEqual([]);
    expect(fullScans(db, `${base} AND t.status = 'fait' AND t.done_at >= ? AND t.done_at < ?`, 1, "a", "b")).toEqual([]);
    expect(fullScans(db, `SELECT * FROM tasks t WHERE t.archived_at IS NULL AND t.archive_from IS NOT NULL AND t.archive_from <= ?`, "x")).toEqual([]);
    // concernedBy : vérifié sur sa propre requête via une exécution réelle (aucune erreur) et le plan de la branche « partages ».
    expect(concernedBy(db, [])).toEqual([]);
    expect(fullScans(db, `WITH ids(id) AS (SELECT value FROM json_each(?1)) SELECT s.grantee_id FROM tasks t JOIN calendar_shares s ON s.owner_id = t.owner_id
      WHERE t.id IN ids AND +t.team_id IS NULL AND s.accepted_at IS NOT NULL AND (s.perms & 1) = 1`, "[1]")).toEqual([]);
  });
});

describe("A2 × C : noms des attributions par displayName", () => {
  it("l'admin local qui attribue (et s'attribue) s'affiche « Administrateur », jamais son identifiant technique", async () => {
    const { app, db } = await makeApp();
    const dir = mkdtempSync(join(tmpdir(), "vaeom-raccord-"));
    await ensureAdmin(db, dir);
    rememberLocalAdmin(db);
    const txt = takeFirstAccess(dir)!;
    const field = (label: string) => txt.split("\n").find((l) => l.trim().startsWith(label))!.split(": ")[1]!.trim();
    const username = field("Identifiant");
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password: field("Mot de passe") } });
    const adm = { cookie: cookieOf(r), csrf: r.json().csrfToken as string };
    const admId = r.json().id as number;
    const alice = await createUser(app, db, "alice");
    const aliceId = idOf(db, "alice");
    const team = (await call(app, adm, "POST", "/api/admin/teams", { name: "Juridique" })).json();
    // L'administrateur ne s'ajoute pas lui-même (S-11) : membre posé en base.
    db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,'membre',63,?)").run(team.id, admId, new Date().toISOString());
    expect((await call(app, adm, "PUT", `/api/teams/${team.id}/members/${aliceId}`, { role: "membre", perms: 63 })).statusCode).toBeLessThan(300);
    const t = (await call(app, adm, "POST", "/api/tasks", { title: "Contrat", teamId: team.id, assigneeIds: [admId, aliceId] })).json();
    expect(t.assignees).toHaveLength(2);
    const seen = (await call(app, alice, "GET", "/api/tasks/a-decider")).json()[0];
    const mine = seen.assignees.find((a: { assigneeId: number }) => a.assigneeId === aliceId);
    const his = seen.assignees.find((a: { assigneeId: number }) => a.assigneeId === admId);
    expect(mine.byName).toBe("Administrateur");
    expect(his.assigneeName).toBe("Administrateur");
    expect(seen.ownerName).toBe("Administrateur");
    expect(JSON.stringify(seen)).not.toContain(username);
    const notifs = JSON.stringify((await call(app, alice, "GET", "/api/notifications")).json());
    expect(notifs).toContain("Administrateur vous a attribué");
    expect(notifs).not.toContain(username);
  });
});

describe("A2 × B : signaux temps réel des attributions", () => {
  it("chaque personne attribuée reçoit le signal ; ajoutées et retirées sont prévenues ; les autres non", async () => {
    const { app, julien, team, jn, je, pl, hx } = await setup();
    const bus = spyBus(app);
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Inventaire", teamId: team.id, assigneeIds: [je, pl] })).json();
    for (const u of [je, pl]) {
      expect(bus.got("notifications")).toContain(u);
      expect(bus.got("tasks")).toContain(u);
    }
    expect(bus.got("tasks")).not.toContain(hx);
    bus.spy.mockClear();
    // Julie retirée, Julien (soi-même : pas de notification) ajouté, Paul inchangé.
    expect((await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [pl, jn] })).statusCode).toBe(200);
    // Temps réel partout : toute personne qui voit la tâche relit (dont Julie, retirée, qui la voyait) ; personne d'autre.
    expect(bus.got("tasks")).toEqual(new Set([je, jn, pl]));
    expect(bus.got("notifications")).toEqual(new Set([je])); // sa cloche perd la notification d'attribution
  });
});

describe("A1 × B : archivage, restauration et balayage signalés aux personnes concernées", () => {
  it("archivage immédiat et restauration : propriétaire, membres avec « voir » et attribués, une fois ; personne d'autre", async () => {
    const { app, julien, team, jn, je, pl, hx } = await setup();
    await call(app, julien, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Bilan", teamId: team.id, assigneeIds: [je] })).json();
    const bus = spyBus(app);
    await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    const archiving = bus.calls().filter((c) => c.type === "tasks" && c.users.includes(pl));
    expect(archiving).toHaveLength(1);
    expect(new Set(archiving[0]!.users)).toEqual(new Set([jn, je, pl]));
    expect(bus.got("tasks")).not.toContain(hx);
    bus.spy.mockClear();
    await call(app, julien, "POST", `/api/tasks/${t.id}/restaurer`);
    expect(bus.calls()).toEqual([{ type: "tasks", users: expect.arrayContaining([jn, je, pl]) }]);
    expect(bus.got("tasks")).not.toContain(hx);
  });

  it("balayage : un seul signal par passage, chaque personne une fois, calculé pour tout le lot", async () => {
    const { app, db, julien, julie, dehors, team, jn, je, pl, hx } = await setup();
    const a = (await call(app, julien, "POST", "/api/tasks", { title: "A", teamId: team.id })).json();
    const b = (await call(app, julien, "POST", "/api/tasks", { title: "B", teamId: team.id, assigneeIds: [pl] })).json();
    const c = (await call(app, julie, "POST", "/api/tasks", { title: "Perso Julie" })).json();
    const d = (await call(app, dehors, "POST", "/api/tasks", { title: "Perso hors équipe, ouverte" })).json();
    for (const [s, t] of [[julien, a], [julien, b], [julie, c]] as const) await call(app, s, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    const bus = spyBus(app);
    const prep = vi.spyOn(db, "prepare");
    expect(sweepArchives(db, later(8 * DAY))).toBe(3);
    // Requêtes bornées : l'archivage par lot, puis les personnes concernées en une seule requête (pas de N+1).
    expect(prep.mock.calls.length).toBeLessThanOrEqual(2);
    prep.mockRestore();
    expect(bus.calls()).toHaveLength(1);
    const [only] = bus.calls();
    expect(only!.type).toBe("tasks");
    expect(only!.users.length).toBe(new Set(only!.users).size);
    expect(new Set(only!.users)).toEqual(new Set([jn, je, pl]));
    expect(only!.users).not.toContain(hx);
    expect(ids((await call(app, dehors, "GET", "/api/tasks")).json())).toEqual([d.id]);
    // Passage suivant sans rien à archiver : aucun signal.
    bus.spy.mockClear();
    expect(sweepArchives(db, later(9 * DAY))).toBe(0);
    expect(bus.calls()).toEqual([]);
  });
});

describe("B × C : journal (audit et journal.db) avec noms lisibles", () => {
  it("l'action est recopiée dans journal.db ; audit, événements et requêtes nomment l'admin local « Administrateur »", async () => {
    const { app, db } = await makeApp();
    const dir = mkdtempSync(join(tmpdir(), "vaeom-raccord-"));
    await ensureAdmin(db, dir);
    rememberLocalAdmin(db);
    const txt = takeFirstAccess(dir)!;
    const field = (label: string) => txt.split("\n").find((l) => l.trim().startsWith(label))!.split(": ")[1]!.trim();
    const username = field("Identifiant");
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password: field("Mot de passe") } });
    const adm = { cookie: cookieOf(r), csrf: r.json().csrfToken as string };
    await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password: "mauvais-mot-de-passe" } });
    const audit = (await call(app, adm, "GET", "/api/admin/audit")).json() as { action: string; actor: string; actorName: string | null }[];
    expect(audit.find((x) => x.action === "auth.connexion")).toMatchObject({ actor: username, actorName: "Administrateur" });
    const ev = (await call(app, adm, "GET", "/api/admin/journal/evenements")).json().items as { action: string; actor: string; actorName: string | null; userId: number | null }[];
    expect(ev.find((x) => x.action === "auth.connexion")).toMatchObject({ actorName: "Administrateur" });
    // Échec de connexion (sans session) : nom retrouvé par l'identifiant tenté.
    expect(ev.find((x) => x.action === "auth.echec")).toMatchObject({ userId: null, actorName: "Administrateur" });
    const req = (await call(app, adm, "GET", "/api/admin/journal/requetes?route=/api/admin/audit")).json().items as { user: string | null }[];
    expect(req.length).toBeGreaterThan(0);
    expect(req.every((x) => x.user === "Administrateur")).toBe(true);
    expect(JSON.stringify(ev.map((x) => x.actorName))).not.toContain(username);
  });
});

describe("migrations 17 puis 18 depuis une base au schéma 16, et base neuve", () => {
  it("16 -> 17 -> 18 : tâche terminée prête à archiver, attribution reprise ; base neuve : 17 et 18 appliquées", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id <= 16)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "x", "0.15.2");
    }
    const ts = "2026-11-20T10:00:00.000Z";
    for (const u of ["a", "b"]) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(u, "h", "user", ts);
    db.prepare("INSERT INTO teams(name,created_at) VALUES('T',?)").run(ts);
    db.prepare(`INSERT INTO tasks(owner_id,team_id,title,status,done_at,created_at,updated_at,assignee_id,assigned_by,assign_state,assigned_at)
      VALUES(1,1,'Faite et attribuée','fait',?,?,?,2,1,'acceptee',?)`).run(ts, ts, ts, ts);
    expect(migrate(db, { dataDir: null, appVersion: "0.16.0" }).applied.slice(0, 4)).toEqual([17, 18, 19, 20]); // puis les suivantes (21…)
    expect(db.prepare("SELECT archive_from, archived_at, assignee_id FROM tasks").get()).toEqual({ archive_from: ts, archived_at: null, assignee_id: null });
    expect(db.prepare("SELECT user_id, state FROM task_assignees").all()).toEqual([{ user_id: 2, state: "acceptee" }]);
    expect(sweepArchives(db, new Date(Date.parse(ts) + 8 * DAY))).toBe(1);

    const fresh = openDb(":memory:");
    expect(migrate(fresh, { dataDir: null, appVersion: "0.16.0" }).applied.filter((id) => id >= 17 && id <= 20)).toEqual([17, 18, 19, 20]);
  });
});
