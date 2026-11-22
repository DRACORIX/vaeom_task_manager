import type { FastifyInstance } from "fastify";
import { DEFAULT_LABELS, type DueReminder, type Label, LabelInput } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { timezone } from "./settings.js";
import { nextOccurrence, toInstant, todayIn } from "./time.js";

type LabelRow = { id: number; name: string; icon: Label["icon"]; emoji: string | null; fill: string | null; outline: string | null; pattern: Label["pattern"]; pattern_color: string | null; text_color: Label["text"]; color: string };
export const LABEL_COLS = "l.id, l.name, l.icon, l.emoji, l.fill, l.outline, l.pattern, l.pattern_color, l.text_color, l.color";
export const toLabel = (r: LabelRow): Label => ({
  id: r.id, name: r.name, icon: r.icon, emoji: r.emoji, fill: r.fill, outline: r.outline,
  pattern: r.pattern, patternColor: r.pattern_color ?? r.color, text: r.text_color, color: r.color,
});

/**
 * Étiquettes proposées (Urgent, Important, Facultatif…) : ajoute celles dont le nom manque, dans la limite de 100.
 * Appelé à la création d'un compte et depuis la page Étiquettes. Rend le nombre d'étiquettes ajoutées.
 */
export function seedLabels(db: Db, userId: number) {
  let added = 0;
  for (const raw of DEFAULT_LABELS) {
    const b = LabelInput.parse(raw);
    if (db.prepare("SELECT 1 FROM labels WHERE owner_id=? AND name=?").get(userId, b.name)) continue;
    if ((db.prepare("SELECT count(*) n FROM labels WHERE owner_id=?").get(userId) as { n: number }).n >= 100) break;
    db.prepare("INSERT INTO labels(owner_id,name,color,icon,emoji,fill,outline,pattern,pattern_color,text_color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(userId, b.name, b.fill ?? b.outline ?? b.patternColor, b.icon, b.emoji, b.fill, b.outline, b.pattern, b.patternColor, b.text, now());
    added++;
  }
  return added;
}

/** Étiquettes personnelles (fond, contour, forme, texte, icône ou emoji) et rappels de l'utilisateur courant. Tout est revalidé ici. */
export async function labelRoutes(app: FastifyInstance, db: Db) {
  const mine = (id: number, uid: number) => {
    const r = db.prepare(`SELECT ${LABEL_COLS} FROM labels l WHERE l.id=? AND l.owner_id=?`).get(id, uid) as LabelRow | undefined;
    return r && toLabel(r);
  };
  const values = (b: z.output<typeof LabelInput>) => [b.name, b.fill ?? b.outline ?? b.patternColor, b.icon, b.emoji, b.fill, b.outline, b.pattern, b.patternColor, b.text] as const;

  app.get("/api/labels", async (req) => (db.prepare(`SELECT ${LABEL_COLS} FROM labels l WHERE l.owner_id=? ORDER BY l.name`).all(req.user!.id) as LabelRow[]).map(toLabel));

  app.post("/api/labels", async (req, reply) => {
    const b = parse(LabelInput, req.body);
    if (db.prepare("SELECT 1 FROM labels WHERE owner_id=? AND name=?").get(req.user!.id, b.name)) throw new HttpError(409, "Vous avez déjà une étiquette de ce nom");
    if ((db.prepare("SELECT count(*) n FROM labels WHERE owner_id=?").get(req.user!.id) as { n: number }).n >= 100) throw new HttpError(400, "100 étiquettes au maximum");
    const id = Number(
      db.prepare("INSERT INTO labels(owner_id,name,color,icon,emoji,fill,outline,pattern,pattern_color,text_color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(req.user!.id, ...values(b), now()).lastInsertRowid,
    );
    return reply.code(201).send(mine(id, req.user!.id));
  });

  app.post("/api/labels/proposees", async (req) => ({ added: tx(db, () => seedLabels(db, req.user!.id)) }));

  app.put("/api/labels/:id", async (req) => {
    const id = IdParam(req.params);
    if (!mine(id, req.user!.id)) throw new HttpError(404, "Introuvable");
    const b = parse(LabelInput, req.body);
    if (db.prepare("SELECT 1 FROM labels WHERE owner_id=? AND name=? AND id<>?").get(req.user!.id, b.name, id)) throw new HttpError(409, "Vous avez déjà une étiquette de ce nom");
    db.prepare("UPDATE labels SET name=?, color=?, icon=?, emoji=?, fill=?, outline=?, pattern=?, pattern_color=?, text_color=? WHERE id=?").run(...values(b), id);
    return mine(id, req.user!.id);
  });

  app.delete("/api/labels/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("DELETE FROM labels WHERE id=? AND owner_id=?").run(id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });

  // ── Rappels : ceux qui sont échus (à afficher) et ceux à venir ──
  const SEL = `SELECT r.id, r.task_id taskId, t.title, r.urgency, r.fire_at fireAt, r.anchor, r.offset_minutes offsetMinutes, r.at_local "at", r.repeat_every "repeat", r.repeat_until "until"
               FROM reminders r JOIN tasks t ON t.id = r.task_id
               WHERE r.user_id = ? AND r.fire_at IS NOT NULL AND r.dismissed_at IS NULL AND t.status <> 'fait' AND t.cancelled_at IS NULL`;
  const URGENCY = "CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";

  app.get("/api/reminders/due", async (req): Promise<DueReminder[]> =>
    db.prepare(`${SEL} AND r.fire_at <= ? ORDER BY ${URGENCY}, r.fire_at`).all(req.user!.id, new Date().toISOString()) as DueReminder[],
  );

  app.get("/api/reminders/upcoming", async (req): Promise<DueReminder[]> => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }), req.query);
    const t = Date.now();
    return db.prepare(`${SEL} AND r.fire_at > ? AND r.fire_at <= ? ORDER BY r.fire_at LIMIT 100`).all(req.user!.id, new Date(t).toISOString(), new Date(t + q.days * 864e5).toISOString()) as DueReminder[];
  });

  // Rappels du jour : échus non traités + ceux qui sonnent d'ici la fin de la journée (fuseau de l'instance).
  app.get("/api/reminders/today", async (req): Promise<DueReminder[]> => {
    const tz = timezone(db);
    const tomorrow = Temporal.PlainDate.from(todayIn(tz)).add({ days: 1 }).toString();
    return db.prepare(`${SEL} AND r.fire_at < ? ORDER BY ${URGENCY}, r.fire_at LIMIT 50`).all(req.user!.id, toInstant(tomorrow, "00:00", tz)) as DueReminder[];
  });

  app.post("/api/reminders/:id/dismiss", async (req, reply) => {
    const id = IdParam(req.params);
    const row = db.prepare("SELECT at_local, repeat_every, repeat_until FROM reminders WHERE id=? AND user_id=?").get(id, req.user!.id) as
      { at_local: string | null; repeat_every: "jour" | "semaine" | "mois" | null; repeat_until: string | null } | undefined;
    if (!row) throw new HttpError(404, "Introuvable");
    // Rappel répété : « Vu » passe à l'occurrence suivante (la première encore à venir), jusqu'à la date de fin incluse.
    if (row.repeat_every && row.at_local && row.repeat_until) {
      const tz = timezone(db);
      let at = row.at_local;
      let fire = toInstant(at.slice(0, 10), at.slice(11), tz);
      for (let i = 0; i < 400 && Date.parse(fire) <= Date.now(); i++) {
        at = nextOccurrence(at, row.repeat_every);
        fire = toInstant(at.slice(0, 10), at.slice(11), tz);
      }
      if (at.slice(0, 10) <= row.repeat_until && Date.parse(fire) > Date.now()) {
        db.prepare("UPDATE reminders SET at_local=?, fire_at=?, dismissed_at=NULL WHERE id=?").run(at, fire, id);
        return noContent(reply);
      }
    }
    db.prepare("UPDATE reminders SET dismissed_at=? WHERE id=?").run(now(), id);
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
