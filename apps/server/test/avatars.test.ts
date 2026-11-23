import { avatarColor, avatarInk } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { sniffImage } from "../src/avatars.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "PUT" | "POST" | "DELETE" | "PATCH", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });

/** PNG minimal valide de w×h (en-tête IHDR suffisant pour la vérification de signature et de dimensions). */
function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  // Bloc de fin IEND (longueur 0, type, CRC).
  return Buffer.concat([b, Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
}
const dataUrl = (b: Buffer, type = "image/png") => `data:${type};base64,${b.toString("base64")}`;

describe("photos de profil et couleurs", () => {
  it("35 personnes : 35 couleurs nettement distinctes, texte lisible", () => {
    const hex = Array.from({ length: 35 }, (_, i) => avatarColor(i));
    expect(new Set(hex).size).toBe(35);
    const rgb = hex.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
    let min = Infinity;
    for (let i = 0; i < rgb.length; i++) for (let j = i + 1; j < rgb.length; j++) min = Math.min(min, Math.hypot(...rgb[i]!.map((v, k) => v - rgb[j]![k]!)));
    expect(min).toBeGreaterThan(18);
    for (const h of hex) expect(["#FFFFFF", "#1F1A15"]).toContain(avatarInk(h));
  });

  it("chaque compte reçoit un rang de couleur libre, unique", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    for (const u of ["a.un", "b.deux", "c.trois"]) await createUser(app, db, u);
    const ranks = (db.prepare("SELECT color_index FROM users ORDER BY id").all() as { color_index: number }[]).map((r) => r.color_index);
    expect(new Set(ranks).size).toBe(ranks.length);
    expect(ranks.every((r) => Number.isInteger(r))).toBe(true);
  });

  it("envoi vérifié par le serveur (signature, taille, dimensions) ; servie comme image ; retrait", async () => {
    const { app, db } = await makeApp();
    await setupAdmin(app);
    const u = await createUser(app, db, "photo.user");
    const other = await createUser(app, db, "autre.user");
    // Faux type : du HTML déclaré en PNG est refusé (le type est lu dans les octets).
    expect((await call(app, u, "PUT", "/api/auth/avatar", { data: dataUrl(Buffer.from("<script>alert(1)</script>")) })).statusCode).toBe(400);
    expect((await call(app, u, "PUT", "/api/auth/avatar", { data: "data:image/svg+xml;base64,PHN2Zz4=" })).statusCode).toBe(400);
    expect((await call(app, u, "PUT", "/api/auth/avatar", { data: dataUrl(png(4000, 4000)) })).statusCode).toBe(400);
    // Données cachées après la fin de l'image : refusées.
    const smuggled = await call(app, u, "PUT", "/api/auth/avatar", { data: dataUrl(Buffer.concat([png(64, 64), Buffer.from("<html>charge</html>")])) });
    expect(smuggled.statusCode).toBe(400);
    expect(smuggled.json().error).toContain("données inattendues");
    const ok = await call(app, u, "PUT", "/api/auth/avatar", { data: dataUrl(png(256, 256), "image/webp") });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().avatar).toMatch(/^\/api\/users\/\d+\/avatar\?v=/);
    // Une autre personne connectée la voit (pastilles), avec un type fixé par le serveur et sans exécution possible.
    const img = await call(app, other, "GET", ok.json().avatar);
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(img.headers["content-security-policy"])).toContain("sandbox");
    expect((await app.inject({ method: "GET", url: ok.json().avatar })).statusCode).toBe(401);
    expect((await call(app, u, "DELETE", "/api/auth/avatar")).statusCode).toBe(204);
    expect((await call(app, u, "GET", "/api/auth/personne")).json().avatar).toBeNull();
    expect((await call(app, other, "GET", ok.json().avatar)).statusCode).toBe(404);
  });

  it("reconnaît PNG, JPEG et WebP, refuse le reste", () => {
    expect(sniffImage(png(64, 32))).toEqual({ type: "image/png", w: 64, h: 32 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x30, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00]);
    expect(sniffImage(jpeg)).toEqual({ type: "image/jpeg", w: 64, h: 48 });
    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "latin1");
    webp.write("WEBPVP8X", 8, "latin1");
    webp.writeUIntLE(99, 24, 3);
    webp.writeUIntLE(49, 27, 3);
    expect(sniffImage(webp)).toEqual({ type: "image/webp", w: 100, h: 50 });
    expect(sniffImage(Buffer.from("GIF89a................................"))).toBeNull();
  });

  it("pastilles : les autres personnes d'une tâche, jamais soi-même", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const chef = await createUser(app, db, "chef.p");
    await createUser(app, db, "julie.p");
    const [cid, jid] = ["chef.p", "julie.p"].map((x) => (db.prepare("SELECT id FROM users WHERE username=?").get(x) as { id: number }).id);
    const team = (await call(app, admin, "POST", "/api/admin/teams", { name: "Paie" })).json();
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${cid}`, { role: "responsable", perms: 0 });
    await call(app, admin, "PUT", `/api/teams/${team.id}/members/${jid}`, { role: "membre", perms: 7 });
    const t = (await call(app, chef, "POST", "/api/tasks", { title: "Bulletins", teamId: team.id, assigneeId: jid })).json();
    expect(t.people.map((p: { id: number }) => p.id)).toEqual([jid]);
    expect(t.people[0]).toMatchObject({ initials: expect.stringMatching(/^[A-Z]{1,2}$/), color: expect.stringMatching(/^#[0-9A-F]{6}$/) });
    expect((await call(app, chef, "POST", "/api/tasks", { title: "Perso" })).json().people).toEqual([]);
  });
});
