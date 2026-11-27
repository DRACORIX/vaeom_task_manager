import type { FastifyReply } from "fastify";
import { normalizeIP } from "@fastify/rate-limit";
import type { z } from "zod";

/** Clé de limite de débit par adresse IP (IPv6 regroupée par /64), préfixée : compteur propre à une route (security.ts). */
export const ipKey = (prefix: string) => (req: { ip: string }) => `${prefix}:${normalizeIP(req.ip)}`;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const champs = [...new Set(r.error.issues.map((i) => i.path.join(".") || "(corps)"))];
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
