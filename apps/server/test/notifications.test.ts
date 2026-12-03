import { DEFAULT_LABELS } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
type N = { id: number; kind: string; text: string; link: string; read: boolean };
const list = async (app: Ctx["app"], s: Session) => (await call(app, s, "GET", "/api/notifications")).json() as { items: N[]; unread: number };

async function setup() {
  const ctx = await makeApp();
  const { app, db } = ctx;
  const admin = await setupAdmin(app);
  const julien = await createUser(app, db, "julien.resp");
  const julie = await createUser(app, db, "julie.m");
  const autre = await createUser(app, db, "autre.p");
  const [jn, je, ax] = ["julien.resp", "julie.m", "autre.p"].map((u) => idOf(db, u));
  const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
  await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jn}`, { role: "responsable", perms: 63 });
  return { ...ctx, admin, julien, julie, autre, jn, je, ax, team };
}

describe("notifications", () => {
  it("invitation : notifiée, lue en acceptant ; invitation retirée = notification retirée", async () => {
    const { app, admin, julien, julie, autre, je, ax, team } = await setup();
    await call(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: je, role: "membre", perms: 3 });
    let n = await list(app, julie);
    expect(n.unread).toBe(1);
    expect(n.items[0]).toMatchObject({ kind: "invitation", link: "/equipes", read: false });
    expect(n.items[0]!.text).toContain("Compta");
    const inv = (await call(app, julie, "GET", "/api/invitations/mine")).json()[0];
    await call(app, julie, "POST", `/api/invitations/${inv.id}/accepter`);
    n = await list(app, julie);
    expect(n).toMatchObject({ unread: 0, items: [{ kind: "invitation", read: true }] });

    const inv2 = (await call(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: ax, role: "membre", perms: 3 })).json();
    expect((await list(app, autre)).unread).toBe(1);
    await call(app, julien, "DELETE", `/api/teams/${team.id}/invitations/${inv2.id}`);
    expect(await list(app, autre)).toEqual({ unread: 0, items: [] });
    // Invitée qui refuse puis équipe renommée : la notification garde le nom connu à l’invitation (pas de fuite du nouveau nom).
    await call(app, julien, "POST", `/api/teams/${team.id}/invitations`, { userId: ax, role: "membre", perms: 3 });
    const inv3 = (await call(app, autre, "GET", "/api/invitations/mine")).json()[0];
    await call(app, autre, "POST", `/api/invitations/${inv3.id}/refuser`);
    expect((await call(app, admin, "PATCH", `/api/admin/teams/${team.id}`, { name: "Secret" })).statusCode).toBe(200);
    const txt = (await list(app, autre)).items[0]!.text;
    expect(txt).toContain("Compta");
    expect(txt).not.toContain("Secret");
  });

  it("attribution et réponses : chaque partie est prévenue, jamais soi-même ; lecture réservée au destinataire", async () => {
    const { app, db, julien, julie, autre, admin, jn, je, team } = await setup();
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${je}`, { role: "membre", perms: 3 });
    const t = (await call(app, julien, "POST", "/api/tasks", { title: "Bilan TVA", teamId: team.id, assigneeId: je, date: "2026-12-07", startTime: "09:00", endTime: "10:30" })).json();
    expect(t.assignment.assignedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    let n = await list(app, julie);
    expect(n.items[0]).toMatchObject({ kind: "attribution", link: `/agenda?tache=${t.id}`, read: false });
    expect(n.items[0]!.text).toMatch(/vous a attribué « Bilan TVA » \(.*09:00–10:30\)/);
    // Pas de notification pour soi ; seulement l'annonce de l'ajout de Julie par l'administration (S-10, S-11).
    expect((await list(app, julien)).items.map((x) => x.text)).toEqual([expect.stringContaining("a ajouté")]);
    await call(app, julien, "POST", "/api/notifications/lu");

    // Julie propose une autre date : Julien est prévenu ; sa notification à elle est lue (elle a répondu).
    await call(app, julie, "POST", `/api/tasks/${t.id}/attribution`, { action: "proposer", date: "2026-12-08", startTime: "14:00" });
    expect((await list(app, julie)).unread).toBe(0);
    n = await list(app, julien);
    expect(n.items[0]).toMatchObject({ kind: "proposition" });
    expect(n.items[0]!.text).toContain("14:00");
    await call(app, julien, "POST", `/api/tasks/${t.id}/attribution`, { action: "accepter" });
    expect((await list(app, julie)).items[0]).toMatchObject({ kind: "date_acceptee" });

    // Replanifiée par Julien : Julie doit accepter la nouvelle date.
    await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-10" });
    expect((await list(app, julie)).items[0]).toMatchObject({ kind: "replanifiee", read: false });
    // Formulaire renvoyé sans changement : pas de notification ni de remise en question. Replanifier en boucle : une seule notification.
    const before = (await list(app, julie)).items.length;
    await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { date: "2026-12-10" });
    for (const d of ["2026-12-11", "2026-12-12", "2026-12-13"]) await call(app, julien, "PATCH", `/api/tasks/${t.id}`, { date: d });
    const after = await list(app, julie);
    expect(after.items.length).toBe(before);
    expect(after.items.filter((x) => x.kind === "replanifiee")).toHaveLength(1);
    expect(after.items[0]!.text).toContain("13 déc.");

    // Personne d'autre ne lit ni ne marque une notification de Julie.
    const nid = (await list(app, julie)).items[0]!.id;
    expect((await call(app, autre, "POST", `/api/notifications/${nid}/lu`)).statusCode).toBe(404);
    expect((await call(app, julie, "POST", `/api/notifications/${nid}/lu`)).statusCode).toBe(204);
    await call(app, julie, "POST", "/api/notifications/lu");
    expect((await list(app, julie)).unread).toBe(0);

    // Julie quitte l'équipe : les notifications de tâches qu'elle ne voit plus disparaissent de sa liste.
    await call(app, admin, "DELETE", `/api/teams/${team.id}/members/${je}`);
    expect((await list(app, julie)).items.filter((x) => x.kind !== "invitation")).toEqual([]);
    expect((db.prepare("SELECT count(*) n FROM notifications WHERE user_id=?").get(jn!) as { n: number }).n).toBeGreaterThan(0);
  });

  it("partage de calendrier : notifié ; retiré = notification retirée", async () => {
    const { app, julie, autre, ax } = await setup();
    const sh = (await call(app, julie, "POST", "/api/shares", { userId: ax, perms: 1 })).json();
    expect((await list(app, autre)).items[0]).toMatchObject({ kind: "partage", link: "/partages" });
    await call(app, julie, "DELETE", `/api/shares/${sh.id}`);
    expect((await list(app, autre)).items).toEqual([]);
  });
});

describe("étiquettes proposées", () => {
  it("créées avec le compte ; l'ajout ne recrée que celles qui manquent", async () => {
    const { app, db, admin, julie } = await setup();
    // Compte créé par l’administration : les 10 étiquettes proposées sont là dès le départ.
    const created = (await call(app, admin, "POST", "/api/admin/users", { firstName: "Marie", lastName: "Neuve" })).json();
    const names = (db.prepare("SELECT name FROM labels WHERE owner_id=? ORDER BY name").all(created.user.id) as { name: string }[]).map((l) => l.name);
    expect(names.sort()).toEqual(DEFAULT_LABELS.map((l) => l.name).sort());
    // Compte existant sans étiquettes : le bouton les ajoute ; un second appel n’ajoute que celles qui manquent.
    expect((await call(app, julie, "POST", "/api/labels/proposees")).json()).toEqual({ added: 10 });
    const mine = (await call(app, julie, "GET", "/api/labels")).json() as { id: number; name: string }[];
    expect((await call(app, julie, "POST", "/api/labels/proposees")).json()).toEqual({ added: 0 });
    await call(app, julie, "DELETE", `/api/labels/${mine.find((l) => l.name === "Urgent")!.id}`);
    expect((await call(app, julie, "POST", "/api/labels/proposees")).json()).toEqual({ added: 1 });
  });
});
