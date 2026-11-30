import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Db, openDb } from "../src/db.js";
import { IntegrityError, checkBackupFile, migrate, migrations, quickCheck } from "../src/migrations.js";

// Mise à jour plus sûre (v0.19.1) : lot de migrations en une seule transaction, sauvegarde réutilisée pendant des
// redémarrages en boucle, contrôle d'intégrité avant et après la sauvegarde.

const LAST = migrations.at(-1)!.id;
const upTo = (id: number) => migrations.filter((m) => m.id <= id);
const schema = (db: Db) => (db.prepare("SELECT max(id) m FROM schema_migrations").get() as { m: number }).m;
const tables = (db: Db) => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
const T0 = "2020-01-01T00:00:00.000Z";

/** Base réelle (fichier) au schéma `id`, avec des données : deux comptes, une équipe, un membre « 63 » ajouté en 2020. */
function base(id: number) {
  const dir = mkdtempSync(join(tmpdir(), "mig-"));
  const file = join(dir, "vaeom.db");
  const db = openDb(file);
  migrate(db, { dataDir: null, appVersion: "0.15.1", list: upTo(id) });
  // Dates d'application anciennes : la promotion 63 -> 127 de la migration 20 compare added_at à applied_at(15).
  db.prepare("UPDATE schema_migrations SET applied_at = ?").run("2021-01-01T00:00:00.000Z");
  db.prepare("INSERT INTO users(id,username,password_hash,role,created_at) VALUES(1,'admin','x','admin',?),(2,'alice','x','user',?)").run(T0, T0);
  db.prepare("INSERT INTO teams(id,name,created_at) VALUES(1,'Equipe',?)").run(T0);
  db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(1,2,'membre',63,?)").run(T0);
  db.prepare("INSERT INTO tasks(id,owner_id,title,status,created_at,updated_at) VALUES(1,2,'Garder','a_faire',?,?)").run(T0, T0);
  db.prepare("INSERT INTO notifications(user_id,kind,task_id,created_at) VALUES(2,'attribution',1,?)").run(T0);
  return { dir, file, db };
}

const perms = (db: Db) => (db.prepare("SELECT perms FROM team_members WHERE user_id=2").get() as { perms: number }).perms;

/** Liste réelle dont une migration tardive échoue (après une reconstruction de table et une donnée modifiée). */
function failingAt(id: number) {
  return migrations.map((m) => (m.id === id ? { ...m, sql: `${m.sql}\nINSERT INTO table_inexistante VALUES(1);` } : m));
}

describe("migrations : un seul bloc, tout ou rien", () => {
  it("échec d'une migration tardive sur une base au schéma 16 : schéma et données inchangés, puis succès 16 -> 22", () => {
    const { dir, db } = base(16);
    const avant = tables(db);
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(LAST) })).toThrow(`Migration ${LAST}`);
    // Rien d'appliqué : ni la 17, ni la reconstruction de notifications (20), ni la table des séries (21).
    expect(schema(db)).toBe(16);
    expect(tables(db)).toEqual(avant);
    expect(perms(db)).toBe(63);
    expect(db.prepare("SELECT count(*) n FROM notifications").get()).toEqual({ n: 1 });
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });

    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    expect(r.applied).toEqual(migrations.filter((m) => m.id > 16).map((m) => m.id));
    expect(schema(db)).toBe(LAST);
    expect(tables(db)).toContain("task_series");
    expect(db.prepare("SELECT title FROM tasks WHERE id=1").get()).toEqual({ title: "Garder" });
    expect(db.prepare("SELECT count(*) n FROM notifications").get()).toEqual({ n: 1 });
    expect(perms(db)).toBe(255); // membre hérité (avant la 15) promu par la 20 (127), puis « Archiver » par la 23
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("échec au milieu (migration 20, après la reconstruction) : ROLLBACK complet", () => {
    const { dir, db } = base(16);
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(20) })).toThrow("Migration 20");
    expect(schema(db)).toBe(16);
    expect(tables(db)).not.toContain("task_checklist_items");
    expect(tables(db)).not.toContain("notifications_new");
    // Contrainte CHECK d'origine : « droits » encore refusé.
    expect(() => db.prepare("INSERT INTO notifications(user_id,kind,created_at) VALUES(2,'droits',?)").run(T0)).toThrow();
  });

  it("14 -> 22 en une transaction : la 20 lit l'applied_at de la 15 insérée juste avant dans le même bloc", () => {
    const { dir, db } = base(14);
    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    expect(r.applied[0]).toBe(15);
    const at15 = (db.prepare("SELECT applied_at a FROM schema_migrations WHERE id=15").get() as { a: string }).a;
    expect(at15 > T0).toBe(true);
    expect(perms(db)).toBe(255);
    // Une ligne par promotion : « Gérer les étiquettes » (20), puis « Archiver, restaurer » (23).
    expect(db.prepare("SELECT count(*) n FROM audit WHERE action='equipe.droits_reprise'").get()).toEqual({ n: 2 });
    // Lignes insérées dans l'ordre des migrations.
    const ids = (db.prepare("SELECT id FROM schema_migrations WHERE id >= 15 ORDER BY rowid").all() as { id: number }[]).map((x) => x.id);
    expect(ids).toEqual(migrations.filter((m) => m.id >= 15).map((m) => m.id));
  });

  it("nouvelle incohérence de clés étrangères dans le lot : tout est annulé", () => {
    const { dir, db } = base(16);
    const list = migrations.map((m) => (m.id === 17 ? { ...m, sql: `${m.sql}\nINSERT INTO tasks(id,owner_id,title,status,created_at,updated_at) VALUES(99,999,'orpheline','a_faire','x','x');` } : m));
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list })).toThrow("clés étrangères incohérentes (tasks)");
    expect(schema(db)).toBe(16);
    expect(db.prepare("SELECT count(*) n FROM tasks").get()).toEqual({ n: 1 });
  });
});

describe("sauvegarde d'avant migration : redémarrages en boucle", () => {
  it("même version, même schéma de départ : la sauvegarde est réutilisée, jamais élaguée", () => {
    const { dir, db } = base(16);
    const backups = join(dir, "backups");
    const r0 = (() => {
      try {
        migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(LAST) });
      } catch {
        /* échec attendu */
      }
      return JSON.parse(readFileSync(join(backups, "last-migration.json"), "utf8")) as { backup: string; fromSchema: number; toSchema: number };
    })();
    expect(r0).toMatchObject({ fromSchema: 16, toSchema: LAST });
    expect(existsSync(r0.backup)).toBe(true);
    // Six vieilles sauvegardes d'autres versions, plus anciennes (élagage à 5).
    for (let i = 0; i < 6; i++) writeFileSync(join(backups, `pre-${1000000000000 + i}-0.1.0.db`), "x");
    // Dix redémarrages de systemd : même sauvegarde, aucune nouvelle copie, la sauvegarde au schéma 16 reste.
    for (let i = 0; i < 10; i++) {
      expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(LAST) })).toThrow();
      const meta = JSON.parse(readFileSync(join(backups, "last-migration.json"), "utf8")) as { backup: string };
      expect(meta.backup).toBe(r0.backup);
    }
    const files = readdirSync(backups).filter((f) => f.endsWith(".db"));
    expect(files).toContain(r0.backup.split(/[\\/]/).pop());
    expect(files.length).toBeLessThanOrEqual(5);
    // La sauvegarde est bien au schéma 16 (celle que l'ancienne version sait restaurer).
    const b = openDb(r0.backup);
    expect(schema(b)).toBe(16);
    b.close();
  });

  it("autre version ou autre schéma de départ : nouvelle sauvegarde", () => {
    const { dir, db } = base(16);
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(LAST) })).toThrow();
    const meta = () => JSON.parse(readFileSync(join(dir, "backups", "last-migration.json"), "utf8")) as { backup: string; appVersion: string };
    const a = meta().backup;
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.2", list: failingAt(LAST) })).toThrow();
    expect(meta().backup).not.toBe(a);
    expect(meta().appVersion).toBe("0.19.2");
  });

  it("sauvegarde désignée absente : nouvelle copie", () => {
    const { dir, db } = base(16);
    expect(() => migrate(db, { dataDir: dir, appVersion: "0.19.1", list: failingAt(LAST) })).toThrow();
    const metaFile = join(dir, "backups", "last-migration.json");
    const m = JSON.parse(readFileSync(metaFile, "utf8")) as { backup: string };
    writeFileSync(metaFile, JSON.stringify({ ...m, backup: join(dir, "backups", "pre-1-0.19.1.db") }));
    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    expect(r.backup).not.toBe(m.backup);
    expect(r.backup && existsSync(r.backup)).toBe(true);
  });
});

/** Endommage la base : en-têtes des dernières pages (lignes du journal d'audit) écrasés ; le schéma reste lisible. */
function corrupt(file: string) {
  const size = statSync(file).size;
  const fd = openSync(file, "r+");
  try {
    const junk = Buffer.alloc(64, 0xa5);
    for (let off = size - 4096 * 3; off < size; off += 4096) writeSync(fd, junk, 0, junk.length, off);
  } finally {
    closeSync(fd);
  }
}

describe("contrôle d'intégrité (PRAGMA quick_check)", () => {
  it("base saine : aucune anomalie ; sauvegarde produite contrôlée", () => {
    const { dir, db } = base(16);
    expect(quickCheck(db)).toBeNull();
    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    expect(checkBackupFile(r.backup!)).toBeNull();
  });

  it("base endommagée : migrations refusées (IntegrityError, code 3), aucune sauvegarde", () => {
    const { dir, file, db } = base(16);
    const big = db.prepare("INSERT INTO audit(at,action,detail) VALUES(?,?,?)");
    for (let i = 0; i < 400; i++) big.run(T0, "essai", "x".repeat(200));
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    corrupt(file);
    const d = openDb(file);
    expect(quickCheck(d)).not.toBeNull();
    let err: unknown;
    try {
      migrate(d, { dataDir: dir, appVersion: "0.19.1" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(IntegrityError);
    expect((err as Error).message).toContain("Base endommagée");
    expect(existsSync(join(dir, "backups"))).toBe(false);
    d.close();
  });

  it("fichier de sauvegarde endommagé : signalé", () => {
    const { dir, db } = base(16);
    const r = migrate(db, { dataDir: dir, appVersion: "0.19.1" });
    writeFileSync(r.backup!, "pas une base");
    expect(checkBackupFile(r.backup!)).not.toBeNull();
  });

  it("index.ts : base endommagée ou trop récente = code de sortie 3 (pas de redémarrage en boucle)", () => {
    const src = readFileSync(join(import.meta.dirname, "..", "src", "index.ts"), "utf8");
    expect(src).toContain("e instanceof DowngradeError || e instanceof IntegrityError ? 3 : 1");
  });
});
