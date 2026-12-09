import { describe, expect, it, vi } from "vitest";
import { MAX_SLOTS, TaskInput, TaskPatch, shiftSlots, slotsMinutes, slotsProblem, slotsStartingAt, slotsText, taskSlots, timingProblem } from "@vaeom/shared";
import { exportUser } from "../src/export.js";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { sweepSeries } from "../src/recurrence.js";
import { toInstant } from "../src/time.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

// Plusieurs créneaux le même jour pour une tâche (ADR-011).

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const TZ = "Europe/Paris";
const D = (n: number) => Temporal.Now.plainDateISO(TZ).add({ days: n }).toString();
const S = (a: string, b: string | null) => ({ startTime: a, endTime: b });
const TROIS = [S("11:00", "12:00"), S("15:00", "16:00"), S("18:00", "19:00")];
const rows = (db: Ctx["db"], id: number) => db.prepare("SELECT position, start_at, end_at FROM task_slots WHERE task_id=? ORDER BY position").all(id) as { position: number; start_at: string; end_at: string }[];
const env = (db: Ctx["db"], id: number) => db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(id) as { due_date: string; start_at: string | null; end_at: string | null };

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const bob = await createUser(app, db, "bob");
  const zoe = await createUser(app, db, "zoe");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 | 8 | 16 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: 1 }); // voir seulement
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "zoe")}`, { role: "membre", perms: 1 | 4 }); // modifier, sans replanifier
  for (const s of [alice, bob, zoe]) {
    const inv = (await call(app, s, "GET", "/api/invitations/mine")).json() as { id: number }[];
    for (const i of inv) await call(app, s, "POST", `/api/invitations/${i.id}/accepter`);
  }
  return { ...ctx, admin, alice, bob, zoe, team };
}

describe("créneaux : règles partagées (formulaire et serveur)", () => {
  it("chevauchement, ordre, nombre, date, fin manquante, créneaux contigus", () => {
    expect(slotsProblem("2026-12-09", TROIS)).toBeNull();
    expect(slotsProblem("2026-12-09", [S("11:00", "12:00"), S("12:00", "13:00")])).toBeNull(); // contigus : permis
    expect(slotsProblem("2026-12-09", [S("11:00", "12:30"), S("12:00", "13:00")])).toBe("Les créneaux 1 et 2 se chevauchent");
    expect(slotsProblem("2026-12-09", [S("15:00", "16:00"), S("09:00", "18:00"), S("19:00", "20:00")])).toBe("Les créneaux 1 et 2 se chevauchent");
    expect(slotsProblem("2026-12-09", [S("15:00", "16:00"), S("11:00", "12:00")])).toBe("Les créneaux doivent être dans l'ordre des heures");
    expect(slotsProblem("2026-12-09", [S("11:00", "12:00"), S("15:00", null)])).toBe("Créneau 2 : indiquez l'heure de fin");
    expect(slotsProblem("2026-12-09", [S("11:00", "12:00"), S("15:00", "14:00")])).toBe("Créneau 2 : la fin doit être après le début");
    expect(slotsProblem(null, TROIS)).toBe("Une heure demande une date");
    expect(slotsProblem("2026-12-09", [S("11:00", null)])).toBeNull(); // seul : fin facultative (comme avant)
    const nine = Array.from({ length: MAX_SLOTS + 1 }, (_, i) => S(`${String(i + 8).padStart(2, "0")}:00`, `${String(i + 8).padStart(2, "0")}:30`));
    expect(slotsProblem("2026-12-09", nine)).toBe("8 créneaux au plus");
    expect(slotsProblem("2026-12-09", nine.slice(0, MAX_SLOTS))).toBeNull();
    // Schémas : 9 créneaux refusés par Zod ; startTime / endTime doivent concorder avec les créneaux.
    expect(TaskInput.safeParse({ title: "x", date: "2026-12-09", slots: nine }).success).toBe(false);
    expect(TaskInput.safeParse({ title: "x", slots: TROIS }).success).toBe(false);
    expect(TaskInput.safeParse({ title: "x", date: "2026-12-09", slots: TROIS, startTime: "11:00", endTime: "19:00" }).success).toBe(true);
    expect(TaskInput.safeParse({ title: "x", date: "2026-12-09", slots: TROIS, startTime: "10:00" }).success).toBe(false);
    expect(TaskInput.safeParse({ title: "x", date: "2026-12-09", slots: [{ startTime: "11:00", endTime: "12:00", extra: 1 }] }).success).toBe(false);
    expect(TaskPatch.safeParse({ slots: [S("25:00", "26:00")] }).success).toBe(false);
    expect(timingProblem({ date: "2026-12-09", slots: [], startTime: "10:00" })).toMatch(/Créneaux vides/);
  });

  it("outils : texte, durée totale (pas l'enveloppe), décalage borné au jour", () => {
    expect(slotsText(TROIS)).toBe("11:00–12:00, 15:00–16:00, 18:00–19:00");
    expect(slotsMinutes(TROIS)).toBe(180);
    expect(shiftSlots(TROIS, 60)).toEqual([S("12:00", "13:00"), S("16:00", "17:00"), S("19:00", "20:00")]);
    expect(shiftSlots(TROIS, 5 * 60)).toBeNull(); // 18:00-19:00 + 5 h déborderait
    expect(shiftSlots(TROIS, -12 * 60)).toBeNull();
    expect(slotsStartingAt(TROIS, "09:00")).toEqual([S("09:00", "10:00"), S("13:00", "14:00"), S("16:00", "17:00")]);
    expect(taskSlots({ startTime: "09:00", endTime: "10:00" })).toEqual([S("09:00", "10:00")]); // réponse d'avant
    expect(taskSlots({ startTime: null, endTime: null })).toEqual([]);
  });
});

describe("créneaux : API", () => {
  it("création, lecture, enveloppe start_at / end_at, détail en table ; un seul créneau : rien en table, comme avant", async () => {
    const { app, db, alice } = await setup();
    const res = await call(app, alice, "POST", "/api/tasks", { title: "Permanence", date: D(1), slots: TROIS });
    expect(res.statusCode).toBe(201);
    const t = res.json();
    expect(t).toMatchObject({ date: D(1), startTime: "11:00", endTime: "19:00", slots: TROIS });
    expect(env(db, t.id)).toEqual({ due_date: D(1), start_at: toInstant(D(1), "11:00", TZ), end_at: toInstant(D(1), "19:00", TZ) });
    expect(rows(db, t.id).map((r) => [r.position, r.start_at, r.end_at])).toEqual(TROIS.map((s, i) => [i, toInstant(D(1), s.startTime, TZ), toInstant(D(1), s.endTime!, TZ)]));
    const list = (await call(app, alice, "GET", `/api/tasks?from=${D(0)}&to=${D(3)}`)).json() as { id: number; slots: unknown }[];
    expect(list.find((x) => x.id === t.id)!.slots).toEqual(TROIS);
    // Un seul créneau, par slots ou par startTime : forme et stockage d'avant ; fin = début + durée estimée.
    const one = (await call(app, alice, "POST", "/api/tasks", { title: "Un", date: D(1), slots: [S("09:00", null)], estimateMinutes: 45 })).json();
    expect(one).toMatchObject({ startTime: "09:00", endTime: "09:45", slots: [S("09:00", "09:45")] });
    expect(rows(db, one.id)).toEqual([]);
    const old = (await call(app, alice, "POST", "/api/tasks", { title: "Ancien", date: D(1), startTime: "08:00", endTime: "08:30" })).json();
    expect(old.slots).toEqual([S("08:00", "08:30")]);
    const none = (await call(app, alice, "POST", "/api/tasks", { title: "Sans heure", date: D(1) })).json();
    expect(none.slots).toEqual([]);
    // Suppression : les créneaux partent avec la tâche (clé étrangère ON DELETE CASCADE).
    expect((await call(app, alice, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
    expect(rows(db, t.id)).toEqual([]);
  });

  it("bornes serveur : 9 créneaux, chevauchement, ordre, sans date, fin manquante, heures incohérentes", async () => {
    const { app, alice } = await setup();
    const post = (b: Record<string, unknown>) => call(app, alice, "POST", "/api/tasks", { title: "x", date: D(1), ...b });
    const nine = Array.from({ length: 9 }, (_, i) => S(`${String(i + 8).padStart(2, "0")}:00`, `${String(i + 8).padStart(2, "0")}:30`));
    expect((await post({ slots: nine })).statusCode).toBe(400);
    const overlap = await post({ slots: [S("11:00", "12:30"), S("12:00", "13:00")] });
    expect(overlap.statusCode).toBe(400);
    expect(JSON.stringify(overlap.json())).toContain("Les créneaux 1 et 2 se chevauchent");
    expect((await post({ slots: [S("15:00", "16:00"), S("11:00", "12:00")] })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/tasks", { title: "x", slots: TROIS })).statusCode).toBe(400);
    expect((await post({ slots: [S("11:00", "12:00"), S("15:00", null)] })).statusCode).toBe(400);
    expect((await post({ slots: TROIS, startTime: "10:00" })).statusCode).toBe(400);
    expect((await post({ slots: TROIS, endTime: "18:00" })).statusCode).toBe(400);
    expect((await post({ slots: "11:00" })).statusCode).toBe(400);
  });

  it("modification : créneau du milieu, retrait, retour à un seul ; ancien formulaire ; déplacement de toute la tâche ; débordement refusé", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "P", date: D(1), slots: TROIS })).json();
    const patch = (b: Record<string, unknown>) => call(app, alice, "PATCH", `/api/tasks/${t.id}`, b);
    // Créneau du milieu changé, enveloppe identique : bien enregistré.
    let r = (await patch({ slots: [S("11:00", "12:00"), S("14:00", "15:30"), S("18:00", "19:00")] })).json();
    expect(r.slots).toEqual([S("11:00", "12:00"), S("14:00", "15:30"), S("18:00", "19:00")]);
    expect(rows(db, t.id)[1]!.start_at).toBe(toInstant(D(1), "14:00", TZ));
    // Titre seul : créneaux gardés. Ancien formulaire renvoyé tel quel (enveloppe) : créneaux gardés.
    r = (await patch({ title: "Q" })).json();
    expect(r.slots).toHaveLength(3);
    r = (await patch({ title: "R", date: D(1), startTime: "11:00", endTime: "19:00" })).json();
    expect(r.slots).toHaveLength(3);
    // Ancien formulaire qui change la fin : il écraserait des créneaux qu'il ne voit pas : 409.
    expect((await patch({ startTime: "11:00", endTime: "20:00" })).statusCode).toBe(409);
    // Déplacement (date et début) : tous les créneaux suivent, durées et écarts gardés.
    r = (await patch({ date: D(2), startTime: "09:00" })).json();
    expect(r).toMatchObject({ date: D(2), startTime: "09:00", endTime: "17:00", slots: [S("09:00", "10:00"), S("12:00", "13:30"), S("16:00", "17:00")] });
    expect(env(db, t.id).start_at).toBe(toInstant(D(2), "09:00", TZ));
    // Changement de date seul : mêmes heures, autre jour.
    r = (await patch({ date: D(3) })).json();
    expect(r).toMatchObject({ date: D(3), slots: [S("09:00", "10:00"), S("12:00", "13:30"), S("16:00", "17:00")] });
    expect(rows(db, t.id)[2]!.end_at).toBe(toInstant(D(3), "17:00", TZ));
    // Débordement sur le jour suivant : refusé, rien ne change.
    const over = await patch({ startTime: "20:00" });
    expect(over.statusCode).toBe(400);
    expect(JSON.stringify(over.json())).toContain("déborder");
    expect(rows(db, t.id)).toHaveLength(3);
    // Retour à un seul créneau : plus rien en table ; puis sans heure.
    r = (await patch({ slots: [S("10:00", "11:00")] })).json();
    expect(r).toMatchObject({ startTime: "10:00", endTime: "11:00", slots: [S("10:00", "11:00")] });
    expect(rows(db, t.id)).toEqual([]);
    await patch({ slots: TROIS });
    r = (await patch({ startTime: null, endTime: null })).json();
    expect(r).toMatchObject({ startTime: null, endTime: null, slots: [] });
    expect(rows(db, t.id)).toEqual([]);
  });

  it("changement d'heure : créneaux dans l'heure sautée refusés (relus faux, ils bloqueraient la tâche) ; heure d'hiver : permis", async () => {
    const { app, db, alice } = await setup();
    // 28 mars 2027 à Paris : 02:00-03:00 n'existe pas, 02:30 devient 03:30 et chevaucherait 03:00-04:00.
    const gap = [S("01:00", "02:30"), S("03:00", "04:00")];
    const bad = await call(app, alice, "POST", "/api/tasks", { title: "Nuit", date: "2027-03-28", slots: gap });
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).toContain("heure d'été");
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Nuit", date: "2027-03-27", slots: gap })).json();
    expect(t.slots).toEqual(gap);
    // Déplacée au jour du changement d'heure : refusée, rien ne change ; la tâche reste modifiable.
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { date: "2027-03-28" })).statusCode).toBe(400);
    expect(rows(db, t.id)[0]!.start_at).toBe(toInstant("2027-03-27", "01:00", TZ));
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { title: "Nuit 2" })).statusCode).toBe(200);
    // 31 octobre 2027 (heure d'hiver) : 02:00-03:00 existe deux fois, les créneaux restent dans l'ordre et se relisent.
    const fall = [S("01:00", "02:30"), S("02:30", "03:30")];
    const ok = (await call(app, alice, "POST", "/api/tasks", { title: "Hiver", date: "2027-10-31", slots: fall })).json();
    expect(ok.slots).toEqual(fall);
    expect((await call(app, alice, "PATCH", `/api/tasks/${ok.id}`, { title: "Hiver 2" })).statusCode).toBe(200);
  });

  it("droits : modifier les créneaux demande « Replanifier », comme les dates", async () => {
    const { app, alice, bob, zoe, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(1), slots: TROIS })).json();
    expect((await call(app, bob, "GET", `/api/tasks/${t.id}`)).json().slots).toEqual(TROIS); // « voir » : lecture
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { slots: [S("08:00", "09:00")] })).statusCode).toBe(403);
    expect((await call(app, zoe, "PATCH", `/api/tasks/${t.id}`, { slots: [S("08:00", "09:00")] })).statusCode).toBe(403); // « modifier » sans « replanifier »
    expect((await call(app, zoe, "PATCH", `/api/tasks/${t.id}`, { title: "Renommée" })).json().slots).toEqual(TROIS);
  });

  it("déplacement puis « Annuler l'action » : tous les créneaux reviennent", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "P", date: D(1), slots: TROIS })).json();
    const before = rows(db, t.id);
    const moved = (await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { date: D(2), startTime: "08:00" })).json();
    expect(moved.slots[0]).toEqual(S("08:00", "09:00"));
    const back = await call(app, alice, "POST", `/api/tasks/${t.id}/annuler-deplacement`);
    expect(back.statusCode).toBe(200);
    expect(back.json()).toMatchObject({ date: D(1), startTime: "11:00", endTime: "19:00", slots: TROIS });
    expect(rows(db, t.id)).toEqual(before);
    // Déplacement par slots seuls (glisser-déposer d'un bloc) : annulable aussi.
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { slots: shiftSlots(TROIS, 30) });
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/annuler-deplacement`)).json().slots).toEqual(TROIS);
  });

  it("proposition d'une personne attribuée : un seul horaire ; acceptée, tous les créneaux sont décalés ; débordement refusé", async () => {
    const { app, db, alice, bob, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Garde", teamId: team.id, date: D(1), slots: TROIS, assigneeIds: [idOf(db, "bob")] })).json();
    // Notification d'attribution : tous les créneaux dans le texte.
    const notif = db.prepare("SELECT detail FROM notifications WHERE kind='attribution' AND task_id=?").get(t.id) as { detail: string };
    expect(notif.detail).toContain("11:00–12:00, 15:00–16:00, 18:00–19:00");
    expect((await call(app, bob, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: D(2), startTime: "21:00" })).statusCode).toBe(400);
    expect((await call(app, bob, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: D(2), startTime: "09:00", endTime: "09:30" })).statusCode).toBe(200);
    const ok = await call(app, alice, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: idOf(db, "bob") });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ date: D(2), startTime: "09:00", endTime: "17:00", slots: [S("09:00", "10:00"), S("13:00", "14:00"), S("16:00", "17:00")] });
    expect(rows(db, t.id).map((r) => r.start_at)).toEqual(["09:00", "13:00", "16:00"].map((h) => toInstant(D(2), h, TZ)));
    // Bob est prévenu de l'horaire retenu (créneaux décalés), pas de la fin proposée 09:30 qui a été ignorée.
    const acc = db.prepare("SELECT detail FROM notifications WHERE kind='date_acceptee' AND task_id=?").get(t.id) as { detail: string };
    expect(acc.detail).toContain("09:00–10:00, 13:00–14:00, 16:00–17:00");
    expect(acc.detail).not.toContain("09:30");
    // Alice replanifie : la personne attribuée revoit la date, avec tous les créneaux.
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { slots: TROIS });
    const re = db.prepare("SELECT detail FROM notifications WHERE kind='replanifiee' AND task_id=?").get(t.id) as { detail: string };
    expect(re.detail).toContain("11:00–12:00, 15:00–16:00, 18:00–19:00");
  });

  it("export : créneaux inclus (startAt / endAt restent l'enveloppe)", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "P", date: D(1), slots: TROIS })).json();
    await call(app, alice, "POST", "/api/tasks", { title: "Un", date: D(1), startTime: "08:00", endTime: "08:30" });
    const ex = exportUser(db, idOf(db, "alice")) as unknown as { tasks: { title: string; startAt: string; slots: { startAt: string; endAt: string }[] }[] };
    const p = ex.tasks.find((x) => x.title === "P")!;
    expect(p.startAt).toBe(toInstant(D(1), "11:00", TZ));
    expect(p.slots.map((s) => s.startAt)).toEqual(TROIS.map((s) => toInstant(D(1), s.startTime, TZ)));
    expect(ex.tasks.find((x) => x.title === "Un")!.slots).toEqual([{ startAt: toInstant(D(1), "08:00", TZ), endAt: toInstant(D(1), "08:30", TZ) }]);
    expect(t.id).toBeGreaterThan(0);
  });
});

describe("créneaux : séries (ADR-009)", () => {
  const daily = { freq: "jour", interval: 1, end: { type: "date", until: D(4) } };
  const occ = (db: Ctx["db"], seriesId: number) => db.prepare("SELECT id, series_date FROM tasks WHERE series_id=? ORDER BY series_date").all(seriesId) as { id: number; series_date: string }[];

  it("chaque occurrence reçoit les créneaux sur sa date ; « et les suivantes » les propage ; une occurrence garde ses propres créneaux", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Quotidien", date: D(0), slots: TROIS, recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    expect(list).toHaveLength(5);
    for (const o of list) {
      expect(rows(db, o.id).map((r) => r.start_at)).toEqual(TROIS.map((s) => toInstant(o.series_date, s.startTime, TZ)));
      expect(env(db, o.id).end_at).toBe(toInstant(o.series_date, "19:00", TZ));
    }
    // Une occurrence modifiée seule : jour 2 de 14 h à 15 h.
    const own = (await call(app, alice, "PATCH", `/api/tasks/${list[1]!.id}`, { slots: [S("14:00", "15:00")] })).json();
    expect(own.slots).toEqual([S("14:00", "15:00")]);
    expect(rows(db, list[2]!.id)).toHaveLength(3);
    // « Cette occurrence et les suivantes » depuis J+2 : nouveaux créneaux pour les suivantes non commencées.
    const NEW = [S("08:00", "09:00"), S("10:00", "11:00")];
    const res = await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task: { title: "Quotidien", date: D(2), slots: NEW, recurrence: daily } });
    expect(res.statusCode).toBe(200);
    const next = occ(db, res.json().seriesId);
    expect(next.map((o) => o.series_date)).toEqual([D(2), D(3), D(4)]);
    for (const o of next) expect(rows(db, o.id).map((r) => r.end_at)).toEqual(NEW.map((s) => toInstant(o.series_date, s.endTime!, TZ)));
    // L'occurrence modifiée seule (J+1) garde son créneau unique.
    expect((await call(app, alice, "GET", `/api/tasks/${list[1]!.id}`)).json().slots).toEqual([S("14:00", "15:00")]);
    // Le balayage (horizon) reproduit aussi les créneaux.
    db.prepare("DELETE FROM tasks WHERE id=?").run(next[2]!.id);
    db.prepare("UPDATE task_series SET generated_until=? WHERE id=?").run(D(3), res.json().seriesId);
    sweepSeries(db);
    const again = occ(db, res.json().seriesId).at(-1)!;
    expect(again.series_date).toBe(D(4));
    expect(rows(db, again.id)).toHaveLength(2);
  });

  it("série et passage à l'heure d'été : l'occurrence de ce jour garde l'enveloppe (pas de créneaux qui se chevauchent), les autres ses créneaux", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-20T10:00:00Z"));
    try {
      const { app, db, alice } = await setup();
      const gap = [S("01:00", "02:30"), S("03:00", "04:00")];
      const t = (await call(app, alice, "POST", "/api/tasks", { title: "Nuit", date: "2027-03-27", slots: gap, recurrence: { freq: "jour", interval: 1, end: { type: "jamais" } } })).json();
      const list = occ(db, t.seriesId);
      const dst = list.find((o) => o.series_date === "2027-03-28")!;
      expect(rows(db, dst.id)).toEqual([]);
      expect(env(db, dst.id).start_at! < env(db, dst.id).end_at!).toBe(true);
      expect((await call(app, alice, "PATCH", `/api/tasks/${dst.id}`, { title: "Nuit modifiable" })).statusCode).toBe(200);
      const after = list.find((o) => o.series_date === "2027-03-29")!;
      expect(rows(db, after.id).map((r) => r.start_at)).toEqual(gap.map((x) => toInstant("2027-03-29", x.startTime, TZ)));
    } finally {
      vi.useRealTimers();
    }
  });

  it("modèle de série aux créneaux illisibles : la série s'arrête au lieu de créer des tâches fausses", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Q", date: D(0), slots: TROIS, recurrence: { freq: "jour", interval: 1, end: { type: "jamais" } } })).json();
    const tpl = JSON.parse((db.prepare("SELECT template FROM task_series WHERE id=?").get(t.seriesId) as { template: string }).template);
    expect(tpl.slots).toEqual(TROIS);
    tpl.slots = [S("15:00", "16:00"), S("11:00", "12:00")];
    db.prepare("UPDATE task_series SET template=?, generated_until=? WHERE id=?").run(JSON.stringify(tpl), D(0), t.seriesId);
    sweepSeries(db);
    expect((db.prepare("SELECT ended_at IS NOT NULL e FROM task_series WHERE id=?").get(t.seriesId) as { e: number }).e).toBe(1);
  });
});

describe("créneaux : migration 25", () => {
  it("base au schéma 24 avec des tâches : 25 appliquée, tâches inchangées, table vide", () => {
    const db = openDb(":memory:");
    migrate(db, { dataDir: null, appVersion: "0.0.0", list: migrations.filter((m) => m.id <= 24) });
    db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES('u','x','user','2026-01-01T00:00:00.000Z')").run();
    db.prepare("INSERT INTO tasks(owner_id,title,status,due_date,start_at,end_at,created_at,updated_at) VALUES(1,'t','a_faire','2026-12-09','2026-12-09T10:00:00.000Z','2026-12-09T11:00:00.000Z','x','x')").run();
    const r = migrate(db, { dataDir: null, appVersion: "0.0.1", list: migrations.filter((m) => m.id <= 25) });
    expect(r.applied).toEqual([25]);
    expect(db.prepare("SELECT start_at, end_at FROM tasks").get()).toEqual({ start_at: "2026-12-09T10:00:00.000Z", end_at: "2026-12-09T11:00:00.000Z" });
    expect(db.prepare("SELECT count(*) n FROM task_slots").get()).toEqual({ n: 0 });
    // Bornes de la table : au plus 8 positions ; clé étrangère vers tasks.
    expect(() => db.prepare("INSERT INTO task_slots VALUES(1, 8, 'a', 'b')").run()).toThrow();
    expect(() => db.prepare("INSERT INTO task_slots VALUES(99, 0, 'a', 'b')").run()).toThrow();
  });
});
