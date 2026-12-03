import { seedLabels } from "./labels.js";
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Db, now, tx } from "./db.js";
import { isStrongPassword } from "@vaeom/shared";
import { hashPassword, verifyPassword } from "./passwords.js";
import { getSetting as setting, setSetting } from "./settings.js";
import { removeTotpInTx } from "./totp.js";

// Alphabets sans caractères ambigus (i, l, o, 0, 1, I, O).
export const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz";
const PWD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
const KEY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // gitleaks:allow (alphabet, pas un secret)

const pick = (alphabet: string, n: number) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");
const groups = (s: string) => s.match(/.{1,5}/g)!.join("-");

export const generateUsername = () => pick(ID_ALPHABET, 20);
// ~115 bits ; tiré jusqu'à respecter la politique (minuscule, majuscule, chiffre ; les tirets font le symbole).
export function generatePassword(): string {
  for (;;) {
    const p = groups(pick(PWD_ALPHABET, 20));
    if (isStrongPassword(p)) return p;
  }
}
const generateRecoveryKey = () => groups(pick(KEY_ALPHABET, 30)); // ~148 bits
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
    seedLabels(db, Number(id));
    setSetting(db, "recovery_key_hash", keyHash);
    auditCli(db, "installation.admin_cree", s.username);
    return true;
  });
  if (created) writeFileSync(join(dataDir, FIRST_ACCESS_FILE), render("Vaeom Task Manager : compte administrateur créé.", s), { mode: 0o600, flag: "wx" });
  return created;
}

// Phrase « Administrateur, premier accès » de la page de connexion : affichée tant que l'admin local ne s'est jamais connecté.
const ADMIN_CONNECTED = "admin_local_connecte";

/** Vrai tant que l'admin local ne s'est jamais connecté (calculé par le serveur ; aucune autre information exposée). */
export const adminFirstAccessPending = (db: Db) => !!setting(db, "admin_local_id") && setting(db, ADMIN_CONNECTED) !== "1";

/** À la connexion réussie d'un compte : retient la première connexion de l'admin local (une écriture, une seule fois). */
export function noteLogin(db: Db, userId: number) {
  if (setting(db, ADMIN_CONNECTED) !== "1" && setting(db, "admin_local_id") === String(userId)) setSetting(db, ADMIN_CONNECTED, "1");
}

/**
 * Installations antérieures (avant v0.16.0) : l'admin local déjà connecté se lit dans le journal ou ses sessions. Calculé
 * une seule fois puis mémorisé (« 1 » ou « 0 ») : plus aucune lecture du journal d'audit aux démarrages suivants.
 */
export function initFirstAccessFlag(db: Db) {
  const id = setting(db, "admin_local_id");
  if (!id || setting(db, ADMIN_CONNECTED) !== undefined) return;
  const seen = db.prepare(
    `SELECT 1 FROM sessions WHERE user_id = ?1
     UNION ALL SELECT 1 FROM audit WHERE action = 'auth.connexion' AND actor = (SELECT username FROM users WHERE id = ?1) LIMIT 1`,
  ).get(Number(id));
  setSetting(db, ADMIN_CONNECTED, seen ? "1" : "0");
}

/** Affiche les identifiants initiaux une seule fois, puis les détruit. */
export function takeFirstAccess(dataDir: string): string | null {
  const f = join(dataDir, FIRST_ACCESS_FILE);
  if (!existsSync(f)) return null;
  const txt = readFileSync(f, "utf8");
  rmSync(f, { force: true });
  return txt;
}

/**
 * Réinitialise l'admin local avec la clé de récupération. Nouveau mot de passe et nouvelle clé (l'ancienne est consommée).
 * Le compte est aussi réactivé (S-09) et sa double authentification retirée : la procédure de secours doit toujours
 * rendre l'accès, même si le compte a été désactivé ou si le téléphone est perdu.
 */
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
    db.prepare("UPDATE users SET password_hash=?, role='admin', failed_logins=0, locked_until=NULL, disabled_at=NULL WHERE id=?").run(pwdHash, id);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
    removeTotpInTx(db, id);
    setSetting(db, "recovery_key_hash", keyHash);
    auditCli(db, "installation.admin_reinitialise", u.username);
  });
  return render("Accès administrateur réinitialisé. L'ancienne clé de récupération est désormais invalide.", s);
}

type ResetUserResult = { ok: true; text: string } | { ok: false; error: string };

/** Console serveur : nouveau mot de passe temporaire pour un compte (hors admin local, qui passe par reset-admin). Retire la double authentification. */
export async function resetUserPassword(db: Db, username: string): Promise<ResetUserResult> {
  const u = db.prepare("SELECT id, username FROM users WHERE username=?").get(username) as { id: number; username: string } | undefined;
  if (!u) return { ok: false, error: `Compte introuvable : ${username}` };
  if (String(u.id) === setting(db, "admin_local_id")) return { ok: false, error: "Admin local : utiliser reset-admin avec la clé de récupération." };
  const password = generatePassword();
  const hash = await hashPassword(password);
  tx(db, () => {
    db.prepare("UPDATE users SET password_hash=?, failed_logins=0, locked_until=NULL, must_change_password=1 WHERE id=?").run(hash, u.id);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    removeTotpInTx(db, u.id);
    auditCli(db, "installation.mdp_reinitialise", u.username);
  });
  return {
    ok: true,
    text: [
      `Mot de passe de ${u.username} réinitialisé. Sessions fermées, double authentification retirée.`,
      "",
      `  Mot de passe temporaire : ${password}`,
      "",
      "Le transmettre à la personne par un canal sûr (en main propre, téléphone) ; elle devra le changer à sa prochaine connexion.",
      "",
    ].join("\n"),
  };
}
