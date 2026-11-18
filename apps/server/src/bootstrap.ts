import { randomInt } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Db, now, tx } from "./db.js";
import { hashPassword, verifyPassword } from "./passwords.js";

// Alphabets sans caractères ambigus (i, l, o, 0, 1, I, O).
export const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz";
const PWD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
const KEY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // gitleaks:allow (alphabet, pas un secret)

const pick = (alphabet: string, n: number) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");
const groups = (s: string) => s.match(/.{1,5}/g)!.join("-");

export const generateUsername = () => pick(ID_ALPHABET, 20);
export const generatePassword = () => groups(pick(PWD_ALPHABET, 20)); // ~115 bits
export const generateRecoveryKey = () => groups(pick(KEY_ALPHABET, 30)); // ~148 bits
const normalizeKey = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const FIRST_ACCESS_FILE = "premier-acces.txt";

type Secrets = { username: string; password: string; recoveryKey: string };

function render(title: string, s: Secrets) {
  return [
    title,
    "Notez ces informations dans un gestionnaire de mots de passe : elles ne seront plus jamais affichées.",
    "",
    `  Identifiant         : ${s.username}`,
    `  Mot de passe        : ${s.password}`,
    `  Clé de récupération : ${s.recoveryKey}`,
    "",
    "La clé de récupération sert uniquement à réinitialiser l'accès administrateur (commande reset-admin).",
    "",
  ].join("\n");
}

const setting = (db: Db, key: string) => (db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined)?.value;
const setSetting = (db: Db, key: string, value: string) =>
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
const auditCli = (db: Db, action: string, actor: string) =>
  db.prepare("INSERT INTO audit(at,actor,action,ip,detail) VALUES(?,?,?,?,?)").run(now(), actor, action, "local", "console serveur");

/** Premier démarrage : crée l'admin local. Les secrets en clair ne vivent que dans un fichier 600, détruit à la première lecture. */
export async function ensureAdmin(db: Db, dataDir: string): Promise<boolean> {
  if (db.prepare("SELECT 1 FROM users LIMIT 1").get()) return false;
  const s: Secrets = { username: generateUsername(), password: generatePassword(), recoveryKey: generateRecoveryKey() };
  const [pwdHash, keyHash] = await Promise.all([hashPassword(s.password), hashPassword(normalizeKey(s.recoveryKey))]);
  const created = tx(db, () => {
    if (db.prepare("SELECT 1 FROM users LIMIT 1").get()) return false;
    const id = db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,'admin',?)").run(s.username, pwdHash, now()).lastInsertRowid;
    setSetting(db, "admin_local_id", String(id));
    setSetting(db, "recovery_key_hash", keyHash);
    auditCli(db, "installation.admin_cree", s.username);
    return true;
  });
  if (created) writeFileSync(join(dataDir, FIRST_ACCESS_FILE), render("Vaeom Task Manager : compte administrateur créé.", s), { mode: 0o600, flag: "wx" });
  return created;
}

/** Affiche les identifiants initiaux une seule fois, puis les détruit. */
export function takeFirstAccess(dataDir: string): string | null {
  const f = join(dataDir, FIRST_ACCESS_FILE);
  if (!existsSync(f)) return null;
  const txt = readFileSync(f, "utf8");
  rmSync(f, { force: true });
  return txt;
}

/** Réinitialise l'admin local avec la clé de récupération. Nouveau mot de passe et nouvelle clé (l'ancienne est consommée). */
export async function resetAdmin(db: Db, key: string): Promise<string | null> {
  const hash = setting(db, "recovery_key_hash");
  const id = Number(setting(db, "admin_local_id"));
  if (!hash || !id || !(await verifyPassword(normalizeKey(key), hash))) {
    auditCli(db, "installation.reset_refuse", "console");
    return null;
  }
  const u = db.prepare("SELECT username FROM users WHERE id=?").get(id) as { username: string } | undefined;
  if (!u) return null;
  const s: Secrets = { username: u.username, password: generatePassword(), recoveryKey: generateRecoveryKey() };
  const [pwdHash, keyHash] = await Promise.all([hashPassword(s.password), hashPassword(normalizeKey(s.recoveryKey))]);
  tx(db, () => {
    db.prepare("UPDATE users SET password_hash=?, role='admin', failed_logins=0, locked_until=NULL WHERE id=?").run(pwdHash, id);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
    setSetting(db, "recovery_key_hash", keyHash);
    auditCli(db, "installation.admin_reinitialise", u.username);
  });
  return render("Accès administrateur réinitialisé. L'ancienne clé de récupération est désormais invalide.", s);
}
