import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIRST_ACCESS_FILE, ID_ALPHABET, ensureAdmin, generateUsername, resetAdmin, resetUserPassword, takeFirstAccess } from "../src/bootstrap.js";
import { openDb } from "../src/db.js";
import { migrate } from "../src/migrations.js";
import { verifyPassword } from "../src/passwords.js";

const field = (txt: string, label: string) => txt.split("\n").find((l) => l.trim().startsWith(label))!.split(": ")[1]!.trim();

async function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "vaeom-boot-"));
  const db = openDb(":memory:");
  migrate(db, { dataDir: null, appVersion: "1.0.0" });
  await ensureAdmin(db, dir);
  return { dir, db, txt: takeFirstAccess(dir)! };
}

// OWASP A07/A06 : compte initial sans secret partagé, secrets affichés une seule fois, stockés hachés.
describe("premier démarrage", () => {
  it("identifiant : 20 lettres sans caractères ambigus (i, l, o)", () => {
    for (let i = 0; i < 200; i++) {
      const u = generateUsername();
      expect(u).toMatch(/^[a-z]{20}$/);
      expect(u).not.toMatch(/[ilo]/);
      expect([...u].every((c) => ID_ALPHABET.includes(c))).toBe(true);
    }
  });

  it("crée un seul admin, fichier en 600, affichage unique", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-boot-"));
    const db = openDb(":memory:");
    migrate(db, { dataDir: null, appVersion: "1.0.0" });
    expect(await ensureAdmin(db, dir)).toBe(true);
    expect(await ensureAdmin(db, dir)).toBe(false);
    if (process.platform !== "win32") expect(statSync(join(dir, FIRST_ACCESS_FILE)).mode & 0o777).toBe(0o600);
    expect(takeFirstAccess(dir)).toContain("Clé de récupération");
    expect(existsSync(join(dir, FIRST_ACCESS_FILE))).toBe(false);
    expect(takeFirstAccess(dir)).toBeNull();
    expect((db.prepare("SELECT count(*) n FROM users WHERE role='admin'").get() as { n: number }).n).toBe(1);
  });

  it("la base ne contient que des hachés argon2id, jamais les secrets en clair", async () => {
    const { db, txt } = await fresh();
    const pwd = field(txt, "Mot de passe");
    const key = field(txt, "Clé de récupération");
    const dump = JSON.stringify([db.prepare("SELECT * FROM users").all(), db.prepare("SELECT * FROM settings").all(), db.prepare("SELECT * FROM audit").all()]);
    expect(dump).not.toContain(pwd);
    expect(dump).not.toContain(key);
    const h = (db.prepare("SELECT password_hash h FROM users").get() as { h: string }).h;
    expect(await verifyPassword(pwd, h)).toBe(true);
  });

  it("reset-admin : clé invalide refusée et journalisée", async () => {
    const { db } = await fresh();
    expect(await resetAdmin(db, "AAAAA-BBBBB-CCCCC")).toBeNull();
    expect((db.prepare("SELECT action FROM audit ORDER BY id DESC").get() as { action: string }).action).toBe("installation.reset_refuse");
  });

  it("reset-admin : bonne clé → nouveau mot de passe, déverrouillage, sessions révoquées, clé à usage unique", async () => {
    const { db, txt } = await fresh();
    const oldPwd = field(txt, "Mot de passe");
    const key = field(txt, "Clé de récupération");
    db.prepare("UPDATE users SET locked_until='2999-01-01', failed_logins=5").run();
    db.prepare("INSERT INTO sessions VALUES('h',1,'c',null,null,'x','x','2999-01-01')").run();
    const out = (await resetAdmin(db, key.toLowerCase().replaceAll("-", " ")))!;
    expect(out).toContain(field(txt, "Identifiant"));
    const u = db.prepare("SELECT password_hash h, locked_until l, failed_logins f FROM users").get() as { h: string; l: string | null; f: number };
    expect(await verifyPassword(oldPwd, u.h)).toBe(false);
    expect(await verifyPassword(field(out, "Mot de passe"), u.h)).toBe(true);
    expect([u.l, u.f]).toEqual([null, 0]);
    expect((db.prepare("SELECT count(*) n FROM sessions").get() as { n: number }).n).toBe(0);
    expect(await resetAdmin(db, key)).toBeNull();
    expect(await resetAdmin(db, field(out, "Clé de récupération"))).not.toBeNull();
  });

  it("reset-admin : réactive le compte de secours désactivé et retire sa double authentification (S-09, S-14)", async () => {
    const { db, txt } = await fresh();
    db.prepare("UPDATE users SET disabled_at='2026-01-01T00:00:00.000Z', totp_secret='JBSWY3DPEHPK3PXP', totp_last_step=5").run();
    db.prepare("INSERT INTO totp_recovery(user_id, code_hash, created_at) VALUES(1, 'h', 'x')").run();
    expect(await resetAdmin(db, field(txt, "Clé de récupération"))).not.toBeNull();
    const u = db.prepare("SELECT disabled_at d, totp_secret t, totp_last_step s FROM users").get() as { d: string | null; t: string | null; s: number | null };
    expect(u).toEqual({ d: null, t: null, s: null });
    expect((db.prepare("SELECT count(*) n FROM totp_recovery").get() as { n: number }).n).toBe(0);
  });

  it("reset-mdp : compte utilisateur réinitialisé et journalisé ; admin local et compte inconnu refusés", async () => {
    const { db, txt } = await fresh();
    expect(await resetUserPassword(db, field(txt, "Identifiant"))).toMatchObject({ ok: false });
    expect(await resetUserPassword(db, "inconnu")).toMatchObject({ ok: false });
    db.prepare("INSERT INTO users(username,password_hash,role,created_at,failed_logins,locked_until) VALUES('jean','x','user','now',10,'2999-01-01')").run();
    db.prepare("INSERT INTO sessions VALUES('h2',2,'c',null,null,'x','x','2999-01-01')").run();
    const r = await resetUserPassword(db, "jean");
    if (!r.ok) throw new Error(r.error);
    const u = db.prepare("SELECT password_hash h, locked_until l, failed_logins f FROM users WHERE username='jean'").get() as { h: string; l: string | null; f: number };
    expect(await verifyPassword(field(r.text, "Mot de passe temporaire"), u.h)).toBe(true);
    expect([u.l, u.f]).toEqual([null, 0]);
    expect((db.prepare("SELECT count(*) n FROM sessions WHERE user_id=2").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT action FROM audit ORDER BY id DESC").get() as { action: string }).action).toBe("installation.mdp_reinitialise");
    // Double authentification retirée : la personne qui a perdu son téléphone retrouve l'accès.
    db.prepare("UPDATE users SET totp_secret='JBSWY3DPEHPK3PXP' WHERE username='jean'").run();
    expect((await resetUserPassword(db, "jean")).ok).toBe(true);
    expect((db.prepare("SELECT totp_secret t FROM users WHERE username='jean'").get() as { t: string | null }).t).toBeNull();
  });
});
