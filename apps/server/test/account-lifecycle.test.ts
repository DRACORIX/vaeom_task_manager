import { describe, expect, it } from "vitest";
import { ORIGIN, auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const call = (app: App, s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const login = (app: App, username: string, password: string) =>
  app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password } });
const idOf = (db: Awaited<ReturnType<typeof makeApp>>["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const sess = (r: Awaited<ReturnType<typeof login>>): Session => ({ cookie: String(r.headers["set-cookie"]).split(";")[0]!, csrf: r.json().csrfToken });

describe("mot de passe temporaire", () => {
  it("compte créé par l'admin : tout est refusé tant que le mot de passe n'est pas changé", async () => {
    const { app } = await makeApp();
    const a = await setupAdmin(app);
    const { password } = (await call(app, a, "POST", "/api/admin/users", { firstName: "Léa", lastName: "Roux" })).json();
    const r = await login(app, "lea.roux", password);
    expect(r.json().mustChangePassword).toBe(true);
    const s = sess(r);
    expect((await call(app, s, "GET", "/api/auth/me")).json().mustChangePassword).toBe(true);
    for (const [m, u] of [["GET", "/api/tasks"], ["POST", "/api/tasks"], ["GET", "/api/auth/export"], ["GET", "/api/labels"]] as const) {
      const x = await call(app, s, m, u, m === "POST" ? { title: "x" } : undefined);
      expect(x.statusCode).toBe(403);
      expect(x.json().error).toMatch(/mot de passe temporaire/);
    }
    // Même mot de passe : refusé ; nouveau : accepté, puis tout est ouvert.
    expect((await call(app, s, "POST", "/api/auth/password", { current: password, next: password })).statusCode).toBe(400);
    // Changement : nouvelle session émise (S-23), l'ancienne ne sert plus.
    const ch = await call(app, s, "POST", "/api/auth/password", { current: password, next: "Nouveau-Motdepasse-9" });
    expect(ch.statusCode).toBe(200);
    expect((await call(app, s, "GET", "/api/auth/me")).statusCode).toBe(401);
    const s2 = sess(ch);
    expect((await call(app, s2, "GET", "/api/auth/me")).json().mustChangePassword).toBe(false);
    expect((await call(app, s2, "GET", "/api/tasks")).statusCode).toBe(200);
  });

  it("réinitialisation par l'admin : sessions fermées, déverrouillé, temporaire ; pas pour soi ni l'admin local ; utilisateur : 403", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const u = await createUser(app, db, "julie.petit");
    const id = idOf(db, "julie.petit");
    db.prepare("UPDATE users SET failed_logins=10, locked_until=? WHERE id=?").run(new Date(Date.now() + 9e5).toISOString(), id);
    expect((await call(app, u, "POST", `/api/admin/users/${idOf(db, "admin")}/reinitialiser-mdp`)).statusCode).toBe(403);
    const r = await call(app, a, "POST", `/api/admin/users/${id}/reinitialiser-mdp`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.json().user).toMatchObject({ locked: false, tempPassword: true });
    expect((await call(app, u, "GET", "/api/auth/me")).statusCode).toBe(401); // ancienne session fermée
    expect((await login(app, "julie.petit", "motdepasse-solide-2")).statusCode).toBe(401);
    expect((await login(app, "julie.petit", r.json().password)).json().mustChangePassword).toBe(true);
    expect((await call(app, a, "POST", `/api/admin/users/${idOf(db, "admin")}/reinitialiser-mdp`)).statusCode).toBe(400);
    db.prepare("INSERT INTO settings(key,value) VALUES('admin_local_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(id));
    expect((await call(app, a, "POST", `/api/admin/users/${id}/reinitialiser-mdp`)).json().error).toMatch(/clé de récupération/);
    expect((db.prepare("SELECT count(*) n FROM audit WHERE action='admin.mdp_reinitialise'").get() as { n: number }).n).toBe(1);
  });
});

describe("export des données", () => {
  it("la personne exporte les siennes ; l'admin exporte un compte (journalisé) ; jamais de secret ni de donnée d'autrui", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const u = await createUser(app, db, "paul.moreau");
    const other = await createUser(app, db, "autre.personne");
    const lab = (await call(app, u, "POST", "/api/labels", { name: "Client", icon: "briefcase", fill: null, outline: "#2E6538", pattern: "hachures", patternColor: "#2E6538", text: "auto" })).json();
    await call(app, u, "POST", "/api/tasks", { title: "Ma tâche", labelIds: [lab.id], reminders: [{ anchor: "maintenant", urgency: "normal" }] });
    await call(app, other, "POST", "/api/tasks", { title: "Tâche d'autrui" });
    const mine = await call(app, u, "GET", "/api/auth/export");
    expect(mine.statusCode).toBe(200);
    expect(mine.headers["cache-control"]).toBe("no-store");
    const e = mine.json();
    expect(e).toMatchObject({ format: "vaeom-export", version: 1, profile: { username: "paul.moreau" } });
    expect(e.tasks).toHaveLength(1);
    expect(e.tasks[0]).toMatchObject({ title: "Ma tâche", labels: ["Client"] });
    expect(e.tasks[0].reminders).toHaveLength(1);
    const raw = JSON.stringify(e);
    expect(raw).not.toMatch(/password|hash|csrf|Tâche d'autrui/i);
    expect((await call(app, u, "GET", `/api/admin/users/${idOf(db, "autre.personne")}/export`)).statusCode).toBe(403);
    const byAdmin = await call(app, a, "GET", `/api/admin/users/${idOf(db, "paul.moreau")}/export`);
    expect(byAdmin.json().tasks[0].title).toBe("Ma tâche");
    expect((db.prepare("SELECT detail FROM audit WHERE action='admin.compte_exporte'").get() as { detail: string }).detail).toBe("paul.moreau");
  });
});

describe("suppression de compte", () => {
  it("tâches personnelles supprimées, tâches d'équipe confiées à un membre de chaque équipe, confirmation par l'identifiant", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const u = await createUser(app, db, "partant.durand");
    await createUser(app, db, "reprend.martin");
    await createUser(app, db, "horsequipe.leroy");
    await createUser(app, db, "lecteur.simple");
    const [uid, rid, hid, vid] = ["partant.durand", "reprend.martin", "horsequipe.leroy", "lecteur.simple"].map((n) => idOf(db, n));
    const team = (await call(app, a, "POST", "/api/admin/teams", { name: "Compta" })).json();
    for (const id of [uid, rid]) await call(app, a, "PUT", `/api/teams/${team.id}/members/${id}`, { role: "membre", perms: 31 });
    await call(app, a, "PUT", `/api/teams/${team.id}/members/${vid}`, { role: "membre", perms: 1 }); // voir seulement : pas repreneur
    await call(app, u, "POST", "/api/tasks", { title: "Perso" });
    const shared = (await call(app, u, "POST", "/api/tasks", { title: "Bilan", teamId: team.id })).json();
    expect(shared.teamId).toBe(team.id);

    const im = (await call(app, a, "GET", `/api/admin/users/${uid}/suppression`)).json();
    expect(im.personalTasks).toBe(1);
    expect(im.teamTasks).toEqual([{ teamId: team.id, team: "Compta", count: 1 }]);
    expect(im.candidates.map((c: { id: number }) => c.id)).toEqual([rid]); // ni l'admin, ni hors équipe, ni simple lecteur

    const del = (b: Record<string, unknown>) => call(app, a, "DELETE", `/api/admin/users/${uid}`, b);
    expect((await del({ confirm: "mauvais" })).statusCode).toBe(400);
    expect((await del({ confirm: "partant.durand" })).json().error).toMatch(/reprend/);
    expect((await del({ confirm: "partant.durand", transferTo: hid })).statusCode).toBe(400);
    expect((await del({ confirm: "partant.durand", transferTo: vid })).statusCode).toBe(400); // pas d'élévation de droits
    expect((await del({ confirm: "partant.durand", transferTo: rid, extra: 1 })).statusCode).toBe(400);
    expect((await del({ confirm: "partant.durand", transferTo: rid })).statusCode).toBe(204);

    expect(db.prepare("SELECT 1 FROM users WHERE id=?").get(uid!)).toBeUndefined();
    expect(db.prepare("SELECT title, owner_id FROM tasks").all()).toEqual([{ title: "Bilan", owner_id: rid }]);
    expect((db.prepare("SELECT detail FROM audit WHERE action='admin.compte_supprime'").get() as { detail: string }).detail).toMatch(/partant.durand : 1 .*1 .*Martin|reprend/);
  });

  it("refusée : soi-même, l'admin local, le dernier admin actif, un utilisateur non admin", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const u = await createUser(app, db, "simple.user");
    const aid = idOf(db, "admin");
    expect((await call(app, a, "DELETE", `/api/admin/users/${aid}`, { confirm: "admin" })).statusCode).toBe(400);
    expect((await call(app, u, "DELETE", `/api/admin/users/${aid}`, { confirm: "admin" })).statusCode).toBe(403);
    await createUser(app, db, "admin2", "motdepasse-solide-3", "admin");
    const id2 = idOf(db, "admin2");
    db.prepare("INSERT INTO settings(key,value) VALUES('admin_local_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(id2));
    expect((await call(app, a, "DELETE", `/api/admin/users/${id2}`, { confirm: "admin2" })).json().error).toMatch(/local/);
    expect((await call(app, a, "DELETE", `/api/admin/users/99999`, { confirm: "x" })).statusCode).toBe(404);
  });
});
