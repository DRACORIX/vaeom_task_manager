import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { exportUser } from "../src/export.js";
import { migrate, migrations } from "../src/migrations.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

// Recette de la liste (v0.22) : environnement des filtres (Mes tâches ou une équipe, jamais de mélange), « Sans
// étiquette », critères retirés pour cette fois, date de prise en charge et tri automatique par colonne, migration 27.

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type T = { id: number; title: string; status: string; cancelled: boolean };
type F = { id: number; name: string; teamId: number | null; isDefault: boolean; criteria: Record<string, unknown>; ignored: { labels: number; team: boolean } };
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const LABEL = { icon: "tag", emoji: null, fill: "#E3D7F0", outline: null, pattern: "aucun", patternColor: "#6B4C8F", text: "auto" };
const titles = async (app: Ctx["app"], s: Session, qs: string) => {
  const r = await call(app, s, "GET", `/api/tasks?${qs}`);
  expect(r.statusCode, r.body).toBe(200);
  return (r.json() as T[]).map((t) => t.title);
};

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const alice = await createUser(app, db, "alice");
  const eve = await createUser(app, db, "eve");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  const other = (await call(app, admin, "POST", "/api/admin/teams", { name: "Achats" })).json() as { id: number };
  for (const t of [team, other]) await call(app, admin, "PUT", `/api/teams/${t.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 | 8 | 16 });
  for (const i of (await call(app, alice, "GET", "/api/invitations/mine")).json() as { id: number }[]) await call(app, alice, "POST", `/api/invitations/${i.id}/accepter`);
  // Étiquettes d'équipe créées en base (leur gestion demande un droit hors sujet ici).
  const teamLabel = (teamId: number, name: string) =>
    Number(db.prepare("INSERT INTO labels(owner_id,team_id,name,color,icon,pattern,pattern_color,text_color,created_at) VALUES(NULL,?,?,'#E3D7F0','tag','aucun','#6B4C8F','auto',?)")
      .run(teamId, name, new Date().toISOString()).lastInsertRowid);
  const perso = ((await call(app, alice, "POST", "/api/labels", { ...LABEL, name: "Réunion" })).json() as { id: number }).id;
  return { ...ctx, admin, alice, eve, team, other, aliceId: idOf(db, "alice"), perso, caisse: teamLabel(team.id, "Caisse"), achat: teamLabel(other.id, "Commande") };
}

describe("environnement d'un filtre : Mes tâches ou une équipe, jamais de mélange", () => {
  it("une étiquette ou une équipe d'un autre environnement est refusée (400) ; celles de l'environnement sont acceptées", async () => {
    const { app, alice, eve, team, other, perso, caisse, achat } = await setup();
    const post = (b: Record<string, unknown>) => call(app, alice, "POST", "/api/task-filters", b);
    // Mes tâches : étiquette d'équipe refusée, étiquette perso acceptée.
    expect((await post({ name: "A", teamId: null, criteria: { hideLabels: [caisse] } })).statusCode).toBe(400);
    const p = await post({ name: "A", teamId: null, criteria: { hideLabels: [perso] } });
    expect(p.statusCode, p.body).toBe(201);
    expect(p.json()).toMatchObject({ teamId: null, criteria: { hideLabels: [perso], teamId: null } });
    // Équipe : étiquette perso ou d'une autre équipe refusée ; la sienne acceptée.
    expect((await post({ name: "B", teamId: team.id, criteria: { onlyLabels: [perso] } })).statusCode).toBe(400);
    expect((await post({ name: "B", teamId: team.id, criteria: { onlyLabels: [achat] } })).statusCode).toBe(400);
    const t = await post({ name: "B", teamId: team.id, criteria: { onlyLabels: [caisse] } });
    expect(t.statusCode, t.body).toBe(201);
    expect(t.json()).toMatchObject({ teamId: team.id });
    // Ancien critère « équipe » différent de l'environnement : refusé ; égal : accepté (et vidé).
    expect((await post({ name: "C", teamId: team.id, criteria: { teamId: other.id } })).statusCode).toBe(400);
    expect((await post({ name: "C", teamId: null, criteria: { teamId: team.id } })).statusCode).toBe(400);
    expect((await post({ name: "C", teamId: team.id, criteria: { teamId: team.id } })).json()).toMatchObject({ teamId: team.id, criteria: { teamId: null } });
    // Onglet d'avant (sans teamId) : l'ancien critère « équipe » donne l'environnement.
    expect((await post({ name: "D", criteria: { teamId: other.id, hideLabels: [achat] } })).json()).toMatchObject({ teamId: other.id, criteria: { hideLabels: [achat], teamId: null } });
    // Équipe dont on n'est pas membre : refusée, même message qu'une équipe inexistante.
    const e1 = await call(app, eve, "POST", "/api/task-filters", { name: "X", teamId: team.id, criteria: {} });
    const e2 = await call(app, eve, "POST", "/api/task-filters", { name: "X", teamId: 999_999, criteria: {} });
    expect([e1.statusCode, e2.statusCode]).toEqual([400, 400]);
    expect(e1.json().error).toBe(e2.json().error);
    // Modifier : une étiquette d'un autre environnement reste refusée ; changer d'environnement avec ses étiquettes aussi.
    const tid = (t.json() as F).id;
    expect((await call(app, alice, "PATCH", `/api/task-filters/${tid}`, { criteria: { hideLabels: [perso] } })).statusCode).toBe(400);
    expect((await call(app, alice, "PATCH", `/api/task-filters/${tid}`, { teamId: null })).statusCode).toBe(400);
    expect((await call(app, alice, "PATCH", `/api/task-filters/${tid}`, { teamId: null, criteria: { hideLabels: [perso] }, name: "B perso" })).json())
      .toMatchObject({ teamId: null, criteria: { hideLabels: [perso], onlyLabels: [] } });
  });

  it("le filtre ne s'applique que dans son environnement ; nom, plafond et « par défaut » par environnement", async () => {
    const { app, alice, aliceId, team, perso, caisse } = await setup();
    await call(app, alice, "POST", "/api/tasks", { title: "Point", labelIds: [perso] });
    await call(app, alice, "POST", "/api/tasks", { title: "Libre" });
    await call(app, alice, "POST", "/api/tasks", { title: "Compter", teamId: team.id, labelIds: [caisse] });
    await call(app, alice, "POST", "/api/tasks", { title: "Ranger", teamId: team.id });
    const mine = (await call(app, alice, "POST", "/api/task-filters", { name: "Sans", teamId: null, criteria: { hideLabels: [perso] }, isDefault: true })).json() as F;
    const theirs = (await call(app, alice, "POST", "/api/task-filters", { name: "Sans", teamId: team.id, criteria: { hideLabels: [caisse] }, isDefault: true })).json() as F;
    expect(theirs.id).toBeGreaterThan(0); // même nom permis dans un autre environnement
    const all = (await call(app, alice, "GET", "/api/task-filters")).json() as F[];
    expect(all.filter((f) => f.isDefault).map((f) => f.teamId).sort()).toEqual([null, team.id].sort()); // un par défaut par environnement
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "sans", teamId: team.id, criteria: {} })).statusCode).toBe(409);
    expect(await titles(app, alice, `owner=${aliceId}&vue=liste&filtre=${mine.id}`)).toEqual(["Libre"]);
    expect(await titles(app, alice, `team=${team.id}&vue=liste&filtre=${theirs.id}`)).toEqual(["Ranger"]);
    // Ailleurs : refusé.
    for (const qs of [`team=${team.id}&vue=liste&filtre=${mine.id}`, `owner=${aliceId}&vue=liste&filtre=${theirs.id}`, `vue=liste&filtre=${mine.id}`, `owner=${aliceId}&serie=1&filtre=${theirs.id}`]) {
      expect((await call(app, alice, "GET", `/api/tasks?${qs}`)).statusCode, qs).toBe(400);
    }
  });

  it("« Sans étiquette » : seulement les tâches sans étiquette ; incompatible avec « Garder uniquement »", async () => {
    const { app, alice, aliceId, perso } = await setup();
    await call(app, alice, "POST", "/api/tasks", { title: "Point", labelIds: [perso] });
    await call(app, alice, "POST", "/api/tasks", { title: "Libre" });
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "Nues", teamId: null, criteria: { noLabel: true } })).json() as F;
    expect(f.criteria.noLabel).toBe(true);
    expect(await titles(app, alice, `owner=${aliceId}&vue=liste&filtre=${f.id}`)).toEqual(["Libre"]);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "X", teamId: null, criteria: { noLabel: true, onlyLabels: [perso] } })).statusCode).toBe(400);
    expect((await call(app, alice, "POST", "/api/task-filters", { name: "X", teamId: null, criteria: { noLabel: "oui" } })).statusCode).toBe(400);
  });

  it("critères retirés pour cette fois (pastilles) : liste fermée, le filtre enregistré ne change pas, jamais plus que visible", async () => {
    const { app, db, alice, eve, aliceId, team, perso } = await setup();
    await call(app, alice, "POST", "/api/tasks", { title: "Point", labelIds: [perso], important: true });
    await call(app, alice, "POST", "/api/tasks", { title: "Libre" });
    await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id });
    const f = (await call(app, alice, "POST", "/api/task-filters", { name: "F", teamId: null, criteria: { hideLabels: [perso], importantOnly: true } })).json() as F;
    const base = `owner=${aliceId}&vue=liste&tri=titre&filtre=${f.id}`;
    expect(await titles(app, alice, base)).toEqual([]);
    expect(await titles(app, alice, `${base}&ignorer=e${perso}`)).toEqual(["Point"]);
    expect(await titles(app, alice, `${base}&ignorer=importantes`)).toEqual(["Libre"]);
    expect(await titles(app, alice, `${base}&ignorer=importantes,e${perso}`)).toEqual(["Libre", "Point"]);
    // Le filtre enregistré est intact.
    expect(((await call(app, alice, "GET", "/api/task-filters")).json() as F[])[0]!.criteria).toMatchObject({ hideLabels: [perso], importantOnly: true });
    // Jetons hors liste, injection, période : refusés.
    for (const v of ["tout", "e0", "e1;DROP", "periode,x", "e12345678901234567", `${"e1,".repeat(200)}`]) {
      expect((await call(app, alice, "GET", `/api/tasks?${base}&ignorer=${encodeURIComponent(v)}`)).statusCode, v).toBe(400);
    }
    expect((await call(app, alice, "GET", "/api/tasks?from=2026-01-01&to=2026-01-02&ignorer=periode")).statusCode).toBe(400);
    // Retirer tous les critères ne montre jamais une tâche invisible (eve, filtre à elle, liste d'alice) : rien.
    const ef = (await call(app, eve, "POST", "/api/task-filters", { name: "E", teamId: null, criteria: { importantOnly: true } })).json() as F;
    expect((await call(app, eve, "GET", `/api/tasks?owner=${aliceId}&vue=liste&filtre=${ef.id}&ignorer=importantes`)).statusCode).toBe(400);
    expect(await titles(app, eve, `owner=${idOf(db, "eve")}&vue=liste&filtre=${ef.id}&ignorer=importantes`)).toEqual([]);
  });
});

describe("export des données : environnement des filtres", () => {
  it("nom de l'équipe donné tant qu'on y est ; équipe quittée puis renommée : son nouveau nom n'est pas révélé", async () => {
    const { app, db, alice, aliceId, team } = await setup();
    await call(app, alice, "POST", "/api/task-filters", { name: "Perso", teamId: null, criteria: {} });
    await call(app, alice, "POST", "/api/task-filters", { name: "Compta", teamId: team.id, criteria: {} });
    const envs = () => (exportUser(db, aliceId) as unknown as { taskFilters: { name: string; team: string | null }[] }).taskFilters.map((f) => [f.name, f.team]);
    expect(envs()).toEqual([["Perso", null], ["Compta", "Compta"]]);
    db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=?").run(team.id, aliceId);
    db.prepare("UPDATE teams SET name='Projet secret' WHERE id=?").run(team.id);
    expect(envs()).toEqual([["Perso", null], ["Compta", "(équipe quittée)"]]);
  });
});

describe("date de prise en charge et tri automatique par colonne", () => {
  it("started_at : posé au passage à « en cours », gardé une fois faite, effacé au retour à « à faire »", async () => {
    const { app, db, alice } = await setup();
    const started = (id: number) => (db.prepare("SELECT started_at s FROM tasks WHERE id=?").get(id) as { s: string | null }).s;
    const direct = (await call(app, alice, "POST", "/api/tasks", { title: "Direct", status: "en_cours" })).json() as T;
    expect(started(direct.id)).not.toBeNull();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "T" })).json() as T;
    expect(started(t.id)).toBeNull();
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours" });
    const first = started(t.id);
    expect(first).not.toBeNull();
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { title: "T2" }); // autre modification : inchangé
    expect(started(t.id)).toBe(first);
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    expect(started(t.id)).toBe(first);
    // Retour arrière du passage à « fait » (ou réouverture) : la prise en charge d'origine est gardée.
    await new Promise((r) => setTimeout(r, 5));
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours" })).statusCode).toBe(200);
    expect(started(t.id)).toBe(first);
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "a_faire" });
    expect(started(t.id)).toBeNull();
    db.prepare("UPDATE tasks SET started_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(t.id);
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours" }); // nouvelle prise en charge : maintenant
    expect(started(t.id)! > "2020-01-01T00:00:00.000Z").toBe(true);
    // Le client ne peut pas la fournir (schéma strict).
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { startedAt: "2000-01-01T00:00:00.000Z" })).statusCode).toBe(400);
  });

  it("tri par défaut « automatique » : chaque colonne selon sa date, la plus récente en haut ; inversible ; prise en charge triable", async () => {
    const { app, db, alice, aliceId } = await setup();
    const mk = async (title: string, sql: string, ...v: string[]) => {
      const id = ((await call(app, alice, "POST", "/api/tasks", { title })).json() as T).id;
      db.prepare(`UPDATE tasks SET ${sql} WHERE id=?`).run(...v, id);
    };
    const old = "2026-01-01T00:00:00.000Z", mid = "2026-02-01T00:00:00.000Z", late = "2026-03-01T00:00:00.000Z";
    // À faire : ajout. En cours : prise en charge (pas l'ajout). Fait : réalisation. Annulée : annulation.
    await mk("af-ancienne", "created_at=?", old);
    await mk("af-recente", "created_at=?", late);
    await mk("ec-prise-tot", "status='en_cours', created_at=?, started_at=?", late, old);
    await mk("ec-prise-tard", "status='en_cours', created_at=?, started_at=?", old, late);
    await mk("f-faite-tot", "status='fait', created_at=?, done_at=?", late, old);
    await mk("f-faite-tard", "status='fait', created_at=?, done_at=?", old, mid);
    await mk("an-tot", "cancelled_at=?, created_at=?", old, late);
    await mk("an-tard", "cancelled_at=?, created_at=?", mid, old);
    const col = (rows: T[], c: (t: T) => boolean) => rows.filter(c).map((t) => t.title);
    const rows = async (qs: string) => {
      const r = await call(app, alice, "GET", `/api/tasks?owner=${aliceId}&vue=liste${qs}`);
      expect(r.statusCode, r.body).toBe(200);
      return r.json() as T[];
    };
    for (const qs of ["", "&tri=auto"]) {
      const r = await rows(qs);
      expect(col(r, (t) => !t.cancelled && t.status === "a_faire")).toEqual(["af-recente", "af-ancienne"]);
      expect(col(r, (t) => !t.cancelled && t.status === "en_cours")).toEqual(["ec-prise-tard", "ec-prise-tot"]);
      expect(col(r, (t) => !t.cancelled && t.status === "fait")).toEqual(["f-faite-tard", "f-faite-tot"]);
      expect(col(r, (t) => t.cancelled)).toEqual(["an-tard", "an-tot"]);
    }
    const asc = await rows("&tri=auto&sens=asc");
    expect(col(asc, (t) => !t.cancelled && t.status === "en_cours")).toEqual(["ec-prise-tot", "ec-prise-tard"]);
    const prise = await rows("&tri=prise_en_charge");
    expect(prise.slice(0, 2).map((t) => t.title)).toEqual(["ec-prise-tard", "ec-prise-tot"]); // sans prise en charge : après
    // Le tri mémorisé par défaut est « automatique ».
    expect((await call(app, alice, "GET", "/api/auth/preferences")).json().taskSort).toEqual({ by: "auto", dir: "desc" });
  });
});

describe("migration 27 sur une base existante", () => {
  it("prise en charge reprise, environnement déduit de l'équipe, étiquettes d'un autre environnement retirées", () => {
    const dir = mkdtempSync(join(tmpdir(), "m27-"));
    const db = openDb(join(dir, "vaeom.db"));
    migrate(db, { dataDir: null, appVersion: "0.22.0", list: migrations.filter((m) => m.id <= 26) });
    const T0 = "2026-01-01T00:00:00.000Z";
    const T1 = "2026-02-01T00:00:00.000Z";
    db.prepare("INSERT INTO users(id,username,password_hash,role,created_at) VALUES(1,'alice','x','user',?),(2,'bob','x','user',?)").run(T0, T0);
    db.prepare("INSERT INTO teams(id,name,created_at) VALUES(10,'Compta',?),(11,'Achats',?)").run(T0, T0);
    const lab = db.prepare("INSERT INTO labels(id,owner_id,team_id,name,color,icon,pattern,pattern_color,text_color,created_at) VALUES(?,?,?,?,'#E3D7F0','tag','aucun','#6B4C8F','auto',?)");
    lab.run(100, 1, null, "Perso", T0);
    lab.run(101, null, 10, "Caisse", T0);
    lab.run(102, null, 11, "Commande", T0);
    lab.run(103, 2, null, "Bob", T0);
    const task = db.prepare("INSERT INTO tasks(id,owner_id,title,status,created_at,updated_at) VALUES(?,1,?,?,?,?)");
    task.run(1, "En cours", "en_cours", T0, T1);
    task.run(2, "À faire", "a_faire", T0, T1);
    task.run(3, "Faite", "fait", T0, T1);
    const f = db.prepare("INSERT INTO task_filters(id,user_id,name,criteria,is_default,created_at,updated_at) VALUES(?,?,?,?,?,?,?)");
    f.run(1, 1, "Mélange perso", JSON.stringify({ hideLabels: [100, 101, 102, 103, 999], onlyLabels: [], teamId: null }), 1, T0, T0);
    f.run(2, 1, "Compta", JSON.stringify({ hideLabels: [101, 100], onlyLabels: [102], teamId: 10, period: "semaine" }), 0, T0, T0);
    f.run(3, 1, "Équipe disparue", JSON.stringify({ onlyLabels: [100], teamId: 77 }), 0, T0, T0);
    f.run(4, 1, "Abîmé", "[1,2]", 0, T0, T0);
    const r = migrate(db, { dataDir: null, appVersion: "0.22.1" });
    expect(r.applied).toEqual([27]);
    const started = db.prepare("SELECT id, started_at s FROM tasks ORDER BY id").all() as { id: number; s: string | null }[];
    expect(started).toEqual([{ id: 1, s: T1 }, { id: 2, s: null }, { id: 3, s: null }]);
    const rows = db.prepare("SELECT id, team_id, criteria FROM task_filters ORDER BY id").all() as { id: number; team_id: number | null; criteria: string }[];
    const c = (id: number) => JSON.parse(rows.find((x) => x.id === id)!.criteria) as Record<string, unknown>;
    expect(rows.map((x) => x.team_id)).toEqual([null, 10, null, null]);
    expect(c(1)).toEqual({ hideLabels: [100], onlyLabels: [], teamId: null });
    expect(c(2)).toEqual({ hideLabels: [101], onlyLabels: [], teamId: null, period: "semaine" });
    expect(c(3)).toEqual({ onlyLabels: [100], teamId: null }); // équipe inexistante : Mes tâches, l'étiquette perso reste
    expect(rows.find((x) => x.id === 4)!.criteria).toBe("[1,2]"); // donnée abîmée : intacte (relue comme filtre vide)
    // Un filtre par défaut par environnement : un second dans « Mes tâches » est refusé, un dans l'équipe accepté.
    expect(() => db.prepare("UPDATE task_filters SET is_default=1 WHERE id=3").run()).toThrow();
    db.prepare("UPDATE task_filters SET is_default=1 WHERE id=2").run();
    // Supprimer l'équipe supprime ses filtres.
    db.prepare("DELETE FROM teams WHERE id=10").run();
    expect((db.prepare("SELECT id FROM task_filters ORDER BY id").all() as { id: number }[]).map((x) => x.id)).toEqual([1, 3, 4]);
    db.close();
  });
});
