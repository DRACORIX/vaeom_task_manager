import { CreateUserBody, PERM, RegisterBody, TaskInput, UserProfileInput, isReservedName } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { exportUser, exportUserJson } from "../src/export.js";
import { openJournal } from "../src/journal.js";
import { MAX_SERIES_TEAM_MEMBER } from "../src/recurrence.js";
import { MAX_TICKET_MESSAGES } from "../src/support.js";
import { DESCRIPTION_EXCERPT, MAX_TASKS_OWNER, TASK_PAGE } from "../src/tasks.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

// Audit de sécurité du 2026-12-03, lot 1b : droits, données et entrées.
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const member = (db: Ctx["db"], team: number, user: number, perms: number, role = "membre") =>
  db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET perms=excluded.perms, role=excluded.role")
    .run(team, user, role, perms, new Date().toISOString());
const TOMORROW = Temporal.Now.plainDateISO("Europe/Paris").add({ days: 1 }).toString();

/** Une équipe « Compta » : chef (responsable), anne (membre « voir, ajouter »), bob (hors équipe). */
async function world() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const chef = await createUser(app, db, "chef");
  const anne = await createUser(app, db, "anne");
  const bob = await createUser(app, db, "bob");
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  member(db, team.id, idOf(db, "chef"), 255, "responsable");
  member(db, team.id, idOf(db, "anne"), PERM.voir | PERM.ajouter);
  return { ...ctx, admin, chef, anne, bob, team };
}

describe("S-10, S-11 : la gestion ne s'ajoute pas et n'ajoute pas un compte dont elle connaît le mot de passe", () => {
  it("administrateur : ni ajout ni invitation de soi-même", async () => {
    const { app, db, admin, team } = await world();
    const me = idOf(db, "admin");
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${me}`, { role: "responsable", perms: 255 })).statusCode).toBe(403);
    expect((await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: me, role: "membre", perms: 1 })).statusCode).toBe(403);
    expect(db.prepare("SELECT count(*) n FROM team_members WHERE user_id=?").get(me)).toEqual({ n: 0 });
  });

  it("compte créé ou réinitialisé par la gestion depuis moins de 7 jours : ni ajout direct, ni invitation, ni acceptation", async () => {
    const { app, db, admin, chef, team } = await world();
    const admin2 = await createUser(app, db, "admin2", undefined, "admin");
    const created = (await call(app, admin, "POST", "/api/admin/users", { firstName: "Nina", lastName: "Neuve", email: "" })).json() as { user: { id: number; username: string } };
    const nina = created.user.id;
    const add = await call(app, admin, "PUT", `/api/teams/${team.id}/members/${nina}`, { role: "membre", perms: 1 });
    expect(add.statusCode).toBe(403);
    expect(add.json().error).toContain("moins de 7 jours");
    expect((await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: nina, role: "membre", perms: 1 })).statusCode).toBe(403);
    // Un responsable de l'équipe, lui, l'invite.
    expect((await call(app, chef, "POST", `/api/teams/${team.id}/invitations`, { userId: nina, role: "membre", perms: 1 })).statusCode).toBe(201);
    // Réinitialisation d'un compte existant : même règle.
    const bobId = idOf(db, "bob");
    expect((await call(app, admin, "POST", `/api/admin/users/${bobId}/reinitialiser-mdp`)).statusCode).toBe(200);
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 1 })).statusCode).toBe(403);
    // Plus de 7 jours après, mot de passe temporaire jamais changé : toujours refusé (il n'expire pas, la gestion le connaît encore).
    db.prepare("UPDATE audit SET at=? WHERE action IN ('admin.compte_cree','admin.mdp_reinitialise')").run(new Date(Date.now() - 8 * 864e5).toISOString());
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 1 })).statusCode).toBe(403);
    expect((await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: nina, role: "membre", perms: 1 })).statusCode).toBe(403);
    // Une autre personne de la gestion, qui ne l'a pas donné, n'est pas concernée.
    expect((await call(app, admin2, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 1 })).statusCode).toBe(200);
    expect((await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${bobId}`)).statusCode).toBe(200);
    // Mot de passe changé par la personne, plus de 7 jours après : permis.
    db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(bobId);
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 1 })).statusCode).toBe(200);
    // Retirer des droits reste possible même sur un compte réinitialisé à l'instant.
    expect((await call(app, admin, "POST", `/api/admin/users/${bobId}/reinitialiser-mdp`)).statusCode).toBe(200);
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 0 })).statusCode).toBe(200);
  });

  it("les responsables de l'équipe sont prévenus de chaque ajout par la gestion (ajout direct, invitation acceptée)", async () => {
    const { app, db, admin, chef, bob, team } = await world();
    const bobId = idOf(db, "bob");
    db.prepare("UPDATE users SET first_name='Bob', last_name='Bleu' WHERE id=?").run(bobId);
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${bobId}`, { role: "membre", perms: 1 })).statusCode).toBe(200);
    const texts = () => ((call(app, chef, "GET", "/api/notifications")).then((r) => (r.json() as { items: { text: string; link: string }[] }).items));
    expect(await texts()).toEqual([expect.objectContaining({ text: expect.stringMatching(/a ajouté Bob Bleu à l'équipe Compta/), link: `/equipes/${team.id}?onglet=membres` })]);
    // La personne ajoutée et celle qui ajoute ne reçoivent pas cette annonce.
    expect(((await call(app, bob, "GET", "/api/notifications")).json() as { items: { text: string }[] }).items.some((n) => n.text.includes("a ajouté"))).toBe(false);
    // Invitation de la gestion acceptée : annonce aussi.
    await createUser(app, db, "carl");
    const carl = await createUser(app, db, "carl2");
    const inv = (await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: idOf(db, "carl2"), role: "membre", perms: 1 })).json() as { id: number };
    expect((await call(app, carl, "POST", `/api/invitations/${inv.id}/accepter`)).statusCode).toBe(204);
    expect((await texts()).filter((n) => n.text.includes("a ajouté"))).toHaveLength(2);
  });
});

describe("S-12 : rappels limités aux tâches encore visibles, supprimés à la perte d'accès", () => {
  async function withReminder() {
    const w = await world();
    const { app, anne, team } = w;
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Bilan secret", teamId: team.id, date: TOMORROW })).json() as { id: number };
    // Rappel « maintenant » : échu tout de suite.
    expect((await call(app, w.chef, "PATCH", `/api/tasks/${t.id}`, { reminders: [{ anchor: "maintenant", urgency: "normal" }] })).statusCode).toBe(200);
    return { ...w, t };
  }
  const due = async (app: Ctx["app"], s: Session) => (await call(app, s, "GET", "/api/reminders/due")).json() as { title: string }[];
  const count = (db: Ctx["db"], user: number) => (db.prepare("SELECT count(*) n FROM reminders WHERE user_id=?").get(user) as { n: number }).n;

  it("retrait de l'équipe : plus de titre dans les rappels, rappel supprimé", async () => {
    const { app, db, admin, chef, team } = await withReminder();
    expect((await due(app, chef)).map((r) => r.title)).toEqual(["Bilan secret"]);
    // Perte de « voir » posée en base (sans passer par la route) : la lecture filtre déjà.
    db.prepare("UPDATE team_members SET perms=0 WHERE user_id=?").run(idOf(db, "chef"));
    expect(await due(app, chef)).toEqual([]);
    db.prepare("UPDATE team_members SET perms=255 WHERE user_id=?").run(idOf(db, "chef"));
    expect((await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${idOf(db, "chef")}`)).statusCode).toBe(200);
    expect(count(db, idOf(db, "chef"))).toBe(0);
    expect(await due(app, chef)).toEqual([]);
  });

  it("perte du droit « voir » par la route, suppression de l'équipe, changement de calendrier : rappels supprimés", async () => {
    const a = await withReminder();
    const chefId = idOf(a.db, "chef");
    // Perte de « voir » : chef rétrogradé en membre sans droit.
    expect((await call(a.app, a.admin, "PUT", `/api/teams/${a.team.id}/members/${chefId}`, { role: "membre", perms: 0 })).statusCode).toBe(200);
    expect(count(a.db, chefId)).toBe(0);

    const b = await withReminder();
    expect((await call(b.app, b.admin, "DELETE", `/api/admin/teams/${b.team.id}`)).statusCode).toBe(204);
    expect(count(b.db, idOf(b.db, "chef"))).toBe(0); // la tâche est redevenue personnelle d'anne
    expect((await due(b.app, b.anne)).length).toBe(0);

    const c = await withReminder();
    member(c.db, c.team.id, idOf(c.db, "anne"), 255); // « Supprimer » pour sortir sa tâche de l'équipe
    expect((await call(c.app, c.anne, "PATCH", `/api/tasks/${c.t.id}`, { teamId: null })).statusCode).toBe(200);
    expect(count(c.db, idOf(c.db, "chef"))).toBe(0);
  });

  it("partage retiré (« voir » ne se retire pas seul) : rappels de la personne invitée supprimés", async () => {
    const { app, db, anne, bob } = await world();
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Perso", date: TOMORROW })).json() as { id: number };
    const share = (await call(app, anne, "POST", "/api/shares", { userId: idOf(db, "bob"), perms: 1 | 4 })).json() as { id: number };
    await call(app, bob, "POST", `/api/shares/${share.id}/accepter`);
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { reminders: [{ anchor: "maintenant", urgency: "info" }] })).statusCode).toBe(200);
    expect((await due(app, bob)).length).toBe(1);
    expect((await call(app, anne, "DELETE", `/api/shares/${share.id}`)).statusCode).toBe(204);
    expect(count(db, idOf(db, "bob"))).toBe(0);
    expect(await due(app, bob)).toEqual([]);
  });
});

describe("S-13 : export RGPD demandé par la gestion", () => {
  it("tâches personnelles complètes, tâches d'équipe et attributions réduites à des identifiants ; l'export de soi reste complet ; flux identique", async () => {
    const { app, db, anne, chef, team } = await world();
    await call(app, anne, "POST", "/api/tasks", { title: "Perso", description: "note perso", checklist: [{ text: "a" }] });
    const tt = (await call(app, anne, "POST", "/api/tasks", { title: "Paie de Paul", description: "salaire", teamId: team.id, checklist: [{ text: "secret" }] })).json() as { id: number };
    await call(app, chef, "POST", "/api/tasks", { title: "Dossier RH", teamId: team.id, assigneeIds: [idOf(db, "anne")] });
    const uid = idOf(db, "anne");
    const staff = JSON.stringify(exportUser(db, uid, "gestion"));
    expect(staff).toContain("note perso");
    for (const secret of ["Paie de Paul", "salaire", "secret", "Dossier RH"]) expect(staff).not.toContain(secret);
    const ex = exportUser(db, uid, "gestion");
    expect(ex.tasks).toContainEqual(expect.objectContaining({ id: tt.id, teamId: team.id, contentOmitted: true }));
    expect(ex.assignments).toEqual([expect.objectContaining({ teamId: team.id, state: "proposee" })]);
    const self = JSON.stringify(exportUser(db, uid));
    for (const secret of ["Paie de Paul", "salaire", "secret", "Dossier RH"]) expect(self).toContain(secret);
    // Export en flux : même texte, sans objet intermédiaire.
    const streamed = [...exportUserJson(db, uid)].join("");
    const parsed = JSON.parse(streamed) as { exportedAt: string };
    expect({ ...parsed, exportedAt: "" }).toEqual({ ...JSON.parse(self), exportedAt: "" });
  });
});

describe("S-06 : volumes bornés", () => {
  it("GET /api/tasks : pages de 500 sans période (en-tête x-vaeom-suite), période de 400 jours au plus, description en extrait", async () => {
    const { app, db, anne } = await world();
    const uid = idOf(db, "anne");
    const ins = db.prepare("INSERT INTO tasks(owner_id,title,description,status,created_at,updated_at) VALUES(?,?,?,'a_faire',?,?)");
    const ts = new Date().toISOString();
    db.exec("BEGIN");
    for (let i = 0; i < TASK_PAGE + 3; i++) ins.run(uid, `t${i}`, i === 0 ? "x".repeat(DESCRIPTION_EXCERPT + 50) : "", ts, ts);
    db.exec("COMMIT");
    const p0 = await call(app, anne, "GET", "/api/tasks");
    expect(p0.json()).toHaveLength(TASK_PAGE);
    expect(p0.headers["x-vaeom-suite"]).toBe("1");
    const p1 = await call(app, anne, "GET", "/api/tasks?page=1");
    expect(p1.json()).toHaveLength(3);
    expect(p1.headers["x-vaeom-suite"]).toBeUndefined();
    const long = [...p0.json(), ...p1.json()].find((t: { title: string }) => t.title === "t0") as { id: number; description: string; descriptionComplete: boolean };
    expect(long.description).toHaveLength(DESCRIPTION_EXCERPT);
    expect(long.descriptionComplete).toBe(false);
    const full = (await call(app, anne, "GET", `/api/tasks/${long.id}`)).json() as { description: string; descriptionComplete: boolean };
    expect(full.description).toHaveLength(DESCRIPTION_EXCERPT + 50);
    expect(full.descriptionComplete).toBe(true);
    // Détail d'une tâche invisible : 404.
    expect((await call(app, (await createUser(app, db, "zed")), "GET", `/api/tasks/${long.id}`)).statusCode).toBe(404);
    expect((await call(app, anne, "GET", "/api/tasks?from=2026-01-01&to=2027-12-31")).statusCode).toBe(400);
    expect((await call(app, anne, "GET", "/api/tasks?from=2026-01-01&to=2026-12-31")).statusCode).toBe(200);
  });

  it("plafond de tâches par auteur ; plafond de messages par ticket", async () => {
    const { app, db, anne } = await world();
    const uid = idOf(db, "anne");
    const ins = db.prepare("INSERT INTO tasks(owner_id,title,status,created_at,updated_at) VALUES(?,?,'a_faire',?,?)");
    const ts = new Date().toISOString();
    db.exec("BEGIN");
    for (let i = 0; i < MAX_TASKS_OWNER; i++) ins.run(uid, "x", ts, ts);
    db.exec("COMMIT");
    expect((await call(app, anne, "POST", "/api/tasks", { title: "Une de trop" })).statusCode).toBe(409);
    // Les archives ne comptent pas : une fois une tâche archivée, la création redevient possible.
    db.prepare("UPDATE tasks SET archived_at=? WHERE id=(SELECT min(id) FROM tasks WHERE owner_id=?)").run(ts, uid);
    expect((await call(app, anne, "POST", "/api/tasks", { title: "Après archivage" })).statusCode).toBe(201);
    const k =(await call(app, anne, "POST", "/api/support/tickets", { subject: "Question", category: "question", body: "Bonjour" })).json() as { id: number };
    const msg = db.prepare("INSERT INTO ticket_messages(ticket_id,author_id,body,created_at) VALUES(?,?,?,?)");
    for (let i = 1; i < MAX_TICKET_MESSAGES; i++) msg.run(k.id, uid, "suite", ts);
    expect((await call(app, anne, "POST", `/api/support/tickets/${k.id}/messages`, { body: "encore" })).statusCode).toBe(409);
    expect(((await call(app, anne, "GET", `/api/support/tickets/${k.id}`)).json() as { thread: unknown[] }).thread).toHaveLength(MAX_TICKET_MESSAGES);
  });
});

describe("S-28 à S-31 : écritures sans effet, ancien auteur, contre-proposition, invitations", () => {
  it("S-28 : PATCH vide refusé ; rappels seuls ou valeurs identiques : la tâche n'est pas datée à nouveau", async () => {
    const { app, db, anne, chef, team } = await world();
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Stable", teamId: team.id, date: TOMORROW })).json() as { id: number; updatedAt: string };
    const stamp = () => (db.prepare("SELECT updated_at u FROM tasks WHERE id=?").get(t.id) as { u: string }).u;
    db.prepare("UPDATE tasks SET updated_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(t.id);
    expect((await call(app, chef, "PATCH", `/api/tasks/${t.id}`, {})).statusCode).toBe(400);
    expect((await call(app, chef, "PATCH", `/api/tasks/${t.id}`, { reminders: [{ anchor: "debut", offsetMinutes: 60, urgency: "info" }] })).statusCode).toBe(200);
    expect((await call(app, chef, "PATCH", `/api/tasks/${t.id}`, { title: "Stable", date: TOMORROW })).statusCode).toBe(200);
    expect(stamp()).toBe("2000-01-01T00:00:00.000Z");
    // Membre sans « Modifier » : refusé, rien n'est écrit.
    member(db, team.id, idOf(db, "bob"), PERM.voir);
    const bob = await createUser(app, db, "bob2");
    member(db, team.id, idOf(db, "bob2"), PERM.voir);
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { title: "Autre" })).statusCode).toBe(403);
    expect(stamp()).toBe("2000-01-01T00:00:00.000Z");
    // Un vrai changement date la tâche.
    expect((await call(app, chef, "PATCH", `/api/tasks/${t.id}`, { title: "Changée" })).statusCode).toBe(200);
    expect(stamp()).not.toBe("2000-01-01T00:00:00.000Z");
  });

  it("S-29 : l'auteur sorti de l'équipe ne lit ni ne modifie plus sa tâche d'équipe", async () => {
    const { app, db, admin, anne, team } = await world();
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "À moi", teamId: team.id })).json() as { id: number };
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${idOf(db, "anne")}`);
    expect(((await call(app, anne, "GET", "/api/tasks")).json() as unknown[]).length).toBe(0);
    expect((await call(app, anne, "GET", `/api/tasks/${t.id}`)).statusCode).toBe(404);
    expect((await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { title: "Piratée" })).statusCode).toBe(404);
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(404);
  });

  it("S-29 : l'auteur sorti de l'équipe ne lit plus sa série d'équipe", async () => {
    const { app, db, admin, anne, team } = await world();
    const r = await call(app, anne, "POST", "/api/tasks", { title: "Hebdo", teamId: team.id, date: TOMORROW, recurrence: { freq: "jour", interval: 1, end: { type: "jamais" } } });
    expect(r.statusCode).toBe(201);
    const sid = (db.prepare("SELECT id FROM task_series WHERE owner_id=?").get(idOf(db, "anne")) as { id: number }).id;
    expect((await call(app, anne, "GET", `/api/series/${sid}`)).statusCode).toBe(200);
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${idOf(db, "anne")}`);
    expect((await call(app, anne, "GET", `/api/series/${sid}`)).statusCode).toBe(404);
  });

  it("S-30 : accepter une contre-proposition exige « Replanifier » chez l'une des deux parties", async () => {
    const { app, db, anne, team } = await world();
    // Paul et Zoé : « voir, ajouter, modifier » mais pas « replanifier ».
    const paul = await createUser(app, db, "paul");
    const zoe = await createUser(app, db, "zoe");
    for (const u of ["paul", "zoe"]) member(db, team.id, idOf(db, u), PERM.voir | PERM.ajouter | PERM.modifier);
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Réunion", teamId: team.id, date: TOMORROW })).json() as { id: number };
    // Paul (non auteur, sans « replanifier ») attribue à Zoé, qui propose une autre date.
    expect((await call(app, paul, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [idOf(db, "zoe")] })).statusCode).toBe(200);
    expect((await call(app, zoe, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2030-01-15" })).statusCode).toBe(200);
    const r = await call(app, paul, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: idOf(db, "zoe") });
    expect(r.statusCode).toBe(403);
    expect((db.prepare("SELECT due_date d FROM tasks WHERE id=?").get(t.id) as { d: string }).d).toBe(TOMORROW);
    // Avec « Replanifier », Paul accepte.
    member(db, team.id, idOf(db, "paul"), PERM.voir | PERM.ajouter | PERM.modifier | PERM.replanifier);
    expect((await call(app, paul, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter", assigneeId: idOf(db, "zoe") })).statusCode).toBe(200);
    expect((db.prepare("SELECT due_date d FROM tasks WHERE id=?").get(t.id) as { d: string }).d).toBe("2030-01-15");
  });

  it("S-31 : invitations retirées quand l'invitant perd « Gérer les membres » ; droits recalculés à l'acceptation", async () => {
    const { app, db, admin, team } = await world();
    const gil = await createUser(app, db, "gil");
    member(db, team.id, idOf(db, "gil"), PERM.voir | PERM.gerer | PERM.modifier);
    const x1 = await createUser(app, db, "x1");
    const x2 = await createUser(app, db, "x2");
    const i1 = (await call(app, gil, "POST", `/api/teams/${team.id}/invitations`, { userId: idOf(db, "x1"), role: "membre", perms: PERM.voir | PERM.modifier })).json() as { id: number };
    // Perte de « Gérer » par la route : invitation retirée.
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "gil")}`, { role: "membre", perms: PERM.voir | PERM.modifier })).statusCode).toBe(200);
    expect(db.prepare("SELECT count(*) n FROM team_invitations WHERE id=?").get(i1.id)).toEqual({ n: 0 });
    expect((await call(app, x1, "POST", `/api/invitations/${i1.id}/accepter`)).statusCode).toBe(404);
    // Droits réduits en base (sans passer par la route) : l'acceptation n'accorde que ce que l'invitant a encore.
    member(db, team.id, idOf(db, "gil"), PERM.voir | PERM.gerer | PERM.modifier);
    const i2 = (await call(app, gil, "POST", `/api/teams/${team.id}/invitations`, { userId: idOf(db, "x2"), role: "membre", perms: PERM.voir | PERM.modifier })).json() as { id: number };
    member(db, team.id, idOf(db, "gil"), PERM.voir | PERM.gerer);
    expect((await call(app, x2, "POST", `/api/invitations/${i2.id}/accepter`)).statusCode).toBe(204);
    expect(db.prepare("SELECT perms FROM team_members WHERE team_id=? AND user_id=?").get(team.id, idOf(db, "x2"))).toEqual({ perms: PERM.voir });
    // Invitant sorti de l'équipe (en base) : invitation périmée à l'acceptation.
    const x3 = await createUser(app, db, "x3");
    const i3 = (await call(app, gil, "POST", `/api/teams/${team.id}/invitations`, { userId: idOf(db, "x3"), role: "membre", perms: PERM.voir })).json() as { id: number };
    db.prepare("DELETE FROM team_members WHERE user_id=?").run(idOf(db, "gil"));
    expect((await call(app, x3, "POST", `/api/invitations/${i3.id}/accepter`)).statusCode).toBe(409);
    expect(db.prepare("SELECT count(*) n FROM team_members WHERE user_id=?").get(idOf(db, "x3"))).toEqual({ n: 0 });
  });
});

describe("S-32, S-63 : audit", () => {
  it("ticket : numéro et catégorie seulement ; suppression de tâche inscrite, sans le titre", async () => {
    const { app, db, anne } = await world();
    const k = (await call(app, anne, "POST", "/api/support/tickets", { subject: "Arrêt maladie de Paul", category: "compte", body: "..." })).json() as { id: number };
    expect(db.prepare("SELECT detail FROM audit WHERE action='support.ticket_ouvert'").all()).toEqual([{ detail: `#${k.id} (compte)` }]);
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Titre confidentiel" })).json() as { id: number };
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
    const row = db.prepare("SELECT actor, detail FROM audit WHERE action='tache.supprimee'").get() as { actor: string; detail: string };
    expect(row).toEqual({ actor: "anne", detail: `tâche #${t.id}, auteur #${idOf(db, "anne")}` });
  });
});

describe("S-33 : dates calendaires réelles", () => {
  it("31 février, année 0000 ou 2201 : 400 (jamais 500) ; 29 février d'une année bissextile : accepté", async () => {
    const { app, anne } = await world();
    for (const date of ["2026-02-31", "0000-01-01", "2201-01-01", "2026-04-31", "2027-02-29"]) {
      const r = await call(app, anne, "POST", "/api/tasks", { title: "x", date, startTime: "09:00" });
      expect(r.statusCode, date).toBe(400);
    }
    expect((await call(app, anne, "POST", "/api/tasks", { title: "x", date: "2028-02-29", startTime: "09:00" })).statusCode).toBe(201);
    expect((await call(app, anne, "POST", "/api/tasks", { title: "x", reminders: [{ anchor: "date", at: "2026-02-30T09:00", urgency: "info" }] })).statusCode).toBe(400);
    expect((await call(app, anne, "GET", "/api/tasks?from=2026-02-30&to=2026-03-02")).statusCode).toBe(400);
  });
});

describe("S-34 : textes normalisés, caractères invisibles refusés, noms réservés", () => {
  it("titre avec NUL, retour à la ligne, contrôle bidi ou espace de largeur nulle : 400 ; NFC appliqué ; emoji composé accepté", async () => {
    const { app, anne } = await world();
    for (const title of ["a\u0000b", "a\nb", "facture \u202Egpj.exe", "x\u2066y", "\u3164"]) {
      expect((await call(app, anne, "POST", "/api/tasks", { title })).statusCode, JSON.stringify(title)).toBe(400);
    }
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "Cafe\u0301 👨\u200D👩\u200D👧", description: "ligne 1\r\nligne 2" })).json() as { title: string; description: string };
    expect(t.title).toBe("Café 👨\u200D👩\u200D👧");
    expect(t.description).toBe("ligne 1\nligne 2");
    expect((await call(app, anne, "POST", "/api/tasks", { title: "ok", description: "a\u202Eb" })).statusCode).toBe(400);
    expect((await call(app, anne, "POST", "/api/labels", { name: "x\u200Fy", icon: "tag", fill: "#112233", outline: null, pattern: "aucun", patternColor: "#112233", text: "auto" })).statusCode).toBe(400);
  });

  it("texte collé : invisibles anodins retirés sans refus, sauts de page et tabulations convertis, drapeau de région accepté", async () => {
    const { app, anne } = await world();
    const c = (...cp: number[]) => String.fromCodePoint(...cp);
    // Espace de largeur nulle, trait d'union conditionnel, gluon, U+FEFF : retirés (un texte copié en contient souvent).
    const t = (await call(app, anne, "POST", "/api/tasks", { title: `Admin${c(0x200b)}istra${c(0xad)}teur${c(0xfeff)}\tbis`, description: `a${c(0x2060)}b${c(0x0c)}c${c(0x2028)}d` })).json() as { title: string; description: string };
    expect(t.title).toBe("Administrateur bis");
    expect(t.description).toBe("ab\nc\nd");
    // Drapeau de l'Écosse (étiquettes U+E0067...) : accepté tel quel.
    const scotland = c(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f);
    const f = await call(app, anne, "POST", "/api/tasks", { title: `Match ${scotland}` });
    expect(f.statusCode).toBe(201);
    expect((f.json() as { title: string }).title).toBe(`Match ${scotland}`);
    // Une étiquette isolée hors drapeau reste refusée, comme le contrôle bidi.
    expect((await call(app, anne, "POST", "/api/tasks", { title: `a${c(0xe0067)}b` })).statusCode).toBe(400);
    // Nom : retiré puis contrôlé, l'usurpation reste refusée.
    expect(RegisterBody.safeParse({ firstName: `Admin${c(0x200b)}istrateur`, lastName: "X", password: "Motdepasse-12!x" }).success).toBe(false);
  });

  it("noms réservés à l'administration refusés pour l'inscription, la création de compte et le profil d'un non-admin", () => {
    for (const [f, l] of [["Administrateur", "X"], ["Admin", "Dupont"], ["Аdm1n", "Y"], ["Sous-Administrateur", "Z"], ["Ad", "Min"], ["ADMINISTRATEURS", "a"], ["Support", "Vaeom"]]) {
      expect(isReservedName(f!, l!), `${f} ${l}`).toBe(true);
    }
    for (const [f, l] of [["Adèle", "Minot"], ["Admir", "Hodzic"], ["Julien", "Martin"]]) expect(isReservedName(f!, l!), `${f} ${l}`).toBe(false);
    expect(RegisterBody.safeParse({ firstName: "Administrateur", lastName: "Central", password: "Motdepasse-12!x" }).success).toBe(false);
    expect(RegisterBody.safeParse({ firstName: "Admini\u200Bstrateur", lastName: "X", password: "Motdepasse-12!x" }).success).toBe(false);
    expect(RegisterBody.safeParse({ firstName: "Léa", lastName: "Durand", password: "Motdepasse-12!x" }).success).toBe(true);
    expect(CreateUserBody.safeParse({ firstName: "admin", lastName: "x", email: "" }).success).toBe(false);
    expect(UserProfileInput.safeParse({ firstName: "Admin", lastName: "Bis", email: "" }).success).toBe(false);
    expect(TaskInput.safeParse({ title: "e\u0301" }).data?.title).toBe("é");
  });
});

describe("S-36 : rejets anonymes regroupés dans le journal", () => {
  it("404 et 401 anonymes répétés : une ligne par adresse puis un décompte ; adresses plafonnées par minute", () => {
    const j = openJournal(null, { days: 90, maxRows: 100_000 });
    const hit = (status: number, ip: string, userId: number | null = null) => j.request({ method: "GET", route: "/x", status, ms: 0, userId, ip, size: null });
    for (let i = 0; i < 100; i++) hit(404, "10.0.0.1");
    for (let i = 0; i < 5; i++) hit(401, "10.0.0.1");
    for (let i = 0; i < 200; i++) hit(404, `10.1.0.${i}`);
    for (let i = 0; i < 3; i++) hit(404, "10.0.0.9", 7); // avec session : journalisées une à une
    j.flush(true);
    const jdb = j.read();
    const n = (sql: string) => (jdb.prepare(sql).get() as { n: number }).n;
    expect(n("SELECT count(*) n FROM requests WHERE ip='10.0.0.1' AND status=404")).toBe(1);
    expect(n("SELECT count(*) n FROM requests WHERE ip='10.0.0.1' AND status=401")).toBe(1);
    expect(n("SELECT count(*) n FROM requests WHERE user_id=7")).toBe(3);
    expect(n("SELECT count(*) n FROM requests WHERE user_id IS NULL")).toBe(30); // ANON_MAX_IPS
    const sums = jdb.prepare("SELECT ip, detail FROM events WHERE action='journal.rejets_regroupes' ORDER BY id").all() as { ip: string | null; detail: string }[];
    expect(sums).toContainEqual({ ip: "10.0.0.1", detail: "99 autre(s) réponse(s) 404 anonyme(s) de cette adresse non journalisée(s) une à une" });
    expect(sums).toContainEqual({ ip: null, detail: "172 réponse(s) 404 anonyme(s) d'autres adresses non journalisée(s) une à une" });
    j.close();
  });
});

describe("S-64 : quota de séries par membre dans une équipe", () => {
  it(`au-delà de ${MAX_SERIES_TEAM_MEMBER} séries actives d'une même personne dans l'équipe : 409`, async () => {
    const { app, db, anne, team } = await world();
    const uid = idOf(db, "anne");
    const ts = new Date().toISOString();
    const ins = db.prepare("INSERT INTO task_series(owner_id,team_id,rule,template,start_date,generated_until,created_at,updated_at) VALUES(?,?,'{}','{}',?,?,?,?)");
    for (let i = 0; i < MAX_SERIES_TEAM_MEMBER; i++) ins.run(uid, team.id, TOMORROW, TOMORROW, ts, ts);
    const r = await call(app, anne, "POST", "/api/tasks", { title: "Hebdo", teamId: team.id, date: TOMORROW, recurrence: { freq: "jour", interval: 1, end: { type: "jamais" } } });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toContain("dans cette équipe");
  });
});
