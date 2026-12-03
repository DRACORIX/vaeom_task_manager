import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureAdmin, initFirstAccessFlag, takeFirstAccess } from "../src/bootstrap.js";
import { openDb } from "../src/db.js";
import { migrate } from "../src/migrations.js";
import { setSetting } from "../src/settings.js";
import { rememberLocalAdmin } from "../src/users.js";
import { ORIGIN, auth, cookieOf, createUser, makeApp } from "./helpers.js";

const field = (txt: string, label: string) => txt.split("\n").find((l) => l.trim().startsWith(label))!.split(": ")[1]!.trim();

/** Application avec l'admin local créé comme à l'installation (sans prénom ni nom, identifiant technique). */
async function withLocalAdmin() {
  const { app, db } = await makeApp();
  await ensureAdmin(db, mkdtempSync(join(tmpdir(), "vaeom-nom-")));
  rememberLocalAdmin(db); // en production : fait par buildApp, après ensureAdmin
  return { app, db };
}

describe("admin local : nom lisible calculé par le serveur", () => {
  it("« Administrateur » partout où un nom est rendu, jamais son identifiant technique", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-nom-"));
    const { app, db } = await makeApp();
    setSetting(db, "inscription_ouverte", "1");
    await ensureAdmin(db, dir);
    rememberLocalAdmin(db);
    const txt = takeFirstAccess(dir)!;
    const username = field(txt, "Identifiant");
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password: field(txt, "Mot de passe") } });
    expect(r.json().displayName).toBe("Administrateur");
    const adm = { cookie: cookieOf(r), csrf: r.json().csrfToken as string };
    expect((await app.inject({ url: "/api/auth/me", headers: auth(adm) })).json().displayName).toBe("Administrateur");
    expect((await app.inject({ url: "/api/auth/personne", headers: auth(adm) })).json()).toMatchObject({ name: "Administrateur", initials: "A" });

    // Invitation d'équipe : « par Administrateur » dans l'invitation et la notification de l'invitée.
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN }, payload: { firstName: "Alice", lastName: "Durand", password: "Solide-Motdepasse-1" } });
    const alice = { cookie: cookieOf(reg), csrf: reg.json().csrfToken as string };
    const team = (await app.inject({ method: "POST", url: "/api/admin/teams", headers: auth(adm), payload: { name: "Juridique" } })).json();
    expect((await app.inject({ method: "POST", url: `/api/teams/${team.id}/invitations`, headers: auth(adm), payload: { userId: reg.json().id, role: "membre", perms: 1 } })).statusCode).toBe(201);
    const inv = (await app.inject({ url: "/api/invitations/mine", headers: auth(alice) })).json();
    expect(inv[0].invitedBy).toBe("Administrateur");
    const notifs = JSON.stringify((await app.inject({ url: "/api/notifications", headers: auth(alice) })).json());
    expect(notifs).toContain("Administrateur");
    expect(notifs).not.toContain(username);

    // Journal : nom lisible à côté de l'identifiant ; identifiant sans compte masqué (« (inconnu) »), sans nom.
    await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: "inconnu", password: "x" } });
    const audit = (await app.inject({ url: "/api/admin/audit", headers: auth(adm) })).json() as { action: string; actor: string | null; actorName: string | null }[];
    expect(audit.find((a) => a.action === "auth.connexion")).toMatchObject({ actor: username, actorName: "Administrateur" });
    expect(audit.find((a) => a.action === "compte.inscription")).toMatchObject({ actorName: "Alice Durand" });
    expect(audit.find((a) => a.action === "auth.echec")).toMatchObject({ actor: "(inconnu)", actorName: null });
    expect(JSON.stringify(audit)).not.toContain(`"inconnu"`);
  });

  it("un autre compte sans nom garde son identifiant (seul l'admin local devient « Administrateur »)", async () => {
    const { app, db } = await withLocalAdmin();
    const bob = await createUser(app, db, "bob");
    expect((await app.inject({ url: "/api/auth/me", headers: auth(bob) })).json().displayName).toBe("bob");
  });
});

describe("page de connexion : phrase « premier accès » tant que l'admin local ne s'est jamais connecté", () => {
  it("route publique : { open, firstAccess } et rien d'autre ; passe à false après la 1re connexion de l'admin local", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-pa-"));
    const { app, db } = await makeApp();
    setSetting(db, "inscription_ouverte", "1");
    // Sans admin local (base de test) : rien à afficher.
    expect((await app.inject({ url: "/api/auth/registration" })).json()).toEqual({ open: true, firstAccess: false });
    await ensureAdmin(db, dir);
    expect((await app.inject({ url: "/api/auth/registration" })).json()).toEqual({ open: true, firstAccess: true });
    const txt = takeFirstAccess(dir)!;
    // Une connexion échouée ou celle d'un autre compte ne change rien.
    await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: field(txt, "Identifiant"), password: "Mauvais-Motdepasse-1" } });
    await app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: ORIGIN }, payload: { firstName: "A", lastName: "B", password: "Solide-Motdepasse-1" } });
    expect((await app.inject({ url: "/api/auth/registration" })).json().firstAccess).toBe(true);
    const ok = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: field(txt, "Identifiant"), password: field(txt, "Mot de passe") } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ url: "/api/auth/registration" })).json()).toEqual({ open: true, firstAccess: false });
  });

  it("mise à jour d'une installation existante : une connexion passée de l'admin local (journal) suffit", () => {
    const db = openDb(":memory:");
    migrate(db, { dataDir: null, appVersion: "1.0.0" });
    db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES('techid','x','admin',?)").run(new Date().toISOString());
    db.prepare("INSERT INTO settings(key,value) VALUES('admin_local_id',(SELECT id FROM users WHERE username='techid'))").run();
    const flag = () => db.prepare("SELECT value FROM settings WHERE key='admin_local_connecte'").get();
    initFirstAccessFlag(db);
    expect(flag()).toEqual({ value: "0" }); // calculé une fois, mémorisé
    // Démarrages suivants : le résultat mémorisé suffit, le journal d'audit n'est plus relu.
    db.prepare("INSERT INTO audit(at,actor,action,ip,detail) VALUES(?,?,?,?,?)").run(new Date().toISOString(), "techid", "auth.connexion", "127.0.0.1", "");
    initFirstAccessFlag(db);
    expect(flag()).toEqual({ value: "0" });
    // Installation d'avant v0.16.0 (aucun résultat mémorisé) dont l'admin local s'est déjà connecté : lu dans le journal.
    db.prepare("DELETE FROM settings WHERE key='admin_local_connecte'").run();
    initFirstAccessFlag(db);
    expect(flag()).toEqual({ value: "1" });
  });
});
