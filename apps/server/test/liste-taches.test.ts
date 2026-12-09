import { describe, expect, it, vi } from "vitest";
import { type LiveEvent, MAX_TASK_FILTERS, SERIES_PAGE } from "@vaeom/shared";
import { HORIZON_DAYS } from "../src/recurrence.js";
import { periodBounds } from "../src/task-filters.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

// Liste des tâches : séries compactées, filtres enregistrés, tri (le serveur fait foi).

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type T = { id: number; title: string; seriesId: number | null; recurrenceSummary: string | null; seriesGroup?: { total: number; upcoming: number } | null; status: string; date: string | null };
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const TZ = "Europe/Paris";
const B = periodBounds(TZ);
const TODAY = Temporal.PlainDate.from(B.today);
const D = (n: number) => TODAY.add({ days: n }).toString();
const daily = { freq: "jour", interval: 1, end: { type: "jamais" } };
const LABEL = { icon: "tag", emoji: null, fill: "#E3D7F0", outline: null, pattern: "aucun", patternColor: "#6B4C8F", text: "auto" };
const list = async (app: Ctx["app"], s: Session, qs: string) => {
  const r = await call(app, s, "GET", `/api/tasks?${qs}`);
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as T[];
};

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const zoe = await createUser(app, db, "zoe");
  const eve = await createUser(app, db, "eve");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 | 8 | 16 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "zoe")}`, { role: "membre", perms: 1 });
  for (const s of [alice, zoe]) {
    for (const i of (await call(app, s, "GET", "/api/invitations/mine")).json() as { id: number }[]) await call(app, s, "POST", `/api/invitations/${i.id}/accepter`);
  }
  return { ...ctx, admin, alice, zoe, eve, team, aliceId: idOf(db, "alice"), zoeId: idOf(db, "zoe") };
}

describe("liste des tâches : séries compactées", () => {
  it("une série = une ligne (prochaine occurrence ouverte, résumé, nombre à venir) ; les autres listes gardent chaque occurrence", async () => {
    const { app, alice, aliceId } = await setup();
    const s = (await call(app, alice, "POST", "/api/tasks", { title: "Relevé", date: D(0), recurrence: daily })).json() as T;
    await call(app, alice, "POST", "/api/tasks", { title: "Seule" });
    const compact = await list(app, alice, `owner=${aliceId}&vue=liste`);
    expect(compact).toHaveLength(2);
    const row = compact.find((t) => t.seriesId)!;
    expect(row).toMatchObject({ id: s.id, recurrenceSummary: "Tous les jours", seriesGroup: { total: HORIZON_DAYS + 1, upcoming: HORIZON_DAYS + 1 } });
    expect(compact.find((t) => !t.seriesId)!.seriesGroup).toBeNull();
    // Sans vue=liste (tableau de bord, agenda) : inchangé, chaque occurrence. Option « Afficher chaque occurrence » : idem.
    expect(await list(app, alice, `owner=${aliceId}`)).toHaveLength(HORIZON_DAYS + 2);
    const every = await list(app, alice, `owner=${aliceId}&vue=liste&occurrences=1`);
    expect(every).toHaveLength(HORIZON_DAYS + 2);
    expect(every.every((t) => t.seriesGroup === undefined)).toBe(true);
    // La première occurrence faite : la ligne passe à la suivante ; la faite reste comptée, mais plus « à venir ».
    await call(app, alice, "PATCH", `/api/tasks/${s.id}`, { status: "fait" });
    const after = (await list(app, alice, `owner=${aliceId}&vue=liste`)).find((t) => t.seriesId)!;
    expect(after.date).toBe(D(1));
    expect(after.seriesGroup).toEqual({ total: HORIZON_DAYS + 1, upcoming: HORIZON_DAYS });
    // Filtre « Faite » : seule la faite reste, elle représente la série (la dernière faite).
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "Faites", criteria: { states: ["fait"] } })).json() as { id: number };
    const done = await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${f.id}`);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ id: s.id, seriesGroup: { total: 1, upcoming: 0 } });
  });

  it("compactage après les droits : personne ne voit une série qu'il ne voit pas ; un membre « voir » a une ligne", async () => {
    const { app, admin, alice, zoe, eve, team, zoeId } = await setup();
    const s = (await call(app, alice, "POST", "/api/tasks", { title: "Caisse", date: D(0), teamId: team.id, recurrence: daily })).json() as T;
    const z = await list(app, zoe, `team=${team.id}&vue=liste`);
    expect(z).toHaveLength(1);
    expect(z[0]!.seriesGroup!.total).toBe(HORIZON_DAYS + 1);
    expect(await list(app, eve, `team=${team.id}&vue=liste`)).toEqual([]);
    expect(await list(app, eve, `team=${team.id}&serie=${s.seriesId}`)).toEqual([]);
    // Retirée de l'équipe : plus rien, ni la ligne ni le dépliage.
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${zoeId}`);
    expect(await list(app, zoe, `team=${team.id}&vue=liste`)).toEqual([]);
    expect(await list(app, zoe, `team=${team.id}&serie=${s.seriesId}`)).toEqual([]);
  });

  it("une occurrence sortie de sa série reste une ligne normale", async () => {
    const { app, alice, aliceId, team } = await setup();
    await call(app, alice, "POST", "/api/tasks", { title: "Inventaire", date: D(0), teamId: team.id, recurrence: daily });
    const occ = (await list(app, alice, `team=${team.id}&occurrences=1&vue=liste`)).find((t) => t.date === D(3))!;
    // Passée dans le calendrier personnel : détachée de la série.
    expect((await call(app, alice, "PATCH", `/api/tasks/${occ.id}`, { teamId: null })).statusCode).toBe(200);
    const mine = await list(app, alice, `owner=${aliceId}&vue=liste`);
    expect(mine).toEqual([expect.objectContaining({ id: occ.id, seriesId: null, seriesGroup: null })]);
    const teamRows = await list(app, alice, `team=${team.id}&vue=liste`);
    expect(teamRows).toHaveLength(1);
    expect(teamRows[0]!.seriesGroup!.total).toBe(HORIZON_DAYS);
  });

  it("dépliage : occurrences de la série par pages bornées, dans l'ordre des dates, filtres compris", async () => {
    const { app, alice, aliceId } = await setup();
    const s = (await call(app, alice, "POST", "/api/tasks", { title: "Relevé", date: D(0), recurrence: daily })).json() as T;
    const p0 = await call(app, alice, "GET", `/api/tasks?owner=${aliceId}&serie=${s.seriesId}`);
    expect(p0.json()).toHaveLength(SERIES_PAGE);
    expect(p0.headers["x-vaeom-suite"]).toBe("1");
    expect((p0.json() as T[]).map((t) => t.date)).toEqual(Array.from({ length: SERIES_PAGE }, (_, i) => D(i)));
    const p1 = await call(app, alice, "GET", `/api/tasks?owner=${aliceId}&serie=${s.seriesId}&page=1`);
    expect(p1.json()).toHaveLength(HORIZON_DAYS + 1 - SERIES_PAGE);
    expect(p1.headers["x-vaeom-suite"]).toBeUndefined();
    // Avec le filtre « Cette semaine » : seulement les occurrences de la semaine, comme le compte de la ligne.
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "Semaine", criteria: { period: "semaine" } })).json() as { id: number };
    const week = Temporal.PlainDate.from(B.weekEnd).since(TODAY).days + 1;
    expect(await list(app, alice, `owner=${aliceId}&serie=${s.seriesId}&filtre=${f.id}`)).toHaveLength(week);
    expect((await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${f.id}`))[0]!.seriesGroup).toEqual({ total: week, upcoming: week });
  });

  it("paramètres de liste refusés avec une période ou « ouvertes »", async () => {
    const { app, alice } = await setup();
    expect((await call(app, alice, "GET", `/api/tasks?from=${D(0)}&to=${D(1)}&vue=liste`)).statusCode).toBe(400);
    expect((await call(app, alice, "GET", "/api/tasks?ouvertes=1&tri=titre")).statusCode).toBe(400);
  });
});

describe("filtres enregistrés", () => {
  it("création, lecture, modification, par défaut unique, suppression ; bornes ; propres au compte", async () => {
    const { app, alice, eve } = await setup();
    const a = await call(app, alice, "POST", "/api/task-filters", { name: "  Sans réunion ", criteria: { period: "aujourdhui", importantOnly: true }, isDefault: true });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ name: "Sans réunion", isDefault: true, criteria: { period: "aujourdhui", importantOnly: true, hideLabels: [], states: [], sort: null }, ignored: { labels: 0, team: false } });
    const b = (await call(app, alice, "POST", "/api/task-filters", { name: "Semaine", criteria: { period: "semaine" }, isDefault: true })).json() as { id: number };
    const all = (await call(app, alice, "GET", "/api/task-filters")).json() as { id: number; isDefault: boolean }[];
    expect(all.filter((f) => f.isDefault).map((f) => f.id)).toEqual([b.id]);
    expect((await call(app, alice, "PATCH", `/api/task-filters/${a.json().id}`, { name: "Aujourd'hui", criteria: { states: ["a_faire", "en_cours"] } })).json())
      .toMatchObject({ name: "Aujourd'hui", criteria: { states: ["a_faire", "en_cours"], period: null } });
    // Bornes et validation stricte.
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "x".repeat(61), criteria: {} })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "", criteria: {} })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "Y", criteria: { period: "demain" } })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "Y", criteria: { sql: "1=1" } })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "Y", criteria: { sort: { by: "created_at; DROP TABLE tasks", dir: "asc" } } })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "semaine", criteria: {} })).statusCode).toBe(409); // même nom
    for (let i = 2; i < MAX_TASK_FILTERS; i++) expect((await call(app, alice, "POST", "/api/task-filters", { name: `F${i}`, criteria: {} })).statusCode).toBe(201);
    const over = await call(app, alice, "POST", "/api/task-filters", { name: "Un de trop", criteria: {} });
    expect(over.statusCode).toBe(409);
    // Le filtre d'une autre personne : introuvable (lecture, modification, suppression, usage).
    expect((await call(app, eve, "GET", "/api/task-filters")).json()).toEqual([]);
    expect((await call(app, eve, "PATCH", `/api/task-filters/${b.id}`, { name: "Volé" })).statusCode).toBe(404);
    expect((await call(app, eve, "DELETE", `/api/task-filters/${b.id}`)).statusCode).toBe(404);
    expect((await call(app, eve, "GET", `/api/tasks?vue=liste&filtre=${b.id}`)).statusCode).toBe(404);
    expect((await call(app, alice, "DELETE", `/api/task-filters/${b.id}`)).statusCode).toBe(204);
    expect((await call(app, alice, "DELETE", `/api/task-filters/${b.id}`)).statusCode).toBe(404);
  });

  it("temps réel : créer, modifier, supprimer un filtre signale le seul compte concerné (ses autres onglets)", async () => {
    const { app, alice, aliceId } = await setup();
    app.events.open(-1, "espion");
    const spy = vi.spyOn(app.events, "publish");
    const got = () => new Set(spy.mock.calls.filter(([, e]) => (e as LiveEvent).type === "compte").flatMap(([u]) => [...u]));
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "A", criteria: {} })).json() as { id: number };
    expect(got()).toEqual(new Set([aliceId]));
    spy.mockClear();
    await call(app, alice, "PATCH", `/api/task-filters/${f.id}`, { isDefault: true });
    expect(got()).toEqual(new Set([aliceId]));
    spy.mockClear();
    await call(app, alice, "DELETE", `/api/task-filters/${f.id}`);
    expect(got()).toEqual(new Set([aliceId]));
    expect(spy.mock.calls.every(([, e]) => (e as LiveEvent).type === "compte")).toBe(true);
  });

  it("étiquettes : masquer ou seulement ; une étiquette invisible est refusée ; supprimée ou équipe quittée : ignorée et signalée, jamais d'accès en plus", async () => {
    const { app, db, admin, alice, zoe, eve, team, aliceId, zoeId } = await setup();
    const reunion = (await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Réunion" })).json() as { id: number };
    const perso = (await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Perso" })).json() as { id: number };
    await call(app, alice, "POST", "/api/tasks", { title: "Point hebdo", labelIds: [reunion.id] });
    await call(app, alice, "POST", "/api/tasks", { title: "Courses", labelIds: [perso.id] });
    await call(app, alice, "POST", "/api/tasks", { title: "Rien" });
    const hide = (await call(app, alice, "POST", "/api/task-filters", { name: "Sans réunion", criteria: { hideLabels: [reunion.id] } })).json() as { id: number };
    const only = (await call(app, alice, "POST", "/api/task-filters", { name: "Réunions", criteria: { onlyLabels: [reunion.id] } })).json() as { id: number };
    expect((await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${hide.id}`)).map((t) => t.title).sort()).toEqual(["Courses", "Rien"]);
    expect((await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${only.id}`)).map((t) => t.title)).toEqual(["Point hebdo"]);
    // Étiquette d'une autre personne : refusée à l'enregistrement (même message qu'une étiquette inexistante).
    const r1 = await call(app, eve, "POST", "/api/task-filters", { name: "Espion", criteria: { onlyLabels: [reunion.id] } });
    const r2 = await call(app, eve, "POST", "/api/task-filters", { name: "Espion", criteria: { onlyLabels: [999_999] } });
    expect([r1.statusCode, r2.statusCode]).toEqual([400, 400]);
    expect(r1.json().error).toBe(r2.json().error);
    expect((await call(app, eve, "POST", "/api/task-filters", { name: "Équipe", criteria: { teamId: team.id } })).statusCode).toBe(400);
    // Étiquette d'équipe dans le filtre de zoe, puis zoe quitte l'équipe : le filtre reste lisible, l'étiquette et l'équipe
    // sont ignorées (signalées), et la liste ne montre rien de l'équipe.
    // Étiquette d'équipe (créée en base : sa gestion demande un droit hors sujet ici).
    const tl = { id: Number(db.prepare("INSERT INTO labels(owner_id,team_id,name,color,icon,pattern,pattern_color,text_color,created_at) VALUES(NULL,?,'Caisse','#E3D7F0','tag','aucun','#6B4C8F','auto',?)").run(team.id, new Date().toISOString()).lastInsertRowid) };
    await call(app, alice, "POST", "/api/tasks", { title: "Compter", teamId: team.id, labelIds: [tl.id] });
    const zr = await call(app, zoe, "POST", "/api/task-filters", { name: "Caisse", criteria: { onlyLabels: [tl.id], teamId: team.id } });
    expect(zr.statusCode, zr.body).toBe(201);
    const zf = zr.json() as { id: number };
    expect((await list(app, zoe, `team=${team.id}&vue=liste&filtre=${zf.id}`)).map((t) => t.title)).toEqual(["Compter"]);
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${zoeId}`);
    const zl = (await call(app, zoe, "GET", "/api/task-filters")).json() as { ignored: { labels: number; team: boolean } }[];
    expect(zl[0]!.ignored).toEqual({ labels: 1, team: true });
    expect(await list(app, zoe, `team=${team.id}&vue=liste&filtre=${zf.id}`)).toEqual([]);
    expect(await list(app, zoe, `vue=liste&filtre=${zf.id}`)).toEqual([]);
    // Étiquette supprimée : ignorée, le filtre ne casse pas (masquer n'a plus d'effet).
    await call(app, alice, "DELETE", `/api/labels/${reunion.id}`);
    expect(((await call(app, alice, "GET", "/api/task-filters")).json() as { id: number; ignored: { labels: number } }[]).find((f) => f.id === hide.id)!.ignored.labels).toBe(1);
    expect(await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${hide.id}`)).toHaveLength(3);
    // Critères abîmés en base : filtre vide, pas d'erreur.
    db.prepare("UPDATE task_filters SET criteria='{\"period\":\"jamais\"}' WHERE id=?").run(hide.id);
    expect(await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${hide.id}`)).toHaveLength(3);
  });

  it("périodes, état, importante : dates du serveur (fuseau de l'installation, semaine du lundi, fin du mois)", async () => {
    const { app, alice, aliceId } = await setup();
    const mk = async (title: string, extra: Record<string, unknown>) => (await call(app, alice, "POST", "/api/tasks", { title, ...extra })).json() as T;
    await mk("Aujourd'hui", { date: B.today });
    await mk("Lundi", { date: B.weekStart });
    await mk("Dimanche", { date: B.weekEnd });
    await mk("Fin du mois", { deadlineDate: B.monthEnd });
    await mk("Mois prochain", { deadlineDate: Temporal.PlainDate.from(B.monthEnd).add({ days: 1 }).toString() });
    await mk("Sans date", {});
    await mk("Retard", { date: TODAY.subtract({ days: 40 }).toString(), important: true });
    const late = await mk("Retard fait", { date: TODAY.subtract({ days: 40 }).toString() });
    await call(app, alice, "PATCH", `/api/tasks/${late.id}`, { status: "fait" });
    const titles = async (criteria: Record<string, unknown>) => {
      const f = (await call(app, alice, "POST", "/api/task-filters", { name: `f${Math.random()}`, criteria })).json() as { id: number };
      return (await list(app, alice, `owner=${aliceId}&vue=liste&filtre=${f.id}`)).map((t) => t.title).sort();
    };
    expect(await titles({ period: "aujourdhui" })).toEqual(["Aujourd'hui", ...(B.today === B.monthEnd ? ["Fin du mois"] : [])].sort());
    expect(await titles({ period: "semaine" })).toEqual(expect.arrayContaining(["Aujourd'hui", "Dimanche", "Lundi"]));
    expect(await titles({ period: "semaine" })).not.toContain("Retard");
    expect(await titles({ period: "avant_fin_mois" })).toEqual(["Fin du mois"]);
    // En retard : ouverte et datée avant aujourd'hui (le lundi de cette semaine l'est, sauf un lundi).
    expect(await titles({ period: "en_retard" })).toEqual(["Retard", ...(B.weekStart < B.today ? ["Lundi"] : [])].sort());
    expect(await titles({ period: "sans_date" })).toEqual(["Sans date"]);
    expect(await titles({ states: ["fait"] })).toEqual(["Retard fait"]);
    expect(await titles({ importantOnly: true, period: "en_retard" })).toEqual(["Retard"]);
  });

  it("bornes des périodes selon le fuseau : jour civil local, semaine du lundi au dimanche, fin du mois (année bissextile)", () => {
    // 31 décembre 23 h 30 UTC : déjà le 1er janvier à Paris (vendredi), encore le 31 à New York.
    const at = new Date("2026-12-31T23:30:00Z");
    expect(periodBounds("Europe/Paris", at)).toEqual({ today: "2027-01-01", weekStart: "2026-12-28", weekEnd: "2027-01-03", monthStart: "2027-01-01", monthEnd: "2027-01-31" });
    expect(periodBounds("America/New_York", at)).toEqual({ today: "2026-12-31", weekStart: "2026-12-28", weekEnd: "2027-01-03", monthStart: "2026-12-01", monthEnd: "2026-12-31" });
    expect(periodBounds("UTC", new Date("2028-02-10T12:00:00Z")).monthEnd).toBe("2028-02-29");
    // Un lundi est le premier jour de sa semaine, un dimanche le dernier.
    expect(periodBounds("UTC", new Date("2026-12-07T08:00:00Z")).weekStart).toBe("2026-12-07");
    expect(periodBounds("UTC", new Date("2026-12-13T08:00:00Z")).weekStart).toBe("2026-12-07");
  });
});

describe("tri de la liste", () => {
  async function sorted() {
    const ctx = await setup();
    const { app, db, alice } = ctx;
    const ids: Record<string, number> = {};
    for (const title of ["banane", "Abricot", "cerise"]) ids[title] = ((await call(app, alice, "POST", "/api/tasks", { title })).json() as T).id;
    const set = (t: string, sql: string, ...v: (string | number | null)[]) => db.prepare(`UPDATE tasks SET ${sql} WHERE id=?`).run(...v, ids[t]!);
    set("banane", "created_at=?, updated_at=?, deadline_date=?, due_date=?, important=1, estimate_minutes=30", "2026-01-02T00:00:00.000Z", "2026-03-01T00:00:00.000Z", "2026-05-10", "2026-05-01");
    set("Abricot", "created_at=?, updated_at=?, deadline_date=?, due_date=?, status='fait', done_at=?, estimate_minutes=90", "2026-01-01T00:00:00.000Z", "2026-03-03T00:00:00.000Z", "2026-05-05", "2026-05-03", "2026-04-01T00:00:00.000Z");
    set("cerise", "created_at=?, updated_at=?, status='fait', done_at=?", "2026-01-03T00:00:00.000Z", "2026-03-02T00:00:00.000Z", "2026-04-02T00:00:00.000Z");
    const label = (await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Zèbre" })).json() as { id: number };
    db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)").run(ids.Abricot!, label.id);
    return { ...ctx, ids };
  }
  const order = async (ctx: Awaited<ReturnType<typeof sorted>>, qs: string) => (await list(ctx.app, ctx.alice, `owner=${ctx.aliceId}&vue=liste&${qs}`)).map((t) => t.title);

  it("chaque critère, dans son sens naturel et inversé ; valeurs absentes toujours en dernier", async () => {
    const ctx = await sorted();
    expect(await order(ctx, "")).toEqual(["cerise", "banane", "Abricot"]); // défaut : date d'ajout, la plus récente en haut
    expect(await order(ctx, "tri=ajout&sens=asc")).toEqual(["Abricot", "banane", "cerise"]);
    expect(await order(ctx, "tri=realisation")).toEqual(["cerise", "Abricot", "banane"]); // la dernière faite en haut, non faite ensuite
    expect(await order(ctx, "tri=realisation&sens=asc")).toEqual(["Abricot", "cerise", "banane"]);
    expect(await order(ctx, "tri=echeance")).toEqual(["Abricot", "banane", "cerise"]); // la plus proche en haut, sans échéance en dernier
    expect(await order(ctx, "tri=echeance&sens=desc")).toEqual(["banane", "Abricot", "cerise"]);
    expect(await order(ctx, "tri=date")).toEqual(["banane", "Abricot", "cerise"]);
    expect(await order(ctx, "tri=modification")).toEqual(["Abricot", "cerise", "banane"]);
    expect(await order(ctx, "tri=titre")).toEqual(["Abricot", "banane", "cerise"]); // sans tenir compte des majuscules
    expect(await order(ctx, "tri=titre&sens=desc")).toEqual(["cerise", "banane", "Abricot"]);
    expect((await order(ctx, "tri=importance"))[0]).toBe("banane");
    expect(await order(ctx, "tri=duree")).toEqual(["Abricot", "banane", "cerise"]);
    expect((await order(ctx, "tri=etiquette"))[0]).toBe("Abricot");
  });

  it("tri mémorisé par compte (préférences), repris par la liste ; le tri d'un filtre passe avant", async () => {
    const ctx = await sorted();
    const { app, alice } = ctx;
    expect((await call(app, alice, "PATCH", "/api/auth/preferences", { taskSort: { by: "titre", dir: "asc" } })).json().taskSort).toEqual({ by: "titre", dir: "asc" });
    expect(await order(ctx, "")).toEqual(["Abricot", "banane", "cerise"]);
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "Récentes", criteria: { sort: { by: "modification", dir: "desc" } } })).json() as { id: number };
    expect(await order(ctx, `filtre=${f.id}`)).toEqual(["Abricot", "cerise", "banane"]);
    expect(await order(ctx, `filtre=${f.id}&tri=titre&sens=desc`)).toEqual(["cerise", "banane", "Abricot"]);
    expect((await call(app, alice, "PATCH", "/api/auth/preferences", { taskSort: { by: "created_at", dir: "asc" } })).statusCode).toBe(400);
  });

  it("injection dans le tri refusée (liste blanche) ; rien du client n'entre dans le SQL", async () => {
    const ctx = await sorted();
    const { app, alice } = ctx;
    for (const qs of ["tri=created_at", "tri=titre%3BDROP%20TABLE%20tasks", "tri=ajout&sens=asc%2C%20t.title", "tri=(SELECT%201)", "sens=desc%20--"]) {
      expect((await call(app, alice, "GET", `/api/tasks?vue=liste&${qs}`)).statusCode, qs).toBe(400);
    }
    expect(await order(ctx, "")).toHaveLength(3);
  });

  it("le tri précède la limite : la page 0 contient les plus récentes, pas les premières lues", async () => {
    const { app, db, alice, aliceId } = await setup();
    const ins = db.prepare("INSERT INTO tasks(owner_id,title,description,status,important,created_at,updated_at) VALUES(?,?,'','a_faire',0,?,?)");
    for (let i = 0; i < 520; i++) {
      const at = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
      ins.run(aliceId, `t${i}`, at, at);
    }
    const r = await call(app, alice, "GET", `/api/tasks?owner=${aliceId}&vue=liste`);
    expect(r.headers["x-vaeom-suite"]).toBe("1");
    expect((r.json() as T[])[0]!.title).toBe("t519");
    const asc = await call(app, alice, "GET", `/api/tasks?owner=${aliceId}&vue=liste&tri=ajout&sens=asc&page=1`);
    expect((asc.json() as T[]).map((t) => t.title)).toEqual(Array.from({ length: 20 }, (_, i) => `t${500 + i}`));
  });
});

describe("revue : tri avec accents, durée des créneaux, filtre à remettre à jour", () => {
  it("tri par titre et par étiquette : les lettres accentuées se rangent avec leur lettre de base", async () => {
    const { app, db, alice, aliceId } = await setup();
    for (const title of ["Zèbre", "Écrire", "abeille", "Deux", "Œuvre", "Effacer"]) await call(app, alice, "POST", "/api/tasks", { title });
    const titles = async (qs: string) => (await list(app, alice, `owner=${aliceId}&vue=liste&${qs}`)).map((t) => t.title);
    expect(await titles("tri=titre")).toEqual(["abeille", "Deux", "Écrire", "Effacer", "Œuvre", "Zèbre"]);
    expect(await titles("tri=titre&sens=desc")).toEqual(["Zèbre", "Œuvre", "Effacer", "Écrire", "Deux", "abeille"]);
    // Étiquettes : « Été » avant « Zoo ».
    const mk = async (name: string) => ((await call(app, alice, "POST", "/api/labels", { ...LABEL, name })).json() as { id: number }).id;
    const [zoo, ete] = [await mk("Zoo"), await mk("Été")];
    const byTitle = (t: string) => (db.prepare("SELECT id FROM tasks WHERE title=?").get(t) as { id: number }).id;
    db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)").run(byTitle("abeille"), zoo);
    db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)").run(byTitle("Zèbre"), ete);
    expect((await titles("tri=etiquette")).slice(0, 2)).toEqual(["Zèbre", "abeille"]);
    // Filtres enregistrés rangés de même.
    for (const name of ["Zone", "Échéances", "Avant"]) await call(app, alice, "POST", "/api/task-filters", { name, criteria: {} });
    expect(((await call(app, alice, "GET", "/api/task-filters")).json() as { name: string }[]).map((f) => f.name)).toEqual(["Avant", "Échéances", "Zone"]);
  });

  it("tri par durée : une tâche à plusieurs créneaux compte la somme des créneaux, pas l'enveloppe", async () => {
    const { app, alice, aliceId } = await setup();
    const three = await call(app, alice, "POST", "/api/tasks", {
      title: "Trois créneaux", date: D(1), slots: [{ startTime: "11:00", endTime: "12:00" }, { startTime: "15:00", endTime: "16:00" }, { startTime: "18:00", endTime: "19:00" }],
    });
    expect(three.statusCode, three.body).toBe(201);
    await call(app, alice, "POST", "/api/tasks", { title: "Quatre heures", date: D(1), startTime: "08:00", endTime: "12:00" });
    await call(app, alice, "POST", "/api/tasks", { title: "Estimée 2 h", estimateMinutes: 120 });
    // 4 h > 3 h (somme ; l'enveloppe 11 h-19 h en ferait 8 h) > 2 h.
    expect((await list(app, alice, `owner=${aliceId}&vue=liste&tri=duree`)).map((t) => t.title)).toEqual(["Quatre heures", "Trois créneaux", "Estimée 2 h"]);
  });

  it("étiquette supprimée ou équipe quittée : le filtre est servi sans elles, et le renvoyer tel quel est accepté", async () => {
    const { app, admin, alice, team, aliceId } = await setup();
    const reunion = (await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Réunion" })).json() as { id: number };
    const perso = (await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Perso" })).json() as { id: number };
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "Mix", criteria: { hideLabels: [reunion.id, perso.id], teamId: team.id } })).json() as { id: number };
    await call(app, alice, "DELETE", `/api/labels/${reunion.id}`);
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${aliceId}`);
    const got = ((await call(app, alice, "GET", "/api/task-filters")).json() as { id: number; name: string; criteria: Record<string, unknown>; ignored: unknown }[]).find((x) => x.id === f.id)!;
    expect(got.criteria).toMatchObject({ hideLabels: [perso.id], teamId: null });
    expect(got.ignored).toEqual({ labels: 1, team: true });
    // Le formulaire renvoie ce qu'il a reçu (renommage) : accepté, et le filtre est remis à jour.
    const r = await call(app, alice, "PATCH", `/api/task-filters/${f.id}`, { name: "Mix 2", criteria: got.criteria, isDefault: false });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ name: "Mix 2", ignored: { labels: 0, team: false } });
    // Citer de nouveau l'étiquette supprimée reste refusé.
    expect((await call(app, alice, "PATCH", `/api/task-filters/${f.id}`, { criteria: { hideLabels: [reunion.id] } })).statusCode).toBe(400);
  });
});
