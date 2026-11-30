import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { HORIZON_DAYS, MAX_PAST_DAYS, sweepSeries } from "../src/recurrence.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const TODAY = Temporal.Now.plainDateISO("Europe/Paris");
/** Date civile à n jours d'aujourd'hui (fuseau de l'instance). */
const D = (n: number) => TODAY.add({ days: n }).toString();
const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);
const never = { type: "jamais" };
const daily = { freq: "jour", interval: 1, end: never };
type Occ = { id: number; series_date: string; title: string; series_id: number | null; status: string };
const occ = (db: Ctx["db"], seriesId: number) =>
  db.prepare("SELECT id, series_date, title, series_id, status FROM tasks WHERE series_id=? ORDER BY series_date").all(seriesId) as Occ[];
const count = (db: Ctx["db"], sql: string, ...a: (string | number)[]) => (db.prepare(`SELECT count(*) n FROM ${sql}`).get(...a) as { n: number }).n;

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const bob = await createUser(app, db, "bob");
  const zoe = await createUser(app, db, "zoe");
  const eve = await createUser(app, db, "eve");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 | 8 | 16 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: 1 | 2 | 4 | 8 }); // sans « supprimer »
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "zoe")}`, { role: "membre", perms: 1 }); // voir seulement
  for (const u of ["alice", "bob", "zoe"]) {
    const s = { alice, bob, zoe }[u]!;
    const inv = (await call(app, s, "GET", "/api/invitations/mine")).json() as { id: number }[];
    for (const i of inv) await call(app, s, "POST", `/api/invitations/${i.id}/accepter`);
  }
  return { ...ctx, admin, alice, bob, zoe, eve, team };
}

describe("tâches récurrentes : création et génération", () => {
  it("crée la série et ses occurrences jusqu'à l'horizon, en une transaction ; seriesId et résumé exposés ; audit sans contenu", async () => {
    const { app, db, alice } = await setup();
    const res = await call(app, alice, "POST", "/api/tasks", { title: "Relevé secret", date: D(0), startTime: "09:00", endTime: "09:30", checklist: [{ text: "un" }], recurrence: daily });
    expect(res.statusCode).toBe(201);
    const t = res.json();
    expect(t.seriesId).toEqual(expect.any(Number));
    expect(t.recurrenceSummary).toBe("Tous les jours");
    const list = occ(db, t.seriesId);
    expect(list).toHaveLength(HORIZON_DAYS + 1);
    expect(list[0]).toMatchObject({ id: t.id, series_date: D(0) });
    expect(list.at(-1)!.series_date).toBe(D(HORIZON_DAYS));
    // Chaque occurrence est une vraie tâche : liste de contrôle copiée (non cochée), horaires conservés.
    const third = (await call(app, alice, "GET", `/api/tasks?from=${D(2)}&to=${D(2)}`)).json() as { id: number; title: string; startTime: string; checklist: { text: string; done: boolean }[]; seriesId: number; recurrenceSummary: string }[];
    expect(third).toHaveLength(1);
    expect(third[0]).toMatchObject({ title: "Relevé secret", startTime: "09:00", checklist: [{ text: "un", done: false }], seriesId: t.seriesId, recurrenceSummary: "Tous les jours" });
    // Une tâche ordinaire : pas de série.
    expect((await call(app, alice, "POST", "/api/tasks", { title: "Seule" })).json()).toMatchObject({ seriesId: null, recurrenceSummary: null });
    const rows = db.prepare("SELECT detail FROM audit WHERE action='tache.serie_creee'").all() as { detail: string }[];
    expect(rows).toEqual([{ detail: `série #${t.seriesId} : tâche #${t.id}, ${HORIZON_DAYS + 1} occurrence(s)` }]);
  });

  it("la tâche est calée sur la première date de la règle (l'échéance suit) ; fin après N fois", async () => {
    const { app, db, alice } = await setup();
    const wd = Temporal.PlainDate.from(D(3)).dayOfWeek;
    const t = (await call(app, alice, "POST", "/api/tasks", {
      title: "Hebdo", date: D(0), deadlineDate: D(1), recurrence: { freq: "semaine", interval: 1, weekdays: [wd], end: { type: "nombre", count: 3 } },
    })).json();
    expect(t.date).toBe(D(3));
    expect(t.deadlineDate).toBe(D(4));
    expect(occ(db, t.seriesId).map((o) => o.series_date)).toEqual([D(3), D(10), D(17)]);
    expect(sweepSeries(db, later(200))).toBe(0); // la fin est atteinte
    expect(occ(db, t.seriesId)).toHaveLength(3);
  });

  it("bornes : date exigée, début au plus 31 jours dans le passé, fin après le début, règle sans aucune date, entrées hostiles", async () => {
    const { app, alice } = await setup();
    const post = (b: Record<string, unknown>) => call(app, alice, "POST", "/api/tasks", { title: "x", ...b });
    expect((await post({ recurrence: daily })).statusCode).toBe(400);
    expect((await post({ date: D(-MAX_PAST_DAYS - 1), recurrence: daily })).json().error).toMatch(/31 jours/);
    expect((await post({ date: D(-MAX_PAST_DAYS), recurrence: { ...daily, end: { type: "date", until: D(-MAX_PAST_DAYS) } } })).statusCode).toBe(201);
    expect((await post({ date: D(5), recurrence: { ...daily, end: { type: "date", until: D(4) } } })).json().error).toMatch(/suivre/);
    // Le 1er jour ouvré, mais la fin tombe avant : aucune date.
    expect((await post({ date: D(1), recurrence: { freq: "jour", interval: 1, end: { type: "date", until: D(1) } } })).statusCode).toBe(201);
    for (const recurrence of [
      { ...daily, interval: 0 }, { ...daily, interval: 1e9 }, { freq: "semaine", interval: 1, weekdays: [], end: never },
      { ...daily, end: { type: "nombre", count: 5000 } }, "FREQ=SECONDLY", { ...daily, rrule: "FREQ=DAILY" }, { ...daily, end: { type: "date", until: "2026-02-31" } },
    ]) expect((await post({ date: D(1), recurrence })).statusCode).toBe(400);
  });

  it("le balayage prolonge l'horizon, sans doublon (idempotent) ; une série corrompue s'arrête sans bloquer les autres", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Quotidien", date: D(0), recurrence: daily })).json();
    const other = (await call(app, alice, "POST", "/api/tasks", { title: "Autre", date: D(0), recurrence: daily })).json();
    expect(sweepSeries(db)).toBe(0);
    db.prepare("UPDATE task_series SET rule='{\"freq\":\"heure\"}' WHERE id=?").run(other.seriesId);
    expect(sweepSeries(db, later(10))).toBe(10);
    expect(sweepSeries(db, later(10))).toBe(0);
    expect(occ(db, t.seriesId)).toHaveLength(HORIZON_DAYS + 11);
    expect(db.prepare("SELECT ended_at FROM task_series WHERE id=?").get(other.seriesId)).toEqual({ ended_at: expect.any(String) });
    // Curseur remis en arrière : la contrainte d'unicité et la lecture des dates prises empêchent tout doublon.
    db.prepare("UPDATE task_series SET generated_until=? WHERE id=?").run(D(-1), t.seriesId);
    expect(sweepSeries(db, later(10))).toBe(0);
    expect(count(db, "(SELECT 1 FROM tasks WHERE series_id=? GROUP BY series_date HAVING count(*) > 1)", t.seriesId)).toBe(0);
  });

  it("heure murale conservée au changement d'heure (09:00 avant et après le 28 mars 2027)", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Café", date: D(0), startTime: "09:00", endTime: "09:15", recurrence: daily })).json();
    sweepSeries(db, new Date("2027-03-20T12:00:00Z"));
    const at = (d: string) => db.prepare("SELECT start_at, end_at FROM tasks WHERE series_id=? AND series_date=?").get(t.seriesId, d);
    expect(at("2027-03-27")).toEqual({ start_at: "2027-03-27T08:00:00Z", end_at: "2027-03-27T08:15:00Z" });
    expect(at("2027-03-29")).toEqual({ start_at: "2027-03-29T07:00:00Z", end_at: "2027-03-29T07:15:00Z" });
    const shown = (await call(app, alice, "GET", "/api/tasks?from=2027-03-29&to=2027-03-29")).json();
    expect(shown[0]).toMatchObject({ date: "2027-03-29", startTime: "09:00", endTime: "09:15" });
  });

  it("aperçu : résumé et 5 prochaines dates calculés par le serveur ; corps hostile refusé", async () => {
    const { app, alice, team } = await setup();
    const wd = Temporal.PlainDate.from(D(1)).dayOfWeek;
    const r = (await call(app, alice, "POST", "/api/series/apercu", { date: D(0), recurrence: { freq: "semaine", interval: 2, weekdays: [wd], end: never } })).json();
    expect(r.dates).toEqual([D(1), D(15), D(29), D(43), D(57)]);
    expect(r.summary).toMatch(/^Toutes les 2 semaines le /);
    expect(r.until).toBeNull();
    const c = (await call(app, alice, "POST", "/api/series/apercu", { date: D(0), teamId: team.id, recurrence: { ...daily, end: { type: "nombre", count: 2 } } })).json();
    expect(c).toMatchObject({ dates: [D(0), D(1)], until: D(1), summary: "Tous les jours, 2 fois" });
    expect((await call(app, alice, "POST", "/api/series/apercu", { date: D(0), teamId: 999, recurrence: daily })).statusCode).toBe(404);
    expect((await call(app, alice, "POST", "/api/series/apercu", { date: D(0), recurrence: daily, x: 1 })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/series/apercu", { date: "demain", recurrence: daily })).statusCode).toBe(400);
  });
});

describe("tâches récurrentes : modifier, supprimer, arrêter", () => {
  it("modifier une occurrence n'affecte qu'elle ; la supprimer seule : sa date n'est jamais recréée", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Quotidien", date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    expect((await call(app, alice, "PATCH", `/api/tasks/${list[2]!.id}`, { title: "Changée" })).statusCode).toBe(200);
    expect(occ(db, t.seriesId).filter((o) => o.title !== "Quotidien").map((o) => o.series_date)).toEqual([D(2)]);
    expect((await call(app, alice, "DELETE", `/api/tasks/${list[3]!.id}`)).statusCode).toBe(204);
    db.prepare("UPDATE task_series SET generated_until=? WHERE id=?").run(D(0), t.seriesId);
    sweepSeries(db);
    expect(occ(db, t.seriesId).map((o) => o.series_date)).not.toContain(D(3));
    expect(count(db, "task_series_skips WHERE series_id=?", t.seriesId)).toBe(1);
  });

  it("« cette occurrence et les suivantes » : nouvelle règle et nouveau modèle ; le passé et les occurrences commencées sont gardés", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Ancien", date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    await call(app, alice, "PATCH", `/api/tasks/${list[5]!.id}`, { title: "Touchée" });
    await call(app, alice, "DELETE", `/api/tasks/${list[8]!.id}`); // supprimée seule : reste supprimée
    const res = await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, {
      from: list[3]!.id, task: { title: "Nouveau", date: D(3), recurrence: { freq: "jour", interval: 1, end: { type: "date", until: D(10) } } },
    });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r.seriesId).not.toBe(t.seriesId);
    // Ancienne série : les trois premières, arrêtée.
    expect(occ(db, t.seriesId).map((o) => [o.series_date, o.title])).toEqual([[D(0), "Ancien"], [D(1), "Ancien"], [D(2), "Ancien"]]);
    expect(db.prepare("SELECT until_date, ended_at IS NOT NULL ended FROM task_series WHERE id=?").get(t.seriesId)).toEqual({ until_date: D(2), ended: 1 });
    // Nouvelle série : J+3 à J+10, sauf J+8 (supprimée seule) ; J+5 garde sa modification.
    expect(occ(db, r.seriesId).map((o) => [o.series_date, o.title])).toEqual([
      [D(3), "Nouveau"], [D(4), "Nouveau"], [D(5), "Touchée"], [D(6), "Nouveau"], [D(7), "Nouveau"], [D(9), "Nouveau"], [D(10), "Nouveau"],
    ]);
    expect(count(db, "tasks WHERE id=?", list[3]!.id)).toBe(0); // l'occurrence modifiée est recréée
    expect(r).toMatchObject({ removed: HORIZON_DAYS - 2 - 2, created: 6 }); // J+3…J+90 sauf J+5 (touchée) et J+8 (supprimée)
    expect(db.prepare("SELECT detail FROM audit WHERE action='tache.serie_modifiee'").get()).toEqual({
      detail: `série #${t.seriesId} → #${r.seriesId}, depuis la tâche #${list[3]!.id} : ${r.removed} retirée(s), 6 créée(s)`,
    });
    expect(JSON.stringify(db.prepare("SELECT detail FROM audit WHERE action LIKE 'tache.serie%'").all())).not.toMatch(/Nouveau|Ancien/);
    // Depuis la première occurrence : la série est remplacée, l'ancienne disparaît.
    const n = occ(db, r.seriesId);
    const again = (await call(app, alice, "PUT", `/api/series/${r.seriesId}/suivantes`, { from: n[0]!.id, task: { title: "Encore", date: D(3), recurrence: daily } })).json();
    expect(count(db, "task_series WHERE id=?", r.seriesId)).toBe(0); // plus aucune occurrence : supprimée
    expect(occ(db, again.seriesId).slice(0, 3).map((o) => [o.series_date, o.title])).toEqual([[D(3), "Encore"], [D(4), "Encore"], [D(5), "Touchée"]]);
  });

  it("supprimer cette occurrence et les suivantes (les faites restent) ; arrêter la série", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Q", date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    await call(app, alice, "PATCH", `/api/tasks/${list[6]!.id}`, { status: "fait" });
    expect((await call(app, alice, "DELETE", `/api/series/${t.seriesId}/occurrences/${list[4]!.id}`)).statusCode).toBe(204);
    expect(occ(db, t.seriesId).map((o) => o.series_date)).toEqual([D(0), D(1), D(2), D(3), D(6)]);
    expect(db.prepare("SELECT until_date FROM task_series WHERE id=?").get(t.seriesId)).toEqual({ until_date: D(3) });
    expect(sweepSeries(db, later(30))).toBe(0);
    expect((await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[1]!.id, task: { title: "x", date: D(1), recurrence: daily } })).statusCode).toBe(409);

    const s = (await call(app, alice, "POST", "/api/tasks", { title: "S", date: D(0), recurrence: daily })).json();
    const l2 = occ(db, s.seriesId);
    await call(app, alice, "PATCH", `/api/tasks/${l2[9]!.id}`, { title: "commencée" });
    expect((await call(app, alice, "POST", `/api/series/${s.seriesId}/arreter`)).statusCode).toBe(204);
    expect(occ(db, s.seriesId).map((o) => o.series_date)).toEqual([D(0), D(9)]);
    expect((await call(app, alice, "POST", `/api/series/${s.seriesId}/arreter`)).statusCode).toBe(409);
    expect((await call(app, alice, "GET", `/api/series/${s.seriesId}`)).json()).toMatchObject({ ended: true, untilDate: D(0) });
    expect(sweepSeries(db, later(30))).toBe(0);
  });

  it("entrées hostiles : occurrence d'une autre série, occurrence terminée, changement de calendrier, champs inconnus", async () => {
    const { app, db, alice, team } = await setup();
    const a = (await call(app, alice, "POST", "/api/tasks", { title: "A", date: D(0), recurrence: daily })).json();
    const b = (await call(app, alice, "POST", "/api/tasks", { title: "B", date: D(0), recurrence: daily })).json();
    const put = (sid: number, body: unknown) => call(app, alice, "PUT", `/api/series/${sid}/suivantes`, body);
    const task = { title: "x", date: D(1), recurrence: daily };
    expect((await put(a.seriesId, { from: b.id, task })).statusCode).toBe(404);
    expect((await put(a.seriesId, { from: a.id, task: { ...task, teamId: team.id } })).statusCode).toBe(400);
    expect((await put(a.seriesId, { from: a.id, task: { title: "x", date: D(1) } })).statusCode).toBe(400);
    expect((await put(a.seriesId, { from: a.id, task, extra: true })).statusCode).toBe(400);
    expect((await put(a.seriesId, { from: "1 OR 1=1", task })).statusCode).toBe(400);
    expect((await put(a.seriesId, { from: a.id, task: { ...task, labelIds: [999] } })).statusCode).toBe(400);
    expect((await put(a.seriesId, { from: a.id, task: { ...task, assigneeIds: [idOf(db, "bob")] } })).statusCode).toBe(400);
    await call(app, alice, "PATCH", `/api/tasks/${a.id}`, { status: "fait" });
    expect((await put(a.seriesId, { from: a.id, task })).statusCode).toBe(409);
    expect((await call(app, alice, "GET", "/api/series/abc")).statusCode).toBe(404);
    expect((await call(app, alice, "GET", "/api/series/99999")).statusCode).toBe(404);
    expect((await call(app, alice, "DELETE", `/api/series/${a.seriesId}/occurrences/${b.id}`)).statusCode).toBe(404);
  });
});

describe("tâches récurrentes : droits et attributions", () => {
  it("équipe : ajouter pour créer ; série d'un autre : modifier + ajouter + supprimer pour les suivantes, supprimer pour supprimer ou arrêter ; voir seulement = lecture", async () => {
    const { app, db, admin, alice, bob, zoe, eve, team } = await setup();
    expect((await call(app, zoe, "POST", "/api/tasks", { title: "z", teamId: team.id, date: D(0), recurrence: daily })).statusCode).toBe(403);
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    expect((await call(app, zoe, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: false, canDelete: false, summary: "Tous les jours" });
    // Bob (voir, ajouter, modifier, replanifier) : « et les suivantes » retire des occurrences, « Supprimer » est exigé.
    expect((await call(app, bob, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: false, canDelete: false });
    expect((await call(app, eve, "GET", `/api/series/${t.seriesId}`)).statusCode).toBe(404);
    const task = { title: "Bob", teamId: team.id, date: D(2), recurrence: daily };
    expect((await call(app, zoe, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task })).statusCode).toBe(403);
    expect((await call(app, eve, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task })).statusCode).toBe(404);
    expect((await call(app, bob, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task })).statusCode).toBe(403);
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: 1 | 2 | 4 | 8 | 16 });
    expect((await call(app, bob, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: true, canDelete: true });
    const r = (await call(app, bob, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task })).json();
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: 1 | 2 | 4 | 8 });
    expect(occ(db, r.seriesId)[0]).toMatchObject({ title: "Bob", series_date: D(2) });
    // La nouvelle série garde son propriétaire (l'autrice de la série).
    expect(db.prepare("SELECT owner_id FROM task_series WHERE id=?").get(r.seriesId)).toEqual({ owner_id: idOf(db, "alice") });
    expect((await call(app, bob, "POST", `/api/series/${r.seriesId}/arreter`)).statusCode).toBe(403);
    expect((await call(app, bob, "DELETE", `/api/series/${r.seriesId}/occurrences/${occ(db, r.seriesId)[0]!.id}`)).statusCode).toBe(403);
    expect((await call(app, zoe, "POST", `/api/series/${r.seriesId}/arreter`)).statusCode).toBe(403);
    expect((await call(app, alice, "POST", `/api/series/${r.seriesId}/arreter`)).statusCode).toBe(204);
  });

  it("calendrier personnel partagé : la personne invitée voit la série mais ne la gère pas", async () => {
    const { app, db, alice, bob } = await setup();
    const sh = (await call(app, alice, "POST", "/api/shares", { userId: idOf(db, "bob"), perms: 1 | 4 | 8 | 16 })).json();
    await call(app, bob, "POST", `/api/shares/${sh.id}/accepter`);
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Perso", date: D(0), recurrence: daily })).json();
    expect((await call(app, bob, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: false, canDelete: false });
    expect((await call(app, bob, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: t.id, task: { title: "x", date: D(0), recurrence: daily } })).statusCode).toBe(403);
    expect((await call(app, bob, "POST", `/api/series/${t.seriesId}/arreter`)).statusCode).toBe(403);
    // Une occurrence reste une tâche : bob la modifie avec son droit « Modifier ».
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { title: "Vu par Bob" })).statusCode).toBe(200);
  });

  it("attribution : une seule notification ; accepter une occurrence accepte les suivantes, et celles générées ensuite", async () => {
    const { app, db, alice, bob, team } = await setup();
    const bid = idOf(db, "bob");
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Permanence", teamId: team.id, date: D(0), assigneeIds: [bid], recurrence: daily })).json();
    const unread = ((await call(app, bob, "GET", "/api/notifications")).json().items as { kind: string; read: boolean }[]).filter((n) => !n.read);
    expect(unread.map((n) => n.kind)).toEqual(["attribution"]);
    expect(count(db, "task_assignees x JOIN tasks t ON t.id=x.task_id WHERE t.series_id=? AND x.state='proposee'", t.seriesId)).toBe(HORIZON_DAYS + 1);
    const list = occ(db, t.seriesId);
    expect((await call(app, bob, "POST", `/api/tasks/${list[1]!.id}/attribution`, { action: "accepter" })).statusCode).toBe(200);
    expect(count(db, "task_assignees x JOIN tasks t ON t.id=x.task_id WHERE t.series_id=? AND x.state='proposee'", t.seriesId)).toBe(1); // J+0 reste à décider
    sweepSeries(db, later(5));
    expect(count(db, "task_assignees x JOIN tasks t ON t.id=x.task_id WHERE t.series_id=? AND x.state='acceptee'", t.seriesId)).toBe(HORIZON_DAYS + 5);
  });
});

describe("tâches récurrentes : migration 21", () => {
  it("base au schéma 20 avec des tâches : 21 appliquée, tâches hors série ; suppression du compte : séries emportées", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id <= 20)) {
      if (m.fkOff) db.exec("PRAGMA foreign_keys=OFF");
      db.exec(m.sql);
      if (m.fkOff) db.exec("PRAGMA foreign_keys=ON");
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "2025-01-01T00:00:00.000Z", "0.17.0");
    }
    db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES('a','h','user','2025-01-01')").run();
    db.prepare("INSERT INTO tasks(owner_id,title,status,created_at,updated_at) VALUES(1,'t','a_faire','x','x')").run();
    expect(migrate(db, { dataDir: null, appVersion: "0.18.0" }).applied).toEqual(migrations.filter((m) => m.id > 20).map((m) => m.id));
    expect(db.prepare("SELECT series_id, series_date FROM tasks").get()).toEqual({ series_id: null, series_date: null });
    db.prepare("INSERT INTO task_series(owner_id,rule,template,start_date,generated_until,created_at,updated_at) VALUES(1,'{}','{}','2026-01-01','2026-01-01','x','x')").run();
    expect(() => db.prepare("INSERT INTO task_series(owner_id,rule,template,start_date,generated_until,created_at,updated_at) VALUES(1,'pas du json','{}','2026-01-01','2026-01-01','x','x')").run()).toThrow();
    db.prepare("UPDATE tasks SET series_id=1, series_date='2026-01-01'").run();
    expect(() => db.prepare("INSERT INTO tasks(owner_id,title,status,created_at,updated_at,series_id,series_date) VALUES(1,'u','a_faire','x','x',1,'2026-01-01')").run()).toThrow(/UNIQUE/);
    db.prepare("DELETE FROM users WHERE id=1").run();
    expect(count(db, "task_series")).toBe(0);
  });
});

describe("tâches récurrentes : requêtes", () => {
  it("balayage et lecture des dates prises par index (pas de balayage complet)", async () => {
    const { db } = await setup();
    const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(" | ");
    expect(plan(`SELECT id FROM task_series s WHERE s.ended_at IS NULL AND s.generated_until < '2027-01-01'
      AND (s.until_date IS NULL OR s.generated_until < s.until_date) ORDER BY s.generated_until LIMIT 100`)).toMatch(/USING INDEX task_series_extend/);
    expect(plan("SELECT series_date FROM tasks WHERE series_id=1 AND series_date BETWEEN '2026-01-01' AND '2026-12-31'")).toMatch(/USING (COVERING )?INDEX tasks_series/);
    expect(plan("UPDATE tasks SET series_id=NULL WHERE series_id=1")).toMatch(/tasks_series/);
  });
});
