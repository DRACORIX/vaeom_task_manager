import { DEFAULT_MEMBER_PERMS, type LiveEvent, PERM, type Task } from "@vaeom/shared";
import { describe, expect, it, vi } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/*
 * Lot « droits » : tâche archivée en lecture seule ; supprimer / annuler les tâches des autres réservés au bit « supprimer »,
 * archiver / restaurer au bit « archiver » depuis le 2026-11-30 (sa propre tâche : « ajouter » suffit) ; signal temps réel après toute écriture, aux seules personnes
 * qui voient l'objet.
 */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (app: Ctx["app"], s: Session, method: Method, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const STRONG = /« Supprimer, annuler »/;

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const s: Record<string, Session> = {};
  for (const u of ["carl", "anne", "bea", "dora", "nora", "zed", "sam"]) s[u] = await createUser(app, db, u);
  const id = (u: string) => idOf(db, u);
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Atelier" })).json() as { id: number };
  const put = (u: string, perms: number, role = "membre") => call(app, admin, "PUT", `/api/teams/${team.id}/members/${id(u)}`, { role, perms });
  await put("carl", DEFAULT_MEMBER_PERMS); // auteur des tâches
  await put("anne", DEFAULT_MEMBER_PERMS); // voir + ajouter + modifier
  await put("bea", DEFAULT_MEMBER_PERMS | PERM.supprimer | PERM.archiver); // ce que la migration 23 donne à qui avait « Supprimer »
  await put("dora", DEFAULT_MEMBER_PERMS);
  await put("nora", 0); // membre sans « voir »
  return { ...ctx, admin, ...(s as Record<"carl" | "anne" | "bea" | "dora" | "nora" | "zed" | "sam", Session>), id, team, put };
}

/** Espion du bus : un auditeur fictif (sinon rien n'est calculé), et les signaux publiés. */
function spyBus(app: Ctx["app"]) {
  app.events.open(-1, "espion");
  const spy = vi.spyOn(app.events, "publish");
  const got = (type: string) => new Set(spy.mock.calls.filter(([, e]) => (e as LiveEvent).type === type).flatMap(([u]) => [...u]));
  return { spy, got };
}

describe("droits d'équipe : supprimer, annuler, archiver", () => {
  it("défaut d'un membre invité : voir, ajouter, modifier", () => {
    expect(DEFAULT_MEMBER_PERMS).toBe(PERM.voir | PERM.ajouter | PERM.modifier);
  });

  it("tâche d'un autre avec voir+ajouter+modifier : modifier oui ; annuler, archiver, supprimer : 403", async () => {
    const { app, carl, anne, team } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Commande", teamId: team.id, checklist: [{ text: "a" }] })).json() as Task;
    const seen = (await call(app, anne, "GET", `/api/tasks?team=${team.id}`)).json() as Task[];
    expect(seen.find((x) => x.id === t.id)).toMatchObject({ canEdit: true, canCheck: true, canCancel: false, canArchive: false, canDelete: false, canRestore: false });
    expect((await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { title: "Commande fournisseur", description: "x", checklist: [{ text: "b" }] })).statusCode).toBe(200);
    // Déplacement de colonne : cancelled:false renvoyé tel quel (inchangé) est permis.
    expect((await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours", cancelled: false })).json().status).toBe("en_cours");
    const cancel = await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { cancelled: true });
    expect(cancel.statusCode).toBe(403);
    expect(cancel.json().error).toMatch(STRONG);
    expect((await call(app, anne, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(403);
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await call(app, carl, "GET", `/api/tasks?team=${team.id}`)).json()[0]).toMatchObject({ cancelled: false, archivedAt: null });
  });

  it("sa propre tâche avec « ajouter » : annuler, rétablir, archiver, supprimer", async () => {
    const { app, anne, team } = await setup();
    const t = (await call(app, anne, "POST", "/api/tasks", { title: "La mienne", teamId: team.id })).json() as Task;
    expect(t).toMatchObject({ canCancel: true, canArchive: true, canDelete: true });
    expect((await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).json().cancelled).toBe(true);
    expect((await call(app, anne, "PATCH", `/api/tasks/${t.id}`, { cancelled: false })).json().cancelled).toBe(false);
    expect((await call(app, anne, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
  });

  it("auteur réduit à « voir » : plus d'annulation, d'archivage ni de suppression de sa tâche d'équipe", async () => {
    const { app, dora, team, put } = await setup();
    const t = (await call(app, dora, "POST", "/api/tasks", { title: "Ancienne", teamId: team.id })).json() as Task;
    await put("dora", PERM.voir);
    expect((await call(app, dora, "GET", `/api/tasks?team=${team.id}`)).json()[0]).toMatchObject({ canEdit: true, canCancel: false, canDelete: false });
    expect((await call(app, dora, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).statusCode).toBe(403);
    expect((await call(app, dora, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
  });

  it("bits « supprimer » et « archiver » : annuler, archiver et supprimer les tâches des autres", async () => {
    const { app, carl, bea, team } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "A", teamId: team.id })).json() as Task;
    const u = (await call(app, carl, "POST", "/api/tasks", { title: "B", teamId: team.id })).json() as Task;
    expect((await call(app, bea, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).json().cancelled).toBe(true);
    expect((await call(app, bea, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    expect((await call(app, bea, "DELETE", `/api/tasks/${u.id}`)).statusCode).toBe(204);
  });

  it("tâches personnelles et partages : règles inchangées (annuler et archiver = modifier ; supprimer = supprimer)", async () => {
    const { app, carl, sam, id } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Perso" })).json() as Task;
    expect(t).toMatchObject({ canCancel: true, canArchive: true, canDelete: true });
    const sh = (await call(app, carl, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir | PERM.modifier })).json() as { id: number };
    await call(app, sam, "POST", `/api/shares/${sh.id}/accepter`);
    expect((await call(app, sam, "GET", `/api/tasks?owner=${id("carl")}`)).json()[0]).toMatchObject({ canEdit: true, canCancel: true, canArchive: true, canDelete: false });
    expect((await call(app, sam, "PATCH", `/api/tasks/${t.id}`, { cancelled: true })).statusCode).toBe(200);
    expect((await call(app, sam, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
  });
});

describe("tâche archivée : lecture seule", () => {
  it("modification, coche, réponse d'attribution refusées (409) ; indicateurs à faux ; restaurer puis modifier", async () => {
    const { app, db, carl, anne, team, id } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Rangée", teamId: team.id, assigneeIds: [id("anne")], checklist: [{ text: "a" }] })).json() as Task;
    expect((await call(app, carl, "POST", `/api/tasks/${t.id}/archiver`)).statusCode).toBe(200);
    const page = (await call(app, anne, "GET", `/api/tasks/archives?team=${team.id}`)).json() as { items: Task[] };
    expect(page.items[0]).toMatchObject({ canEdit: false, canReschedule: false, canLabel: false, canCheck: false, canArchive: false, canCancel: false, canRestore: false });
    // Restaurer = même droit qu'archiver : Anne (sans « Archiver ») non, Carl (l'auteur) oui.
    expect((await call(app, carl, "GET", `/api/tasks/archives?team=${team.id}`)).json().items[0].canRestore).toBe(true);
    expect((await call(app, anne, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(403);
    for (const [s, method, url, body] of [
      [carl, "PATCH", `/api/tasks/${t.id}`, { title: "Changée" }],
      [carl, "PATCH", `/api/tasks/${t.id}`, { status: "fait" }],
      [carl, "PATCH", `/api/tasks/${t.id}`, { labelIds: [] }],
      [carl, "PATCH", `/api/tasks/${t.id}`, { reminders: [] }],
      [anne, "PATCH", `/api/tasks/${t.id}/checklist/${t.checklist[0]!.id}`, { done: true }],
      [anne, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" }],
    ] as const) {
      const r = await call(app, s, method, url, body);
      expect([r.statusCode, r.json().error]).toEqual([409, "Tâche archivée : restaurez-la d'abord"]);
    }
    expect(db.prepare("SELECT title FROM tasks WHERE id=?").get(t.id)).toEqual({ title: "Rangée" });
    // Notification « archivée » non lue d'Anne : lien vers la vue Archives ; elle disparaît à la restauration.
    const notes = async () => ((await call(app, anne, "GET", "/api/notifications")).json() as { items: { kind: string; link: string }[] }).items.filter((n) => n.kind === "archivee");
    expect((await notes()).map((n) => n.link)).toEqual(["/taches?vue=archives"]);
    expect((await call(app, carl, "POST", `/api/tasks/${t.id}/restaurer`)).statusCode).toBe(200);
    expect(await notes()).toEqual([]);
    expect((await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { title: "Changée" })).json()).toMatchObject({ title: "Changée", canEdit: true, canRestore: false });
  });

  it("suppression d'une tâche archivée : permise à qui en a le droit, sans la restaurer", async () => {
    const { app, carl, anne, bea, team } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Vieille", teamId: team.id })).json() as Task;
    await call(app, carl, "POST", `/api/tasks/${t.id}/archiver`);
    expect((await call(app, anne, "GET", `/api/tasks/archives?team=${team.id}`)).json().items[0].canDelete).toBe(false);
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await call(app, bea, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
  });
});

describe("temps réel partout : qui reçoit, qui ne reçoit pas", () => {
  it("tâche d'équipe : auteur, membres avec « voir », attribués ; ni membre sans « voir », ni personne extérieure", async () => {
    const { app, carl, anne, team, id } = await setup();
    const bus = spyBus(app);
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Équipe", teamId: team.id })).json() as Task;
    const viewers = new Set(["carl", "anne", "bea", "dora"].map(id));
    expect(bus.got("tasks")).toEqual(viewers);
    for (const [s, method, url, body] of [
      [anne, "PATCH", `/api/tasks/${t.id}`, { title: "Renommée" }],
      [anne, "PATCH", `/api/tasks/${t.id}`, { status: "en_cours" }],
      [carl, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-01" }],
      [carl, "POST", `/api/tasks/${t.id}/archiver`, undefined],
      [carl, "POST", `/api/tasks/${t.id}/restaurer`, undefined],
    ] as const) {
      bus.spy.mockClear();
      expect((await call(app, s, method, url, body)).statusCode).toBe(200);
      expect(bus.got("tasks")).toEqual(viewers);
    }
    // Refusé (403) : aucun signal.
    bus.spy.mockClear();
    expect((await call(app, anne, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect(bus.spy).not.toHaveBeenCalled();
    // Suppression : ceux qui la voyaient, relevés avant.
    bus.spy.mockClear();
    expect((await call(app, carl, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
    expect(bus.got("tasks")).toEqual(viewers);
    expect(bus.got("tasks")).not.toContain(id("nora"));
    expect(bus.got("tasks")).not.toContain(id("zed"));
  });

  it("tâche personnelle : l'auteur et ses partages acceptés ; passée dans l'équipe : anciens et nouveaux lecteurs", async () => {
    const { app, carl, sam, team, id } = await setup();
    const sh = (await call(app, carl, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir })).json() as { id: number };
    await call(app, sam, "POST", `/api/shares/${sh.id}/accepter`);
    await call(app, carl, "POST", "/api/shares", { userId: id("zed"), perms: PERM.voir }); // pas accepté : ne voit rien
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Perso" })).json() as Task;
    const bus = spyBus(app);
    await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { important: true });
    expect(bus.got("tasks")).toEqual(new Set([id("carl"), id("sam")]));
    bus.spy.mockClear();
    await call(app, carl, "PATCH", `/api/tasks/${t.id}`, { teamId: team.id });
    expect(bus.got("tasks")).toEqual(new Set(["carl", "sam", "anne", "bea", "dora"].map(id)));
  });

  it("équipe : droits d'un membre (page de l'équipe chez tous, tâches chez lui seul), rien si rien ne change ; étiquettes ; absences", async () => {
    const { app, admin, carl, anne, team, id, put } = await setup();
    const bus = spyBus(app);
    await put("anne", DEFAULT_MEMBER_PERMS | PERM.replanifier);
    const members = new Set(["carl", "anne", "bea", "dora", "nora"].map(id));
    expect(bus.got("teams")).toEqual(members);
    expect(bus.got("tasks")).toEqual(new Set([id("anne")]));
    bus.spy.mockClear();
    await put("anne", DEFAULT_MEMBER_PERMS | PERM.replanifier);
    expect(bus.got("teams").size + bus.got("tasks").size).toBe(0);
    // Retirée : elle relit (elle perd la vue), les autres membres voient la liste changer.
    bus.spy.mockClear();
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${id("dora")}`);
    expect(bus.got("teams")).toEqual(members);
    expect(bus.got("tasks")).toContain(id("dora"));
    expect(bus.got("tasks")).not.toContain(id("carl"));
    // Étiquette d'équipe : membres avec « voir » seulement (ni Nora, sans « voir », ni Dora, retirée).
    await put("carl", 127, "responsable");
    bus.spy.mockClear();
    const label = { name: "Livraison", icon: "star", emoji: null, fill: "#F2C94C", outline: null, pattern: "aucun", patternColor: "#F2C94C", text: "auto" };
    expect((await call(app, carl, "POST", `/api/labels?equipe=${team.id}`, label)).statusCode).toBe(201);
    const viewers = new Set(["carl", "anne", "bea"].map(id));
    expect(bus.got("teams")).toEqual(viewers);
    expect(bus.got("tasks")).toEqual(viewers);
    // Absence d'Anne : elle et les membres de ses équipes avec « voir » ; personne d'autre.
    bus.spy.mockClear();
    expect((await call(app, anne, "POST", "/api/absences", { type: "conge", startDate: "2026-12-01", endDate: "2026-12-02", period: "journee" })).statusCode).toBe(201);
    expect(bus.got("absences")).toEqual(viewers);
  });
});

describe("temps réel complet (v0.19.1b) : partages, comptes, équipes, réglages, support, séries", () => {
  const TODAY = Temporal.Now.plainDateISO("Europe/Paris").toString();

  it("partage de calendrier : la page Partages des deux personnes, même non accepté ; acceptée : tâches et absences aussi", async () => {
    const { app, carl, sam, zed, id } = await setup();
    const bus = spyBus(app);
    const pair = new Set([id("carl"), id("sam")]);
    const sh = (await call(app, carl, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir })).json() as { id: number };
    expect(bus.got("shares")).toEqual(pair);
    bus.spy.mockClear();
    expect((await call(app, carl, "PATCH", `/api/shares/${sh.id}`, { perms: PERM.voir | PERM.modifier })).statusCode).toBe(200);
    expect(bus.got("shares")).toEqual(pair);
    expect(bus.got("tasks").size).toBe(0); // pas encore acceptée : rien à relire côté tâches
    bus.spy.mockClear();
    expect((await call(app, sam, "POST", `/api/shares/${sh.id}/accepter`)).statusCode).toBe(200);
    expect(bus.got("shares")).toEqual(pair);
    expect(bus.got("tasks")).toEqual(pair);
    expect(bus.got("absences")).toEqual(pair);
    // Un tiers : 404, aucun signal.
    bus.spy.mockClear();
    expect((await call(app, zed, "DELETE", `/api/shares/${sh.id}`)).statusCode).toBe(404);
    expect(bus.spy).not.toHaveBeenCalled();
    expect((await call(app, sam, "DELETE", `/api/shares/${sh.id}`)).statusCode).toBe(204);
    expect(bus.got("shares")).toEqual(pair);
    expect(bus.got("tasks")).toEqual(pair);
  });

  it("compte désactivé ou supprimé : qui voyait ses tâches, ses co-membres, qui voyait ses absences (relevés avant la cascade)", async () => {
    const { app, admin, carl, anne, sam, team, id } = await setup();
    // Anne : attribuée à une tâche de Carl, autrice d'une tâche personnelle partagée avec Sam, une absence.
    await call(app, carl, "POST", "/api/tasks", { title: "Pour Anne", teamId: team.id, assigneeIds: [id("anne")] });
    await call(app, anne, "POST", "/api/tasks", { title: "Perso d'Anne" });
    const sh = (await call(app, anne, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir })).json() as { id: number };
    await call(app, sam, "POST", `/api/shares/${sh.id}/accepter`);
    await call(app, anne, "POST", "/api/absences", { type: "conge", startDate: "2026-12-01", endDate: "2026-12-02", period: "journee" });
    const bus = spyBus(app);
    expect((await call(app, admin, "POST", `/api/admin/users/${id("anne")}/desactiver`)).statusCode).toBe(200);
    const viewers = ["carl", "anne", "bea", "dora"].map(id);
    expect(bus.got("tasks")).toEqual(new Set([...viewers, id("sam")]));
    expect(bus.got("teams")).toEqual(new Set(["carl", "anne", "bea", "dora", "nora"].map(id)));
    expect(bus.got("absences")).toEqual(new Set([...viewers, id("sam")]));
    expect(bus.got("tasks")).not.toContain(id("zed"));
    // Réactivée puis supprimée : mêmes audiences, relevées avant la suppression.
    await call(app, admin, "POST", `/api/admin/users/${id("anne")}/reactiver`);
    const anneId = id("anne");
    bus.spy.mockClear();
    expect((await app.inject({ method: "DELETE", url: `/api/admin/users/${id("anne")}`, headers: auth(admin), payload: { confirm: "anne" } })).statusCode).toBe(204);
    // Son attribution est déjà tombée à la désactivation : restent sa tâche personnelle et son partage.
    expect(bus.got("tasks")).toEqual(new Set([anneId, id("sam")]));
    expect(bus.got("teams")).toEqual(new Set([...["carl", "bea", "dora", "nora"].map(id), anneId]));
    expect(bus.got("shares")).toContain(id("sam"));
    // Refus (son propre compte) : aucun signal.
    bus.spy.mockClear();
    expect((await call(app, admin, "POST", `/api/admin/users/${id("admin")}/desactiver`)).statusCode).toBe(400);
    expect(bus.spy).not.toHaveBeenCalled();
  });

  it("membre retiré : les lecteurs de ses tâches attribuées relisent ; entrée ou sortie de l'équipe : absences chez ses lecteurs", async () => {
    const { app, admin, carl, team, id, put } = await setup();
    await call(app, carl, "POST", "/api/tasks", { title: "Pour Dora", teamId: team.id, assigneeIds: [id("dora")] });
    const bus = spyBus(app);
    expect((await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${id("dora")}`)).statusCode).toBe(200);
    expect(bus.got("tasks")).toEqual(new Set(["carl", "anne", "bea", "dora"].map(id)));
    expect(bus.got("absences")).toEqual(new Set(["carl", "anne", "bea", "dora"].map(id)));
    // Ajout de Zed : les membres qui voient l'équipe relisent les absences (les siennes leur apparaissent).
    bus.spy.mockClear();
    await put("zed", DEFAULT_MEMBER_PERMS);
    expect(bus.got("absences")).toEqual(new Set(["carl", "anne", "bea", "zed"].map(id)));
    expect(bus.got("absences")).not.toContain(id("nora"));
    // Droits changés sans entrée ni sortie : absences chez lui seul.
    bus.spy.mockClear();
    await put("zed", DEFAULT_MEMBER_PERMS | PERM.replanifier);
    expect(bus.got("absences")).toEqual(new Set([id("zed")]));
  });

  it("invitations d'équipe : envoi, retrait, réponse (acceptée ou refusée) → page de l'équipe chez ses gestionnaires", async () => {
    const { app, admin, zed, sam, team, id, put } = await setup();
    await put("carl", 127, "responsable");
    const bus = spyBus(app);
    const inv = (await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: id("zed"), role: "membre", perms: 1 })).json() as { id: number };
    const managers = new Set([id("carl"), id("admin")]);
    expect(bus.got("teams")).toEqual(managers);
    expect(bus.got("invitations")).toEqual(new Set([id("zed")]));
    bus.spy.mockClear();
    expect((await call(app, zed, "POST", `/api/invitations/${inv.id}/refuser`)).statusCode).toBe(204);
    expect(bus.got("teams")).toEqual(new Set([id("carl")]));
    expect(bus.got("invitations")).toEqual(new Set([id("zed")]));
    bus.spy.mockClear();
    const inv2 = (await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: id("sam"), role: "membre", perms: 1 })).json() as { id: number };
    expect((await call(app, admin, "DELETE", `/api/teams/${team.id}/invitations/${inv2.id}`)).statusCode).toBe(204);
    expect(bus.got("teams")).toEqual(managers);
    const inv3 = (await call(app, admin, "POST", `/api/teams/${team.id}/invitations`, { userId: id("sam"), role: "membre", perms: 1 })).json() as { id: number };
    bus.spy.mockClear();
    expect((await call(app, sam, "POST", `/api/invitations/${inv3.id}/accepter`)).statusCode).toBe(204);
    expect(bus.got("teams")).toEqual(new Set(["carl", "anne", "bea", "dora", "nora", "sam"].map(id)));
  });

  it("jours fériés et fuseau : tous les navigateurs connectés ; refusé (400) : rien", async () => {
    const { app, admin, id } = await setup();
    const bus = spyBus(app);
    app.events.open(id("anne"), "s-anne");
    app.events.open(id("zed"), "s-zed");
    const everyone = new Set([-1, id("anne"), id("zed")]);
    const cfg = (await call(app, admin, "GET", "/api/admin/holidays")).json().config;
    expect((await call(app, admin, "PUT", "/api/admin/holidays", cfg)).statusCode).toBe(200);
    expect(bus.got("calendrier")).toEqual(everyone);
    expect(bus.got("tasks").size).toBe(0);
    bus.spy.mockClear();
    expect((await call(app, admin, "PUT", "/api/admin/timezone", { timezone: "Europe/Brussels" })).statusCode).toBe(200);
    expect(bus.got("calendrier")).toEqual(everyone);
    expect(bus.got("tasks")).toEqual(everyone);
    expect(bus.got("absences")).toEqual(everyone);
    bus.spy.mockClear();
    expect((await call(app, admin, "PUT", "/api/admin/timezone", { timezone: "Mars/Olympus" })).statusCode).toBe(400);
    expect(bus.spy).not.toHaveBeenCalled();
  });

  it("support : l'auteur du ticket et les administrateurs actifs, personne d'autre", async () => {
    const { app, admin, anne, carl, id } = await setup();
    const bus = spyBus(app);
    const adminId = id("admin");
    const t = (await call(app, anne, "POST", "/api/support/tickets", { subject: "Souci", category: "question", body: "Bonjour" }));
    expect(t.statusCode).toBe(201);
    expect(bus.got("support")).toEqual(new Set([id("anne"), adminId]));
    bus.spy.mockClear();
    expect((await call(app, admin, "POST", `/api/support/tickets/${t.json().id}/messages`, { body: "Réponse" })).statusCode).toBe(200);
    expect(bus.got("support")).toEqual(new Set([id("anne"), adminId]));
    bus.spy.mockClear();
    expect((await call(app, admin, "PATCH", `/api/support/tickets/${t.json().id}`, { status: "resolu" })).statusCode).toBe(200);
    expect(bus.got("support")).toEqual(new Set([id("anne"), adminId]));
    bus.spy.mockClear();
    expect((await call(app, carl, "POST", `/api/support/tickets/${t.json().id}/messages`, { body: "Intrus" })).statusCode).toBe(404);
    expect(bus.spy).not.toHaveBeenCalled();
  });

  it("série arrêtée sans occurrence retirée : ses lecteurs relisent quand même", async () => {
    const { app, carl, team, id } = await setup();
    const t = (await call(app, carl, "POST", "/api/tasks", { title: "Unique", teamId: team.id, date: TODAY, recurrence: { freq: "jour", interval: 1, end: { type: "date", until: TODAY } } })).json() as { seriesId: number };
    const bus = spyBus(app);
    expect((await call(app, carl, "POST", `/api/series/${t.seriesId}/arreter`)).statusCode).toBe(204);
    expect(bus.got("tasks")).toEqual(new Set(["carl", "anne", "bea", "dora"].map(id)));
  });

  it("compte : rôle (la personne visée), profil et photo (soi, ses co-membres), préférences (soi seul), notifications lues (soi)", async () => {
    const { app, admin, anne, id } = await setup();
    const bus = spyBus(app);
    expect((await call(app, admin, "POST", `/api/admin/users/${id("zed")}/role`, { role: "sous_admin" })).statusCode).toBe(200);
    expect(bus.got("compte")).toEqual(new Set([id("zed")]));
    bus.spy.mockClear();
    expect((await call(app, anne, "PUT", "/api/auth/profile", { firstName: "Anne", lastName: "Martin", email: "" })).statusCode).toBe(200);
    expect(bus.got("compte")).toEqual(new Set([id("anne")]));
    expect(bus.got("teams")).toEqual(new Set(["carl", "anne", "bea", "dora", "nora"].map(id)));
    expect(bus.got("tasks")).toEqual(new Set(["carl", "anne", "bea", "dora"].map(id))); // pas Nora, sans « voir »
    bus.spy.mockClear();
    expect((await call(app, anne, "DELETE", "/api/auth/avatar")).statusCode).toBe(204);
    expect(bus.got("compte")).toEqual(new Set([id("anne")]));
    bus.spy.mockClear();
    expect((await call(app, anne, "PATCH", "/api/auth/preferences", { theme: "sable", archiveAfter: "1j" })).statusCode).toBe(200);
    expect(bus.got("compte")).toEqual(new Set([id("anne")]));
    expect(bus.got("teams").size).toBe(0);
    bus.spy.mockClear();
    expect((await call(app, anne, "POST", "/api/notifications/lu")).statusCode).toBe(204);
    expect(bus.got("notifications")).toEqual(new Set([id("anne")]));
    bus.spy.mockClear();
    expect((await call(app, anne, "POST", "/api/notifications/999999/lu")).statusCode).toBe(404);
    expect(bus.spy).not.toHaveBeenCalled();
  });
});

describe("revue v0.19.1b : partages en attente, changements réels, erreurs d'audience, refus", () => {
  it("profil : partage EN ATTENTE vers la personne → aucun signal à son auteur ; e-mail seul → soi seulement ; nom changé → co-membres et partages acceptés", async () => {
    const { app, anne, zed, sam, id } = await setup();
    await call(app, zed, "POST", "/api/shares", { userId: id("anne"), perms: PERM.voir }); // jamais accepté
    const sh = (await call(app, anne, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir })).json() as { id: number };
    await call(app, sam, "POST", `/api/shares/${sh.id}/accepter`);
    const bus = spyBus(app);
    const everyone = () => new Set(bus.spy.mock.calls.flatMap(([u]) => [...u]));
    // E-mail seul : rien ne change pour les autres.
    expect((await call(app, anne, "PUT", "/api/auth/profile", { firstName: "Anne", lastName: "Martin", email: "anne@exemple.fr", currentPassword: "motdepasse-solide-2" })).statusCode).toBe(200);
    bus.spy.mockClear();
    expect((await call(app, anne, "PUT", "/api/auth/profile", { firstName: "Anne", lastName: "Martin", email: "autre@exemple.fr", currentPassword: "motdepasse-solide-2" })).statusCode).toBe(200);
    expect(everyone()).toEqual(new Set([id("anne")]));
    expect(bus.got("compte")).toEqual(new Set([id("anne")]));
    // Nom changé : co-membres, partage accepté (Sam) ; jamais Zed (partage en attente).
    bus.spy.mockClear();
    expect((await call(app, anne, "PUT", "/api/auth/profile", { firstName: "Annabelle", lastName: "Martin", email: "autre@exemple.fr" })).statusCode).toBe(200);
    expect(everyone()).not.toContain(id("zed"));
    expect(bus.got("shares")).toEqual(new Set([id("sam")]));
    expect(bus.got("tasks")).toEqual(new Set(["carl", "anne", "bea", "dora", "sam"].map(id)));
    // Photo retirée alors qu'il n'y en avait pas : rien pour les autres.
    bus.spy.mockClear();
    expect((await call(app, anne, "DELETE", "/api/auth/avatar")).statusCode).toBe(204);
    expect(everyone()).toEqual(new Set([id("anne")]));
  });

  it("compte désactivé : l'auteur d'un partage en attente vers lui n'est pas prévenu", async () => {
    const { app, admin, zed, id } = await setup();
    await call(app, zed, "POST", "/api/shares", { userId: id("sam"), perms: PERM.voir });
    const bus = spyBus(app);
    expect((await call(app, admin, "POST", `/api/admin/users/${id("sam")}/desactiver`)).statusCode).toBe(200);
    expect(new Set(bus.spy.mock.calls.flatMap(([u]) => [...u]))).not.toContain(id("zed"));
  });

  it("audience qui lève (avant ou après l'écriture) : journalisée, l'écriture et la réponse restent intactes, aucun signal", async () => {
    const { app, db, admin, anne, id, team } = await setup();
    const bus = spyBus(app);
    const real = db.prepare.bind(db);
    const boom = (marker: string) => vi.spyOn(db, "prepare").mockImplementation((sql: string) => {
      if (sql.includes(marker)) throw new Error("base indisponible");
      return real(sql);
    });
    // Après l'écriture (onSend) : administrateurs actifs du support.
    let spy = boom("SELECT id u FROM users WHERE role = 'admin'");
    const t = await call(app, anne, "POST", "/api/support/tickets", { subject: "Souci", category: "question", body: "Bonjour" });
    spy.mockRestore();
    expect(t.statusCode).toBe(201);
    expect(t.json()).toMatchObject({ subject: "Souci" });
    expect(bus.got("support").size).toBe(0);
    // Avant l'écriture (preHandler) : tâches attribuées du membre visé.
    spy = boom("WHERE t.team_id = ?1 AND x.user_id = ?2");
    const r = await call(app, admin, "PUT", `/api/teams/${team.id}/members/${id("zed")}`, { role: "membre", perms: DEFAULT_MEMBER_PERMS });
    spy.mockRestore();
    expect(r.statusCode).toBe(200);
    expect(db.prepare("SELECT 1 FROM team_members WHERE team_id=? AND user_id=?").get(team.id, id("zed"))).toBeTruthy();
    expect(bus.got("teams").size).toBe(0);
  });

  it("équipe : modification refusée (403) → aucun signal", async () => {
    const { app, anne, team, id } = await setup();
    const bus = spyBus(app);
    expect((await call(app, anne, "PUT", `/api/teams/${team.id}/members/${id("dora")}`, { role: "membre", perms: PERM.voir })).statusCode).toBe(403);
    expect((await call(app, anne, "DELETE", `/api/teams/${team.id}/members/${id("dora")}`)).statusCode).toBe(403);
    expect(bus.spy).not.toHaveBeenCalled();
  });
});
