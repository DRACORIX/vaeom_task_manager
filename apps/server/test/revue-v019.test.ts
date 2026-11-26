import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;

describe("revue v0.19.0", () => {
  it("liste « caler » (?ouvertes=1) : ni faites ni annulées, sans date d'abord ; mêmes règles de visibilité ; paramètre strict", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const zoe = await createUser(app, db, "zoe");
    const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json();
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${idOf(db, "alice")}`, { role: "membre", perms: 1 | 2 | 4 | 8 });
    const mk = async (x: Record<string, unknown>) => (await call(app, alice, "POST", "/api/tasks", { teamId: team.id, ...x })).json().id as number;
    const datee = await mk({ title: "Datée", date: "2026-12-01" });
    const libre = await mk({ title: "À planifier" });
    await mk({ title: "Faite", status: "fait" });
    const annulee = await mk({ title: "Annulée" });
    await call(app, alice, "PATCH", `/api/tasks/${annulee}`, { cancelled: true });
    const got = (await call(app, alice, "GET", `/api/tasks?team=${team.id}&ouvertes=1`)).json() as { id: number }[];
    expect(got.map((t) => t.id)).toEqual([libre, datee]);
    // Sans le paramètre : toutes les non archivées, datées d'abord (inchangé).
    expect(((await call(app, alice, "GET", `/api/tasks?team=${team.id}`)).json() as { id: number }[])[0]!.id).toBe(datee);
    // Hors équipe : rien ; valeur inconnue : 400.
    expect((await call(app, zoe, "GET", `/api/tasks?team=${team.id}&ouvertes=1`)).json()).toEqual([]);
    expect((await call(app, alice, "GET", `/api/tasks?team=${team.id}&ouvertes=oui`)).statusCode).toBe(400);
  });
});
