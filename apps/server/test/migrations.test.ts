import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { DowngradeError, migrate, migrations } from "../src/migrations.js";

// Mise à jour 1.2 -> 1.4 directe : toutes les migrations manquantes s'appliquent dans l'ordre.
describe("migrations", () => {
  it("applique toutes les migrations sur une base vide, puis rien", () => {
    const db = openDb(":memory:");
    expect(migrate(db, { dataDir: null, appVersion: "1.0.0" }).applied).toEqual(migrations.map((m) => m.id));
    expect(migrate(db, { dataDir: null, appVersion: "1.0.0" }).applied).toEqual([]);
  });

  it("refuse une base plus récente que l'application (retour arrière)", () => {
    const db = openDb(":memory:");
    migrate(db, { dataDir: null, appVersion: "1.0.0" });
    db.prepare("INSERT INTO schema_migrations VALUES(999,'futur','x','9.9.9')").run();
    expect(() => migrate(db, { dataDir: null, appVersion: "1.0.0" })).toThrow(DowngradeError);
  });

  it("sauvegarde la base avant d'appliquer des migrations en attente", () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-"));
    const db = openDb(join(dir, "vaeom.db"));
    db.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)");
    db.exec("INSERT INTO schema_migrations VALUES(0,'ancien','x','0.9.0')");
    const r = migrate(db, { dataDir: dir, appVersion: "1.4.0" });
    expect(r.backup && existsSync(r.backup)).toBe(true);
    const meta = JSON.parse(readFileSync(join(dir, "backups", "last-migration.json"), "utf8"));
    expect(meta).toMatchObject({ appVersion: "1.4.0", backup: r.backup });
  });

  it("identifiants de migration uniques et croissants", () => {
    const ids = migrations.map((m) => m.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
