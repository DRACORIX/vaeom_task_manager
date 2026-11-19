import type { FastifyInstance } from "fastify";
import { type DueReminder, type Label, LabelInput } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";

/** Étiquettes personnelles (nom, couleur, icône, motif) et rappels de l'utilisateur courant. */
export async function labelRoutes(app: FastifyInstance, db: Db) {
  const mine = (id: number, uid: number) => db.prepare("SELECT id, name, color, icon, pattern FROM labels WHERE id=? AND owner_id=?").get(id, uid) as Label | undefined;

  app.get("/api/labels", async (req) => db.prepare("SELECT id, name, color, icon, pattern FROM labels WHERE owner_id=? ORDER BY name").all(req.user!.id));

  app.post("/api/labels", async (req, reply) => {
    const b = parse(LabelInput, req.body);
    if (db.prepare("SELECT 1 FROM labels WHERE owner_id=? AND name=?").get(req.user!.id, b.name)) throw new HttpError(409, "Vous avez déjà une étiquette de ce nom");
    if ((db.prepare("SELECT count(*) n FROM labels WHERE owner_id=?").get(req.user!.id) as { n: number }).n >= 100) throw new HttpError(400, "100 étiquettes au maximum");
    const id = Number(db.prepare("INSERT INTO labels(owner_id,name,color,icon,pattern,created_at) VALUES(?,?,?,?,?,?)").run(req.user!.id, b.name, b.color.toUpperCase(), b.icon, b.pattern, now()).lastInsertRowid);
    return reply.code(201).send(mine(id, req.user!.id));
  });

  app.put("/api/labels/:id", async (req) => {
    const id = IdParam(req.params);
    if (!mine(id, req.user!.id)) throw new HttpError(404, "Introuvable");
    const b = parse(LabelInput, req.body);
    if (db.prepare("SELECT 1 FROM labels WHERE owner_id=? AND name=? AND id<>?").get(req.user!.id, b.name, id)) throw new HttpError(409, "Vous avez déjà une étiquette de ce nom");
    db.prepare("UPDATE labels SET name=?, color=?, icon=?, pattern=? WHERE id=?").run(b.name, b.color.toUpperCase(), b.icon, b.pattern, id);
    return mine(id, req.user!.id);
  });

  app.delete("/api/labels/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("DELETE FROM labels WHERE id=? AND owner_id=?").run(id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });

  // ── Rappels : ceux qui sont échus (à afficher) et ceux à venir ──
  const SEL = `SELECT r.id, r.task_id taskId, t.title, r.urgency, r.fire_at fireAt, r.anchor, r.offset_minutes offsetMinutes
               FROM reminders r JOIN tasks t ON t.id = r.task_id
               WHERE r.user_id = ? AND r.fire_at IS NOT NULL AND r.dismissed_at IS NULL AND t.status <> 'fait'`;
  const URGENCY = "CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";

  app.get("/api/reminders/due", async (req): Promise<DueReminder[]> =>
    db.prepare(`${SEL} AND r.fire_at <= ? ORDER BY ${URGENCY}, r.fire_at`).all(req.user!.id, new Date().toISOString()) as DueReminder[],
  );

  app.get("/api/reminders/upcoming", async (req): Promise<DueReminder[]> => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }), req.query);
    const t = Date.now();
    return db.prepare(`${SEL} AND r.fire_at > ? AND r.fire_at <= ? ORDER BY r.fire_at LIMIT 100`).all(req.user!.id, new Date(t).toISOString(), new Date(t + q.days * 864e5).toISOString()) as DueReminder[];
  });

  app.post("/api/reminders/:id/dismiss", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("UPDATE reminders SET dismissed_at=? WHERE id=? AND user_id=?").run(now(), id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });

  // Reporter : le rappel revient dans N minutes (sans toucher à la tâche).
  app.post("/api/reminders/:id/snooze", async (req, reply) => {
    const id = IdParam(req.params);
    const b = parse(z.object({ minutes: z.number().int().min(5).max(10080) }).strict(), req.body);
    const r = db.prepare("UPDATE reminders SET fire_at=?, dismissed_at=NULL WHERE id=? AND user_id=?").run(new Date(Date.now() + b.minutes * 60e3).toISOString(), id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });
}
