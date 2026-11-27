import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  return db;
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    // Transaction déjà annulée par SQLite (SQLITE_FULL, IOERR, BUSY…) : un ROLLBACK de plus échouerait et masquerait
    // l'erreur d'origine.
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => new Date().toISOString();
