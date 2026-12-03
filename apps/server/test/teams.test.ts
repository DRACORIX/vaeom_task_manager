import { PERM } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
type S = Awaited<ReturnType<typeof setupAdmin>>;
const j = (app: App, s: S, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject(payload === undefined ? { method, url, headers: auth(s) } : { method, url, headers: auth(s), payload });
const uid = (db: Awaited<ReturnType<typeof makeApp>>["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;

async function world() {
  const { app, db } = await makeApp();
  const admin = await setupAdmin(app);
  const julien = await createUser(app, db, "julien");
  const lea = await createUser(app, db, "lea");
  const intrus = await createUser(app, db, "intrus");
  const team = (await j(app, admin, "POST", "/api/admin/teams", { name: "Juridique" })).json();
  await j(app, admin, "PUT", `/api/teams/${team.id}/members/${uid(db, "julien")}`, { role: "responsable", perms: 0 });
  await j(app, admin, "PUT", `/api/teams/${team.id}/members/${uid(db, "lea")}`, { role: "membre", perms: PERM.voir });
  return { app, db, admin, julien, lea, intrus, team };
}

// OWASP A01 : droits par équipe, refus par défaut, pas d'IDOR entre équipes.
describe("équipes et droits", () => {
  it("admin : crée l'équipe, nomme un responsable (tous les droits), ajoute un membre", async () => {
    const { app, admin, team } = await world();
    const d = (await j(app, admin, "GET", `/api/teams/${team.id}`)).json();
    expect(d.list.map((m: { username: string; role: string; perms: number }) => [m.username, m.role, m.perms])).toEqual([
      ["julien", "responsable", 255],
      ["lea", "membre", 1],
    ]);
    expect((await j(app, admin, "POST", "/api/admin/teams", { name: "juridique" })).statusCode).toBe(409);
  });

  it("le responsable invite (jamais d'ajout sans accord), gère les droits, ne nomme pas de responsable", async () => {
    const { app, db, julien, intrus, team } = await world();
    expect((await j(app, julien, "PUT", `/api/teams/${team.id}/members/${uid(db, "intrus")}`, { role: "membre", perms: PERM.ajouter })).statusCode).toBe(403);
    const inv = await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "intrus"), role: "membre", perms: PERM.ajouter });
    expect(inv.statusCode).toBe(201);
    expect((await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "intrus"), role: "membre", perms: 1 })).statusCode).toBe(409);
    expect((await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "lea"), role: "membre", perms: 1 })).statusCode).toBe(409);
    expect((await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "intrus"), role: "responsable", perms: 63 })).statusCode).toBe(403);
    const ok = await j(app, intrus, "POST", `/api/invitations/${inv.json().id}/accepter`);
    expect(ok.statusCode).toBe(204);
    expect((await j(app, julien, "GET", `/api/teams/${team.id}`)).json().list.find((m: { username: string }) => m.username === "intrus").perms).toBe(PERM.ajouter | PERM.voir);
    expect((await j(app, julien, "PUT", `/api/teams/${team.id}/members/${uid(db, "lea")}`, { role: "responsable", perms: 63 })).statusCode).toBe(403);
    expect((await j(app, julien, "DELETE", `/api/teams/${team.id}/members/${uid(db, "intrus")}`)).statusCode).toBe(200);
  });

  it("un membre simple ne gère rien ; un non-membre ne voit même pas l'équipe (404)", async () => {
    const { app, db, lea, intrus, team } = await world();
    expect((await j(app, lea, "PUT", `/api/teams/${team.id}/members/${uid(db, "intrus")}`, { role: "membre", perms: 1 })).statusCode).toBe(403);
    expect((await j(app, intrus, "GET", `/api/teams/${team.id}`)).statusCode).toBe(404);
    expect((await j(app, intrus, "PUT", `/api/teams/${team.id}/members/${uid(db, "intrus")}`, { role: "membre", perms: 63 })).statusCode).toBe(404);
  });

  it("calendrier d'équipe : voir / ajouter / modifier / replanifier / supprimer selon les droits", async () => {
    const { app, db, julien, lea, intrus, team } = await world();
    const t = (await j(app, julien, "POST", "/api/tasks", { title: "Dossier client", teamId: team.id, date: "2027-03-29" })).json();
    // Léa : voir seulement.
    expect((await j(app, lea, "GET", "/api/tasks")).json().map((x: { id: number }) => x.id)).toEqual([t.id]);
    expect((await j(app, lea, "GET", "/api/tasks")).json()[0]).toMatchObject({ canEdit: false, canReschedule: false, canDelete: false, ownerName: "julien" });
    expect((await j(app, lea, "POST", "/api/tasks", { title: "x", teamId: team.id })).statusCode).toBe(403);
    expect((await j(app, lea, "PATCH", `/api/tasks/${t.id}`, { title: "piraté" })).statusCode).toBe(403);
    expect((await j(app, lea, "PATCH", `/api/tasks/${t.id}`, { date: "2027-04-01" })).statusCode).toBe(403);
    expect((await j(app, lea, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
    // Le responsable donne « replanifier » à Léa.
    await j(app, julien, "PUT", `/api/teams/${team.id}/members/${uid(db, "lea")}`, { role: "membre", perms: PERM.replanifier });
    expect((await j(app, lea, "PATCH", `/api/tasks/${t.id}`, { date: "2027-04-01" })).json().date).toBe("2027-04-01");
    expect((await j(app, lea, "PATCH", `/api/tasks/${t.id}`, { title: "piraté" })).statusCode).toBe(403);
    // Hors équipe : invisible (404), jamais 403.
    expect((await j(app, intrus, "GET", "/api/tasks")).json()).toEqual([]);
    expect((await j(app, intrus, "PATCH", `/api/tasks/${t.id}`, { title: "x" })).statusCode).toBe(404);
    expect((await j(app, intrus, "POST", "/api/tasks", { title: "x", teamId: team.id })).statusCode).toBe(404);
  });

  it("l'admin d'instance ne voit pas les tâches des équipes dont il n'est pas membre", async () => {
    const { app, admin, julien, team } = await world();
    await j(app, julien, "POST", "/api/tasks", { title: "Confidentiel", teamId: team.id });
    await j(app, julien, "POST", "/api/tasks", { title: "Perso" });
    expect((await j(app, admin, "GET", "/api/tasks")).json()).toEqual([]);
  });

  it("suppression d'équipe : les tâches restent à leur auteur", async () => {
    const { app, admin, julien, lea, team } = await world();
    await j(app, julien, "POST", "/api/tasks", { title: "Garde", teamId: team.id });
    expect((await j(app, admin, "DELETE", `/api/admin/teams/${team.id}`)).statusCode).toBe(204);
    expect((await j(app, julien, "GET", "/api/tasks")).json()[0]).toMatchObject({ title: "Garde", teamId: null });
    expect((await j(app, lea, "GET", "/api/tasks")).json()).toEqual([]);
  });

  it("annuaire (S-08) : identifiant numérique et nom affiché seulement ; 3 caractères ; ni identifiant de connexion ni compte de secours ; jokers SQL neutralisés", async () => {
    const { app, db, lea } = await world();
    db.prepare("UPDATE users SET first_name='Julien', last_name='Martin' WHERE username='julien'").run();
    const r = (await j(app, lea, "GET", "/api/users/search?q=jul")).json();
    expect(r).toEqual([{ id: uid(db, "julien"), displayName: "Julien Martin" }]);
    expect((await j(app, lea, "GET", "/api/users/search?q=julien%20mar")).json()).toHaveLength(1); // prénom et nom réunis
    // Recherche par identifiant de connexion : rien (l'annuaire ne sert pas à les deviner) ; comptes sans nom : absents.
    db.prepare("UPDATE users SET username='zq7xk' WHERE username='julien'").run();
    expect((await j(app, lea, "GET", "/api/users/search?q=zq7")).json()).toEqual([]);
    expect((await j(app, lea, "GET", "/api/users/search?q=int")).json()).toEqual([]); // « intrus », sans prénom ni nom
    // Compte de secours (admin local) exclu, même s'il porte un nom.
    db.prepare("UPDATE users SET first_name='Julia', last_name='Secours' WHERE username='admin'").run();
    db.prepare("INSERT INTO settings(key,value) VALUES('admin_local_id', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(uid(db, "admin")));
    expect((await j(app, lea, "GET", "/api/users/search?q=jul")).json().map((x: { displayName: string }) => x.displayName)).toEqual(["Julien Martin"]);
    expect((await j(app, lea, "GET", "/api/users/search?q=ju")).statusCode).toBe(400);
    expect((await j(app, lea, "GET", "/api/users/search?q=%25%25%25")).json()).toEqual([]);
    // Débit limité par compte : 30 recherches par minute.
    let last = 0;
    for (let i = 0; i < 30; i++) last = (await j(app, lea, "GET", "/api/users/search?q=mar")).statusCode;
    expect(last).toBe(429);
  });

  it("invitations : seule la personne invitée répond ; refus sans effet ; un tiers ne voit rien", async () => {
    const { app, db, admin, julien, lea, intrus, team } = await world();
    const inv = (await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "intrus"), role: "membre", perms: 1 })).json();
    expect((await j(app, intrus, "GET", "/api/invitations/mine")).json()).toMatchObject([{ teamName: "Juridique", invitedBy: "julien", role: "membre" }]);
    expect((await j(app, lea, "GET", "/api/invitations/mine")).json()).toEqual([]);
    expect((await j(app, lea, "POST", `/api/invitations/${inv.id}/accepter`)).statusCode).toBe(404);
    expect((await j(app, admin, "POST", `/api/invitations/${inv.id}/accepter`)).statusCode).toBe(404);
    expect((await j(app, lea, "GET", `/api/teams/${team.id}/invitations`)).statusCode).toBe(403);
    expect((await j(app, intrus, "GET", `/api/teams/${team.id}/invitations`)).statusCode).toBe(404);
    expect((await j(app, intrus, "POST", `/api/invitations/${inv.id}/pirater`)).statusCode).toBe(400);
    expect((await j(app, intrus, "POST", `/api/invitations/${inv.id}/refuser`)).statusCode).toBe(204);
    expect((await j(app, julien, "GET", `/api/teams/${team.id}`)).json().list.map((m: { username: string }) => m.username)).not.toContain("intrus");
    // Retrait d'une invitation par le gestionnaire.
    const again = (await j(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: uid(db, "intrus"), role: "membre", perms: 1 })).json();
    expect((await j(app, julien, "GET", `/api/teams/${team.id}/invitations`)).json()).toHaveLength(1);
    expect((await j(app, julien, "DELETE", `/api/teams/${team.id}/invitations/${again.id}`)).statusCode).toBe(204);
    expect((await j(app, intrus, "GET", "/api/invitations/mine")).json()).toEqual([]);
  });
});
