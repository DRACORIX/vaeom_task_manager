import { PERM } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { MAX_SERIES_PERSONAL, MAX_SERIES_TEAM, SERIES_RATE, sweepSeries } from "../src/recurrence.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/** Correctifs de la revue de sécurité de la v0.18.0 (séries, droits fins). Les correctifs du certificat : certs.test.ts. */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const TODAY = Temporal.Now.plainDateISO("Europe/Paris");
const D = (n: number) => TODAY.add({ days: n }).toString();
const later = (days: number) => new Date(Date.now() + days * 86_400_000);
const daily = { freq: "jour", interval: 1, end: { type: "jamais" } };
const once = { freq: "jour", interval: 1, end: { type: "nombre", count: 1 } };
const occ = (db: Ctx["db"], seriesId: number) =>
  db.prepare("SELECT id, series_date FROM tasks WHERE series_id=? ORDER BY series_date").all(seriesId) as { id: number; series_date: string }[];
const ended = (db: Ctx["db"], id: number) => !!(db.prepare("SELECT ended_at FROM task_series WHERE id=?").get(id) as { ended_at: string | null }).ended_at;
const V = PERM.voir;
const A = PERM.ajouter;
const M = PERM.modifier;
const S = PERM.supprimer;

/** Équipe Compta : alice (voir, ajouter, modifier, supprimer), bob (voir, ajouter, modifier), carl (voir, ajouter, modifier, supprimer). */
async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const bob = await createUser(app, db, "bob");
  const carl = await createUser(app, db, "carl");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  const perms = async (u: string, p: number) => call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, u)}`, { role: "membre", perms: p });
  await perms("alice", V | A | M | S);
  await perms("bob", V | A | M);
  await perms("carl", V | A | M | S);
  return { ...ctx, admin, alice, bob, carl, team, perms };
}

describe("revue v0.18.0 : routes des séries branchées sur les droits fins", () => {
  it("non-auteur avec voir + ajouter + modifier : « et les suivantes » (même une seule date), supprimer et arrêter refusés", async () => {
    const { app, db, alice, bob, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    expect((await call(app, bob, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: false, canDelete: false });
    const sv = await call(app, bob, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[1]!.id, task: { title: "x", teamId: team.id, date: D(1), recurrence: once } });
    expect(sv.statusCode).toBe(403);
    expect((await call(app, bob, "DELETE", `/api/series/${t.seriesId}/occurrences/${list[1]!.id}`)).statusCode).toBe(403);
    expect((await call(app, bob, "POST", `/api/series/${t.seriesId}/arreter`)).statusCode).toBe(403);
    expect(occ(db, t.seriesId)).toHaveLength(list.length);
    expect(ended(db, t.seriesId)).toBe(false);
  });

  it("auteur réduit à « voir » : « et les suivantes », supprimer et arrêter refusés (il lui faut « Ajouter »)", async () => {
    const { app, db, alice, team, perms } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    await perms("alice", V);
    // La perte de « Ajouter » arrête la série (correctif 3) ; rouverte ici pour ne tester que les droits.
    db.prepare("UPDATE task_series SET ended_at=NULL WHERE id=?").run(t.seriesId);
    expect((await call(app, alice, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: false, canDelete: false });
    expect((await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[1]!.id, task: { title: "x", teamId: team.id, date: D(1), recurrence: once } })).statusCode).toBe(403);
    expect((await call(app, alice, "DELETE", `/api/series/${t.seriesId}/occurrences/${list[1]!.id}`)).statusCode).toBe(403);
    expect((await call(app, alice, "POST", `/api/series/${t.seriesId}/arreter`)).statusCode).toBe(403);
    expect(occ(db, t.seriesId)).toHaveLength(list.length);
  });

  it("avec les bons droits : auteur avec « Ajouter » seulement, non-auteur avec modifier + ajouter + supprimer", async () => {
    const { app, db, alice, carl, team, perms } = await setup();
    await perms("alice", V | A);
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    expect((await call(app, alice, "GET", `/api/series/${t.seriesId}`)).json()).toMatchObject({ canEdit: true, canDelete: true });
    const list = occ(db, t.seriesId);
    const r = await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task: { title: "y", teamId: team.id, date: D(2), recurrence: daily } });
    expect(r.statusCode).toBe(200);
    const next = r.json().seriesId as number;
    const n = occ(db, next);
    const c = await call(app, carl, "PUT", `/api/series/${next}/suivantes`, { from: n[3]!.id, task: { title: "z", teamId: team.id, date: D(5), recurrence: once } });
    expect(c.statusCode).toBe(200);
    const third = c.json().seriesId as number;
    expect((await call(app, carl, "DELETE", `/api/series/${third}/occurrences/${occ(db, third)[0]!.id}`)).statusCode).toBe(204);
    expect((await call(app, alice, "POST", `/api/series/${t.seriesId}/arreter`)).statusCode).toBe(409); // déjà arrêtée (coupée)
    const u = (await call(app, alice, "POST", "/api/tasks", { title: "Autre", teamId: team.id, date: D(0), recurrence: daily })).json();
    expect((await call(app, alice, "POST", `/api/series/${u.seriesId}/arreter`)).statusCode).toBe(204);
  });
});

describe("revue v0.18.0 : sortir une tâche de son équipe demande le droit de la supprimer", () => {
  it("auteur sans « Ajouter » : sortie vers le calendrier personnel ou une autre équipe refusée, donc suppression impossible", async () => {
    const { app, db, admin, alice, team, perms } = await setup();
    const other = (await call(app, admin, "POST", "/api/admin/teams", { name: "Autre" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${other.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: V | A });
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "À garder", teamId: team.id })).json();
    await perms("alice", V | M);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { teamId: null })).statusCode).toBe(403);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { teamId: other.id })).statusCode).toBe(403);
    expect((await call(app, alice, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect(db.prepare("SELECT team_id FROM tasks WHERE id=?").get(t.id)).toEqual({ team_id: team.id });
    // Avec « Ajouter » (ou « Supprimer ») : permis, comme la suppression.
    await perms("alice", V | A);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { teamId: null })).statusCode).toBe(200);
  });
});

describe("revue v0.18.0 : série d'équipe orpheline", () => {
  it("retrait du membre : ses séries de l'équipe s'arrêtent tout de suite (audit sans contenu) ; le balayage ne crée plus rien", async () => {
    const { app, db, admin, alice, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Secret", teamId: team.id, date: D(0), recurrence: daily })).json();
    const perso = (await call(app, alice, "POST", "/api/tasks", { title: "Perso", date: D(0), recurrence: daily })).json();
    const before = occ(db, t.seriesId).length;
    expect((await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${idOf(db, "alice")}`)).statusCode).toBe(200);
    expect(ended(db, t.seriesId)).toBe(true);
    expect(ended(db, perso.seriesId)).toBe(false); // série personnelle : non concernée
    expect(sweepSeries(db, later(30))).toBeGreaterThan(0); // la personnelle avance
    expect(occ(db, t.seriesId)).toHaveLength(before);
    const au = db.prepare("SELECT detail FROM audit WHERE action='tache.serie_arretee'").all() as { detail: string }[];
    expect(au).toEqual([{ detail: `série #${t.seriesId} : auteur retiré de l'équipe` }]);
  });

  it("balayage : une série dont l'auteur a perdu « Ajouter » ou est désactivé est arrêtée au lieu d'être prolongée", async () => {
    const { app, db, alice, bob, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const before = occ(db, t.seriesId).length;
    // Droit retiré sans passer par la route (base modifiée, ancienne version) : le balayage s'en aperçoit.
    db.prepare("UPDATE team_members SET perms=? WHERE team_id=? AND user_id=?").run(V | M, team.id, idOf(db, "alice"));
    expect(sweepSeries(db, later(30))).toBe(0);
    expect(ended(db, t.seriesId)).toBe(true);
    expect(occ(db, t.seriesId)).toHaveLength(before);
    // Série personnelle d'un compte désactivé hors route : arrêtée aussi.
    const p = (await call(app, bob, "POST", "/api/tasks", { title: "Perso", date: D(0), recurrence: daily })).json();
    db.prepare("UPDATE users SET disabled_at=? WHERE username='bob'").run(new Date().toISOString());
    expect(sweepSeries(db, later(30))).toBe(0);
    expect(ended(db, p.seriesId)).toBe(true);
  });

  it("perte de « Ajouter » et désactivation du compte par les routes : séries arrêtées dans la même transaction", async () => {
    const { app, db, admin, alice, bob, team, perms } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    await perms("alice", V | M | S);
    expect(ended(db, t.seriesId)).toBe(true);
    const a = (await call(app, bob, "POST", "/api/tasks", { title: "Perso", date: D(0), recurrence: daily })).json();
    const b = (await call(app, bob, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    expect((await call(app, admin, "POST", `/api/admin/users/${idOf(db, "bob")}/desactiver`)).statusCode).toBe(200);
    expect([ended(db, a.seriesId), ended(db, b.seriesId)]).toEqual([true, true]);
    expect(sweepSeries(db, later(30))).toBe(0);
  });
});

describe("revue v0.18.0 : écritures en rafale par la récurrence", () => {
  it("plafond de séries actives : 50 personnelles par personne, 200 par équipe (409) ; une série arrêtée ne compte plus", async () => {
    const { app, db, alice, team } = await setup();
    const uid = idOf(db, "alice");
    const ins = db.prepare(`INSERT INTO task_series(owner_id,team_id,rule,template,start_date,until_date,generated_until,created_at,updated_at)
      VALUES(?,?,'{}','{}',?,?,?,?,?)`);
    const ts = new Date().toISOString();
    for (let i = 0; i < MAX_SERIES_PERSONAL; i++) ins.run(uid, null, D(0), D(0), D(0), ts, ts);
    const r = await call(app, alice, "POST", "/api/tasks", { title: "Une de trop", date: D(0), recurrence: once });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toContain(`${MAX_SERIES_PERSONAL} tâches récurrentes personnelles`);
    expect((await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: once })).statusCode).toBe(201);
    db.prepare("UPDATE task_series SET ended_at=? WHERE id=(SELECT min(id) FROM task_series WHERE owner_id=? AND team_id IS NULL)").run(ts, uid);
    expect((await call(app, alice, "POST", "/api/tasks", { title: "Maintenant oui", date: D(0), recurrence: once })).statusCode).toBe(201);
    const bid = idOf(db, "bob");
    for (let i = 0; i < MAX_SERIES_TEAM; i++) ins.run(bid, team.id, D(0), D(0), D(0), ts, ts);
    const e = await call(app, alice, "POST", "/api/tasks", { title: "Équipe pleine", teamId: team.id, date: D(0), recurrence: once });
    expect(e.statusCode).toBe(409);
    expect(e.json().error).toContain(`${MAX_SERIES_TEAM} tâches récurrentes actives`);
    // Une tâche ordinaire n'est pas concernée.
    expect((await call(app, alice, "POST", "/api/tasks", { title: "Simple", teamId: team.id })).statusCode).toBe(201);
  });

  it("limite de débit propre : 20 créations ou « et les suivantes » par 10 minutes et par personne (429), les autres non bloquées", async () => {
    const { app, db, alice, bob } = await setup();
    let last = 0;
    for (let i = 0; i < SERIES_RATE.max - 1; i++) {
      const r = await call(app, alice, "POST", "/api/tasks", { title: `S${i}`, date: D(0), recurrence: once });
      expect(r.statusCode).toBe(201);
      last = r.json().seriesId;
    }
    const t = occ(db, last)[0]!;
    // « et les suivantes » partage le même compteur : la 20e écriture passe, la 21e est refusée.
    expect((await call(app, alice, "PUT", `/api/series/${last}/suivantes`, { from: t.id, task: { title: "x", date: D(0), recurrence: once } })).statusCode).toBe(200);
    const r = await call(app, alice, "POST", "/api/tasks", { title: "Trop", date: D(0), recurrence: once });
    expect(r.statusCode).toBe(429);
    expect((await call(app, alice, "POST", "/api/tasks", { title: "Simple" })).statusCode).toBe(201);
    expect((await call(app, bob, "POST", "/api/tasks", { title: "Bob", date: D(0), recurrence: once })).statusCode).toBe(201);
  });
});

describe("revue v0.18.0 : occurrence déplacée hors du calendrier de sa série", () => {
  it("changée de calendrier : elle sort de la série (date retenue) ; les routes de la série ne la touchent plus", async () => {
    const { app, db, alice, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    expect((await call(app, alice, "PATCH", `/api/tasks/${list[3]!.id}`, { teamId: null })).statusCode).toBe(200);
    expect(db.prepare("SELECT series_id, series_date, team_id FROM tasks WHERE id=?").get(list[3]!.id)).toEqual({ series_id: null, series_date: null, team_id: null });
    expect((await call(app, alice, "GET", `/api/tasks?from=${D(3)}&to=${D(3)}`)).json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: list[3]!.id, seriesId: null })]));
    // Défense en profondeur : une occurrence restée liée mais dans un autre calendrier (donnée ancienne) n'est ni supprimée ni reprise.
    db.prepare("UPDATE tasks SET team_id=NULL WHERE id=?").run(list[5]!.id);
    expect((await call(app, alice, "DELETE", `/api/series/${t.seriesId}/occurrences/${list[5]!.id}`)).statusCode).toBe(404);
    expect((await call(app, alice, "DELETE", `/api/series/${t.seriesId}/occurrences/${list[1]!.id}`)).statusCode).toBe(204);
    expect(db.prepare("SELECT count(*) n FROM tasks WHERE id IN (?,?)").get(list[3]!.id, list[5]!.id)).toEqual({ n: 2 });
  });

  it("« et les suivantes » : une occurrence d'un autre calendrier n'est ni supprimée ni rattachée à la nouvelle série", async () => {
    const { app, db, alice, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, date: D(0), recurrence: daily })).json();
    const list = occ(db, t.seriesId);
    db.prepare("UPDATE tasks SET team_id=NULL WHERE id=?").run(list[6]!.id);
    const r = await call(app, alice, "PUT", `/api/series/${t.seriesId}/suivantes`, { from: list[2]!.id, task: { title: "N", teamId: team.id, date: D(2), recurrence: daily } });
    expect(r.statusCode).toBe(200);
    expect(db.prepare("SELECT series_id, title FROM tasks WHERE id=?").get(list[6]!.id)).toEqual({ series_id: t.seriesId, title: "Équipe" });
    expect(occ(db, r.json().seriesId).every((o) => o.id !== list[6]!.id)).toBe(true);
  });
});
