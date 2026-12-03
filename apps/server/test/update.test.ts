import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { callUpdater, healthzAuthorized, healthzToken, updaterTarget } from "../src/update.js";
import { auth, makeApp, setupAdmin } from "./helpers.js";

const TOKEN = "u".repeat(40);
const status = { current: "0.21.0", latest: null, available: false, phase: "idle", message: "", checkedAt: null, autoUpdate: false, history: [] };

/** Faux updater : renvoie `body` et note l'en-tête d'autorisation reçu. */
async function fakeUpdater(body: string, listen: (s: ReturnType<typeof createServer>, done: () => void) => void) {
  const seen: (string | undefined)[] = [];
  const srv = createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(body);
  });
  await new Promise<void>((r) => listen(srv, r));
  return { srv, seen };
}

describe("UPDATER_URL limitée à la machine (S-65, S-43)", () => {
  it.each([
    ["unix:/run/vaeom-maj/updater.sock", { socketPath: "/run/vaeom-maj/updater.sock" }],
    ["http://127.0.0.1:8081", { host: "127.0.0.1", port: 8081 }],
    ["http://[::1]:8081", { host: "::1", port: 8081 }],
    ["http://localhost:8081/", { host: "127.0.0.1", port: 8081 }],
  ])("acceptée : %s", (raw, want) => {
    expect(updaterTarget(raw)).toEqual(want);
  });
  it.each([
    "http://192.0.2.10:8081", "http://updater.exemple.fr:8081", "https://127.0.0.1:8081", "http://user:pw@127.0.0.1:8081",
    "http://127.0.0.1:8081/api", "http://127.0.0.1:8081/?x=1", "unix:relatif.sock", "unix:/run/../etc/x.sock", "file:///etc/passwd", "pas une url",
    "http://127.0.0.1.nip.io:8081",
  ])("refusée : %s", (raw) => {
    expect(() => updaterTarget(raw)).toThrow("UPDATER_URL invalide");
  });
  it("UPDATER_URL refusée : l'application démarre, la page répond 503 et le jeton ne part nulle part", async () => {
    const { app } = await makeApp({ UPDATER_URL: "http://192.0.2.10:8081" });
    const s = await setupAdmin(app);
    const r = await app.inject({ url: "/api/admin/update", headers: auth(s) });
    expect(r.statusCode).toBe(503);
  });
});

describe("appel de l'updater", () => {
  it("réponse bornée en taille : refusée au-delà de 64 Kio", async () => {
    const { srv } = await fakeUpdater(JSON.stringify({ ...status, message: "x".repeat(100_000) }), (s, r) => s.listen(0, "127.0.0.1", r));
    try {
      const port = (srv.address() as AddressInfo).port;
      await expect(callUpdater({ host: "127.0.0.1", port }, "/status", "GET", TOKEN)).rejects.toThrow("trop volumineuse");
    } finally {
      srv.close();
    }
  });
  it("code d'erreur et JSON illisible : refusés", async () => {
    const bad = createServer((_q, res) => res.writeHead(401).end("{}"));
    await new Promise<void>((r) => bad.listen(0, "127.0.0.1", r));
    const txt = await fakeUpdater("pas du json", (s, r) => s.listen(0, "127.0.0.1", r));
    try {
      await expect(callUpdater({ host: "127.0.0.1", port: (bad.address() as AddressInfo).port }, "/status", "GET", TOKEN)).rejects.toThrow("401");
      await expect(callUpdater({ host: "127.0.0.1", port: (txt.srv.address() as AddressInfo).port }, "/status", "GET", TOKEN)).rejects.toThrow("illisible");
    } finally {
      bad.close();
      txt.srv.close();
    }
  });
  it.skipIf(process.platform === "win32")("socket local : la page d'administration passe par lui, jeton transmis", async () => {
    const sock = join(mkdtempSync(join(tmpdir(), "maj-")), "updater.sock");
    const { srv, seen } = await fakeUpdater(JSON.stringify(status), (s, r) => s.listen(sock, r));
    try {
      const { app } = await makeApp({ UPDATER_URL: `unix:${sock}` });
      const s = await setupAdmin(app);
      const r = await app.inject({ url: "/api/admin/update", headers: auth(s) });
      expect(r.statusCode).toBe(200);
      expect(r.json().current).toBe("0.21.0");
      expect(seen).toEqual([`Bearer ${TOKEN}`]);
    } finally {
      srv.close();
    }
  });
});

describe("jeton du contrôle de santé (S-43)", () => {
  it("HMAC-SHA256(jeton, \"vaeom-healthz\") : même valeur que l'updater et install.sh", () => {
    expect(healthzToken("x".repeat(32))).toBe("e63d60cf7ff7e41f116f3a60baca7c4e3ccf31c4d9f98c9b38c144c4ed62c821");
  });
  it("accepté : jeton dérivé, ou jeton partagé (updater d'une version antérieure) ; refusé sinon", () => {
    expect(healthzAuthorized(`Bearer ${healthzToken(TOKEN)}`, TOKEN)).toBe(true);
    expect(healthzAuthorized(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(healthzAuthorized(undefined, TOKEN)).toBe(false);
    expect(healthzAuthorized(`Bearer ${healthzToken("v".repeat(40))}`, TOKEN)).toBe(false);
    expect(healthzAuthorized(healthzToken(TOKEN), TOKEN)).toBe(false);
  });
});
