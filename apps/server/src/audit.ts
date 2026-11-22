import type { FastifyInstance, FastifyRequest } from "fastify";
import { type Db, now } from "./db.js";
import { HttpError } from "./http.js";

export function audit(db: Db, req: FastifyRequest | null, action: string, detail = "", actor?: string | null) {
  db.prepare("INSERT INTO audit(at,actor,action,ip,detail) VALUES(?,?,?,?,?)").run(
    now(), actor ?? req?.user?.username ?? null, action, req?.ip ?? null, detail.slice(0, 500),
  );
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
