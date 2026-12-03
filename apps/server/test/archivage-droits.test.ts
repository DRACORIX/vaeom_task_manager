import { ALL_PERMS, DEFAULT_MEMBER_PERMS, type LiveEvent, PERM, TEAM_PERMS, type Task } from "@vaeom/shared";
import { describe, expect, it, vi } from "vitest";
import { sweepArchives } from "../src/archive.js";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { UNDO_TTL_MS } from "../src/move-undo.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/*
 * Lot « archivage » (décisions du 2026-11-30) : droit « Archiver, restaurer » (bit 128) séparé de « Supprimer, annuler »
 * (bit 16), migration 23 (qui avait 16 reçoit 128), restauration par la personne qui a archivé (archived_by), et
 * « Annuler l'action » d'un déplacement qui remet les attributions exactement comme avant.
 */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (app: Ctx["app"], s: Session, method: Method, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const archivedBy = (db: Ctx["db"], id: number) => (db.prepare("SELECT archived_by b FROM tasks WHERE id=?").get(id) as { b: number | null }).b;

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const s: Record<string, Session> = {};
  for (const u of ["carl", "sup", "arc", "anne", "chef", "zed"]) s[u] = await createUser(app, db, u);
  const id = (u: string) => idOf(db, u);
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Atelier" })).json() as { id: number };
  const put = (u: string, perms: number, role = "membre") => call(app, admin, "PUT", `/api/teams/${team.id}/members/${id(u)}`, { role, perms });
  await put("carl", DEFAULT_MEMBER_PERMS); // auteur des tâches
  await put("sup", PERM.voir | PERM.supprimer); // « Supprimer, annuler » seul
  await put("arc", PERM.voir | PERM.archiver); // « Archiver, restaurer » seul
  await put("anne", DEFAULT_MEMBER_PERMS | PERM.replanifier); // ni l'un ni l'autre
  await put("chef", 0, "responsable");
  return { ...ctx, admin, ...(s as Record<"carl" | "sup" | "arc" | "anne" | "chef" | "zed", Session>), id, team, put };
}

const newTask = async (c: Awaited<ReturnType<typeof setup>>, by: Session, extra: Record<string, unknown> = {}) =>
  (await call(c.app, by, "POST", "/api/tasks", { title: "Commande", teamId: c.team.id, ...extra })).json() as Task;

describe("droit « Archiver, restaurer » (bit 128), séparé de « Supprimer, annuler » (bit 16)", () => {
  it("définition : bit 128, libellés distincts, ALL_PERMS = 255, un responsable a tout", async () => {
    expect(PERM.archiver).toBe(128);
    expect(ALL_PERMS).toBe(255);
    expect(TEAM_PERMS.find((p) => p.id === "supprimer")!.label).toBe("Supprimer, annuler (tâches des autres)");
    expect(TEAM_PERMS.find((p) => p.id === "archiver")!.label).toBe("Archiver, restaurer (tâches des autres)");
    const c = await setup();
    expect(c.db.prepare("SELECT perms FROM team_members WHERE user_id=?").get(c.id("chef"))).toEqual({ perms: 255 });
    // Hors bornes : refusé (Zod).
    expect((await c.put("anne", 256)).statusCode).toBe(400);
  });

  it("« Supprimer, annuler » seul : supprime et annule la tâche d'un autre, mais ne l'archive ni ne la restaure", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl);
    const u = await newTask(c, c.carl);
    const seen = ((await call(c.app, c.sup, "GET", `/api/tasks?team=${c.team.id}`)).json() as Task[]).find((x) => x.id === t.id)!;
    expect(seen).toMatchObject({ canCancel: true, canDelete: true, canArchive: false });
    const ar = await call(c.app, c.sup, "POST", `/api/tasks/${t.id}/archiver`);
    expect(ar.statusCode).toBe(403);
    expect(ar.json().error).toMatch(/« Archiver, restaurer »/);
    expect((await call(c.app, c.sup, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).json().cancelled).toBe(true);
    // Archivée par l'auteur : sup ne la restaure pas.
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${u.id}/archiver`)).statusCode).toBe(200);
    const listed = ((await call(c.app, c.sup, "GET", `/api/tasks/archives?team=${c.team.id}`)).json() as { items: Task[] }).items.find((x) => x.id === u.id)!;
    expect(listed.canRestore).toBe(false);
    expect((await call(c.app, c.sup, "POST", `/api/tasks/${u.id}/restaurer`)).statusCode).toBe(403);
    expect((await call(c.app, c.sup, "DELETE", `/api/tasks/${u.id}`)).statusCode).toBe(204); // ménage des archives : « Supprimer »
  });

  it("« Archiver, restaurer » seul : archive et restaure la tâche d'un autre, mais ne la supprime ni ne l'annule", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl);
    const seen = ((await call(c.app, c.arc, "GET", `/api/tasks?team=${c.team.id}`)).json() as Task[]).find((x) => x.id === t.id)!;
    expect(seen).toMatchObject({ canCancel: false, canDelete: false, canArchive: true });
    const del = await call(c.app, c.arc, "DELETE", `/api/tasks/${t.id}`);
    expect(del.statusCode).toBe(403);
    expect(del.json().error).toMatch(/« Supprimer, annuler »/);
    expect((await call(c.app, c.arc, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).statusCode).toBe(403);
    expect((await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    // Archivée par l'auteur cette fois : arc la restaure quand même (son droit).
    expect((await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/restaurer`)).json().archivedAt).toBeNull();
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect((await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
  });

  it("sa propre tâche : « Ajouter » suffit (inchangé) ; un responsable a tout", async () => {
    const c = await setup();
    const own = await newTask(c, c.anne);
    expect(own).toMatchObject({ canCancel: true, canDelete: true, canArchive: true });
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${own.id}/archiver`)).statusCode).toBe(200);
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${own.id}/restaurer`)).statusCode).toBe(200);
    const t = await newTask(c, c.carl);
    expect((await call(c.app, c.chef, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect((await call(c.app, c.chef, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
    expect((await call(c.app, c.chef, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).statusCode).toBe(200);
    expect((await call(c.app, c.chef, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
    // Ni l'un ni l'autre : rien sur la tâche d'un autre.
    const v = await newTask(c, c.carl);
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${v.id}/archiver`)).statusCode).toBe(403);
  });

  it("partage de calendrier personnel : inchangé (archiver = « Modifier »), le bit 128 n'y existe pas", async () => {
    const c = await setup();
    const share = (await call(c.app, c.carl, "POST", "/api/shares", { userId: c.id("zed"), perms: 255 })).statusCode;
    expect(share).toBe(400); // borne 63 conservée
    const sid = (await call(c.app, c.carl, "POST", "/api/shares", { userId: c.id("zed"), perms: PERM.voir | PERM.modifier })).json().id as number;
    await call(c.app, c.zed, "POST", `/api/shares/${sid}/accepter`);
    const t = (await call(c.app, c.carl, "POST", "/api/tasks", { title: "Perso" })).json() as Task;
    expect((await call(c.app, c.zed, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect((await call(c.app, c.zed, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
  });
});

describe("migration 23 : qui avait « Supprimer » reçoit « Archiver » ; archived_by", () => {
  it("membres et invitations en attente : 16 → 16|128, les autres inchangés ; CHECK élargi à 255 ; audit", () => {
    const db = openDb(":memory:");
    migrate(db, { dataDir: null, appVersion: "0.19.2", list: migrations.filter((m) => m.id <= 22) });
    const ts = "2026-11-01T00:00:00.000Z";
    for (const u of ["a", "b", "c", "d", "e"]) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(u, "h", "user", ts);
    db.prepare("INSERT INTO teams(name,created_at) VALUES('Compta',?)").run(ts);
    db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(1,1,'responsable',127,?),(1,2,'membre',23,?),(1,3,'membre',7,?),(1,4,'membre',0,?)").run(ts, ts, ts, ts);
    db.prepare("INSERT INTO team_invitations(team_id,user_id,role,perms,invited_by,created_at) VALUES(1,5,'membre',17,1,?)").run(ts);
    expect(() => db.prepare("UPDATE team_members SET perms=255 WHERE user_id=4").run()).toThrow(); // ancien CHECK 0..127
    db.prepare("INSERT INTO tasks(id,owner_id,team_id,title,status,created_at,updated_at,archived_at) VALUES(1,2,1,'Vieille','fait',?,?,?)").run(ts, ts, ts);

    expect(migrate(db, { dataDir: null, appVersion: "0.20.0" }).applied).toEqual(migrations.filter((m) => m.id >= 23).map((m) => m.id));
    expect(db.prepare("SELECT user_id, perms FROM team_members ORDER BY user_id").all()).toEqual([
      { user_id: 1, perms: 255 }, { user_id: 2, perms: 23 | 128 }, { user_id: 3, perms: 7 }, { user_id: 4, perms: 0 },
    ]);
    expect(db.prepare("SELECT perms FROM team_invitations").get()).toEqual({ perms: 17 | 128 });
    const rows = db.prepare("SELECT actor, ip, detail FROM audit WHERE action='equipe.droits_reprise' ORDER BY id").all() as { detail: string }[];
    expect(rows.map((r) => r.detail)).toEqual([
      "Compta : a (responsable, 255) : « Archiver, restaurer » ajouté par la mise à jour (avait « Supprimer »)",
      "Compta : b (membre, 151) : « Archiver, restaurer » ajouté par la mise à jour (avait « Supprimer »)",
    ]);
    for (const r of rows) expect(r).toMatchObject({ actor: null, ip: null });
    // Nouvelle borne, index conservé, archived_by nul pour l'existant.
    db.prepare("UPDATE team_members SET perms=255 WHERE user_id=4").run();
    expect(() => db.prepare("UPDATE team_members SET perms=256 WHERE user_id=4").run()).toThrow();
    expect(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='index' AND name IN ('team_members_user','tasks_archived_by')").get()).toEqual({ n: 2 });
    expect(db.prepare("SELECT archived_by FROM tasks WHERE id=1").get()).toEqual({ archived_by: null });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});

describe("restauration par la personne qui a archivé (archived_by)", () => {
  it("bouton « Archiver » : archived_by posé ; effacé à la restauration ; le balayage le laisse NULL", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl);
    await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/archiver`);
    expect(archivedBy(c.db, t.id)).toBe(c.id("arc"));
    await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/restaurer`);
    expect(archivedBy(c.db, t.id)).toBeNull();
    // Faite, délai d'une semaine : archivée par le balayage, personne n'est noté.
    await call(c.app, c.carl, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    expect(sweepArchives(c.db, new Date(Date.now() + 30 * 864e5))).toBe(1);
    expect(c.db.prepare("SELECT archived_at IS NOT NULL a, archived_by b FROM tasks WHERE id=?").get(t.id)).toEqual({ a: 1, b: null });
  });

  it("S-61 : passage à « fait » archivé aussitôt (règle « immédiatement » de l'auteur) par une personne sans « Archiver » : archivage de la règle, sans droit de restaurer pour elle", async () => {
    const c = await setup();
    await call(c.app, c.carl, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const t = await newTask(c, c.carl, { assigneeIds: [c.id("anne")] });
    // Anne, attribuée, sans « Archiver » : elle marque la tâche faite, qui part aussitôt aux archives (règle de Carl),
    // mais l'archivage ne lui est pas attribué : elle n'obtient pas le droit de restaurer (audit S-61).
    const done = (await call(c.app, c.anne, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json() as Task;
    expect(done.archivedAt).not.toBeNull();
    expect(done.canRestore).toBe(false); // indicateur calculé par le serveur
    expect(archivedBy(c.db, t.id)).toBeNull();
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    // Une autre personne sans le droit : non plus.
    const other = await createUser(c.app, c.db, "olga");
    await c.put("olga", DEFAULT_MEMBER_PERMS);
    expect((await call(c.app, other, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    // L'auteur la restaure.
    const r = await call(c.app, c.carl, "POST", `/api/tasks/${t.id}/restaurer`);
    expect(r.statusCode).toBe(200);
    expect(r.json().archivedAt).toBeNull();
    expect(archivedBy(c.db, t.id)).toBeNull();
    expect(c.db.prepare("SELECT count(*) n FROM audit WHERE action='tache.restauree' AND detail=?").get(`tâche #${t.id}`)).toEqual({ n: 1 });
    // Rouverte : plus d'archive ni d'auteur d'archivage.
    expect((await call(c.app, c.carl, "PATCH", `/api/tasks/${t.id}`, { status: "a_faire" })).json().archivedAt).toBeNull();
    expect(archivedBy(c.db, t.id)).toBeNull();
  });

  it("S-61 : annulation archivée aussitôt par un membre « Supprimer » sans « Archiver » : il ne la restaure pas ; avec « Archiver », si", async () => {
    const c = await setup();
    await call(c.app, c.carl, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const t = await newTask(c, c.carl);
    expect((await call(c.app, c.sup, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).json().archivedAt).not.toBeNull();
    expect(archivedBy(c.db, t.id)).toBeNull();
    expect((await call(c.app, c.sup, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    // L'auteur archive lui-même (règle « immédiatement ») : l'archivage lui est attribué.
    const u = await newTask(c, c.carl);
    await call(c.app, c.carl, "PATCH", `/api/tasks/${u.id}`, { status: "fait" });
    expect(archivedBy(c.db, u.id)).toBe(c.id("carl"));
  });

  it("refusée après la perte de « voir » ou la sortie de l'équipe (même pour l'auteur de la tâche)", async () => {
    const c = await setup();
    await call(c.app, c.carl, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const a = await newTask(c, c.carl, { assigneeIds: [c.id("anne")] });
    const b = await newTask(c, c.carl);
    await call(c.app, c.anne, "PATCH", `/api/tasks/${a.id}`, { status: "fait" });
    await call(c.app, c.carl, "POST", `/api/tasks/${b.id}/archiver`);
    expect(archivedBy(c.db, b.id)).toBe(c.id("carl"));
    await c.put("anne", 0); // plus aucun droit, donc plus « voir »
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${a.id}/restaurer`)).statusCode).toBe(404);
    // Carl, auteur, sorti de l'équipe : il ne voit plus la tâche d'équipe (S-29), ni ne la restaure.
    await call(c.app, c.admin, "DELETE", `/api/teams/${c.team.id}/members/${c.id("carl")}`);
    const r = await call(c.app, c.carl, "POST", `/api/tasks/${b.id}/restaurer`);
    expect(r.statusCode).toBe(404);
    expect(c.db.prepare("SELECT archived_at IS NOT NULL a FROM tasks WHERE id=?").get(b.id)).toEqual({ a: 1 });
  });
});

type Assignee = { task_id: number; user_id: number; state: string; state_at: string | null; prop_date: string | null; prop_start: string | null; prop_end: string | null; prop_by: number | null };
const assigneesOf = (db: Ctx["db"], id: number) =>
  db.prepare("SELECT task_id, user_id, state, state_at, prop_date, prop_start, prop_end, prop_by FROM task_assignees WHERE task_id=? ORDER BY user_id").all(id) as Assignee[];
// Cloche des personnes attribuées (celle de qui déplace est marquée lue par son propre geste, comme avant).
const notifsOf = (db: Ctx["db"], id: number, mover: number) =>
  db.prepare("SELECT id, user_id, kind, actor_id, detail, created_at, read_at FROM notifications WHERE task_id=? AND user_id<>? ORDER BY id").all(id, mover);

describe("« Annuler l'action » d'un déplacement : attributions remises exactement", () => {
  async function moved() {
    const c = await setup();
    const olga = await createUser(c.app, c.db, "olga");
    await c.put("olga", DEFAULT_MEMBER_PERMS);
    const t = await newTask(c, c.carl, { assigneeIds: [c.id("anne"), c.id("olga")], date: "2026-12-07", startTime: "09:00", endTime: "10:00",
      reminders: [{ anchor: "debut", offsetMinutes: 15, urgency: "normal" }] });
    await call(c.app, c.anne, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" });
    await call(c.app, olga, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-08", startTime: "14:00" });
    const before = { assignees: assigneesOf(c.db, t.id), notifs: notifsOf(c.db, t.id, c.id("carl")),
      task: c.db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(t.id),
      rem: c.db.prepare("SELECT id, fire_at, dismissed_at FROM reminders WHERE task_id=?").all(t.id) };
    const m = (await call(c.app, c.carl, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-09", startTime: "11:00", endTime: "12:00" })).json() as Task;
    expect(m.date).toBe("2026-12-09");
    return { ...c, olga, t, before };
  }

  it("le déplacement re-propose ; le retour arrière remet état, réponse et créneau, sans nouvelle notification", async () => {
    const c = await moved();
    expect(assigneesOf(c.db, c.t.id).map((a) => a.state)).toEqual(["proposee", "proposee"]);
    expect(notifsOf(c.db, c.t.id, c.id("carl"))).not.toEqual(c.before.notifs); // « replanifiée » envoyées
    const r = await call(c.app, c.carl, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ date: "2026-12-07", startTime: "09:00", endTime: "10:00" });
    expect(assigneesOf(c.db, c.t.id)).toEqual(c.before.assignees);
    expect(c.db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(c.t.id)).toEqual(c.before.task);
    expect(c.db.prepare("SELECT id, fire_at, dismissed_at FROM reminders WHERE task_id=?").all(c.t.id)).toEqual(c.before.rem);
    expect(notifsOf(c.db, c.t.id, c.id("carl"))).toEqual(c.before.notifs);
    expect(c.db.prepare("SELECT count(*) n FROM audit WHERE action='tache.deplacement_annule'").get()).toEqual({ n: 1 });
    // Usage unique.
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`)).statusCode).toBe(409);
  });

  it("refusé : par une autre personne (même avec « replanifier »), sans corps vide, après expiration, ou si la tâche a changé", async () => {
    const c = await moved();
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`)).statusCode).toBe(409);
    expect((await call(c.app, c.zed, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`)).statusCode).toBe(404);
    // Le client ne peut rien imposer (liste de personnes, états) : corps refusé.
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`, { assignees: [] })).statusCode).toBe(400);
    // La copie de Carl est toujours là (les refus ne la consomment pas)… jusqu'à ce que la tâche change.
    await call(c.app, c.anne, "POST", `/api/tasks/${c.t.id}/attribution`, { action: "accepter" });
    const stale = await call(c.app, c.carl, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatch(/a changé/);

    // Expiration.
    const d = await moved();
    vi.useFakeTimers({ now: Date.now() + UNDO_TTL_MS + 1000, toFake: ["Date"] });
    try {
      expect((await call(d.app, d.carl, "POST", `/api/tasks/${d.t.id}/annuler-deplacement`)).statusCode).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refusé à qui a perdu « replanifier » depuis, et sur une tâche archivée", async () => {
    const c = await setup();
    const t = await newTask(c, c.anne, { date: "2026-12-07" });
    await call(c.app, c.anne, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-10" });
    await call(c.app, c.anne, "POST", `/api/tasks/${t.id}/archiver`);
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${t.id}/annuler-deplacement`)).statusCode).toBe(409);
    const u = await newTask(c, c.carl, { date: "2026-12-07" });
    await call(c.app, c.anne, "PATCH", `/api/tasks/${u.id}`, { date: "2026-12-10" });
    await c.put("anne", PERM.voir);
    expect((await call(c.app, c.anne, "POST", `/api/tasks/${u.id}/annuler-deplacement`)).statusCode).toBe(403);
  });

  it("temps réel : signal « tasks » aux personnes qui voient la tâche, « notifications » aux attribuées ; rien pour les autres", async () => {
    const c = await moved();
    c.app.events.open(-1, "espion");
    const spy = vi.spyOn(c.app.events, "publish");
    const got = (type: string) => new Set(spy.mock.calls.filter(([, e]) => (e as LiveEvent).type === type).flatMap(([u]) => [...u]));
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${c.t.id}/annuler-deplacement`)).statusCode).toBe(200);
    const viewers = ["carl", "sup", "arc", "anne", "chef", "olga"].map(c.id);
    expect(got("tasks")).toEqual(new Set(viewers));
    expect(got("notifications")).toEqual(new Set([c.id("anne"), c.id("olga")]));
    expect(got("tasks").has(c.id("zed"))).toBe(false);
  });
});

describe("temps réel : archiver et restaurer (nouveaux droits)", () => {
  it("signal « tasks » aux seules personnes qui voient la tâche", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl);
    c.app.events.open(-1, "espion");
    const spy = vi.spyOn(c.app.events, "publish");
    const got = () => new Set(spy.mock.calls.filter(([, e]) => (e as LiveEvent).type === "tasks").flatMap(([u]) => [...u]));
    const viewers = new Set(["carl", "sup", "arc", "anne", "chef"].map(c.id));
    expect((await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect(got()).toEqual(viewers);
    spy.mockClear();
    expect((await call(c.app, c.sup, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    expect(got()).toEqual(new Set()); // refus : aucun signal
    expect((await call(c.app, c.arc, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
    expect(got()).toEqual(viewers);
  });
});

describe("revue de sécurité du lot archivage", () => {
  it("retour arrière : un rappel reporté après le déplacement garde son report", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl, { date: "2026-12-07", startTime: "09:00", endTime: "10:00" });
    // Anne pose son propre rappel sur la tâche de Carl.
    await call(c.app, c.anne, "PATCH", `/api/tasks/${t.id}`, { reminders: [{ anchor: "debut", offsetMinutes: 15, urgency: "normal" }] });
    const rid = (c.db.prepare("SELECT id FROM reminders WHERE task_id=? AND user_id=?").get(t.id, c.id("anne")) as { id: number }).id;
    await call(c.app, c.carl, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-09" });
    expect((await call(c.app, c.anne, "POST", `/api/reminders/${rid}/snooze`, { minutes: 60 })).statusCode).toBe(204);
    const snoozed = c.db.prepare("SELECT fire_at, dismissed_at FROM reminders WHERE id=?").get(rid);
    expect((await call(c.app, c.carl, "POST", `/api/tasks/${t.id}/annuler-deplacement`)).statusCode).toBe(200);
    expect(c.db.prepare("SELECT fire_at, dismissed_at FROM reminders WHERE id=?").get(rid)).toEqual(snoozed);
    expect((await call(c.app, c.carl, "GET", `/api/tasks?team=${c.team.id}`)).json()[0].date).toBe("2026-12-07");
  });

  it("retour arrière : contre-proposition d'une personne supprimée depuis = prop_by NULL (comme ON DELETE SET NULL), pas d'erreur 500", async () => {
    const c = await setup();
    const t = await newTask(c, c.carl, { date: "2026-12-07", startTime: "09:00", endTime: "10:00" });
    // Le responsable attribue la tâche à Anne et lui propose une autre date : il est partie (prop_by).
    await call(c.app, c.chef, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [c.id("anne")] });
    expect((await call(c.app, c.chef, "POST", `/api/tasks/${t.id}/attribution`, { assigneeId: c.id("anne"), action: "proposer", date: "2026-12-08" })).statusCode).toBe(200);
    expect(c.db.prepare("SELECT prop_by FROM task_assignees WHERE task_id=?").get(t.id)).toEqual({ prop_by: c.id("chef") });
    await call(c.app, c.carl, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-09" });
    c.db.prepare("DELETE FROM users WHERE id=?").run(c.id("chef"));
    const r = await call(c.app, c.carl, "POST", `/api/tasks/${t.id}/annuler-deplacement`);
    expect(r.statusCode).toBe(200);
    expect(c.db.prepare("SELECT state, prop_date, prop_by FROM task_assignees WHERE task_id=?").get(t.id)).toEqual({ state: "proposee", prop_date: "2026-12-08", prop_by: null });
    expect(c.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("droits d'équipe : écriture refusée (409) à un onglet d'avant la mise à jour (version absente ou différente)", async () => {
    const c = await setup();
    const url = `/api/teams/${c.team.id}/members/${c.id("anne")}`;
    const put = (headers: Record<string, string>) =>
      c.app.inject({ method: "PUT", url, headers: { ...auth(c.admin), ...headers }, payload: { role: "membre", perms: 7 } });
    const old = auth(c.admin) as Record<string, string>;
    delete old["x-vaeom-version"];
    const missing = await c.app.inject({ method: "PUT", url, headers: old, payload: { role: "membre", perms: 7 } });
    expect(missing.statusCode).toBe(409);
    expect(missing.json().error).toMatch(/rechargez la page/);
    expect((await put({ "x-vaeom-version": "0.19.2" })).statusCode).toBe(409);
    expect(c.db.prepare("SELECT perms FROM team_members WHERE user_id=?").get(c.id("anne"))).toEqual({ perms: DEFAULT_MEMBER_PERMS | PERM.replanifier });
    expect((await put({})).statusCode).toBe(200); // version courante (1.0.0)
    const inv = await c.app.inject({ method: "POST", url: `/api/teams/${c.team.id}/invitations`, headers: old, payload: { userId: c.id("zed"), role: "membre", perms: 3 } });
    expect(inv.statusCode).toBe(409);
    expect((await call(c.app, c.admin, "POST", `/api/teams/${c.team.id}/invitations`, { userId: c.id("zed"), role: "membre", perms: 3 })).statusCode).toBe(201);
  });
});
