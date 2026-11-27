import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Db, openDb, tx } from "../src/db.js";
import { checkBackupFile, dbFingerprint, migrate, migrations } from "../src/migrations.js";
import { restoreIfRequested } from "../src/restore.js";

// Revue du lot « mise à jour plus sûre » : sauvegarde réutilisée seulement si la base n'a pas changé (H1), schéma de la
// sauvegarde contrôlé (B2), ROLLBACK qui ne masque pas l'erreur d'origine (B1).

const LAST = migrations.at(-1)!.id;
const T0 = "2020-01-01T00:00:00.000Z";
const failing = migrations.map((m) => (m.id === LAST ? { ...m, sql: `${m.sql}\nINSERT INTO table_inexistante VALUES(1);` } : m));

function base16() {
  const dir = mkdtempSync(join(tmpdir(), "revue-"));
  const file = join(dir, "vaeom.db");
  const db = openDb(file);
  migrate(db, { dataDir: null, appVersion: "0.15.1", list: migrations.filter((m) => m.id <= 16) });
  db.prepare("INSERT INTO users(id,username,password_hash,role,created_at) VALUES(1,'admin','x','admin',?)").run(T0);
  return { dir, file, db };
}
const meta = (dir: string) => JSON.parse(readFileSync(join(dir, "backups", "last-migration.json"), "utf8")) as { backup: string; fingerprint: string; fromSchema: number };
const users = (db: Db) => (db.prepare("SELECT username FROM users ORDER BY id").all() as { username: string }[]).map((u) => u.username);

describe("sauvegarde réutilisée seulement si la base n'a pas changé (H1)", () => {
  it("échec, écritures sous l'ancienne version, nouvel essai réussi, retour arrière : les écritures survivent", () => {
    const { dir, file, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    const first = meta(dir).backup;
    // L'ancienne version tourne (son restore.ts refuse : base au schéma de départ) ; on écrit.
    db.prepare("INSERT INTO users(id,username,password_hash,role,created_at) VALUES(2,'ecrit_entre_deux','x','user',?)").run(T0);
    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    expect(r.backup).not.toBe(first);
    db.close();
    // Contrôle de santé en échec : retour arrière, l'ancienne version restaure la sauvegarde d'avant migration.
    const requestFile = join(dir, "restauration.json");
    writeFileSync(requestFile, JSON.stringify({ version: "0.19.1" }));
    expect(restoreIfRequested({ requestFile, dataDir: dir, appVersion: "0.15.1" }).status).toBe("restauree");
    const d = openDb(file);
    expect(users(d)).toEqual(["admin", "ecrit_entre_deux"]);
    expect((d.prepare("SELECT max(id) m FROM schema_migrations").get() as { m: number }).m).toBe(16);
    d.close();
  });

  it("même empreinte mais sauvegarde de plus de 10 minutes (horodatage du nom) : nouvelle copie", () => {
    const { dir, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    const m = meta(dir);
    const old = join(dir, "backups", `pre-${Date.now() - 11 * 60_000}-0.19.1.db`);
    copyFileSync(m.backup, old);
    writeFileSync(join(dir, "backups", "last-migration.json"), JSON.stringify({ ...m, backup: old }));
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    expect(meta(dir).backup).not.toBe(old);
  });

  it("redémarrages rapprochés sans écriture : même sauvegarde ; empreinte notée dans last-migration.json", () => {
    const { dir, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    const m = meta(dir);
    expect(m.fingerprint).toBe(dbFingerprint(db));
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    expect(meta(dir).backup).toBe(m.backup);
  });

  it("empreinte : stable sans écriture, change à chaque écriture (ligne ajoutée, modifiée, supprimée)", () => {
    const { db } = base16();
    const a = dbFingerprint(db);
    expect(dbFingerprint(db)).toBe(a);
    db.prepare("UPDATE users SET username='admin2' WHERE id=1").run();
    const b = dbFingerprint(db);
    expect(b).not.toBe(a);
    db.prepare("INSERT INTO settings(key,value) VALUES('k','v')").run();
    const c = dbFingerprint(db);
    expect(c).not.toBe(b);
    db.prepare("DELETE FROM settings WHERE key='k'").run();
    expect(dbFingerprint(db)).toBe(b);
  });
});

describe("schéma de la sauvegarde contrôlé (B2)", () => {
  it("checkBackupFile : schéma attendu vérifié", () => {
    const { dir, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    const b = meta(dir).backup;
    expect(checkBackupFile(b, 16)).toBeNull();
    expect(checkBackupFile(b, 15)).toContain("schéma 16 au lieu de 15");
  });

  it("sauvegarde désignée remplacée par une base d'un autre schéma : pas réutilisée", () => {
    const { dir, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    const b = meta(dir).backup;
    const autre = openDb(join(dir, "autre.db"));
    migrate(autre, { dataDir: null, appVersion: "0.1.0", list: migrations.filter((m) => m.id <= 10) });
    autre.prepare("VACUUM INTO ?").run(join(dir, "autre-copie.db"));
    autre.close();
    copyFileSync(join(dir, "autre-copie.db"), b);
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    expect(meta(dir).backup).not.toBe(b);
  });
});

describe("transaction : erreur d'origine jamais masquée (B1)", () => {
  it("transaction déjà annulée par SQLite : l'erreur d'origine remonte, pas « no transaction is active »", () => {
    const db = openDb(":memory:");
    expect(() =>
      tx(db, () => {
        db.exec("ROLLBACK"); // comme SQLITE_FULL ou IOERR, qui annulent la transaction d'eux-mêmes
        throw new Error("erreur d'origine");
      }),
    ).toThrow("erreur d'origine");
    expect(db.isTransaction).toBe(false);
  });

  it("migration en échec : clés étrangères remises en service après le ROLLBACK", () => {
    const { dir, db } = base16();
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failing })).toThrow();
    expect(db.isTransaction).toBe(false);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});
