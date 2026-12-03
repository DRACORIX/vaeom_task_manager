import type { FastifyInstance, FastifyRequest } from "fastify";
import { TicketBody, type TicketDetail, TicketInput, TicketStatus, type TicketSummary } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, ipKey, parse } from "./http.js";
import { displayName } from "./users.js";

// Support interne : l'utilisateur ouvre un ticket, les administrateurs répondent. Données sur le serveur de l'entreprise.
const LIST = `
  SELECT k.id, k.subject, k.category, k.status, k.created_at createdAt, k.updated_at updatedAt, k.author_id,
         coalesce(u.username, 'compte supprimé') username, coalesce(u.first_name,'') first_name, coalesce(u.last_name,'') last_name,
         (SELECT count(*) FROM ticket_messages m WHERE m.ticket_id = k.id) messages
  FROM tickets k LEFT JOIN users u ON u.id = k.author_id`;
type ListRow = Omit<TicketSummary, "author"> & { author_id: number | null; username: string; first_name: string; last_name: string };
/** Plafond de volume (S-06) : messages d'un ticket ; au-delà, ouvrir un nouveau ticket. */
export const MAX_TICKET_MESSAGES = 200;
const summary = ({ author_id: _a, username, first_name, last_name, ...r }: ListRow): TicketSummary => ({ ...r, author: displayName({ username, first_name, last_name }) });

export async function supportRoutes(app: FastifyInstance, db: Db) {
  const isAdmin = (req: FastifyRequest) => req.user!.role === "admin";
  const visible = (req: FastifyRequest, id: number) => {
    const t = db.prepare(`${LIST} WHERE k.id=?`).get(id) as ListRow | undefined;
    if (!t || (!isAdmin(req) && t.author_id !== req.user!.id)) throw new HttpError(404, "Introuvable");
    return t;
  };
  const detail = (req: FastifyRequest, id: number): TicketDetail => {
    const t = visible(req, id);
    const thread = db
      .prepare(
        `SELECT m.id, m.body, m.created_at createdAt, coalesce(u.username,'compte supprimé') username, coalesce(u.first_name,'') first_name,
                coalesce(u.last_name,'') last_name, coalesce(u.role,'user') role
         FROM ticket_messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.ticket_id=? ORDER BY m.id LIMIT ?`,
      )
      .all(id, MAX_TICKET_MESSAGES) as { id: number; body: string; createdAt: string; username: string; first_name: string; last_name: string; role: string }[];
    return { ...summary(t), thread: thread.map((m) => ({ id: m.id, body: m.body, createdAt: m.createdAt, author: displayName(m), staff: m.role === "admin" })) };
  };

  app.get("/api/support/tickets", async (req) => {
    const rows = (isAdmin(req)
      ? db.prepare(`${LIST} ORDER BY CASE k.status WHEN 'resolu' THEN 1 ELSE 0 END, k.updated_at DESC LIMIT 500`).all()
      : db.prepare(`${LIST} WHERE k.author_id=? ORDER BY k.updated_at DESC LIMIT 500`).all(req.user!.id)) as ListRow[];
    return rows.map(summary);
  });

  app.post("/api/support/tickets", { config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: ipKey("ticket") } } } /* par IP : anti-spam multi-comptes */, async (req, reply) => {
    const b = parse(TicketInput, req.body);
    const ts = now();
    const id = tx(db, () => {
      const id = Number(db.prepare("INSERT INTO tickets(author_id,subject,category,created_at,updated_at) VALUES(?,?,?,?,?)").run(req.user!.id, b.subject, b.category, ts, ts).lastInsertRowid);
      db.prepare("INSERT INTO ticket_messages(ticket_id,author_id,body,created_at) VALUES(?,?,?,?)").run(id, req.user!.id, b.body, ts);
      return id;
    });
    // Numéro et catégorie seulement (S-32) : le sujet, réservé à l'administrateur, peut être personnel (santé…) et l'audit
    // est lu par les sous-administrateurs.
    audit(db, req, "support.ticket_ouvert", `#${id} (${b.category})`);
    return reply.code(201).send(detail(req, id));
  });

  app.get("/api/support/tickets/:id", async (req) => detail(req, IdParam(req.params)));

  app.post("/api/support/tickets/:id/messages", async (req) => {
    const id = IdParam(req.params);
    const t = visible(req, id);
    const b = parse(z.object({ body: TicketBody }).strict(), req.body);
    if (t.messages >= MAX_TICKET_MESSAGES) throw new HttpError(409, `${MAX_TICKET_MESSAGES} messages au plus par demande : ouvrez une nouvelle demande`);
    const ts = now();
    tx(db, () => {
      db.prepare("INSERT INTO ticket_messages(ticket_id,author_id,body,created_at) VALUES(?,?,?,?)").run(id, req.user!.id, b.body, ts);
      // Une réponse de l'auteur rouvre un ticket résolu ; une réponse de l'admin le passe « en cours ».
      const status = isAdmin(req) && t.author_id !== req.user!.id ? (t.status === "ouvert" ? "en_cours" : t.status) : t.status === "resolu" ? "ouvert" : t.status;
      db.prepare("UPDATE tickets SET status=?, updated_at=? WHERE id=?").run(status, ts, id);
    });
    return detail(req, id);
  });

  app.patch("/api/support/tickets/:id", { config: { role: "admin" } }, async (req) => {
    const id = IdParam(req.params);
    visible(req, id);
    const b = parse(z.object({ status: TicketStatus }).strict(), req.body);
    db.prepare("UPDATE tickets SET status=?, updated_at=? WHERE id=?").run(b.status, now(), id);
    audit(db, req, "support.statut", `#${id} → ${b.status}`);
    return detail(req, id);
  });
}
