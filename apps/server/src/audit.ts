import type { FastifyInstance, FastifyRequest } from "fastify";
import { type Db, now } from "./db.js";
import { HttpError } from "./http.js";
import { journalOf } from "./journal.js";
import { displayName } from "./users.js";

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
    // Nom lisible de l'auteur calculé par le serveur (jointure sur l'identifiant unique, indexée) ; l'identifiant reste affiché à côté.
    const rows = db.prepare(
      `SELECT a.id, a.at, a.actor, a.action, a.ip, a.detail, u.username, u.first_name, u.last_name
       FROM audit a LEFT JOIN users u ON u.username = a.actor ORDER BY a.id DESC LIMIT ?`,
    ).all(limit) as { id: number; at: string; actor: string | null; action: string; ip: string | null; detail: string; username: string | null; first_name: string | null; last_name: string | null }[];
    return rows.map(({ username, first_name, last_name, ...r }) => ({
      ...r,
      actorName: username ? displayName({ username, first_name: first_name ?? "", last_name: last_name ?? "" }) : null,
    }));
  });
}
