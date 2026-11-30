import { DEFAULT_LABELS, PERM } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const LABEL = { name: "Dossier X", icon: "tag", fill: "#CADBEF", outline: null, pattern: "aucun", patternColor: "#3368A0", text: "auto" };

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const chef = await createUser(app, db, "chef.r");
  const julie = await createUser(app, db, "julie.m");
  const autre = await createUser(app, db, "autre.p");
  const [cid, jid] = ["chef.r", "julie.m"].map((u) => idOf(db, u));
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${cid}`, { role: "responsable", perms: 0 });
  // Julie : voir, ajouter, modifier (sans « Gérer les étiquettes »).
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jid}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.modifier });
  return { ...ctx, admin, chef, julie, autre, cid, jid, team };
}

describe("étiquettes d'équipe", () => {
  it("créées avec l'équipe ; lues par les membres ; gérées seulement avec le droit dédié", async () => {
    const { app, chef, julie, autre, team } = await setup();
    const list = (await call(app, julie, "GET", `/api/labels?equipe=${team.id}`)).json() as { name: string }[];
    expect(list.map((l) => l.name).sort()).toEqual(DEFAULT_LABELS.map((l) => l.name).sort());
    expect((await call(app, autre, "GET", `/api/labels?equipe=${team.id}`)).statusCode).toBe(404); // pas membre
    const denied = await call(app, julie, "POST", `/api/labels?equipe=${team.id}`, LABEL);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toContain("Gérer les étiquettes");
    const made = await call(app, chef, "POST", `/api/labels?equipe=${team.id}`, LABEL);
    expect(made.statusCode).toBe(201);
    expect((await call(app, chef, "POST", `/api/labels?equipe=${team.id}`, LABEL)).statusCode).toBe(409);
    // Une étiquette d'équipe n'est ni modifiable ni supprimable via les routes personnelles.
    expect((await call(app, chef, "DELETE", `/api/labels/${made.json().id}`)).statusCode).toBe(404);
    expect((await call(app, julie, "DELETE", `/api/labels/${made.json().id}?equipe=${team.id}`)).statusCode).toBe(403);
    expect((await call(app, chef, "DELETE", `/api/labels/${made.json().id}?equipe=${team.id}`)).statusCode).toBe(204);
    // Personnelles et d'équipe restent séparées : même nom possible des deux côtés.
    expect((await call(app, chef, "POST", "/api/labels", LABEL)).statusCode).toBe(201);
    expect((await call(app, chef, "POST", `/api/labels?equipe=${team.id}`, LABEL)).statusCode).toBe(201);
  });

  it("une tâche porte les étiquettes de son calendrier ; un membre ré-enregistre la tâche d'un autre sans erreur", async () => {
    const { app, chef, julie, jid, team } = await setup();
    const teamLabels = (await call(app, julie, "GET", `/api/labels?equipe=${team.id}`)).json() as { id: number; name: string }[];
    const urgent = teamLabels.find((l) => l.name === "Urgent")!.id;
    const idee = teamLabels.find((l) => l.name === "Idée")!.id;
    const perso = (await call(app, chef, "POST", "/api/labels", LABEL)).json().id;
    // Tâche d'équipe : étiquette personnelle refusée (message explicite), étiquette de l'équipe acceptée.
    const bad = await call(app, chef, "POST", "/api/tasks", { title: "Bilan", teamId: team.id, labelIds: [perso] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain("étiquettes de son équipe");
    const t = (await call(app, chef, "POST", "/api/tasks", { title: "Bilan", teamId: team.id, assigneeId: jid, labelIds: [urgent] })).json();
    expect(t.labels.map((l: { name: string }) => l.name)).toEqual(["Urgent"]);
    // Cas signalé : Julie ouvre la tâche du responsable, ajoute une étiquette et enregistre le formulaire complet.
    const saved = await call(app, julie, "PATCH", `/api/tasks/${t.id}`, { title: "Bilan", labelIds: [urgent, idee] });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().labels.map((l: { name: string }) => l.name).sort()).toEqual(["Idée", "Urgent"]);
    expect(saved.json().canLabel).toBe(true);
    // Heure de la réponse : posée par la base à l'acceptation.
    const ok = (await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" })).json();
    expect(ok.assignment.state).toBe("acceptee");
    expect(ok.assignment.stateAt >= ok.assignment.assignedAt).toBe(true);
    // Tâche personnelle : étiquette d'équipe refusée.
    expect((await call(app, chef, "POST", "/api/tasks", { title: "Perso", labelIds: [urgent] })).statusCode).toBe(400);
    // Repassée dans le calendrier personnel : les étiquettes de l'équipe tombent.
    const moved = (await call(app, chef, "PATCH", `/api/tasks/${t.id}`, { teamId: null })).json();
    expect(moved.labels).toEqual([]);
  });

  it("revue de sécurité : ancien membre auteur sans les étiquettes de l'équipe ; pas de droit donné qu'on n'a pas", async () => {
    const { app, db, admin, chef, julie, autre, cid, jid, team } = await setup();
    const urgent = ((await call(app, julie, "GET", `/api/labels?equipe=${team.id}`)).json() as { id: number; name: string }[]).find((l) => l.name === "Urgent")!.id;
    const t = (await call(app, julie, "POST", "/api/tasks", { title: "À moi", teamId: team.id, labelIds: [urgent] })).json();
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${jid}`);
    // Julie, sortie de l'équipe, garde sa tâche mais ne voit plus les étiquettes de l'équipe et ne peut plus en poser.
    expect((await call(app, julie, "GET", "/api/tasks")).json().find((x: { id: number }) => x.id === t.id).labels).toEqual([]);
    expect((await call(app, julie, "PATCH", `/api/tasks/${t.id}`, { labelIds: [urgent] })).statusCode).toBe(403);
    // Membre avec « Gérer les membres » mais sans « Gérer les étiquettes » : il ne donne pas ce droit, ni ne change ses propres droits.
    const autreId = (db.prepare("SELECT id FROM users WHERE username='autre.p'").get() as { id: number }).id;
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${autreId}`, { role: "membre", perms: PERM.voir | PERM.gerer });
    expect((await call(app, autre, "PUT", `/api/teams/${team.id}/members/${autreId}`, { role: "membre", perms: 127 })).statusCode).toBe(403);
    expect((await call(app, autre, "PUT", `/api/teams/${team.id}/members/${cid}`, { role: "membre", perms: 1 })).statusCode).toBe(403); // responsable
    const inv = await call(app, autre, "POST", `/api/teams/${team.id}/invitations`, { userId: jid, role: "membre", perms: PERM.voir | PERM.etiquettes });
    expect(inv.statusCode).toBe(403);
    expect(inv.json().error).toContain("que vous n'avez pas");
    void chef;
  });

  it("migration 15 : étiquettes personnelles posées sur des tâches d'équipe copiées dans l'équipe ; responsables 127", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id < 15)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "x", "0.11.0");
    }
    const ts = "2026-11-01T00:00:00.000Z";
    db.exec(`INSERT INTO users(id,username,password_hash,role,created_at) VALUES(1,'a','x','user','${ts}'),(2,'b','x','user','${ts}');
      INSERT INTO teams(id,name,created_at) VALUES(1,'Compta','${ts}');
      INSERT INTO team_members VALUES(1,1,'responsable',63,'${ts}'),(1,2,'membre',7,'${ts}');
      INSERT INTO labels(id,owner_id,name,color,icon,pattern,created_at) VALUES(10,1,'Client','#111111','tag','aucun','${ts}'),(11,2,'Moi','#222222','tag','aucun','${ts}');
      INSERT INTO tasks(id,owner_id,team_id,title,status,created_at,updated_at) VALUES(100,1,1,'Équipe','a_faire','${ts}','${ts}'),(101,1,NULL,'Perso','a_faire','${ts}','${ts}');
      INSERT INTO task_labels VALUES(100,10),(101,10),(101,11);`);
    expect(migrate(db, { dataDir: null, appVersion: "0.12.0", list: migrations.filter((m) => m.id <= 22) }).applied).toContain(15);
    const teamLabel = db.prepare("SELECT id, owner_id, team_id FROM labels WHERE team_id=1 AND name='Client'").get() as { id: number; owner_id: null };
    expect(teamLabel.owner_id).toBeNull();
    expect(db.prepare("SELECT label_id FROM task_labels WHERE task_id=100").all()).toEqual([{ label_id: teamLabel.id }]);
    // Tâche personnelle : l'étiquette de son propriétaire reste, celle d'une autre personne tombe.
    expect(db.prepare("SELECT label_id FROM task_labels WHERE task_id=101").all()).toEqual([{ label_id: 10 }]);
    expect(db.prepare("SELECT perms FROM team_members WHERE user_id=1").get()).toEqual({ perms: 127 });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});
