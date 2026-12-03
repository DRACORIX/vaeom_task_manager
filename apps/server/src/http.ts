import type { FastifyReply } from "fastify";
import { normalizeIP } from "@fastify/rate-limit";
import type { z } from "zod";

/**
 * Clé de limite de débit par adresse IP, préfixée : compteur propre à une route (security.ts). IPv6 regroupée par /64
 * par défaut ; /48 pour la connexion (un abonné reçoit souvent un /48 entier, soit 65 536 réseaux /64).
 */
export const ipKey = (prefix: string, v6Bits = 64) => (req: { ip: string }) => `${prefix}:${ipBlock(req.ip, v6Bits)}`;

/** Adresse IPv4 telle quelle (IPv4 dans IPv6 ramenée en IPv4), IPv6 réduite à son préfixe de v6Bits bits. */
export const ipBlock = (ip: string, v6Bits = 64) => normalizeIP(ip, v6Bits);

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    // Règle métier exprimée par un message propre (refine, superRefine : nom réservé, caractère invisible…) : ce message,
    // écrit pour la personne. Sinon, seulement les champs en cause (jamais le détail technique de Zod).
    const custom = [...new Set(r.error.issues.filter((i) => i.code === "custom" && i.message && i.message !== "Invalid input").map((i) => i.message))];
    const champs = [...new Set(r.error.issues.map((i) => i.path.join(".") || "(corps)"))];
    if (custom.length) throw new HttpError(400, `${custom.join(" ; ")} (${champs.join(", ")})`);
    throw new HttpError(400, `Données invalides : ${champs.join(", ")}`);
  }
  return r.data;
}

export const IdParam = (p: unknown) => {
  const id = Number((p as { id?: string }).id);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, "Introuvable");
  return id;
};

export const noContent = (reply: FastifyReply) => reply.code(204).send();
