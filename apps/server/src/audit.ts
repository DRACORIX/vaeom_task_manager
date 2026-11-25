import type { FastifyInstance, FastifyRequest } from "fastify";
import { type Db, now } from "./db.js";
import { HttpError } from "./http.js";
import { journalOf } from "./journal.js";

export function audit(db: Db, req: FastifyRequest | null, action: string, detail = "", actor?: string | null) {
  const who = actor ?? req?.user?.username ?? null;
  db.prepare("INSERT INTO audit(at,actor,action,ip,detail) VALUES(?,?,?,?,?)").run(now(), who, action, req?.ip ?? null, detail.slice(0, 500));
  // Recopié dans le journal complet (journal.db), avec l'identifiant tronqué : un identifiant tenté peut être un mot de passe mal placé.
  journalOf(db)?.event({ action: action.slice(0, 64), userId: req?.user?.id ?? null, actor: who ? who.slice(0, 32) : null, ip: req?.ip?.slice(0, 64) ?? null, detail: detail.slice(0, 200) });
}

export function pruneAudit(db: Db, days = 365) {
  db.prepare("DELETE FROM audit WHERE at < ?").run(new Date(Date.now() - days * 864e5).toISOString());
}

export async function auditRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/admin/audit", { config: { role: "gestion" } }, async (req) => {
    const limit = Math.min(Math.max(Number((req.query as { limit?: string }).limit ?? 100) || 100, 1), 500);
    if (!Number.isFinite(limit)) throw new HttpError(400, "limit");
    return db.prepare("SELECT id,at,actor,action,ip,detail FROM audit ORDER BY id DESC LIMIT ?").all(limit);
  });
}
