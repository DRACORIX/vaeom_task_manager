import { describe, expect, it } from "vitest";
import { ORIGIN, auth, cookieOf, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
/** Nouvelle connexion (le changement de rôle ferme les sessions de la personne, S-23). */
async function relog(app: Ctx["app"], username: string, password = "motdepasse-solide-2"): Promise<Session> {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password } });
  return { cookie: cookieOf(r), csrf: r.json().csrfToken };
}

describe("sous-administrateurs (ADR-004)", () => {
  it("seul l'administrateur nomme ou révoque ; effet immédiat sur la session", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    let sa = await createUser(app, db, "sous.admin");
    const other = await createUser(app, db, "autre.user");
    const saId = idOf(db, "sous.admin");
    const otherId = idOf(db, "autre.user");

    expect((await call(app, sa, "GET", "/api/admin/users")).statusCode).toBe(403);
    expect((await call(app, other, "POST", `/api/admin/users/${saId}/role`, { role: "sous_admin" })).statusCode).toBe(403);
    expect((await call(app, admin, "POST", `/api/admin/users/${saId}/role`, { role: "admin" })).statusCode).toBe(400); // jamais admin par l'API
    const r = await call(app, admin, "POST", `/api/admin/users/${saId}/role`, { role: "sous_admin" });
    expect(r.json()).toMatchObject({ role: "sous_admin" });
    // Sessions de la personne fermées au changement de rôle (S-23) : elle se reconnecte avec son nouveau rôle.
    expect((await call(app, sa, "GET", "/api/auth/me")).statusCode).toBe(401);
    sa = await relog(app, "sous.admin");
    expect((await call(app, sa, "GET", "/api/auth/me")).json().role).toBe("sous_admin");

    // Un sous-admin ne nomme personne et ne touche pas aux réglages de l'instance.
    expect((await call(app, sa, "POST", `/api/admin/users/${otherId}/role`, { role: "sous_admin" })).statusCode).toBe(403);
    for (const [m, u] of [["GET", "/api/admin/settings"], ["GET", "/api/admin/holidays"], ["GET", "/api/admin/update"]] as const)
      expect((await call(app, sa, m, u)).statusCode).toBe(403);
    expect((await call(app, sa, "PUT", "/api/admin/settings", { registrationOpen: false })).statusCode).toBe(403);
    // L'administrateur ne change pas son propre rôle ni celui d'un administrateur.
    const adminId = (await call(app, admin, "GET", "/api/auth/me")).json().id;
    expect((await call(app, admin, "POST", `/api/admin/users/${adminId}/role`, { role: "user" })).statusCode).toBe(400);

    // Révocation : la session est fermée ; reconnecté, plus aucun accès.
    await call(app, admin, "POST", `/api/admin/users/${saId}/role`, { role: "user" });
    expect((await call(app, sa, "GET", "/api/admin/users")).statusCode).toBe(401);
    sa = await relog(app, "sous.admin");
    expect((await call(app, sa, "GET", "/api/admin/users")).statusCode).toBe(403);
    const log = (await call(app, admin, "GET", "/api/admin/audit")).json();
    const actions = (Array.isArray(log) ? log : log.items).map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["admin.sous_admin_nomme", "admin.sous_admin_revoque"]));
  });

  it("gère les comptes utilisateurs, les équipes et le journal ; jamais un compte d'administration", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await createUser(app, db, "sous.admin");
    await createUser(app, db, "sous.deux");
    await createUser(app, db, "simple.user");
    const saId = idOf(db, "sous.admin");
    const sa2Id = idOf(db, "sous.deux");
    const userId = idOf(db, "simple.user");
    for (const id of [saId, sa2Id]) await call(app, admin, "POST", `/api/admin/users/${id}/role`, { role: "sous_admin" });
    const sa = await relog(app, "sous.admin");
    const adminId = (await call(app, admin, "GET", "/api/auth/me")).json().id;

    // Comptes utilisateurs : créer, réinitialiser, désactiver, réactiver, exporter, supprimer.
    const created = await call(app, sa, "POST", "/api/admin/users", { firstName: "Nina", lastName: "Neuve", email: "" });
    expect(created.statusCode).toBe(201);
    expect(created.json().user.role).toBe("user");
    expect((await call(app, sa, "POST", `/api/admin/users/${userId}/reinitialiser-mdp`)).statusCode).toBe(200);
    expect((await call(app, sa, "POST", `/api/admin/users/${userId}/desactiver`)).json().disabled).toBe(true);
    expect((await call(app, sa, "POST", `/api/admin/users/${userId}/reactiver`)).json().disabled).toBe(false);
    expect((await call(app, sa, "GET", `/api/admin/users/${userId}/export`)).statusCode).toBe(200);
    expect((await call(app, sa, "DELETE", `/api/admin/users/${created.json().user.id}`, { confirm: created.json().user.username })).statusCode).toBe(204);

    // Comptes d'administration (admin, autre sous-admin) : refusé partout, côté serveur.
    for (const target of [adminId, sa2Id]) {
      for (const [m, u, body] of [
        ["POST", `/api/admin/users/${target}/desactiver`],
        ["POST", `/api/admin/users/${target}/deverrouiller`],
        ["POST", `/api/admin/users/${target}/reinitialiser-mdp`],
        ["GET", `/api/admin/users/${target}/export`],
        ["GET", `/api/admin/users/${target}/suppression`],
        ["DELETE", `/api/admin/users/${target}`, { confirm: "x" }],
      ] as [ "GET" | "POST" | "DELETE", string, Record<string, unknown>?][])
        expect((await call(app, sa, m, u, body)).statusCode, `${m} ${u}`).toBe(403);
    }
    // L'administrateur, lui, gère un sous-admin.
    expect((await call(app, admin, "POST", `/api/admin/users/${sa2Id}/desactiver`)).statusCode).toBe(200);

    // Équipes : créer, nommer un responsable, supprimer ; journal lisible.
    const team = await call(app, sa, "POST", "/api/admin/teams", { name: "Paie" });
    expect(team.statusCode).toBe(201);
    // Compte dont il vient de réinitialiser le mot de passe : refusé (S-10) ; un autre compte : permis.
    const recent = await call(app, sa, "PUT", `/api/teams/${team.json().id}/members/${userId}`, { role: "responsable", perms: 63 });
    expect(recent.statusCode).toBe(403);
    expect(recent.json().error).toContain("moins de 7 jours");
    await createUser(app, db, "autre.user");
    expect((await call(app, sa, "PUT", `/api/teams/${team.json().id}/members/${idOf(db, "autre.user")}`, { role: "responsable", perms: 63 })).statusCode).toBe(200);
    expect((await call(app, sa, "GET", "/api/admin/teams")).json()).toHaveLength(1);
    expect((await call(app, sa, "GET", "/api/admin/audit")).statusCode).toBe(200);
    expect((await call(app, sa, "DELETE", `/api/admin/teams/${team.json().id}`)).statusCode).toBe(204);
  });

  it("équipes : pas d’accès au contenu pour soi, pas d’action sur un compte d’administration, pas de reprise pour soi", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await createUser(app, db, "sous.admin");
    await createUser(app, db, "sous.deux");
    const u = await createUser(app, db, "simple.user");
    const [saId, sa2Id, uId] = ["sous.admin", "sous.deux", "simple.user"].map((n) => idOf(db, n));
    for (const id of [saId, sa2Id]) await call(app, admin, "POST", `/api/admin/users/${id}/role`, { role: "sous_admin" });
    const sa = await relog(app, "sous.admin");
    const adminId = (await call(app, admin, "GET", "/api/auth/me")).json().id;
    const team = (await call(app, sa, "POST", "/api/admin/teams", { name: "Juridique" })).json();
    // Se donner accès : refusé (ajout direct, invitation à soi).
    expect((await call(app, sa, "PUT", `/api/teams/${team.id}/members/${saId}`, { role: "responsable", perms: 63 })).statusCode).toBe(403);
    expect((await call(app, sa, "POST", `/api/teams/${team.id}/invitations`, { userId: saId, role: "membre", perms: 1 })).statusCode).toBe(403);
    // Admin ou sous-admin : pas d’ajout direct ni de retrait ; l’invitation (avec accord) reste possible.
    for (const id of [adminId, sa2Id]) expect((await call(app, sa, "PUT", `/api/teams/${team.id}/members/${id}`, { role: "membre", perms: 1 })).statusCode).toBe(403);
    // L'administrateur ne s'ajoute pas lui-même non plus (S-11) : membre posé directement en base pour la suite.
    expect((await call(app, admin, "PUT", `/api/teams/${team.id}/members/${adminId}`, { role: "responsable", perms: 63 })).statusCode).toBe(403);
    db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,'responsable',255,?)").run(team.id, adminId, new Date().toISOString());
    expect((await call(app, sa, "DELETE", `/api/teams/${team.id}/members/${adminId}`)).statusCode).toBe(403);
    expect((await call(app, sa, "POST", `/api/teams/${team.id}/invitations`, { userId: sa2Id, role: "membre", perms: 1 })).statusCode).toBe(201);
    // Un utilisateur : ajout direct permis.
    expect((await call(app, sa, "PUT", `/api/teams/${team.id}/members/${uId}`, { role: "membre", perms: 31 })).statusCode).toBe(200);
    // Reprise des tâches d’un compte supprimé : jamais pour soi (même avec « modifier », donné ici par l’admin).
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${saId}`, { role: "membre", perms: 31 });
    await call(app, u, "POST", "/api/tasks", { title: "Dossier", teamId: team.id });
    expect((await call(app, sa, "DELETE", `/api/admin/users/${uId}`, { confirm: "simple.user", transferTo: saId })).statusCode).toBe(403);
    expect((await call(app, sa, "DELETE", `/api/admin/users/${uId}`, { confirm: "simple.user", transferTo: adminId })).statusCode).toBe(204);
    // Export : rôle réel.
    expect((await call(app, admin, "GET", `/api/admin/users/${saId}/export`)).json().profile.role).toBe("sous_admin");
  });
});

