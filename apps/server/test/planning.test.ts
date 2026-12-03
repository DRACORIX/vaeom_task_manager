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
    // L'administrateur ne s'ajoute pas lui-même (S-11) : membre posé en base.
    db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,'responsable',255,?)").run(team.id, adminId, new Date().toISOString());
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
    await call(app, b, "PUT", "/api/auth/profile", { firstName: "Bob", lastName: "Martin", email: "bob@x.fr", currentPassword: "motdepasse-solide-2" });
    expect((await call(app, a, "PUT", "/api/auth/profile", { firstName: "A", lastName: "B", email: "BOB@x.fr", currentPassword: "motdepasse-solide-1" })).statusCode).toBe(409);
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

describe("rappels v2 et tâches passées", () => {
  const R = (x: Record<string, unknown>) => ({ urgency: "normal", ...x });
  it("date précise, « maintenant », répétition, valeurs hostiles refusées", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const post = (reminders: unknown[]) => call(app, a, "POST", "/api/tasks", { title: "Contrat", reminders });
    // Hors contrat : date manquante, répétition sans fin, fin avant le début, répétition sur un rappel relatif, plus d'un an, champ inconnu.
    for (const bad of [
      [R({ anchor: "date" })],
      [R({ anchor: "date", at: "2026-12-01T09:00", repeat: "semaine" })],
      [R({ anchor: "date", at: "2026-12-01T09:00", repeat: "semaine", until: "2026-11-01" })],
      [R({ anchor: "debut", repeat: "jour", until: "2026-12-01" })],
      [R({ anchor: "date", at: "2026-01-01T09:00", repeat: "jour", until: "2027-06-01" })],
      [R({ anchor: "date", at: "2026-12-01T25:00" })],
      [R({ anchor: "date", at: "2026-12-01T09:00", fireAt: "2020-01-01T00:00:00Z" })],
      Array(11).fill(R({ anchor: "maintenant" })),
    ]) expect((await post(bad)).statusCode).toBe(400);
    const t = (await post([R({ anchor: "maintenant", urgency: "urgent" }), R({ anchor: "date", at: "2099-03-02T08:30", repeat: "semaine", until: "2099-04-01" })])).json();
    expect(t.reminders).toHaveLength(2);
    expect(t.reminders.every((r: { anchor: string }) => r.anchor === "date")).toBe(true);
    const due = (await call(app, a, "GET", "/api/reminders/due")).json();
    expect(due.map((d: { title: string }) => d.title)).toEqual(["Contrat"]); // « maintenant » sonne tout de suite
    // Réenregistrer la tâche ne refait pas sonner un rappel déjà vu.
    await call(app, a, "POST", `/api/reminders/${due[0].id}/dismiss`);
    const again = (await call(app, a, "PATCH", `/api/tasks/${t.id}`, { reminders: (await call(app, a, "GET", "/api/tasks")).json()[0].reminders.map(({ anchor, offsetMinutes, at, repeat, until, urgency }: Record<string, unknown>) => ({ anchor, offsetMinutes, at, repeat, until, urgency })) })).json();
    expect(again.reminders).toHaveLength(2);
    expect((await call(app, a, "GET", "/api/reminders/due")).json()).toEqual([]);
  });

  it("échu dès sa seconde : fire_at sans millisecondes (« …:00Z ») comparé au même format", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Seconde", reminders: [R({ anchor: "date", at: "2099-03-02T08:30" })] })).json();
    // Instant de la seconde en cours au format Temporal (sans millisecondes) : texte « …SSZ » > « …SS.mmmZ ».
    const sec = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString().replace(".000Z", "Z");
    db.prepare("UPDATE reminders SET fire_at=? WHERE task_id=?").run(sec, t.id);
    expect((await call(app, a, "GET", "/api/reminders/due")).json().map((d: { title: string }) => d.title)).toEqual(["Seconde"]);
  });

  it("répété : « Vu » passe à l'occurrence suivante, puis s'arrête à la date de fin", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Relance", reminders: [R({ anchor: "date", at: "2099-03-02T08:30", repeat: "semaine", until: "2099-03-10" })] })).json();
    const id = t.reminders[0].id;
    // Simule l'échéance de l'occurrence (fire_at passé), comme si le 02/03 était arrivé.
    db.prepare("UPDATE reminders SET at_local='2020-03-02T08:30', fire_at='2020-03-02T07:30:00.000Z', repeat_until='2020-03-20' WHERE id=?").run(id);
    expect((await call(app, a, "POST", `/api/reminders/${id}/dismiss`)).statusCode).toBe(204);
    // Toutes les occurrences jusqu'au 20/03/2020 sont passées : le rappel est terminé.
    expect((db.prepare("SELECT dismissed_at FROM reminders WHERE id=?").get(id) as { dismissed_at: string | null }).dismissed_at).not.toBeNull();
    db.prepare("UPDATE reminders SET at_local='2020-03-02T08:30', fire_at='2020-03-02T07:30:00.000Z', repeat_until='2099-12-31', dismissed_at=NULL WHERE id=?").run(id);
    await call(app, a, "POST", `/api/reminders/${id}/dismiss`);
    const row = db.prepare("SELECT at_local, fire_at, dismissed_at FROM reminders WHERE id=?").get(id) as { at_local: string; fire_at: string; dismissed_at: string | null };
    expect(row.dismissed_at).toBeNull();
    expect(Date.parse(row.fire_at)).toBeGreaterThan(Date.now());
    expect(row.at_local.slice(11)).toBe("08:30"); // même heure, semaine suivante
  });

  it("tâche passée : proposée à son auteur seulement, « Plus tard » mémorisé, reposée si replanifiée", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Réunion", date: "2026-01-05", startTime: "09:00", endTime: "10:00" })).json();
    // Créneau terminé il y a moins de 7 jours (on rapproche les instants en base) : hier 8 h–9 h UTC, jamais à cheval sur minuit.
    const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const ago = (h: number) => `${y}T${String(11 - h).padStart(2, "0")}:00:00.000Z`;
    db.prepare("UPDATE tasks SET start_at=?, end_at=? WHERE id=?").run(ago(3), ago(2), t.id);
    expect((await call(app, a, "GET", "/api/tasks/review")).json().map((x: { title: string }) => x.title)).toEqual(["Réunion"]);
    expect((await call(app, b, "GET", "/api/tasks/review")).json()).toEqual([]);
    expect((await call(app, b, "POST", `/api/tasks/${t.id}/review/later`)).statusCode).toBe(404);
    expect((await call(app, a, "POST", `/api/tasks/${t.id}/review/later`)).statusCode).toBe(204);
    expect((await call(app, a, "GET", "/api/tasks/review")).json()).toEqual([]);
    await call(app, a, "PATCH", `/api/tasks/${t.id}`, { date: "2026-01-06" });
    db.prepare("UPDATE tasks SET start_at=?, end_at=? WHERE id=?").run(ago(3), ago(2), t.id);
    expect((await call(app, a, "GET", "/api/tasks/review")).json()).toHaveLength(1);
    await call(app, a, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    expect((await call(app, a, "GET", "/api/tasks/review")).json()).toEqual([]);
  });
});
