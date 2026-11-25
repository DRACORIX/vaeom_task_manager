import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
type S = Awaited<ReturnType<typeof setupAdmin>>;
const call = (app: App, s: S, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject(payload === undefined ? { method, url, headers: auth(s) } : { method, url, headers: auth(s), payload });

describe("étiquettes v2", () => {
  it("fond, contour, forme et texte séparés ; emoji ; couleur principale calculée par le serveur", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const r = await call(app, a, "POST", "/api/labels", { name: "Urgent", icon: "flame", emoji: "🚨", fill: "#a3261d", outline: "#1f1a15", pattern: "points", patternColor: "#ffffff", text: "blanc" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ emoji: "🚨", fill: "#A3261D", outline: "#1F1A15", patternColor: "#FFFFFF", text: "blanc", color: "#A3261D" });
    // Le client ne fixe pas la couleur principale.
    expect((await call(app, a, "POST", "/api/labels", { name: "X", icon: "tag", fill: "#123456", outline: null, pattern: "aucun", patternColor: "#123456", text: "auto", color: "#000000" })).statusCode).toBe(400);
  });
});

describe("préférences", () => {
  it("défauts, modification partielle, cohérence vérifiée côté serveur, isolées par personne", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    expect((await call(app, a, "GET", "/api/auth/preferences")).json()).toMatchObject({ workdaysOnly: false, nonWorkingDays: [6, 7], firstDayOfWeek: 1, archiveAfter: "1sem", dayStart: "08:00", dayEnd: "18:00", onboarded: false });
    const p = (await call(app, a, "PATCH", "/api/auth/preferences", { workdaysOnly: true, dayStart: "07:00", savedColors: ["#aa0000", "#AA0000"] })).json();
    expect(p).toMatchObject({ workdaysOnly: true, dayStart: "07:00", savedColors: ["#AA0000"] });
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { dayEnd: "06:00" })).statusCode).toBe(400);
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { theme: "noir" })).statusCode).toBe(400);
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { weekStart: "mardi" })).statusCode).toBe(400);
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { weekStart: "jour", todayIndex: 2 })).json()).toMatchObject({ weekStart: "jour", todayIndex: 2, dayStart: "07:00" });
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { todayIndex: 7 })).statusCode).toBe(400);
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { todayIndex: 1.5 })).statusCode).toBe(400);
    // Ancienne valeur « veille » (v0.3.0) relue comme jour J en 2e colonne.
    db.prepare("UPDATE user_prefs SET data=json_set(data,'$.weekStart','veille') WHERE user_id=(SELECT id FROM users WHERE username='admin')").run();
    expect((await call(app, a, "GET", "/api/auth/preferences")).json()).toMatchObject({ weekStart: "jour", todayIndex: 1, dayStart: "07:00" });
    expect((await call(app, a, "PATCH", "/api/auth/preferences", { savedColors: Array(25).fill("#000000") })).statusCode).toBe(400);
    expect((await call(app, b, "GET", "/api/auth/preferences")).json().workdaysOnly).toBe(false);
  });
});

describe("préférences d'affichage v2", () => {
  it("jours non travaillés, premier jour, jours ouvrables, délai d'archivage : validés et normalisés par le serveur", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const patch = (b: Record<string, unknown>) => call(app, a, "PATCH", "/api/auth/preferences", b);
    // Vendredi-samedi, semaine commençant le samedi : rangés dans l'ordre par le serveur.
    expect((await patch({ nonWorkingDays: [6, 5], firstDayOfWeek: 6, archiveAfter: "immediat" })).json())
      .toMatchObject({ nonWorkingDays: [5, 6], firstDayOfWeek: 6, archiveAfter: "immediat" });
    expect((await patch({ nonWorkingDays: [] })).json().nonWorkingDays).toEqual([]);
    for (const bad of [
      { nonWorkingDays: [0] }, { nonWorkingDays: [8] }, { nonWorkingDays: [6, 6] }, { nonWorkingDays: [1, 2, 3, 4, 5, 6, 7] },
      { nonWorkingDays: [1.5] }, { nonWorkingDays: "6,7" }, { firstDayOfWeek: 0 }, { firstDayOfWeek: 8 }, { firstDayOfWeek: "1" },
      { workdaysOnly: "oui" }, { archiveAfter: "2j" }, { archiveAfter: null },
      { weekends: "non" }, { weekends: null }, { weekends: false, inconnu: 1 }, // ancienne clé : booléen seulement, le reste reste strict
    ]) expect((await patch(bad)).statusCode, JSON.stringify(bad)).toBe(400);
  });

  it("ancienne clé « weekends » en écriture (onglet d'avant la mise à jour) : convertie puis ignorée, jamais enregistrée", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const patch = (b: Record<string, unknown>) => call(app, a, "PATCH", "/api/auth/preferences", b);
    const raw = () => JSON.parse((db.prepare("SELECT data FROM user_prefs WHERE user_id=(SELECT id FROM users WHERE username='admin')").get() as { data: string }).data);
    const off = await patch({ weekends: false, onboarded: true });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ workdaysOnly: true, onboarded: true });
    expect(off.json()).not.toHaveProperty("weekends");
    expect(raw()).not.toHaveProperty("weekends");
    expect((await patch({ weekends: true })).json().workdaysOnly).toBe(false);
    // Les deux clés envoyées : la nouvelle l'emporte.
    expect((await patch({ weekends: true, workdaysOnly: true })).json().workdaysOnly).toBe(true);
    expect(raw()).toMatchObject({ workdaysOnly: true });
    expect(raw()).not.toHaveProperty("weekends");
  });

  it("ancienne clé « weekends » reconvertie à la lecture (week-ends masqués = jours ouvrables seulement)", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    const ins = db.prepare("INSERT INTO user_prefs(user_id,data,updated_at) VALUES((SELECT id FROM users WHERE username=?),?,?)");
    ins.run("admin", JSON.stringify({ theme: "ocean", weekends: false, weekStart: "lundi", todayIndex: 0 }), new Date().toISOString());
    ins.run("bob", JSON.stringify({ weekends: true }), new Date().toISOString());
    const pa = (await call(app, a, "GET", "/api/auth/preferences")).json();
    expect(pa).toMatchObject({ theme: "ocean", workdaysOnly: true, nonWorkingDays: [6, 7], firstDayOfWeek: 1, archiveAfter: "1sem" });
    expect(pa).not.toHaveProperty("weekends");
    expect((await call(app, b, "GET", "/api/auth/preferences")).json().workdaysOnly).toBe(false);
    // Une modification réécrit le format courant, sans l'ancienne clé.
    await call(app, a, "PATCH", "/api/auth/preferences", { dayStart: "07:30" });
    const raw = JSON.parse((db.prepare("SELECT data FROM user_prefs WHERE user_id=(SELECT id FROM users WHERE username='admin')").get() as { data: string }).data);
    expect(raw).toMatchObject({ workdaysOnly: true, theme: "ocean" });
    expect(raw).not.toHaveProperty("weekends");
  });
});

describe("absences", () => {
  it("création, règles de période, motif masqué aux collègues, aucune action sur celle d'un autre", async () => {
    const { app, db } = await makeApp();
    const adm = await setupAdmin(app);
    const a = await createUser(app, db, "alice");
    const b = await createUser(app, db, "bob");
    const c = await createUser(app, db, "chloe");
    const team = (await call(app, adm, "POST", "/api/admin/teams", { name: "Juridique" })).json();
    const ids = Object.fromEntries((db.prepare("SELECT id, username FROM users").all() as { id: number; username: string }[]).map((u) => [u.username, u.id]));
    await call(app, adm, "PUT", `/api/teams/${team.id}/members/${ids.alice}`, { role: "membre", perms: 1 });
    await call(app, adm, "PUT", `/api/teams/${team.id}/members/${ids.bob}`, { role: "membre", perms: 1 });

    const ab = (await call(app, a, "POST", "/api/absences", { type: "maladie", startDate: "2027-03-01", endDate: "2027-03-03", period: "journee", note: "privé" })).json();
    expect(ab).toMatchObject({ mine: true, type: "maladie", note: "privé" });
    expect((await call(app, a, "POST", "/api/absences", { type: "conge", startDate: "2027-03-05", endDate: "2027-03-04", period: "journee" })).statusCode).toBe(400);
    expect((await call(app, a, "POST", "/api/absences", { type: "conge", startDate: "2027-03-05", endDate: "2027-03-06", period: "matin" })).statusCode).toBe(400);
    expect((await call(app, a, "POST", "/api/absences", { type: "vacances", startDate: "2027-03-05", endDate: "2027-03-05", period: "matin" })).statusCode).toBe(400);
    expect((await call(app, a, "POST", "/api/absences", { type: "rtt", startDate: "2027-03-05", endDate: "2027-03-05", period: "apres_midi" })).statusCode).toBe(201);

    const q = "from=2027-03-01&to=2027-03-31";
    // Bob, membre avec « voir » : voit l'absence d'Alice sans motif ni note.
    const seen = (await call(app, b, "GET", `/api/absences?${q}&team=${team.id}`)).json();
    expect(seen.find((x: { id: number }) => x.id === ab.id)).toMatchObject({ mine: false, type: null, note: "" });
    // Sans équipe : seulement les siennes. Hors équipe : 404.
    expect((await call(app, b, "GET", `/api/absences?${q}`)).json()).toEqual([]);
    expect((await call(app, c, "GET", `/api/absences?${q}&team=${team.id}`)).statusCode).toBe(404);
    // Personne d'autre ne modifie ni ne supprime.
    expect((await call(app, b, "PUT", `/api/absences/${ab.id}`, { type: "conge", startDate: "2027-03-01", endDate: "2027-03-01", period: "journee" })).statusCode).toBe(404);
    expect((await call(app, b, "DELETE", `/api/absences/${ab.id}`)).statusCode).toBe(404);
    expect((await call(app, a, "DELETE", `/api/absences/${ab.id}`)).statusCode).toBe(204);
  });
});

describe("tâches : annulation et date de fin", () => {
  it("doneAt et annulation horodatés par le serveur ; annuler demande le droit « modifier »", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    const t = (await call(app, a, "POST", "/api/tasks", { title: "Dossier" })).json();
    expect(t).toMatchObject({ cancelled: false, doneAt: null });
    const done = (await call(app, a, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json();
    expect(done.doneAt).toEqual(expect.any(String));
    expect((await call(app, a, "PATCH", `/api/tasks/${t.id}`, { doneAt: "2000-01-01" })).statusCode).toBe(400);
    expect((await call(app, a, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours" })).json().doneAt).toBeNull();
    expect((await call(app, a, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).json().cancelled).toBe(true);
    expect((await call(app, b, "PATCH", `/api/tasks/${t.id}`, { cancelled: false })).statusCode).toBe(404);
  });
});
