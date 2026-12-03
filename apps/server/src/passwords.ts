import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { availableParallelism } from "node:os";
import { HttpError } from "./http.js";
import { MOTS_DE_PASSE_COURANTS } from "./mots-de-passe-courants.js";

// OWASP Password Storage Cheat Sheet : argon2id, m=19 MiB, t=2, p=1.
const P = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };

/*
 * Sémaphore global des calculs argon2 (19 Mio et quelques dizaines de millisecondes chacun) : des milliers de tentatives
 * simultanées (connexion, inscription, changement de mot de passe) ne saturent ni la mémoire ni le groupe de fils de
 * libuv, partagé avec les fichiers. Au-delà de la file d'attente : 503, la requête n'est pas calculée.
 */
const CONCURRENCY = Math.max(1, Math.min(4, availableParallelism() - 1));
const QUEUE_MAX = 200;
let running = 0;
const waiting: (() => void)[] = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= CONCURRENCY) {
    if (waiting.length >= QUEUE_MAX) throw new HttpError(503, "Serveur occupé : réessayez dans un instant");
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running++;
  try {
    return await fn();
  } finally {
    // Place transmise directement à la requête suivante (running inchangé), sinon libérée.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** État du sémaphore (tests). */
export const argonLoad = () => ({ running, waiting: waiting.length, concurrency: CONCURRENCY });

function derive(password: string, salt: Buffer, p = P): Promise<Buffer> {
  return withSlot(
    () => new Promise((resolve, reject) => argon2("argon2id", { message: password, nonce: salt, ...p }, (e, k) => (e ? reject(e) : resolve(k)))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const k = await derive(password, salt);
  return `$argon2id$v=19$m=${P.memory},t=${P.passes},p=${P.parallelism}$${salt.toString("base64")}$${k.toString("base64")}`;
}

export async function verifyPassword(password: string, phc: string): Promise<boolean> {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(phc);
  if (!m) return false;
  const expected = Buffer.from(m[5]!, "base64");
  const k = await derive(password, Buffer.from(m[4]!, "base64"), {
    memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), tagLength: expected.length,
  });
  return k.length === expected.length && timingSafeEqual(k, expected);
}

// Empêche l'énumération des comptes par mesure du temps de réponse.
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString("hex"));

// ── Mots de passe refusés (ASVS 6.2.4, 6.2.11) ─────────────────────────────────────────────────────────────────────
// Les règles de composition (@vaeom/shared) restent appliquées par Zod ; ceci s'y ajoute, côté serveur seulement.

const COMMON = new Set(MOTS_DE_PASSE_COURANTS.split("\n").filter(Boolean));
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s", "!": "i", "€": "e" };
/** Minuscules sans accents : « Éloïse » et « eloise » se comparent. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const lettersOnly = (s: string) => s.replace(/[^\p{L}]/gu, "");

/**
 * Formes comparées à la liste : le mot de passe entier ; ses seules lettres (« Motdepasse-12! » donne « motdepasse ») ;
 * le cœur débarrassé des chiffres et symboles de début et de fin puis « désobfusqué » (« P@ssw0rd!2024 » donne
 * « password »). Les formes de moins de 4 lettres ne sont pas comparées (un mot de passe fait surtout de chiffres et de
 * symboles serait refusé à tort).
 */
function forms(password: string): string[] {
  const p = fold(password);
  const core = p.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  const leet = lettersOnly([...core].map((c) => LEET[c] ?? c).join(""));
  return [p, lettersOnly(p), leet].filter((f) => [...f].length >= 4);
}

export const isCommonPassword = (password: string) => forms(password).some((f) => COMMON.has(f));

/**
 * Mots du compte (identifiant, prénom, nom, partie locale de l'e-mail) de 3 lettres au moins, sans accents, plus le nom
 * de l'application. Le domaine de l'e-mail n'en fait pas partie : « orange », « free » ou « gmail » ne disent rien de la
 * personne et refuseraient à tort « Orange-Kiwi-Marteau-7 ».
 */
function accountWords(ctx: PasswordContext): string[] {
  const words = new Set<string>(["vaeom"]);
  const add = (s: string | null | undefined) => {
    if (!s) return;
    const f = fold(s);
    for (const w of f.split(/[^\p{L}\p{Nd}]+/u)) if ([...w].length >= 3) words.add(w);
    const whole = lettersOnly(f);
    if ([...whole].length >= 3) words.add(whole);
  };
  add(ctx.username);
  add(ctx.firstName);
  add(ctx.lastName);
  if (ctx.email) add(ctx.email.split("@")[0]);
  return [...words];
}

/**
 * Le mot de passe contient-il ce mot du compte ? 4 signes et plus : n'importe où (« Martin » dans « xMartin2024! »).
 * 3 signes (« Léa », « Luc », « Eva ») : seulement comme mot entier, séparé par des chiffres ou des symboles
 * (« Eva-2026!x »), sinon « Évasion » ou « Clavecin » seraient refusés pour ces prénoms.
 */
function containsWord(password: string, w: string): boolean {
  if ([...w].length >= 4) return password.includes(w) || lettersOnly(password).includes(w);
  return password.split(/[^\p{L}]+/u).includes(w) || password.split(/[^\p{L}\p{Nd}]+/u).includes(w);
}

export type PasswordContext = { username?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null };

/** Raison du refus d'un nouveau mot de passe, ou null s'il est acceptable. */
export function passwordProblem(password: string, ctx: PasswordContext): string | null {
  if (isCommonPassword(password)) return "Mot de passe trop courant (il figure dans les listes que les attaquants essaient en premier) : choisissez-en un autre";
  const p = fold(password);
  if (accountWords(ctx).some((w) => containsWord(p, w))) {
    return "Le mot de passe ne doit contenir ni votre identifiant, ni votre prénom, ni votre nom, ni votre adresse e-mail, ni le nom de l'application";
  }
  return null;
}

/** Refus (400) d'un nouveau mot de passe courant ou tiré du compte. */
export function assertAcceptablePassword(password: string, ctx: PasswordContext) {
  const why = passwordProblem(password, ctx);
  if (why) throw new HttpError(400, why);
}
