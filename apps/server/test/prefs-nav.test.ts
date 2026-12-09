import { describe, expect, it } from "vitest";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

describe("préférence « sections repliées » de la barre latérale", () => {
  it("vide par défaut ; enregistrée par compte, sans doublon, en ordre canonique ; valeurs hostiles refusées", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    const b = await createUser(app, db, "bob");
    const patch = (payload: Record<string, unknown>) => app.inject({ method: "PATCH", url: "/api/auth/preferences", headers: auth(a), payload });
    const get = (s: typeof a) => app.inject({ method: "GET", url: "/api/auth/preferences", headers: auth(s) });
    expect((await get(a)).json().navCollapsed).toEqual([]);
    const r = await patch({ navCollapsed: ["aide", "personnel"] });
    expect(r.statusCode).toBe(200);
    expect(r.json().navCollapsed).toEqual(["personnel", "aide"]);
    expect((await get(a)).json().navCollapsed).toEqual(["personnel", "aide"]);
    expect((await get(b)).json().navCollapsed).toEqual([]); // propre à chaque compte
    for (const bad of [
      { navCollapsed: ["inconnue"] }, { navCollapsed: ["aide", "aide"] }, { navCollapsed: "aide" }, { navCollapsed: null },
      { navCollapsed: ["personnel", "equipe", "administration", "aide", "personnel"] }, { navCollapsed: [1] },
    ]) expect((await patch(bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect((await get(a)).json().navCollapsed).toEqual(["personnel", "aide"]); // rien d'écrit par un envoi refusé
    expect((await patch({ navCollapsed: [] })).json().navCollapsed).toEqual([]);
  });

  it("valeur stockée corrompue : préférences par défaut, rien ne casse", async () => {
    const { app, db } = await makeApp();
    const a = await setupAdmin(app);
    db.prepare("INSERT INTO user_prefs(user_id,data,updated_at) VALUES((SELECT id FROM users WHERE username='admin'),?,?)")
      .run(JSON.stringify({ navCollapsed: ["<script>"] }), new Date().toISOString());
    const r = await app.inject({ method: "GET", url: "/api/auth/preferences", headers: auth(a) });
    expect(r.statusCode).toBe(200);
    expect(r.json().navCollapsed).toEqual([]);
  });
});
