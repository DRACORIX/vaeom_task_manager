import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const ABS = { type: "conge", startDate: "2026-12-01", endDate: "2026-12-02", period: "journee" };
const RANGE = "from=2026-11-01&to=2026-12-31";

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const moi = await createUser(app, db, "rayane.g");
  const julien = await createUser(app, db, "julien.l");
  const autre = await createUser(app, db, "autre.x");
  return { ...ctx, moi, julien, autre, jid: idOf(db, "julien.l"), mid: idOf(db, "rayane.g"), aid: idOf(db, "autre.x") };
}

describe("partage de calendrier personnel", () => {
  it("invitation → rien de visible avant acceptation → droits appliqués par le serveur → retrait", async () => {
    const { app, moi, julien, autre, jid, mid } = await setup();
    const perso = (await call(app, moi, "POST", "/api/tasks", { title: "Dentiste", date: "2026-12-03" })).json();
    const sh = await call(app, moi, "POST", "/api/shares", { userId: jid, perms: 1 | 2 | 8 | 32 }); // ajouter et gérer : ignorés
    expect(sh.statusCode).toBe(201);
    expect(sh.json()).toMatchObject({ perms: 9, accepted: false });
    expect((await call(app, moi, "POST", "/api/shares", { userId: jid, perms: 1 })).statusCode).toBe(409);
    expect((await call(app, moi, "POST", "/api/shares", { userId: mid, perms: 1 })).statusCode).toBe(400);
    // En attente : invisible.
    expect((await call(app, julien, "GET", `/api/tasks?owner=${mid}`)).json()).toEqual([]);
    expect((await call(app, julien, "GET", `/api/absences?${RANGE}&owner=${mid}`)).statusCode).toBe(404);
    // Seule la personne invitée accepte.
    expect((await call(app, autre, "POST", `/api/shares/${sh.json().id}/accepter`)).statusCode).toBe(404);
    expect((await call(app, julien, "POST", `/api/shares/${sh.json().id}/accepter`)).json().accepted).toBe(true);
    const seen = (await call(app, julien, "GET", `/api/tasks?owner=${mid}`)).json();
    expect(seen.map((t: { title: string }) => t.title)).toEqual(["Dentiste"]);
    expect(seen[0]).toMatchObject({ canEdit: false, canReschedule: true, canDelete: false });
    // Pas dans « mes calendriers » par défaut (ni dans sa charge).
    expect((await call(app, julien, "GET", "/api/tasks")).json()).toEqual([]);
    // Droits : replanifier oui, modifier et supprimer non ; personne d'autre ne voit rien.
    expect((await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { date: "2026-12-04" })).statusCode).toBe(200);
    expect((await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { title: "Piraté" })).statusCode).toBe(403);
    expect((await call(app, julien, "DELETE", `/api/tasks/${perso.id}`)).statusCode).toBe(403);
    expect((await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { teamId: null })).statusCode).toBe(200); // inchangé : pas un déplacement
    expect((await call(app, autre, "GET", `/api/tasks?owner=${mid}`)).json()).toEqual([]);
    expect((await call(app, autre, "PATCH", `/api/tasks/${perso.id}`, { date: "2026-12-05" })).statusCode).toBe(404);
    // Seule la personne qui partage change les droits.
    expect((await call(app, julien, "PATCH", `/api/shares/${sh.json().id}`, { perms: 31 })).statusCode).toBe(404);
    expect((await call(app, moi, "PATCH", `/api/shares/${sh.json().id}`, { perms: 0 })).json().perms).toBe(1);
    expect((await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { date: "2026-12-06" })).statusCode).toBe(403);
    // Les étiquettes d'une tâche personnelle sont celles de son propriétaire : Julien ne pose pas les siennes (même avec « Modifier »).
    const lab = (await call(app, julien, "POST", "/api/labels", { name: "Suivi", icon: "tag", fill: null, outline: "#2E6538", pattern: "aucun", patternColor: "#2E6538", text: "auto" })).json();
    await call(app, moi, "PATCH", `/api/shares/${sh.json().id}`, { perms: 31 });
    const refused = await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { labelIds: [lab.id] });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toContain("propriétaire");
    expect((await call(app, julien, "GET", `/api/tasks?owner=${mid}`)).json()[0].canLabel).toBe(false);
    // Ses rappels, eux, restent possibles (et privés) ; renvoyer les étiquettes inchangées est accepté.
    expect((await call(app, julien, "PATCH", `/api/tasks/${perso.id}`, { labelIds: [], reminders: [{ anchor: "maintenant", urgency: "normal" }] })).statusCode).toBe(200);
    // Retrait : plus rien.
    expect((await call(app, autre, "DELETE", `/api/shares/${sh.json().id}`)).statusCode).toBe(404);
    expect((await call(app, moi, "DELETE", `/api/shares/${sh.json().id}`)).statusCode).toBe(204);
    expect((await call(app, julien, "GET", `/api/tasks?owner=${mid}`)).json()).toEqual([]);
    expect((await call(app, julien, "GET", "/api/reminders/due")).json()).toEqual([]);
    expect((await call(app, moi, "GET", "/api/tasks")).json()[0].labels).toEqual([]);
  });

  it("listes : données et reçues ; la personne invitée peut refuser", async () => {
    const { app, moi, julien, jid } = await setup();
    const sh = (await call(app, moi, "POST", "/api/shares", { userId: jid, perms: 1 })).json();
    expect((await call(app, moi, "GET", "/api/shares")).json().given).toHaveLength(1);
    expect((await call(app, julien, "GET", "/api/shares")).json().received[0]).toMatchObject({ ownerName: expect.any(String), accepted: false });
    expect((await call(app, julien, "DELETE", `/api/shares/${sh.id}`)).statusCode).toBe(204);
    expect((await call(app, moi, "GET", "/api/shares")).json().given).toEqual([]);
  });
});

describe("motif d'absence : visible seulement pour qui je choisis", () => {
  it("par personne (partage) et par équipe ; la note reste privée ; destinataires vérifiés par le serveur", async () => {
    const { app, db, moi, julien, autre, jid, aid, mid } = await setup();
    const admin = await setupAdmin(app);
    const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
    for (const id of [mid, aid]) await call(app, admin, "PUT", `/api/teams/${team.id}/members/${id}`, { role: "membre", perms: 1 });
    const autreTeam = (await call(app, admin, "POST", "/api/admin/teams", { name: "Ailleurs" })).json();
    const sh = (await call(app, moi, "POST", "/api/shares", { userId: jid, perms: 1 })).json();
    // Invitation pas encore acceptée : on ne peut pas encore lui montrer un motif.
    expect((await call(app, moi, "POST", "/api/absences", { ...ABS, reasonUsers: [jid] })).statusCode).toBe(400);
    await call(app, julien, "POST", `/api/shares/${sh.id}/accepter`);

    // Destinataires interdits : équipe dont je ne suis pas membre, personne sans partage.
    expect((await call(app, moi, "POST", "/api/absences", { ...ABS, reasonTeams: [autreTeam.id] })).statusCode).toBe(400);
    expect((await call(app, moi, "POST", "/api/absences", { ...ABS, reasonUsers: [aid] })).statusCode).toBe(400);

    // Sans choix : personne ne voit le motif.
    const a = (await call(app, moi, "POST", "/api/absences", { ...ABS, note: "secret" })).json();
    expect(a).toMatchObject({ type: "conge", reasonTeams: [], reasonUsers: [] });
    const vu = async (s: Session, q: string) => (await call(app, s, "GET", `/api/absences?${RANGE}&${q}`)).json()[0];
    expect(await vu(julien, `owner=${mid}`)).toMatchObject({ type: null, note: "" });
    expect(await vu(autre, `team=${team.id}`)).toMatchObject({ type: null, note: "" });

    // Julien coché : lui seul ; l'équipe cochée : vue d'équipe seulement. La note jamais.
    const put = await call(app, moi, "PUT", `/api/absences/${a.id}`, { ...ABS, note: "secret", reasonUsers: [jid] });
    expect(put.json().reasonUsers).toEqual([jid]);
    expect(await vu(julien, `owner=${mid}`)).toMatchObject({ type: "conge", note: "", reasonUsers: [] });
    expect(await vu(autre, `team=${team.id}`)).toMatchObject({ type: null });
    await call(app, moi, "PUT", `/api/absences/${a.id}`, { ...ABS, reasonTeams: [team.id] });
    expect(await vu(autre, `team=${team.id}`)).toMatchObject({ type: "conge", note: "" });
    expect(await vu(julien, `owner=${mid}`)).toMatchObject({ type: null }); // décoché

    // Retrait du partage : les motifs montrés à Julien sont retirés.
    await call(app, moi, "PUT", `/api/absences/${a.id}`, { ...ABS, reasonUsers: [jid] });
    await call(app, moi, "DELETE", `/api/shares/${sh.id}`);
    expect(db.prepare("SELECT count(*) n FROM absence_reason_grants WHERE user_id=?").get(jid)).toEqual({ n: 0 });
  });
});
