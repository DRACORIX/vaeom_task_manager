import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
type A = { assigneeId: number; state: string | null; proposal: { date: string } | null; myTurn: boolean; actions: string[] };
const entry = (t: { assignees: A[] }, id: number) => t.assignees.find((a) => a.assigneeId === id)!;
const kinds = async (app: Ctx["app"], s: Session) =>
  ((await call(app, s, "GET", "/api/notifications")).json().items as { kind: string; read: boolean }[]).filter((n) => !n.read).map((n) => n.kind);

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const names = ["julien.resp", "julie.m", "paul.m", "lea.m", "hors.equipe"];
  const sessions: Session[] = [];
  for (const u of names) sessions.push(await createUser(app, db, u)); // dans l'ordre : identifiants croissants
  const [julien, julie, paul, lea, dehors] = sessions;
  const [jn, je, pl, le, hx] = names.map((u) => idOf(db, u));
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jn}`, { role: "responsable", perms: 63 });
  for (const id of [je, pl, le]) await call(app, admin, "PUT", `/api/teams/${team.id}/members/${id}`, { role: "membre", perms: 3 }); // voir + ajouter
  return { ...ctx, admin, julien: julien!, julie: julie!, paul: paul!, lea: lea!, dehors: dehors!, jn, je: je!, pl: pl!, le: le!, hx: hx!, team };
}

describe("attribution à plusieurs personnes", () => {
  it("chacun répond pour soi ; l'auteur voit tous les états ; une personne attribuée ne voit ni ne change la réponse d'une autre", async () => {
    const { app, julien, julie, paul, lea, dehors, jn, je, pl, team } = await setup();
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Inventaire", teamId: team.id, assigneeIds: [je, pl], date: "2026-12-07", startTime: "09:00", endTime: "10:00" })).json();
    expect(t.assignees.map((a: A) => a.assigneeId)).toEqual([je, pl]);
    expect(t.assignees.every((a: A) => a.state === "proposee" && !a.myTurn)).toBe(true);
    expect(t.mine).toBe(false);
    // Chacun est prévenu et a la tâche « à décider ».
    expect(await kinds(app, julie)).toEqual(["attribution"]);
    expect(await kinds(app, paul)).toEqual(["attribution"]);
    for (const s of [julie, paul]) expect((await call(app, s, "GET", "/api/tasks/a-decider")).json().map((x: { id: number }) => x.id)).toEqual([t.id]);

    // Julie accepte (sa propre attribution, sans la préciser) ; Paul propose une autre date.
    expect(entry((await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).json(), je).state).toBe("acceptee");
    const p = (await call(app, paul, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-09", startTime: "14:00" })).json();
    expect(entry(p, pl)).toMatchObject({ state: "proposee", proposal: { date: "2026-12-09" } });

    // Julie ne voit pas la réponse de Paul (nom seulement) et ne peut pas agir sur son attribution.
    const seenByJulie = (await call(app, julie, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id);
    expect(entry(seenByJulie, pl)).toMatchObject({ state: null, proposal: null, actions: [], myTurn: false });
    expect(entry(seenByJulie, je).state).toBe("acceptee");
    expect(seenByJulie.mine).toBe(true);
    for (const action of ["accepter", "attente", "refuser"]) {
      expect((await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action, assigneeId: pl })).statusCode).toBe(403);
    }
    expect((await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", assigneeId: pl, date: "2026-12-10" })).statusCode).toBe(403);
    // Léa (membre, non attribuée) : rien à faire ; hors équipe : la tâche n'existe pas.
    expect((await call(app, lea, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: pl })).statusCode).toBe(403);
    expect((await call(app, dehors, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: pl })).statusCode).toBe(404);
    // Attribution inexistante sur la tâche : 404 ; l'auteur doit préciser laquelle quand il y en a plusieurs.
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: jn })).statusCode).toBe(404);
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).statusCode).toBe(400);
    // Champ inconnu (mass assignment) refusé.
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: pl, state: "acceptee" })).statusCode).toBe(400);

    // L'auteur voit les deux états ; il accepte la date de Paul : elle s'applique, Julie doit revoir la nouvelle date.
    const seen = (await call(app, julien, "GET", "/api/tasks/a-decider")).json();
    expect(seen.map((x: { id: number }) => x.id)).toEqual([t.id]);
    expect(entry(seen[0], je).state).toBe("acceptee");
    expect(entry(seen[0], pl)).toMatchObject({ myTurn: true, actions: ["accepter", "proposer"] });
    const ok = (await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: pl })).json();
    expect(ok).toMatchObject({ date: "2026-12-09", startTime: "14:00", endTime: "15:00" });
    expect(entry(ok, pl)).toMatchObject({ state: "acceptee", proposal: null });
    expect(entry(ok, je).state).toBe("proposee");
    expect(await kinds(app, julie)).toContain("replanifiee");
    expect(await kinds(app, paul)).toContain("date_acceptee");

    // Paul rend la tâche : seule son attribution disparaît.
    const r = (await call(app, paul, "POST", `/api/tasks/${t.id}/attribution`, { action: "refuser" })).json();
    expect(r.assignees.map((a: A) => a.assigneeId)).toEqual([je]);
    expect((await call(app, paul, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id).mine).toBe(false);
  });

  it("bornes et validation : 20 personnes au plus, sans doublon, membres actifs de l'équipe, tâche d'équipe seulement", async () => {
    const { app, db, julien, je, pl, hx, team } = await setup();
    const tooMany = Array.from({ length: 21 }, (_, i) => i + 1);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: tooMany })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: [je, je] })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: [je, hx] })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: [je], assigneeId: je })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", assigneeIds: [je] })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeIds: ["1"] })).statusCode).toBe(400);
    expect((db.prepare("SELECT count(*) n FROM tasks").get() as { n: number }).n).toBe(0); // rien de créé à moitié
    // Ancienne forme encore acceptée : une seule personne.
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Ancienne forme", teamId: team.id, assigneeId: pl })).json();
    expect(t.assignees.map((a: A) => a.assigneeId)).toEqual([pl]);
    expect(t.assignment.assigneeId).toBe(pl);
  });

  it("changer la liste : les personnes gardées conservent leur réponse ; retirée = attribution et notifications non lues effacées ; « modifier » exigé", async () => {
    const { app, julien, julie, paul, lea, je, pl, le, team } = await setup();
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Classement", teamId: team.id, assigneeIds: [je, pl] })).json();
    await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "attente" });
    // Julie (sans « modifier ») ne change pas la liste.
    expect((await call(app, julie, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [je] })).statusCode).toBe(403);
    const u = (await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [je, le] })).json();
    expect(u.assignees.map((a: A) => a.assigneeId)).toEqual([je, le]);
    expect(entry(u, je).state).toBe("en_attente"); // gardée telle quelle
    expect(await kinds(app, paul)).toEqual([]); // sa notification d'attribution est retirée
    expect(await kinds(app, lea)).toEqual(["attribution"]);
    // Renvoyer la même liste ne change rien ; liste vide = plus d'attribution.
    expect(entry((await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [le, je] })).json(), je).state).toBe("en_attente");
    expect((await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [] })).json()).toMatchObject({ assignees: [], assignment: null, mine: true });
  });

  it("chaque personne attribuée fait avancer la tâche ; replanifier repropose à tous sauf à qui replanifie ; bilan de chacun", async () => {
    const { app, julien, julie, paul, je, pl, team } = await setup();
    const today = (await call(app, julie, "GET", "/api/calendar/context")).json().today as string;
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Paie", teamId: team.id, assigneeIds: [je, pl], date: today })).json();
    for (const s of [julie, paul]) await call(app, s, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" });
    for (const s of [julie, paul]) expect((await call(app, s, "GET", "/api/tasks/semaine")).json().todo).toBe(1);
    expect((await call(app, julien, "GET", "/api/tasks/semaine")).json().todo).toBe(0); // attribuée : plus dans la charge de l'auteur
    const moved = (await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { date: "2027-01-04" })).json();
    expect(moved.assignees.map((a: A) => a.state)).toEqual(["proposee", "proposee"]);
    await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" });
    const done = (await call(app, paul, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json();
    expect(done.status).toBe("fait");
    expect(entry(done, pl).state).toBe("acceptee"); // faire la tâche vaut accord
    expect((await call(app, paul, "PATCH", `/api/tasks/${t.id}`, { status: "a_faire", title: "Autre" })).statusCode).toBe(403);
  });

  it("cohérence : retrait de l'équipe et compte supprimé ne retirent que l'attribution concernée ; tâche devenue personnelle = plus aucune", async () => {
    const { app, db, admin, julien, julie, jn, je, pl, le, team } = await setup();
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Audit", teamId: team.id, assigneeIds: [je, pl, le] })).json();
    await call(app, julien, "DELETE", `/api/teams/${team.id}/members/${pl}`);
    await call(app, admin, "DELETE", `/api/admin/users/${le}`, { confirm: "lea.m" });
    const left = (await call(app, julie, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id);
    expect(left.assignees.map((a: A) => a.assigneeId)).toEqual([je]);
    // Julie attribue elle-même une tâche à Julien, puis quitte l'équipe : Julien reste attribué, l'auteur devient l'autre partie.
    const t2 = (await call(app, julie, "POST", "/api/tasks", { title: "Relire", teamId: team.id, assigneeIds: [jn] })).json();
    await call(app, admin, "POST", `/api/admin/users/${je}/desactiver`);
    expect(db.prepare("SELECT user_id, assigned_by FROM task_assignees WHERE task_id=?").all(t2.id)).toEqual([{ user_id: jn, assigned_by: null }]);
    expect(db.prepare("SELECT count(*) n FROM task_assignees WHERE task_id=?").get(t.id)).toEqual({ n: 0 });
    // Tâche ramenée dans un calendrier personnel par son auteur : plus d'attribution.
    const t3 = (await call(app, julien, "POST", "/api/tasks", { title: "Perso", teamId: team.id, assigneeIds: [jn] })).json();
    expect((await call(app, julien, "PATCH", `/api/tasks/${t3.id}`, { teamId: null })).json().assignees).toEqual([]);
  });

  it("export RGPD : la personne attribuée retrouve sa réponse, sans l'identité des autres", async () => {
    const { app, julien, julie, je, pl, team } = await setup();
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Bilan", teamId: team.id, assigneeIds: [je, pl] })).json();
    await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-10" });
    const e = (await call(app, julie, "GET", "/api/auth/export")).json();
    expect(e.assignments).toEqual([expect.objectContaining({ task: "Bilan", team: "Compta", state: "proposee", proposedDate: "2026-12-10" })]);
    expect(JSON.stringify(e.assignments)).not.toContain("paul");
  });
});

describe("migration 18", () => {
  it("reprend l'attribution unique des tâches dans task_assignees et vide les anciennes colonnes", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    // Base telle que publiée avant la migration 18.
    for (const m of migrations.filter((x) => x.id < 18)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "x", "0.15.2");
    }
    const ts = "2026-11-20T10:00:00.000Z";
    for (const u of ["a", "b", "c"]) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(u, "h", "user", ts);
    db.prepare("INSERT INTO teams(name,created_at) VALUES('T',?)").run(ts);
    db.prepare(`INSERT INTO tasks(owner_id,team_id,title,status,created_at,updated_at,assignee_id,assigned_by,assign_state,assigned_at,prop_date,prop_by)
      VALUES(1,1,'Attribuée','a_faire',?,?,2,1,'proposee',?,'2026-12-01',2)`).run(ts, ts, ts);
    db.prepare("INSERT INTO tasks(owner_id,team_id,title,status,created_at,updated_at) VALUES(1,1,'Libre','a_faire',?,?)").run(ts, ts);
    expect(migrate(db, { dataDir: null, appVersion: "0.16.0" }).applied).toContain(18);
    expect(db.prepare("SELECT task_id, user_id, assigned_by, state, prop_date, prop_by, assigned_at FROM task_assignees").all()).toEqual([
      { task_id: 1, user_id: 2, assigned_by: 1, state: "proposee", prop_date: "2026-12-01", prop_by: 2, assigned_at: ts },
    ]);
    expect(db.prepare("SELECT count(*) n FROM tasks WHERE assignee_id IS NOT NULL OR assign_state IS NOT NULL OR prop_date IS NOT NULL").get()).toEqual({ n: 0 });
    // Le moment du dernier changement d'état est posé par la base.
    db.prepare("UPDATE task_assignees SET state='acceptee'").run();
    expect((db.prepare("SELECT state_at FROM task_assignees").get() as { state_at: string }).state_at > ts).toBe(true);
  });
});
