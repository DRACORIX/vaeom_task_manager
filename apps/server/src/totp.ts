import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Db } from "./db.js";
import { now, tx } from "./db.js";
import { HttpError } from "./http.js";
import { CODE_SOURCE, codeTarget, throttleOf } from "./login-throttle.js";
import { verifyPassword } from "./passwords.js";
import { sha256 } from "./security.js";

/*
 * Double authentification FACULTATIVE par code à usage unique (TOTP, RFC 6238) : HMAC-SHA-1, 6 chiffres, pas de 30 s,
 * tolérance d'un pas avant ou après (décalage d'horloge du téléphone), et refus de rejouer un pas déjà accepté (ni le
 * même code, ni un code plus ancien : users.totp_last_step ne fait que croître).
 *
 * Secret : 20 octets aléatoires (160 bits, taille recommandée par la RFC 4226 pour SHA-1), stocké en base32 dans
 * users.totp_secret, NON chiffré : l'instance n'a aucune clé serveur propre (la seule valeur secrète de la configuration,
 * UPDATER_TOKEN, est partagée avec l'updater et sert à autre chose). Une clé posée dans DATA_DIR, à côté de la base, ne
 * protégerait de rien ; la base et ses sauvegardes sont privées au compte de service (0700), comme les hachés de mots
 * de passe. Chiffrement possible plus tard avec une clé fournie par systemd (LoadCredential), hors de DATA_DIR.
 *
 * Codes de secours : 10, à usage unique, environ 124 bits chacun (25 caractères en 5 groupes de 5). À ce niveau
 * d'entropie (au moins 112 bits, ASVS 6.5.2), un SHA-256 suffit pour les stocker : rien à deviner hors ligne.
 */

export const DIGITS = 6;
export const PERIOD = 30;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const RECOVERY_COUNT = 10;

export function base32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newSecret = () => base32(randomBytes(20));

/** Code TOTP du pas `step` (RFC 4226, troncature dynamique). */
export function hotp(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / PERIOD);

/** Pas accepté pour ce code (pas courant, précédent ou suivant), ou null. Comparaison à temps constant. */
export function matchStep(secretB32: string, code: string, ms = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = fromBase32(secretB32);
  const cur = stepAt(ms);
  let found: number | null = null;
  for (const s of [cur - 1, cur, cur + 1]) {
    if (timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(code)) && found === null) found = s;
  }
  return found;
}

/** Adresse otpauth:// lue par les applications d'authentification (Google Authenticator, Aegis, FreeOTP…). */
export function otpauthUri(secretB32: string, account: string, issuer = "Vaeom"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD}`;
}

// ── Codes de secours ────────────────────────────────────────────────────────────────────────────────────────────────
const REC_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 signes sans ambiguïté (ni I, L, O, 0, 1)
const REC_LEN = 25; // 25 × log2(31) ≈ 124 bits
const normRecovery = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const recHash = (s: string) => sha256(`vaeom-secours:${normRecovery(s)}`);

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const raw = Array.from({ length: REC_LEN }, () => REC_ALPHABET[randomInt(REC_ALPHABET.length)]).join("");
    return raw.match(/.{1,5}/g)!.join("-");
  });
}

/** Remplace les codes de secours d'un compte (dans la transaction de l'appelant). */
export function storeRecoveryCodes(db: Db, userId: number, codes: string[]) {
  db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(userId);
  const ins = db.prepare("INSERT INTO totp_recovery(user_id, code_hash, created_at) VALUES(?,?,?)");
  const t = now();
  for (const c of codes) ins.run(userId, recHash(c), t);
}

export const recoveryLeft = (db: Db, userId: number) =>
  (db.prepare("SELECT count(*) n FROM totp_recovery WHERE user_id=? AND used_at IS NULL").get(userId) as { n: number }).n;

export type SecondFactor = { ok: true; kind: "totp" | "secours" } | { ok: false; wait?: number };

/**
 * Vérifie un code de double authentification : code TOTP à 6 chiffres (pas jamais rejoué), ou code de secours (consommé).
 * Écritures atomiques : deux requêtes simultanées avec le même code, une seule réussit.
 *
 * Ralentissement par COMPTE, toutes adresses et toutes routes confondues (connexion, désactivation, codes de secours,
 * changement d'e-mail) : 5 codes faux libres, puis délai croissant. Ce compteur n'est remis à zéro que par un code
 * juste (jamais par un mot de passe juste) : quelqu'un qui connaît le mot de passe ne peut pas essayer le million de
 * codes en se reconnectant ou en changeant d'adresse. Refus pendant l'attente : `wait` (millisecondes), sans calcul.
 */
export function checkSecondFactor(db: Db, userId: number, input: string, ms = Date.now()): SecondFactor {
  const th = throttleOf(db);
  const target = codeTarget(userId);
  const wait = th.wait(target, CODE_SOURCE, ms);
  if (wait > 0) return { ok: false, wait };
  const r = verifySecondFactor(db, userId, input, ms);
  if (r.ok) th.success(target, CODE_SOURCE);
  else th.fail(target, CODE_SOURCE, ms);
  return r;
}

function verifySecondFactor(db: Db, userId: number, input: string, ms: number): SecondFactor {
  const code = input.replace(/\s/g, "");
  if (/^\d{6}$/.test(code)) {
    const u = db.prepare("SELECT totp_secret s FROM users WHERE id=?").get(userId) as { s: string | null } | undefined;
    if (!u?.s) return { ok: false };
    const step = matchStep(u.s, code, ms);
    if (step === null) return { ok: false };
    const r = db.prepare("UPDATE users SET totp_last_step=? WHERE id=? AND (totp_last_step IS NULL OR totp_last_step < ?)").run(step, userId, step);
    return r.changes === 1 ? { ok: true, kind: "totp" } : { ok: false };
  }
  const norm = normRecovery(code);
  if (norm.length !== REC_LEN) return { ok: false };
  const r = db.prepare("UPDATE totp_recovery SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL").run(now(), userId, recHash(norm));
  return r.changes === 1 ? { ok: true, kind: "secours" } : { ok: false };
}

export const totpEnabled = (db: Db, userId: number) =>
  !!(db.prepare("SELECT 1 FROM users WHERE id=? AND totp_secret IS NOT NULL").get(userId));

/** Retire la double authentification (désactivation, réinitialisation par la gestion ou par reset-admin). */
export function removeTotp(db: Db, userId: number) {
  tx(db, () => removeTotpInTx(db, userId));
}
export function removeTotpInTx(db: Db, userId: number) {
  db.prepare("UPDATE users SET totp_secret=NULL, totp_pending=NULL, totp_last_step=NULL WHERE id=?").run(userId);
  db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(userId);
}

/**
 * Nouvelle preuve d'identité pour une action sensible (changer d'e-mail, retirer la double authentification) : mot de
 * passe actuel, et code de double authentification si elle est active. 403 sinon.
 */
export async function confirmIdentity(db: Db, userId: number, password: string | undefined, code: string | undefined) {
  const u = db.prepare("SELECT password_hash, totp_secret FROM users WHERE id=?").get(userId) as { password_hash: string; totp_secret: string | null } | undefined;
  if (!u || !password || !(await verifyPassword(password, u.password_hash))) throw new HttpError(403, "Mot de passe actuel incorrect");
  if (!u.totp_secret) return;
  if (!code) throw new HttpError(403, "Code de double authentification requis");
  const r = checkSecondFactor(db, userId, code);
  if (!r.ok && r.wait) throw new HttpError(429, `Trop de codes incorrects : réessayez dans ${Math.ceil(r.wait / 1000)} s`);
  if (!r.ok) throw new HttpError(403, "Code de double authentification incorrect");
}
