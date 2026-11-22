import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const julien = await createUser(app, db, "julien.resp");
  const julie = await createUser(app, db, "julie.m");
  const dehors = await createUser(app, db, "hors.equipe");
  const [jn, je, hx] = ["julien.resp", "julie.m", "hors.equipe"].map((u) => idOf(db, u));
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jn}`, { role: "responsable", perms: 63 });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${je}`, { role: "membre", perms: 3 }); // voir + ajouter
  return { ...ctx, julien, julie, dehors, jn, je, hx, team };
}

describe("tâches d'équipe attribuées", () => {
  it("le responsable propose à Julie ; elle met en attente, propose une autre date ; il accepte : la date est appliquée", async () => {
    const { app, julien, julie, dehors, je, hx, team } = await setup();
    // Seulement à un membre de l'équipe, et seulement pour une tâche d'équipe.
    expect((await call(app, julien, "POST", "/api/tasks", { title: "Perso", assigneeId: je })).statusCode).toBe(400);
    expect((await call(app, julien, "POST", "/api/tasks", { title: "X", teamId: team.id, assigneeId: hx })).statusCode).toBe(400);
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Bilan TVA", teamId: team.id, assigneeId: je, date: "2026-12-07", startTime: "09:00", endTime: "10:30" })).json();
    expect(t.assignment).toMatchObject({ assigneeId: je, state: "proposee", myTurn: false });
    expect(t.mine).toBe(false);

    // Julie : à elle de répondre.
    const todo = (await call(app, julie, "GET", "/api/tasks/a-decider")).json();
    expect(todo.map((x: { id: number }) => x.id)).toEqual([t.id]);
    expect(todo[0].assignment.actions).toEqual(["accepter", "attente", "proposer", "refuser"]);
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).statusCode).toBe(403); // pas à lui
    expect((await call(app, dehors, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).statusCode).toBe(404);

    expect((await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "attente" })).json().assignment.state).toBe("en_attente");
    const p = (await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-08", startTime: "14:00", endTime: "15:30" })).json();
    expect(p.assignment).toMatchObject({ state: "proposee", proposal: { date: "2026-12-08", startTime: "14:00", byId: je }, myTurn: false });
    expect(p.date).toBe("2026-12-07"); // rien n'est appliqué sans accord
    expect((await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).statusCode).toBe(403); // pas sa propre proposition

    // Julien : la contre-proposition l'attend ; il accepte, la date devient celle de la tâche.
    expect((await call(app, julien, "GET", "/api/tasks/a-decider")).json().map((x: { id: number }) => x.id)).toEqual([t.id]);
    const ok = (await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).json();
    expect(ok).toMatchObject({ date: "2026-12-08", startTime: "14:00", endTime: "15:30", assignment: { state: "acceptee", proposal: null } });
    expect((await call(app, julie, "GET", "/api/tasks/a-decider")).json()).toEqual([]);

    // Julie fait avancer sa tâche sans le droit « modifier » ; rien d'autre.
    expect((await call(app, julie, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json().status).toBe("fait");
    expect((await call(app, julie, "PATCH", `/api/tasks/${t.id}`, { title: "Autre" })).statusCode).toBe(403);
    expect((await call(app, julie, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id).mine).toBe(true);
  });

  it("un membre attribue au responsable ; replanifier une tâche attribuée la repropose ; refuser la rend sans attribution", async () => {
    const { app, julien, julie, jn, je, team } = await setup();
    const t = (await call(app, julie, "POST", "/api/tasks", { title: "Relire contrat", teamId: team.id, assigneeId: jn })).json();
    expect(t.assignment.state).toBe("proposee");
    await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" });
    // Le responsable (droit « replanifier ») change la date d'une tâche qu'il a attribuée à Julie : elle doit la revoir.
    const t2 = (await call(app, julien, "POST", "/api/tasks", { title: "Classement", teamId: team.id, assigneeId: je, date: "2026-12-01" })).json();
    await call(app, julie, "POST", `/api/tasks/${t2.id}/attribution`, { action: "accepter" });
    expect((await call(app, julien, "PATCH", `/api/tasks/${t2.id}`, { date: "2026-12-02" })).json().assignment.state).toBe("proposee");
    // Refuser : plus d'attribution.
    const r = (await call(app, julie, "POST", `/api/tasks/${t2.id}/attribution`, { action: "refuser" })).json();
    expect(r.assignment).toBeNull();
    // À soi-même : acceptée d'office, pas de négociation.
    const self = (await call(app, julie, "POST", "/api/tasks", { title: "Moi", teamId: team.id, assigneeId: je })).json();
    expect(self.assignment).toMatchObject({ state: "acceptee", actions: [] });
    // Réattribuer exige « modifier » (Julie ne l'a pas).
    expect((await call(app, julie, "PATCH", `/api/tasks/${t2.id}`, { assigneeId: jn })).statusCode).toBe(403); // tâche de Julien, sans « modifier »
    // Retour en tâche personnelle : l'attribution disparaît.
    expect((await call(app, julie, "PATCH", `/api/tasks/${self.id}`, { teamId: null })).json().assignment).toBeNull();
  });

  it("cohérence : retrait de l'équipe, compte désactivé, équipe supprimée → plus d'attribution ; durée conservée", async () => {
    const { app, db, julien, julie, je, team } = await setup();
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "A", teamId: team.id, assigneeId: je, date: "2026-12-01", startTime: "09:00", endTime: "10:30" })).json();
    // Début seul proposé : la durée (1 h 30) est conservée à l'acceptation.
    await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-02", startTime: "14:00" });
    expect((await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).json()).toMatchObject({ date: "2026-12-02", startTime: "14:00", endTime: "15:30" });
    // Julie retirée de l'équipe : l'attribution tombe, la tâche revient dans la charge de l'auteur.
    await call(app, julien, "DELETE", `/api/teams/${team.id}/members/${je}`);
    const back = (await call(app, julien, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id);
    expect(back).toMatchObject({ assignment: null, mine: true });
    expect(db.prepare("SELECT assignee_id, assign_state FROM tasks WHERE id=?").get(t.id)).toEqual({ assignee_id: null, assign_state: null });
    // Tâche personnelle : jamais d'attribution.
    const t2 = (await call(app, julie, "POST", "/api/tasks", { title: "Perso", assigneeId: null })).json();
    expect((await call(app, julie, "POST", `/api/tasks/${t2.id}/attribution`, { action: "accepter" })).statusCode).toBe(400);
  });
});

describe("bilan de la semaine", () => {
  it("repart de zéro : les tâches faites une semaine précédente ne comptent pas, le retard est reporté", async () => {
    const { app, db } = await makeApp();
    const u = await createUser(app, db, "bilan.user");
    const today = (await call(app, u, "GET", "/api/calendar/context")).json().today as string;
    const d = new Date(`${today}T12:00:00Z`);
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    const lastWeek = new Date(Date.parse(monday) - 3 * 864e5).toISOString().slice(0, 10);
    // Semaine passée : une faite (horodatée la semaine passée), une non faite (en retard).
    const old = (await call(app, u, "POST", "/api/tasks", { title: "Ancienne", date: lastWeek, status: "fait" })).json();
    db.prepare("UPDATE tasks SET done_at=? WHERE id=?").run(new Date(Date.parse(lastWeek)).toISOString(), old.id);
    await call(app, u, "POST", "/api/tasks", { title: "Oubliée", date: lastWeek });
    let w = (await call(app, u, "GET", "/api/tasks/semaine")).json();
    expect(w).toMatchObject({ weekStart: monday, done: 0, todo: 1, late: 1, pct: 0 });
    // Cette semaine : une prévue, faite maintenant.
    const t = (await call(app, u, "POST", "/api/tasks", { title: "Cette semaine", date: today, important: true })).json();
    w = (await call(app, u, "GET", "/api/tasks/semaine")).json();
    expect(w).toMatchObject({ todo: 2, important: 1, done: 0 });
    await call(app, u, "PATCH", `/api/tasks/${t.id}`, { status: "fait" });
    w = (await call(app, u, "GET", "/api/tasks/semaine")).json();
    expect(w).toMatchObject({ todo: 1, late: 1, done: 1, pct: 50 });
  });
});
