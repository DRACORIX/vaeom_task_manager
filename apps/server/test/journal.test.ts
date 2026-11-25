import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { JOURNAL_SCHEMA, openJournal } from "../src/journal.js";
import { ORIGIN, auth, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const get = (app: App, s: { cookie: string; csrf: string }, url: string) => app.inject({ method: "GET", url, headers: auth(s) });
/** Tout le contenu texte du journal (pour vérifier qu'aucun secret n'y entre). */
function dump(app: App) {
  app.journal.flush();
  const jdb = app.journal.read();
  return JSON.stringify([jdb.prepare("SELECT * FROM requests").all(), jdb.prepare("SELECT * FROM events").all()]);
}

describe("journal des requêtes (journal.db)", () => {
  it("chaque requête : route paramétrée, statut, compte, jamais l'URL brute ni la query string ni les secrets", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    await app.inject({ method: "GET", url: "/api/teams/123456?jeton=SECRET-QS", headers: auth(admin) });
    await app.inject({ method: "GET", url: "/api/tasks?from=2027-01-01&to=2027-01-02" }); // anonyme : 401
    await app.inject({ method: "GET", url: "/api/inexistante/SECRET-URL" });
    // Écriture différée : rien n'est écrit pendant la requête.
    expect(app.journal.pending).toBeGreaterThan(0);
    const all = dump(app);
    for (const secret of ["SECRET-QS", "SECRET-URL", "123456", "motdepasse-solide-1", admin.csrf, admin.cookie.split("=")[1]!]) expect(all).not.toContain(secret);
    const rows = app.journal.read().prepare("SELECT method, route, status, user_id, ip FROM requests ORDER BY id").all() as { method: string; route: string; status: number; user_id: number | null; ip: string }[];
    expect(rows).toContainEqual(expect.objectContaining({ method: "GET", route: "/api/teams/:id", status: 404, user_id: 1 }));
    expect(rows).toContainEqual(expect.objectContaining({ route: "/api/tasks", status: 401, user_id: null }));
    expect(rows).toContainEqual(expect.objectContaining({ route: "(introuvable)", status: 404 }));
    expect(rows.every((r) => r.ip === "127.0.0.1")).toBe(true);
  });

  it("connexions : réussie, échouée (identifiant d'un compte existant seulement, jamais le mot de passe), verrouillage, déconnexion", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await createUser(app, db, "alice");
    const long = "MotDePasseCollePourLIdentifiant-0123456789-abcdefghij";
    await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username: long, password: "SECRET-MDP-123" } });
    for (let i = 0; i < 10; i++) await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, "x-forwarded-for": `10.0.0.${i}` }, payload: { username: "alice", password: "faux-mot-de-passe" } });
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: auth(admin) });
    const all = dump(app);
    expect(all).not.toContain("SECRET-MDP-123");
    expect(all).not.toContain(long);
    const ev = app.journal.read().prepare("SELECT action, actor, user_id FROM events ORDER BY id").all() as { action: string; actor: string | null; user_id: number | null }[];
    expect(ev.map((e) => e.action)).toEqual(expect.arrayContaining(["auth.connexion", "auth.echec", "auth.verrouillage", "auth.deconnexion"]));
    // Identifiant sans compte : masqué (peut être un mot de passe mal placé) ; celui d'un compte existant est gardé.
    expect(ev.find((e) => e.action === "auth.echec")!.actor).toBe("(inconnu)");
    expect(ev.filter((e) => e.action === "auth.echec").map((e) => e.actor)).toContain("alice");
    expect(ev.find((e) => e.action === "auth.deconnexion")!.user_id).toBe(1);
  });

  it("API : administrateur et sous-administrateur seulement (comme la page Journal)", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const sub = await createUser(app, db, "sous");
    db.prepare("UPDATE users SET sub_admin=1 WHERE username='sous'").run();
    for (const url of ["/api/admin/journal/requetes", "/api/admin/journal/evenements"]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
      expect((await get(app, alice, url)).statusCode).toBe(403);
      expect((await get(app, sub, url)).statusCode).toBe(200);
      expect((await get(app, admin, url)).statusCode).toBe(200);
    }
  });

  it("filtres validés par le serveur ; bornes strictes", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const bad = [
      "statut=6xx", "statut=42", "statut=4XX", "limite=0", "limite=201", "methode=TRACE", "avant=-1", "avant=abc",
      "du=hier", "du=2027-01-01", "ip=1.2.3.4%3Bx", "route=%25", "route=api", "inconnu=1", "utilisateur=" + "a".repeat(65),
      "du=2027-01-02T00:00:00Z&au=2027-01-01T00:00:00Z",
    ];
    for (const q of bad) expect((await get(app, admin, `/api/admin/journal/requetes?${q}`)).statusCode, q).toBe(400);
    expect((await get(app, admin, "/api/admin/journal/evenements?action=auth%25")).statusCode).toBe(400);
  });

  it("filtres : méthode, statut (exact ou classe), route, utilisateur, anonyme, IP, période ; pagination par curseur", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    await app.inject({ method: "GET", url: "/api/teams/1", headers: auth(alice) }); // 404
    await app.inject({ method: "POST", url: "/api/tasks", headers: auth(alice), payload: { title: "Une tâche" } }); // 201
    await app.inject({ method: "GET", url: "/api/notifications" }); // anonyme 401
    const q = async (s: string) => (await get(app, admin, `/api/admin/journal/requetes?${s}`)).json() as { items: { route: string; status: number; method: string; user: string | null; userId: number | null }[]; next: number | null };
    expect((await q("methode=POST&utilisateur=alice")).items.map((r) => r.route)).toEqual(["/api/tasks"]);
    expect((await q("statut=404&utilisateur=ALICE")).items.map((r) => r.route)).toEqual(["/api/teams/:id"]);
    expect((await q("statut=2xx&utilisateur=alice")).items.every((r) => r.status >= 200 && r.status < 300)).toBe(true);
    expect((await q("route=/api/teams/&utilisateur=alice")).items.map((r) => r.route)).toEqual(["/api/teams/:id"]);
    const anon = (await q("utilisateur=anonyme")).items;
    expect(anon.length).toBeGreaterThan(0);
    expect(anon.every((r) => r.userId === null && r.user === null)).toBe(true);
    expect((await q("utilisateur=personne")).items).toEqual([]);
    expect((await q("utilisateur=alice")).items[0]!.user).toBe("alice");
    expect((await q("ip=10.9.9.9")).items).toEqual([]);
    expect((await q("ip=127.0.0.1")).items.length).toBeGreaterThan(0);
    expect((await q("du=2000-01-01T00:00:00Z&au=2000-12-31T23:59:59Z")).items).toEqual([]);
    expect((await q(`du=${encodeURIComponent(new Date(Date.now() - 60e3).toISOString())}`)).items.length).toBeGreaterThan(0);
    // Pagination : pages disjointes, ordre décroissant, fin signalée par next = null.
    const seen = new Set<number>();
    let cursor: number | null = null;
    let pages = 0;
    do {
      const r = (await get(app, admin, `/api/admin/journal/requetes?limite=2${cursor ? `&avant=${cursor}` : ""}`)).json() as { items: { id: number }[]; next: number | null };
      for (const it of r.items) {
        expect(seen.has(it.id)).toBe(false);
        seen.add(it.id);
      }
      cursor = r.next;
      pages++;
    } while (cursor && pages < 50);
    expect(pages).toBeGreaterThan(2);
    // Événements : filtre par début de code et par personne (identifiant tenté compris).
    const ev = (await get(app, admin, "/api/admin/journal/evenements?action=auth.&utilisateur=alice")).json() as { items: { action: string; actor: string }[] };
    expect(ev.items.map((e) => e.action)).toEqual(["auth.connexion"]);
  });

  it("file bornée : les entrées en trop sont comptées et la perte est journalisée", () => {
    const j = openJournal(null, { days: 90, maxRows: 1000, queueMax: 3 });
    for (let i = 0; i < 5; i++) j.request({ method: "GET", route: "/x", status: 200, ms: 1, userId: null, ip: null, size: null });
    expect(j.lost).toBe(2);
    j.flush();
    const db = j.read();
    expect((db.prepare("SELECT count(*) n FROM requests").get() as { n: number }).n).toBe(3);
    expect(db.prepare("SELECT action, detail FROM events").all()).toEqual([{ action: "journal.pertes", detail: "2 entrée(s) non journalisée(s) : file pleine ou journal plein" }]);
    j.close();
  });

  it("rétention : plus vieux que N jours ET plafond de lignes, purgés par lots", () => {
    const j = openJournal(null, { days: 90, maxRows: 1000 });
    const db = j.read();
    const ins = db.prepare("INSERT INTO requests(at,method,route,status,ms) VALUES(?,'GET','/x',200,1)");
    const old = new Date(Date.now() - 91 * 864e5).toISOString();
    const recent = new Date().toISOString();
    db.exec("BEGIN");
    for (let i = 0; i < 300; i++) ins.run(old);
    for (let i = 0; i < 1500; i++) ins.run(recent);
    db.exec("COMMIT");
    db.prepare("INSERT INTO events(at,action) VALUES(?,'auth.connexion')").run(old);
    j.prune();
    expect((db.prepare("SELECT count(*) n FROM requests").get() as { n: number }).n).toBe(1000);
    expect((db.prepare("SELECT count(*) n FROM requests WHERE at < ?").get(recent) as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT count(*) n FROM events").get() as { n: number }).n).toBe(0);
    expect(j.prune()).toBe(0); // rien de plus : arrêt dès le premier lot incomplet
    j.close();
  });

  describe("fichier", () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-journal-"));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it("crée journal.db en WAL au schéma courant ; un journal d'un schéma plus récent est mis de côté, jamais bloquant", () => {
      const file = join(dir, "journal.db");
      const j = openJournal(file, { days: 90, maxRows: 1000 });
      j.event({ action: "test", userId: null, actor: null, ip: null, detail: "" });
      j.close();
      const raw = new DatabaseSync(file);
      expect((raw.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal");
      expect((raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(JOURNAL_SCHEMA);
      raw.exec("PRAGMA user_version=99");
      raw.close();
      const j2 = openJournal(file, { days: 90, maxRows: 1000 });
      expect(j2.enabled).toBe(true);
      expect((j2.read().prepare("SELECT count(*) n FROM events").get() as { n: number }).n).toBe(0);
      j2.close();
      expect(readdirSync(dir).some((f) => /^journal\.db\.\d+\.ecarte$/.test(f))).toBe(true);
    });
  });
});
