import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { migrate, migrations } from "../src/migrations.js";
import { restoreIfRequested } from "../src/restore.js";

const SCHEMA = migrations.at(-1)!.id;
const win = process.platform === "win32";

// Situation d'un retour arrière : la 1.4.0 a migré (sauvegarde prise), écrit des données, puis échoué.
function setup(o: { version?: string; toSchema?: number; fromSchema?: number | null; appVersion?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "restau-"));
  const dataDir = join(root, "data");
  mkdirSync(join(dataDir, "backups"), { recursive: true });
  const dbFile = join(dataDir, "vaeom.db");
  const db = openDb(dbFile);
  migrate(db, { dataDir: null, appVersion: "1.2.0" });
  db.prepare("INSERT INTO settings(key,value) VALUES('marque','avant')").run();
  const backup = join(dataDir, "backups", "pre-1700000000000-1.4.0.db");
  db.prepare("VACUUM INTO ?").run(backup);
  db.prepare("UPDATE settings SET value='apres' WHERE key='marque'").run();
  db.close();
  const meta = join(dataDir, "backups", "last-migration.json");
  writeFileSync(meta, JSON.stringify({ appVersion: o.appVersion ?? "1.4.0", fromSchema: o.fromSchema === undefined ? SCHEMA - 1 : o.fromSchema, toSchema: o.toSchema ?? SCHEMA, backup, at: "x" }));
  const requestFile = join(root, "restauration.json");
  writeFileSync(requestFile, JSON.stringify({ version: o.version ?? "1.4.0" }));
  const marque = () => {
    const d = openDb(dbFile);
    try {
      return (d.prepare("SELECT value FROM settings WHERE key='marque'").get() as { value: string }).value;
    } finally {
      d.close();
    }
  };
  const run = (over: Partial<Parameters<typeof restoreIfRequested>[0]> = {}) => restoreIfRequested({ requestFile, dataDir, appVersion: "1.2.0", ...over });
  return { root, dataDir, dbFile, backup, meta, requestFile, marque, run };
}

describe("restauration de la base demandée par l'updater", () => {
  it("succès : sauvegarde remise, last-migration supprimé, idempotent", () => {
    const s = setup();
    const r = s.run();
    expect(r.status).toBe("restauree");
    expect(r.detail).toContain("base restaurée");
    expect(s.marque()).toBe("avant");
    expect(existsSync(s.meta)).toBe(false);
    expect(existsSync(`${s.dbFile}.restauration`)).toBe(false);
    if (!win) expect(statSync(s.dbFile).mode & 0o777).toBe(0o640);
    // Relance (demande pas encore supprimée par l'updater) : plus rien à faire, la base n'est pas touchée.
    expect(s.run().status).toBe("ignoree");
    expect(s.marque()).toBe("avant");
  });

  it("variable non définie (développement) ou demande absente : rien", () => {
    const s = setup();
    expect(s.run({ requestFile: undefined }).status).toBe("aucune");
    expect(s.run({ requestFile: join(s.root, "absente.json") }).status).toBe("aucune");
    expect(s.marque()).toBe("apres");
  });

  it.each([
    ["JSON invalide", "{pas du json", "JSON invalide"],
    ["version non semver", JSON.stringify({ version: "1.4.0; rm" }), "version X.Y.Z attendue"],
    ["tableau", JSON.stringify(["1.4.0"]), "version X.Y.Z attendue"],
    ["trop volumineux", JSON.stringify({ version: "1.4.0", x: "a".repeat(5000) }), "trop volumineux"],
  ])("demande invalide (%s) : ignorée, base intacte", (_n, content, err) => {
    const s = setup();
    writeFileSync(s.requestFile, content);
    const r = s.run();
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain(err);
    expect(s.marque()).toBe("apres");
    expect(existsSync(s.meta)).toBe(true);
  });

  it("demande qui n'est pas un fichier ordinaire : ignorée", () => {
    const s = setup();
    const dir = join(s.root, "dossier.json");
    mkdirSync(dir);
    const r = s.run({ requestFile: dir });
    expect(r.status).toBe("ignoree");
    expect(s.marque()).toBe("apres");
  });

  it("version demandée différente de la dernière migration : ignorée", () => {
    const s = setup({ version: "1.3.0" });
    const r = s.run();
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain("pas par 1.3.0");
    expect(s.marque()).toBe("apres");
  });

  it("demande pour la version qui démarre : jamais de restauration", () => {
    const s = setup();
    const r = s.run({ appVersion: "1.4.0" });
    expect(r.status).toBe("ignoree");
    expect(s.marque()).toBe("apres");
  });

  it("base au schéma de départ (déjà restaurée ou jamais migrée) : rien", () => {
    const s = setup({ fromSchema: SCHEMA, toSchema: SCHEMA + 1 });
    const r = s.run();
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain("déjà restaurée");
    expect(s.marque()).toBe("apres");
    expect(existsSync(s.meta)).toBe(true);
  });

  it("sans fromSchema valide : seul le schéma toSchema est restauré (comportement des versions précédentes)", () => {
    const s = setup({ fromSchema: null, toSchema: SCHEMA + 1 });
    expect(s.run().detail).toContain(`${SCHEMA + 1} attendu`);
    expect(s.marque()).toBe("apres");
    const t = setup({ fromSchema: null });
    expect(t.run().status).toBe("restauree");
  });

  it("base restée entre fromSchema et toSchema (migration interrompue) : restaurée", () => {
    // Sauvegarde au schéma SCHEMA - 2, cible SCHEMA + 1 : la base est au schéma SCHEMA, entre les deux.
    const s = setup({ fromSchema: SCHEMA - 2, toSchema: SCHEMA + 1 });
    const r = s.run();
    expect(r.status).toBe("restauree");
    expect(s.marque()).toBe("avant");
    expect(existsSync(s.meta)).toBe(false);
  });

  it("base au-delà de toSchema : rien", () => {
    const s = setup({ fromSchema: SCHEMA - 3, toSchema: SCHEMA - 1 });
    const r = s.run();
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain(`${SCHEMA - 2} à ${SCHEMA - 1} attendu`);
    expect(s.marque()).toBe("apres");
  });

  it("sauvegarde d'un autre propriétaire : refusée", () => {
    const s = setup();
    const owner = statSync(s.backup).uid;
    const r = s.run({ uid: owner + 1 });
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain("propriétaire");
    expect(s.marque()).toBe("apres");
  });

  it("nom de sauvegarde piégé ou sauvegarde qui n'est pas une base : refusé", () => {
    const s = setup();
    writeFileSync(s.meta, JSON.stringify({ appVersion: "1.4.0", toSchema: SCHEMA, backup: "../vaeom.db" }));
    expect(s.run().detail).toContain("nom de sauvegarde invalide");
    writeFileSync(s.meta, JSON.stringify({ appVersion: "1.4.0", toSchema: SCHEMA, backup: s.backup }));
    writeFileSync(s.backup, "pas une base");
    expect(s.run().detail).toContain("pas une base SQLite");
    expect(s.marque()).toBe("apres");
  });

  it.skipIf(win)("demande en lien symbolique : refusée", () => {
    const s = setup();
    const real = join(s.root, "vraie.json");
    writeFileSync(real, JSON.stringify({ version: "1.4.0" }));
    const link = join(s.root, "lien.json");
    symlinkSync(real, link);
    const r = s.run({ requestFile: link });
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain("lien symbolique");
    expect(s.marque()).toBe("apres");
  });

  it.skipIf(win)("sauvegarde ou last-migration en lien symbolique : refusés", () => {
    const s = setup();
    const other = join(s.root, "pre-1-1.4.0.db");
    writeFileSync(other, readFileSync(s.backup));
    const link = join(s.dataDir, "backups", "pre-2-1.4.0.db");
    symlinkSync(other, link);
    writeFileSync(s.meta, JSON.stringify({ appVersion: "1.4.0", toSchema: SCHEMA, backup: link }));
    let r = s.run();
    expect(r.detail).toContain("lien symbolique");

    const metaReal = join(s.root, "meta.json");
    writeFileSync(metaReal, JSON.stringify({ appVersion: "1.4.0", toSchema: SCHEMA, backup: s.backup }));
    rmSync(s.meta);
    symlinkSync(metaReal, s.meta);
    r = s.run();
    expect(r.status).toBe("ignoree");
    expect(r.detail).toContain("lien symbolique");
    expect(s.marque()).toBe("apres");
  });
});

describe("restauration : démarrage du service web uniquement", () => {
  it("index.ts n'appelle la restauration que sans commande console (premier-acces, reset-admin, reset-mdp…)", () => {
    const src = readFileSync(join(import.meta.dirname, "..", "src", "index.ts"), "utf8");
    const calls = src.match(/restoreIfRequested\(/g) ?? [];
    expect(calls).toHaveLength(1);
    const cmdAt = src.indexOf("const cmd = process.argv[2]");
    const guardAt = src.indexOf("if (!cmd) {");
    const callAt = src.indexOf("restoreIfRequested(");
    const closeAt = src.indexOf("\n}", guardAt);
    expect(cmdAt).toBeGreaterThan(-1);
    expect(guardAt).toBeGreaterThan(cmdAt);
    expect(callAt).toBeGreaterThan(guardAt);
    expect(callAt).toBeLessThan(closeAt);
    // Restauration avant l'ouverture de la base.
    expect(callAt).toBeLessThan(src.indexOf("openDb("));
  });
});
