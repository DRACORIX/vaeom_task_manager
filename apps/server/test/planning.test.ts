import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
type S = Awaited<ReturnType<typeof setupAdmin>>;
const call = (app: App, s: S, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject(payload === undefined ? { method, url, headers: auth(s) } : { method, url, headers: auth(s), payload });
const LABEL = { name: "Client", icon: "briefcase", fill: null, outline: "#2E6538", pattern: "hachures", patternColor: "#2E6538", text: "auto" };

describe("étiquettes", () => {
  it("création, unicité par personne, rattachement, isolation entre utilisateurs", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    const l = (await call(app, a, "POST", "/api/labels", LABEL)).json();
    expect(l).toMatchObject({ name: "Client", color: "#2E6538", icon: "briefcase", pattern: "hachures", outline: "#2E6538" });
    expect((await call(app, a, "POST", "/api/labels", { ...LABEL, name: "client" })).statusCode).toBe(409);
    expect((await call(app, b, "POST", "/api/labels", LABEL)).statusCode).toBe(201); // même nom, autre personne
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Dossier", labelIds: [l.id] })).json();
    expect(t.labels.map((x: { name: string }) => x.name)).toEqual(["Client"]);
    // Bob ne peut ni voir, ni utiliser, ni modifier l'étiquette d'un autre.
    expect((await call(app, b, "POST", "/api/tasks", { title: "x", labelIds: [l.id] })).statusCode).toBe(400);
    expect((await call(app, b, "PUT", `/api/labels/${l.id}`, LABEL)).statusCode).toBe(404);
    expect((await call(app, b, "DELETE", `/api/labels/${l.id}`)).statusCode).toBe(404);
  });

  it("valeurs hors liste refusées (icône, motif, couleur)", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    for (const bad of [{ icon: "skull" }, { pattern: "paillettes" }, { fill: "red" }, { patternColor: "#12345" }, { color: "#123456" }, { emoji: "abc" }, { emoji: "😀😀" }, { emoji: "<b>" }, { fill: null, outline: null, pattern: "aucun" }]) {
      expect((await call(app, a, "POST", "/api/labels", { ...LABEL, ...bad })).statusCode).toBe(400);
    }
  });

  it("supprimer une étiquette la retire des tâches sans toucher aux tâches", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const l = (await call(app, a, "POST", "/api/labels", LABEL)).json();
    await call(app, a, "POST", "/api/tasks", { title: "Garde", labelIds: [l.id] });
    expect((await call(app, a, "DELETE", `/api/labels/${l.id}`)).statusCode).toBe(204);
    expect((await call(app, a, "GET", "/api/tasks")).json()[0]).toMatchObject({ title: "Garde", labels: [] });
  });
});

describe("cas de planification", () => {
  it("date sans heure = journée ; échéance seule ; durée estimée sans date", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const day = (await call(app, a, "POST", "/api/tasks", { title: "Journée", date: "2027-04-12" })).json();
    expect(day).toMatchObject({ date: "2027-04-12", startTime: null, endTime: null });
    const dl = (await call(app, a, "POST", "/api/tasks", { title: "Rendre le rapport", deadlineDate: "2027-04-16", deadlineTime: "17:00" })).json();
    expect(dl).toMatchObject({ date: null, deadlineDate: "2027-04-16", deadlineTime: "17:00" });
    const est = (await call(app, a, "POST", "/api/tasks", { title: "Relire", estimateMinutes: 15 })).json();
    expect(est).toMatchObject({ date: null, estimateMinutes: 15 });
    // L'échéance fait apparaître la tâche sur la période.
    const week = (await call(app, a, "GET", "/api/tasks?from=2027-04-12&to=2027-04-18")).json();
    expect(week.map((t: { title: string }) => t.title).sort()).toEqual(["Journée", "Rendre le rapport"]);
  });

  it("début sans fin : fin = début + durée estimée (ou 30 min) ; déplacer garde la durée", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Appel", date: "2027-04-12", startTime: "10:00", estimateMinutes: 45 })).json();
    expect(t).toMatchObject({ startTime: "10:00", endTime: "10:45" });
    const d = (await call(app, a, "POST", "/api/tasks", { title: "Défaut", date: "2027-04-12", startTime: "23:50" })).json();
    expect(d.endTime).toBe("23:59");
    const moved = (await call(app, a, "PATCH", `/api/tasks/${t.id}`, { date: "2027-04-13", startTime: "14:00" })).json();
    expect(moved).toMatchObject({ date: "2027-04-13", startTime: "14:00", endTime: "14:45" });
  });

  it("deux tâches au même créneau sont acceptées (superposition)", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    for (const title of ["A", "B"]) expect((await call(app, a, "POST", "/api/tasks", { title, date: "2027-04-12", startTime: "09:00", endTime: "10:00" })).statusCode).toBe(201);
  });

  it("messages d'erreur explicites", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const msg = async (b: Record<string, unknown>) => (await call(app, a, "POST", "/api/tasks", { title: "x", ...b })).json().error as string;
    expect(await msg({ startTime: "10:00" })).toContain("endTime");
    expect((await call(app, a, "POST", "/api/tasks", { title: "x", deadlineTime: "10:00" })).statusCode).toBe(400);
    expect((await call(app, a, "POST", "/api/tasks", { title: "x", estimateMinutes: 2 })).statusCode).toBe(400);
    const r = await call(app, a, "POST", "/api/tasks", { title: "x", reminders: [{ anchor: "echeance", offsetMinutes: 60, urgency: "normal" }] });
    expect([r.statusCode, r.json().error]).toEqual([400, "Rappel avant l'échéance : indiquez d'abord une échéance"]);
  });
});

describe("rappels", () => {
  it("tâche dans 5 mois, rappel urgent 1 semaine avant l'échéance : calculé, puis recalculé si l'échéance bouge", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const t = (await call(app, a, "POST", "/api/tasks", {
      title: "Renouveler le contrat", deadlineDate: "2027-04-20",
      reminders: [{ anchor: "echeance", offsetMinutes: 10080, urgency: "urgent" }],
    })).json();
    // 20 avril 2027 à 9 h (Paris, heure d'été) − 7 jours = 13 avril 2027, 07:00 UTC.
    expect(t.reminders[0]).toMatchObject({ anchor: "echeance", offsetMinutes: 10080, urgency: "urgent", fireAt: "2027-04-13T07:00:00.000Z", dismissed: false });
    await call(app, a, "PATCH", `/api/tasks/${t.id}`, { deadlineDate: "2027-05-20" });
    expect((db.prepare("SELECT fire_at f FROM reminders").get() as { f: string }).f).toBe("2027-05-13T07:00:00.000Z");
  });

  it("rappels échus : triés par urgence, masqués une fois traités, reportables ; tâche faite = plus de rappel", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const mk = (title: string, urgency: string) =>
      call(app, a, "POST", "/api/tasks", { title, date: "2020-01-01", reminders: [{ anchor: "debut", offsetMinutes: 0, urgency }] }).then((r) => r.json());
    const info = await mk("Info", "info");
    const urg = await mk("Urgent", "urgent");
    const due = (await call(app, a, "GET", "/api/reminders/due")).json();
    expect(due.map((d: { title: string }) => d.title)).toEqual(["Urgent", "Info"]);
    // Bandeau du jour : échus non traités + ceux du jour ; jamais un rappel lointain.
    await call(app, a, "POST", "/api/tasks", { title: "Lointain", date: "2099-01-01", reminders: [{ anchor: "debut", offsetMinutes: 0, urgency: "urgent" }] });
    expect((await call(app, a, "GET", "/api/reminders/today")).json().map((d: { title: string }) => d.title)).toEqual(["Urgent", "Info"]);
    expect((await call(app, a, "POST", `/api/reminders/${urg.reminders[0].id}/dismiss`)).statusCode).toBe(204);
    expect((await call(app, a, "POST", `/api/reminders/${info.reminders[0].id}/snooze`, { minutes: 60 })).statusCode).toBe(204);
    expect((await call(app, a, "GET", "/api/reminders/due")).json()).toEqual([]);
    expect((await call(app, a, "GET", "/api/reminders/upcoming?days=1")).json().map((d: { title: string }) => d.title)).toEqual(["Info"]);
    await call(app, a, "PATCH", `/api/tasks/${info.id}`, { status: "fait" });
    expect((await call(app, a, "GET", "/api/reminders/upcoming?days=1")).json()).toEqual([]);
  });

  it("chacun ses rappels, même sur une tâche d'équipe en lecture seule", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const lea = await createUser(app, db, "lea");
    const team = (await call(app, a, "POST", "/api/admin/teams", { name: "T" })).json();
    const leaId = (db.prepare("SELECT id FROM users WHERE username='lea'").get() as { id: number }).id;
    await call(app, a, "PUT", `/api/teams/${team.id}/members/${leaId}`, { role: "membre", perms: 1 });
    const adminId = (db.prepare("SELECT id FROM users WHERE username='admin'").get() as { id: number }).id;
    await call(app, a, "PUT", `/api/teams/${team.id}/members/${adminId}`, { role: "responsable", perms: 63 });
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Réunion", teamId: team.id, date: "2027-04-12" })).json();
    const r = await call(app, lea, "PATCH", `/api/tasks/${t.id}`, { reminders: [{ anchor: "debut", offsetMinutes: 1440, urgency: "normal" }] });
    expect(r.statusCode).toBe(200);
    expect(r.json().reminders).toHaveLength(1);
    expect((await call(app, a, "GET", "/api/tasks")).json()[0].reminders).toEqual([]);
  });
});

describe("profil et support", () => {
  it("modifier prénom, nom, e-mail ; e-mail déjà pris : 409", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    await call(app, b, "PUT", "/api/auth/profile", { firstName: "Bob", lastName: "Martin", email: "bob@x.fr" });
    expect((await call(app, a, "PUT", "/api/auth/profile", { firstName: "A", lastName: "B", email: "BOB@x.fr" })).statusCode).toBe(409);
    const p = (await call(app, a, "PUT", "/api/auth/profile", { firstName: "Alice", lastName: "Durand", email: "" })).json();
    expect(p).toEqual({ username: "admin", firstName: "Alice", lastName: "Durand", email: null });
    expect((await call(app, a, "GET", "/api/auth/me")).json().displayName).toBe("Alice Durand");
  });

  it("ticket : l'auteur et les admins le voient, pas les autres ; fil de réponses ; statut par l'admin seulement", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const u = await createUser(app, db, "u1");
    const other = await createUser(app, db, "u2");
    const t = (await call(app, u, "POST", "/api/support/tickets", { subject: "Impossible d'ajouter", category: "probleme", body: "Message d'erreur…" })).json();
    expect(t).toMatchObject({ status: "ouvert", author: "u1", messages: 1 });
    expect((await call(app, other, "GET", `/api/support/tickets/${t.id}`)).statusCode).toBe(404);
    expect((await call(app, other, "GET", "/api/support/tickets")).json()).toEqual([]);
    const reply = (await call(app, a, "POST", `/api/support/tickets/${t.id}/messages`, { body: "Pouvez-vous préciser ?" })).json();
    expect(reply).toMatchObject({ status: "en_cours" });
    expect(reply.thread.map((m: { staff: boolean }) => m.staff)).toEqual([false, true]);
    expect((await call(app, u, "PATCH", `/api/support/tickets/${t.id}`, { status: "resolu" })).statusCode).toBe(403);
    expect((await call(app, a, "PATCH", `/api/support/tickets/${t.id}`, { status: "resolu" })).json().status).toBe("resolu");
    expect((await call(app, u, "POST", `/api/support/tickets/${t.id}/messages`, { body: "Ça recommence" })).json().status).toBe("ouvert");
  });
});
