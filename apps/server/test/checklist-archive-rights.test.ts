import { MAX_CHECKLIST, MAX_CHECKLIST_TEXT, PERM } from "@vaeom/shared";
import { describe, expect, it, vi } from "vitest";
import { sweepArchives } from "../src/archive.js";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Item = { id: number; text: string; done: boolean };
type T = { id: number; checklist: Item[]; canCheck: boolean; canEdit: boolean; canArchive: boolean; archivedAt: string | null; date: string | null };
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(s), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const DAY = 86_400_000;
const later = (ms: number) => new Date(Date.now() + ms);
const texts = (t: T) => t.checklist.map((c) => `${c.text}${c.done ? "✓" : ""}`);

/**
 * Équipe Compta : alice (voir, ajouter, modifier), bob (voir, ajouter : pas « modifier »), carl (voir seulement, attribué
 * aux tâches d'alice). Équipe Achats : dave. zoe : hors équipe.
 */
async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const s = { alice: await createUser(app, db, "alice"), bob: await createUser(app, db, "bob"), carl: await createUser(app, db, "carl"), dave: await createUser(app, db, "dave"), zoe: await createUser(app, db, "zoe") };
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
  const other = (await call(app, admin, "POST", "/api/admin/teams", { name: "Achats" })).json() as { id: number };
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.modifier });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: PERM.voir | PERM.ajouter });
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "carl")}`, { role: "membre", perms: PERM.voir });
  await call(app, admin, "PUT", `/api/teams/${other.id}/members/${idOf(db, "dave")}`, { role: "membre", perms: 127 });
  return { ...ctx, admin, ...s, team, other };
}

describe("listes de contrôle", () => {
  it("une tâche peut n'être qu'une liste, sans date ; l'ordre du tableau fait foi ; les éléments gardés gardent leur id", async () => {
    const { app, db, alice } = await setup();
    const res = await call(app, alice, "POST", "/api/tasks", { title: "Courses", checklist: [{ text: "  pain " }, { text: "lait", done: true }, { text: "œufs" }] });
    expect(res.statusCode).toBe(201);
    const t = res.json() as T;
    expect(t.date).toBeNull();
    expect(texts(t)).toEqual(["pain", "lait✓", "œufs"]);
    expect(t).toMatchObject({ canCheck: true, canArchive: true });
    // Sans période, la liste sans date figure parmi mes tâches.
    expect((await call(app, alice, "GET", "/api/tasks")).json().map((x: T) => x.id)).toContain(t.id);
    const [pain, lait, oeufs] = t.checklist as [Item, Item, Item];
    const doneAt = (db.prepare("SELECT done_at, done_by FROM task_checklist_items WHERE id=?").get(lait.id) as { done_at: string; done_by: number });
    expect(doneAt.done_by).toBe(idOf(db, "alice"));
    // Réordonner, renommer, supprimer, ajouter en une fois.
    const u = (await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: oeufs.id, text: "œufs bio" }, { id: lait.id, text: "lait", done: true }, { text: "beurre" }] })).json() as T;
    expect(texts(u)).toEqual(["œufs bio", "lait✓", "beurre"]);
    expect(u.checklist.slice(0, 2).map((c) => c.id)).toEqual([oeufs.id, lait.id]);
    expect(db.prepare("SELECT count(*) n FROM task_checklist_items WHERE id=?").get(pain.id)).toEqual({ n: 0 });
    // Coche inchangée : son horodatage reste celui d'origine (posé par le serveur).
    expect(db.prepare("SELECT done_at, done_by FROM task_checklist_items WHERE id=?").get(lait.id)).toEqual(doneAt);
    // Liste vidée.
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [] })).json().checklist).toEqual([]);
    // Tâche supprimée : ses éléments aussi (ON DELETE CASCADE).
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ text: "x" }] });
    await call(app, alice, "DELETE", `/api/tasks/${t.id}`);
    expect(db.prepare("SELECT count(*) n FROM task_checklist_items WHERE task_id=?").get(t.id)).toEqual({ n: 0 });
  });

  it("entrées hostiles : élément d'une autre tâche ou d'une autre personne, doublon, 51 éléments, 201 caractères, id à la création", async () => {
    const { app, db, alice, zoe } = await setup();
    const a = (await call(app, alice, "POST", "/api/tasks", { title: "A", checklist: [{ text: "a1" }] })).json() as T;
    const b = (await call(app, alice, "POST", "/api/tasks", { title: "B", checklist: [{ text: "b1" }] })).json() as T;
    const z = (await call(app, zoe, "POST", "/api/tasks", { title: "Z", checklist: [{ text: "z1" }] })).json() as T;
    const bad = async (body: unknown, id = a.id) => {
      const r = await call(app, alice, "PATCH", `/api/tasks/${id}`, body);
      expect(r.statusCode, JSON.stringify(body).slice(0, 80)).toBe(400);
      return r.json().error as string;
    };
    expect(await bad({ checklist: [{ id: b.checklist[0]!.id, text: "volé" }] })).toContain("n'appartient pas");
    expect(await bad({ checklist: [{ id: z.checklist[0]!.id, text: "volé" }] })).toContain("n'appartient pas");
    expect(await bad({ checklist: [{ id: a.checklist[0]!.id, text: "x" }, { id: a.checklist[0]!.id, text: "y" }] })).toContain("deux fois");
    await bad({ checklist: Array.from({ length: MAX_CHECKLIST + 1 }, (_, i) => ({ text: `e${i}` })) });
    await bad({ checklist: [{ text: "x".repeat(MAX_CHECKLIST_TEXT + 1) }] });
    await bad({ checklist: [{ text: "   " }] });
    await bad({ checklist: [{ text: "x", doneAt: "2020-01-01T00:00:00.000Z" }] }); // champ inconnu : refusé
    await bad({ checklist: [{ id: -1, text: "x" }] });
    await bad({ checklist: "pas un tableau" });
    // Création : aucun identifiant n'est valable.
    expect((await call(app, alice, "POST", "/api/tasks", { title: "C", checklist: [{ id: a.checklist[0]!.id, text: "x" }] })).statusCode).toBe(400);
    // 50 éléments de 200 caractères : acceptés.
    const max = await call(app, alice, "PATCH", `/api/tasks/${a.id}`, { checklist: Array.from({ length: MAX_CHECKLIST }, () => ({ text: "x".repeat(MAX_CHECKLIST_TEXT) })) });
    expect(max.statusCode).toBe(200);
    expect(max.json().checklist).toHaveLength(MAX_CHECKLIST);
    // Rien n'a bougé ailleurs.
    expect(db.prepare("SELECT task_id, text FROM task_checklist_items WHERE task_id IN (?,?) ORDER BY id").all(b.id, z.id)).toEqual([{ task_id: b.id, text: "b1" }, { task_id: z.id, text: "z1" }]);
    // La tâche d'une autre personne : invisible (404), même pour cocher.
    expect((await call(app, alice, "PATCH", `/api/tasks/${z.id}`, { checklist: [] })).statusCode).toBe(404);
    expect((await call(app, alice, "PATCH", `/api/tasks/${z.id}/checklist/${z.checklist[0]!.id}`, { done: true })).statusCode).toBe(404);
    // Élément d'une autre tâche par la route de coche : 404.
    expect((await call(app, alice, "PATCH", `/api/tasks/${a.id}/checklist/${b.checklist[0]!.id}`, { done: true })).statusCode).toBe(404);
    expect((await call(app, alice, "PATCH", `/api/tasks/${a.id}/checklist/abc`, { done: true })).statusCode).toBe(404);
    expect((await call(app, alice, "PATCH", `/api/tasks/${b.id}/checklist/${b.checklist[0]!.id}`, { done: "oui" })).statusCode).toBe(400);
    expect((await call(app, alice, "PATCH", `/api/tasks/${b.id}/checklist/${b.checklist[0]!.id}`, { done: true, by: 1 })).statusCode).toBe(400);
  });

  it("droits : cocher = modifier OU personne attribuée ; changer le contenu = modifier ; hors équipe ou autre équipe = 404", async () => {
    const { app, db, alice, bob, carl, dave, zoe, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Clôture", teamId: team.id, assigneeIds: [idOf(db, "carl")], checklist: [{ text: "relevés" }, { text: "rapprochement" }] })).json() as T;
    const [i1, i2] = t.checklist as [Item, Item];
    const seen = async (s: Session) => ((await call(app, s, "GET", `/api/tasks?team=${team.id}`)).json() as T[]).find((x) => x.id === t.id)!;
    // carl : voir seulement, mais attribué → il coche, sans pouvoir modifier ni archiver.
    expect(await seen(carl)).toMatchObject({ canCheck: true, canEdit: false, canArchive: false });
    const r1 = await call(app, carl, "PATCH", `/api/tasks/${t.id}/checklist/${i1.id}`, { done: true });
    expect(r1.statusCode).toBe(200);
    expect(texts(r1.json())).toEqual(["relevés✓", "rapprochement"]);
    expect(db.prepare("SELECT done_by FROM task_checklist_items WHERE id=?").get(i1.id)).toEqual({ done_by: idOf(db, "carl") });
    // Par la modification de tâche : coches seules, permises ; contenu, refusé.
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i1.id, text: "relevés", done: true }, { id: i2.id, text: "rapprochement", done: true }] })).statusCode).toBe(200);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { status: "fait", checklist: [{ id: i1.id, text: "relevés", done: false }, { id: i2.id, text: "rapprochement", done: true }] })).statusCode).toBe(200);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i1.id, text: "renommé", done: false }, { id: i2.id, text: "rapprochement", done: true }] })).statusCode).toBe(403);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i2.id, text: "rapprochement", done: true }, { id: i1.id, text: "relevés" }] })).statusCode).toBe(403); // ordre
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i1.id, text: "relevés" }] })).statusCode).toBe(403); // suppression
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { title: "x", checklist: [{ id: i1.id, text: "relevés" }, { id: i2.id, text: "rapprochement", done: true }] })).statusCode).toBe(403);
    // bob : membre sans « modifier » ni attribution → ni coche ni contenu.
    expect(await seen(bob)).toMatchObject({ canCheck: false, canEdit: false });
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}/checklist/${i1.id}`, { done: true })).statusCode).toBe(403);
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i1.id, text: "relevés", done: true }, { id: i2.id, text: "rapprochement", done: true }] })).statusCode).toBe(403);
    // alice : « modifier » → tout.
    expect(await seen(alice)).toMatchObject({ canCheck: true, canEdit: true, canArchive: true });
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ id: i2.id, text: "rapprochement bancaire" }] })).statusCode).toBe(200);
    // Hors de l'équipe, ou membre d'une autre équipe : la tâche n'existe pas pour eux.
    for (const s of [zoe, dave]) {
      expect((await call(app, s, "PATCH", `/api/tasks/${t.id}/checklist/${i2.id}`, { done: true })).statusCode).toBe(404);
      expect((await call(app, s, "PATCH", `/api/tasks/${t.id}`, { checklist: [] })).statusCode).toBe(404);
    }
    // carl n'est plus attribué : il ne coche plus.
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { assigneeIds: [] });
    expect(await seen(carl)).toMatchObject({ canCheck: false });
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}/checklist/${i2.id}`, { done: true })).statusCode).toBe(403);
  });

  it("partage de calendrier : « modifier » permet de cocher ; « voir » seul, non", async () => {
    const { app, db, alice, bob } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Perso", checklist: [{ text: "a" }] })).json() as T;
    const sh = (await call(app, alice, "POST", "/api/shares", { userId: idOf(db, "bob"), perms: PERM.voir })).json() as { id: number };
    await call(app, bob, "POST", `/api/shares/${sh.id}/accepter`);
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}/checklist/${t.checklist[0]!.id}`, { done: true })).statusCode).toBe(403);
    await call(app, alice, "PATCH", `/api/shares/${sh.id}`, { perms: PERM.voir | PERM.modifier });
    expect((await call(app, bob, "PATCH", `/api/tasks/${t.id}/checklist/${t.checklist[0]!.id}`, { done: true })).json().checklist[0].done).toBe(true);
  });

  it("journalisé sans contenu (ids seulement), signal temps réel aux personnes concernées, coche idempotente", async () => {
    const { app, db, alice, carl, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Secret", teamId: team.id, assigneeIds: [idOf(db, "carl")], checklist: [{ text: "mot confidentiel" }] })).json() as T;
    vi.spyOn(app.events, "size", "get").mockReturnValue(1); // signal calculé seulement si quelqu'un écoute
    const spy = vi.spyOn(app.events, "publish");
    await call(app, carl, "PATCH", `/api/tasks/${t.id}/checklist/${t.checklist[0]!.id}`, { done: true });
    const signalled = spy.mock.calls.filter(([, e]) => e.type === "tasks").flatMap(([ids]) => [...ids]);
    expect(signalled).toEqual(expect.arrayContaining([idOf(db, "alice"), idOf(db, "carl"), idOf(db, "bob")]));
    expect(signalled).not.toContain(idOf(db, "zoe"));
    spy.mockClear();
    // Même valeur : rien ne change, rien n'est signalé ni journalisé.
    const before = (db.prepare("SELECT count(*) n FROM audit").get() as { n: number }).n;
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}/checklist/${t.checklist[0]!.id}`, { done: true })).statusCode).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    expect((db.prepare("SELECT count(*) n FROM audit").get() as { n: number }).n).toBe(before);
    await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { checklist: [{ text: "autre" }] });
    const rows = db.prepare("SELECT action, detail FROM audit WHERE action LIKE 'tache.%' ORDER BY id").all() as { action: string; detail: string }[];
    expect(rows.map((r) => r.action)).toEqual(["tache.liste_modifiee", "tache.liste_cochee", "tache.liste_modifiee"]);
    for (const r of rows) expect(r.detail).not.toMatch(/Secret|confidentiel|autre/);
  });

  it("lecture : les listes d'une page en une requête, par l'index (pas de N+1, pas de balayage)", async () => {
    const { app, db, alice } = await setup();
    for (let i = 0; i < 5; i++) await call(app, alice, "POST", "/api/tasks", { title: `T${i}`, checklist: [{ text: `${i}a` }, { text: `${i}b` }] });
    const spy = vi.spyOn(db, "prepare");
    const list = (await call(app, alice, "GET", "/api/tasks")).json() as T[];
    expect(list).toHaveLength(5);
    for (const t of list as (T & { title: string })[]) expect(t.checklist.map((c) => c.text)).toEqual([`${t.title.slice(1)}a`, `${t.title.slice(1)}b`]);
    const reads = spy.mock.calls.filter(([sql]) => String(sql).includes("task_checklist_items"));
    expect(reads).toHaveLength(1);
    spy.mockRestore();
    const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT id, task_id, text, done FROM task_checklist_items WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY task_id, position`).all("[1,2]") as { detail: string }[]).map((r) => r.detail).join(" | ");
    expect(plan).toContain("task_checklist_items_task");
    expect(plan).not.toMatch(/SCAN task_checklist_items(?! USING)/);
  });
});

describe("archivage manuel", () => {
  it("archiver une tâche ouverte : heure du serveur, hors des listes ; 409 si déjà archivée ; restaurée, le balayage ne la reprend pas", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Ouverte", date: "2026-12-01" })).json() as T;
    const before = Date.now();
    const a = await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`, { archivedAt: "2000-01-01T00:00:00.000Z" }); // corps ignoré
    expect(a.statusCode).toBe(200);
    expect(a.json()).toMatchObject({ canArchive: false });
    expect(Date.parse(a.json().archivedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect((await call(app, alice, "GET", "/api/tasks")).json().map((x: T) => x.id)).not.toContain(t.id);
    expect((await call(app, alice, "GET", "/api/tasks/archives")).json().items.map((x: T) => x.id)).toEqual([t.id]);
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(409);
    // Même archiver « immédiatement » ne la reprend pas après restauration : elle n'est pas terminée.
    await call(app, alice, "PATCH", "/api/auth/preferences", { archiveAfter: "immediat" });
    const r = await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ archivedAt: null, canArchive: true });
    expect(db.prepare("SELECT archive_from, archived_at FROM tasks WHERE id=?").get(t.id)).toEqual({ archive_from: null, archived_at: null });
    expect(sweepArchives(db, later(400 * DAY))).toBe(0);
    expect((await call(app, alice, "GET", "/api/tasks")).json().map((x: T) => x.id)).toContain(t.id);
  });

  it("archivée à la main puis terminée : elle reste archivée ; terminée archivée à la main puis restaurée : le délai repart", async () => {
    const { app, db, alice } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Ouverte" })).json() as T;
    await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { status: "fait" })).json().archivedAt).not.toBeNull();
    const d = (await call(app, alice, "POST", "/api/tasks", { title: "Faite" })).json() as T;
    await call(app, alice, "PATCH", `/api/tasks/${d.id}`, { status: "fait" });
    expect((await call(app, alice, "POST", `/api/tasks/${d.id}/archiver`)).json().archivedAt).not.toBeNull();
    expect((await call(app, alice, "POST", `/api/tasks/${d.id}/restaurer`)).json().archivedAt).toBeNull();
    expect(sweepArchives(db, later(DAY))).toBe(0); // délai par défaut (1 semaine) depuis la restauration
    expect(sweepArchives(db, later(8 * DAY))).toBe(1);
  });

  it("droits : « modifier » requis (403), hors équipe ou autre équipe (404) ; journalisé et signalé", async () => {
    const { app, db, alice, bob, carl, dave, zoe, team } = await setup();
    const t = (await call(app, alice, "POST", "/api/tasks", { title: "Équipe", teamId: team.id, assigneeIds: [idOf(db, "carl")] })).json() as T;
    expect((await call(app, bob, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(403);
    expect((await call(app, carl, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(403); // attribué ne suffit pas
    expect((await call(app, zoe, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(404);
    expect((await call(app, dave, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(404);
    expect((await call(app, alice, "POST", "/api/tasks/999999/archiver")).statusCode).toBe(404);
    vi.spyOn(app.events, "size", "get").mockReturnValue(1);
    const spy = vi.spyOn(app.events, "publish");
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect(spy.mock.calls.filter(([, e]) => e.type === "tasks").flatMap(([ids]) => [...ids])).toEqual(expect.arrayContaining([idOf(db, "bob"), idOf(db, "carl")]));
    expect(db.prepare("SELECT action, detail FROM audit WHERE action='tache.archivee'").all()).toEqual([{ action: "tache.archivee", detail: `tâche #${t.id}` }]);
    // Restaurer : « modifier » aussi.
    expect((await call(app, carl, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    expect((await call(app, alice, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
  });
});

describe("notification de changement de droits", () => {
  const notes = async (app: Ctx["app"], s: Session) => (await call(app, s, "GET", "/api/notifications")).json() as { unread: number; items: { kind: string; text: string; link: string }[] };

  it("équipe : la personne est prévenue (texte, lien, temps réel) ; rien si rien ne change, ni pour soi-même, ni pour un ajout", async () => {
    const { app, db, admin, alice, team } = await setup();
    const aid = idOf(db, "alice");
    expect((await notes(app, alice)).items.filter((n) => n.kind === "droits")).toEqual([]); // ajout direct : pas de « droits »
    const spy = vi.spyOn(app.events, "publish");
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.etiquettes });
    expect(spy.mock.calls.filter(([ids, e]) => e.type === "notifications" && [...ids].includes(aid))).toHaveLength(1);
    let n = (await notes(app, alice)).items.filter((x) => x.kind === "droits");
    expect(n).toHaveLength(1);
    expect(n[0]!.text).toBe("Vos droits dans l'équipe Compta ont changé : ajoutés : gérer les étiquettes ; retirés : modifier (par admin)");
    expect(n[0]!.link).toBe(`/equipes/${team.id}?onglet=membres`);
    // Mêmes droits renvoyés : rien de nouveau.
    spy.mockClear();
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.etiquettes });
    expect(spy).not.toHaveBeenCalled();
    expect((await notes(app, alice)).items.filter((x) => x.kind === "droits")).toHaveLength(1);
    // Rôle : responsable.
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${aid}`, { role: "responsable", perms: 0 });
    n = (await notes(app, alice)).items.filter((x) => x.kind === "droits");
    expect(n).toHaveLength(2); // chaque changement reste une notification distincte (revue v0.17.0)
    expect(n[0]!.text).toMatch(/^Vos droits dans l'équipe Compta ont changé : rôle : responsable ; ajoutés : modifier, replanifier, supprimer, annuler \(tâches des autres\), gérer les membres, archiver, restaurer \(tâches des autres\)/);
    // L'administrateur qui se change lui-même : pas de notification.
    const adid = idOf(db, "admin");
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${adid}`, { role: "membre", perms: 1 });
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${adid}`, { role: "membre", perms: 3 });
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=?").get(adid)).toEqual({ n: 0 });
    // Retirée de l'équipe : la notification n'est plus montrée.
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${aid}`);
    expect((await notes(app, alice)).items.filter((x) => x.kind === "droits")).toEqual([]);
  });

  it("équipe : un responsable non admin qui change les droits d'un membre le prévient aussi", async () => {
    const { app, db, admin, bob, team } = await setup();
    const chef = await createUser(app, db, "chef");
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "chef")}`, { role: "responsable", perms: 0 });
    expect((await call(app, chef, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: PERM.voir | PERM.ajouter | PERM.modifier })).statusCode).toBe(200);
    expect((await notes(app, bob)).items.find((x) => x.kind === "droits")?.text).toBe("Vos droits dans l'équipe Compta ont changé : ajoutés : modifier (par chef)");
  });

  it("partage : prévenue seulement si le partage est accepté et que les droits changent réellement ; retirée avec le partage", async () => {
    const { app, db, alice, bob } = await setup();
    const sh = (await call(app, alice, "POST", "/api/shares", { userId: idOf(db, "bob"), perms: PERM.voir })).json() as { id: number };
    await call(app, alice, "PATCH", `/api/shares/${sh.id}`, { perms: PERM.voir | PERM.modifier }); // pas encore accepté
    expect((await notes(app, bob)).items.filter((x) => x.kind === "droits")).toEqual([]);
    await call(app, bob, "POST", `/api/shares/${sh.id}/accepter`);
    await call(app, alice, "PATCH", `/api/shares/${sh.id}`, { perms: PERM.voir | PERM.modifier | PERM.gerer }); // « gérer » ignoré : rien ne change
    expect((await notes(app, bob)).items.filter((x) => x.kind === "droits")).toEqual([]);
    const spy = vi.spyOn(app.events, "publish");
    await call(app, alice, "PATCH", `/api/shares/${sh.id}`, { perms: PERM.voir | PERM.replanifier });
    expect(spy.mock.calls.some(([ids, e]) => e.type === "notifications" && [...ids].includes(idOf(db, "bob")))).toBe(true);
    const n = (await notes(app, bob)).items.filter((x) => x.kind === "droits");
    expect(n.map((x) => [x.text, x.link])).toEqual([["Vos droits sur le calendrier de alice ont changé : ajoutés : replanifier ; retirés : modifier", "/partages"]]);
    await call(app, bob, "DELETE", `/api/shares/${sh.id}`);
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND kind='droits'").get(idOf(db, "bob"))).toEqual({ n: 0 });
  });
});

describe("étiquettes d'équipe : droits", () => {
  it("poser une étiquette existante = « modifier » la tâche ; créer une étiquette = « Gérer les étiquettes »", async () => {
    const { app, db, admin, alice, bob, team } = await setup();
    const label = ((await call(app, alice, "GET", `/api/labels?equipe=${team.id}`)).json() as { id: number }[])[0]!;
    const t = (await call(app, bob, "POST", "/api/tasks", { title: "De bob", teamId: team.id, labelIds: [label.id] })).json() as T & { canLabel: boolean };
    expect(t.canLabel).toBe(true); // son auteur
    const a = (await call(app, alice, "POST", "/api/tasks", { title: "D'alice", teamId: team.id })).json() as T;
    // bob (sans « modifier ») ne pose pas d'étiquette sur la tâche d'alice ; alice (« modifier ») sur celle de bob, oui.
    expect((await call(app, bob, "PATCH", `/api/tasks/${a.id}`, { labelIds: [label.id] })).statusCode).toBe(403);
    expect((await call(app, alice, "PATCH", `/api/tasks/${t.id}`, { labelIds: [] })).statusCode).toBe(200);
    // Créer une étiquette d'équipe : « Gérer les étiquettes » seulement.
    const L = { name: "Nouvelle", icon: "tag", fill: "#CADBEF", outline: null, pattern: "aucun", patternColor: "#3368A0", text: "auto" };
    expect((await call(app, alice, "POST", `/api/labels?equipe=${team.id}`, L)).statusCode).toBe(403);
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "bob")}`, { role: "membre", perms: PERM.voir | PERM.etiquettes });
    expect((await call(app, bob, "POST", `/api/labels?equipe=${team.id}`, L)).statusCode).toBe(201);
  });

  it("migration 20 : un membre d'avant les étiquettes d'équipe avec tous les droits d'alors (63) reçoit « Gérer les étiquettes »", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    for (const m of migrations.filter((x) => x.id <= 14)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?,?,?)").run(m.id, m.name, "2025-01-01T00:00:00.000Z", "0.10.0");
    }
    const ts = "2025-06-01T00:00:00.000Z";
    for (const u of ["a", "b", "c"]) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(u, "h", "user", ts);
    db.prepare("INSERT INTO teams(name,created_at) VALUES('T',?)").run(ts);
    db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(1,1,'membre',63,?),(1,2,'membre',3,?),(1,3,'responsable',63,?)").run(ts, ts, ts);
    db.prepare("INSERT INTO notifications(user_id,kind,created_at) VALUES(1,'partage',?)").run(ts);
    expect(migrate(db, { dataDir: null, appVersion: "0.17.0", list: migrations.filter((m) => m.id <= 22) }).applied).toContain(20);
    expect(db.prepare("SELECT user_id, perms FROM team_members ORDER BY user_id").all()).toEqual([{ user_id: 1, perms: 127 }, { user_id: 2, perms: 3 }, { user_id: 3, perms: 127 }]);
    // Notifications reprises, nouveau type accepté.
    expect(db.prepare("SELECT user_id, kind FROM notifications").all()).toEqual([{ user_id: 1, kind: "partage" }]);
    db.prepare("INSERT INTO notifications(user_id,kind,created_at) VALUES(1,'droits',?)").run(ts);
    expect(() => db.prepare("INSERT INTO notifications(user_id,kind,created_at) VALUES(1,'inconnu',?)").run(ts)).toThrow();
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
