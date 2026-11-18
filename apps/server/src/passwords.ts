import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

// OWASP Password Storage Cheat Sheet : argon2id, m=19 MiB, t=2, p=1.
const P = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };

function derive(password: string, salt: Buffer, p = P): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    argon2("argon2id", { message: password, nonce: salt, ...p }, (e, k) => (e ? reject(e) : resolve(k))),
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
