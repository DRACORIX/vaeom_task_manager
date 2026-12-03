import type { FastifyInstance } from "fastify";
import { DEFAULT_LABELS, type DueReminder, type Label, LabelInput } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { hasPerm } from "@vaeom/shared";
import { memberOf } from "./teams.js";
import { timezone } from "./settings.js";
import { nextOccurrence, toInstant, todayIn } from "./time.js";
import { visibleToSql } from "./task-rights.js";

type LabelRow = { id: number; name: string; icon: Label["icon"]; emoji: string | null; fill: string | null; outline: string | null; pattern: Label["pattern"]; pattern_color: string | null; text_color: Label["text"]; color: string };
export const LABEL_COLS = "l.id, l.name, l.icon, l.emoji, l.fill, l.outline, l.pattern, l.pattern_color, l.text_color, l.color";
export const toLabel = (r: LabelRow): Label => ({
  id: r.id, name: r.name, icon: r.icon, emoji: r.emoji, fill: r.fill, outline: r.outline,
  pattern: r.pattern, patternColor: r.pattern_color ?? r.color, text: r.text_color, color: r.color,
});

/** Propriétaire d'un jeu d'étiquettes : une personne (étiquettes personnelles) ou une équipe. */
type Scope = { team: number } | { user: number };
const where = (s: Scope) => ("team" in s ? { sql: "team_id=?", arg: s.team } : { sql: "owner_id=? AND team_id IS NULL", arg: s.user });
const LIMIT = 100;

/**
 * Étiquettes proposées (Urgent, Important, Facultatif…) : ajoute celles dont le nom manque, dans la limite de 100.
 * Appelé à la création d'un compte ou d'une équipe, et depuis la page Étiquettes. Rend le nombre d'étiquettes ajoutées.
 */
function seed(db: Db, s: Scope) {
  const w = where(s);
  let added = 0;
  for (const raw of DEFAULT_LABELS) {
    const b = LabelInput.parse(raw);
    if (db.prepare(`SELECT 1 FROM labels WHERE ${w.sql} AND name=?`).get(w.arg, b.name)) continue;
    if ((db.prepare(`SELECT count(*) n FROM labels WHERE ${w.sql}`).get(w.arg) as { n: number }).n >= LIMIT) break;
    db.prepare("INSERT INTO labels(owner_id,team_id,name,color,icon,emoji,fill,outline,pattern,pattern_color,text_color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run("user" in s ? s.user : null, "team" in s ? s.team : null, b.name, b.fill ?? b.outline ?? b.patternColor, b.icon, b.emoji, b.fill, b.outline, b.pattern, b.patternColor, b.text, now());
    added++;
  }
  return added;
}
export const seedLabels = (db: Db, userId: number) => seed(db, { user: userId });
export const seedTeamLabels = (db: Db, teamId: number) => seed(db, { team: teamId });

const ScopeQuery = z.object({ equipe: z.coerce.number().int().positive().optional() });

/**
 * Étiquettes (fond, contour, forme, texte, icône ou emoji) : personnelles, ou d'une équipe avec ?equipe=ID.
 * Équipe : lecture avec le droit « Voir », création, modification et suppression avec « Gérer les étiquettes ».
 * Tout est revalidé ici ; le client ne fait qu'afficher.
 */
export async function labelRoutes(app: FastifyInstance, db: Db) {
  const scopeOf = (req: { query: unknown; user?: { id: number } | null }, write: boolean): Scope => {
    const q = parse(ScopeQuery, req.query);
    const uid = req.user!.id;
    if (!q.equipe) return { user: uid };
    const m = memberOf(db, q.equipe, uid);
    if (!m || !hasPerm(m.perms, "voir")) throw new HttpError(404, "Équipe introuvable");
    if (write && !hasPerm(m.perms, "etiquettes")) throw new HttpError(403, "Droit « Gérer les étiquettes » requis dans cette équipe");
    return { team: q.equipe };
  };
  const one = (id: number, s: Scope) => {
    const w = where(s);
    const r = db.prepare(`SELECT ${LABEL_COLS} FROM labels l WHERE l.id=? AND l.${w.sql.replace(" AND team_id", " AND l.team_id")}`).get(id, w.arg) as LabelRow | undefined;
    return r && toLabel(r);
  };
  const taken = (s: Scope, name: string, except = 0) => {
    const w = where(s);
    return !!db.prepare(`SELECT 1 FROM labels WHERE ${w.sql} AND name=? AND id<>?`).get(w.arg, name, except);
  };
  const dup = (s: Scope) => ("team" in s ? "L'équipe a déjà une étiquette de ce nom" : "Vous avez déjà une étiquette de ce nom");
  const values = (b: z.output<typeof LabelInput>) => [b.name, b.fill ?? b.outline ?? b.patternColor, b.icon, b.emoji, b.fill, b.outline, b.pattern, b.patternColor, b.text] as const;

  app.get("/api/labels", async (req) => {
    const w = where(scopeOf(req, false));
    return (db.prepare(`SELECT ${LABEL_COLS} FROM labels l WHERE l.${w.sql.replace(" AND team_id", " AND l.team_id")} ORDER BY l.name`).all(w.arg) as LabelRow[]).map(toLabel);
  });

  app.post("/api/labels", async (req, reply) => {
    const s = scopeOf(req, true);
    const b = parse(LabelInput, req.body);
    if (taken(s, b.name)) throw new HttpError(409, dup(s));
    const w = where(s);
    if ((db.prepare(`SELECT count(*) n FROM labels WHERE ${w.sql}`).get(w.arg) as { n: number }).n >= LIMIT) throw new HttpError(400, `${LIMIT} étiquettes au maximum`);
    const id = Number(
      db.prepare("INSERT INTO labels(owner_id,team_id,name,color,icon,emoji,fill,outline,pattern,pattern_color,text_color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run("user" in s ? s.user : null, "team" in s ? s.team : null, ...values(b), now()).lastInsertRowid,
    );
    return reply.code(201).send(one(id, s));
  });

  app.post("/api/labels/proposees", async (req) => {
    const s = scopeOf(req, true);
    return { added: tx(db, () => seed(db, s)) };
  });

  app.put("/api/labels/:id", async (req) => {
    const id = IdParam(req.params);
    const s = scopeOf(req, true);
    if (!one(id, s)) throw new HttpError(404, "Introuvable");
    const b = parse(LabelInput, req.body);
    if (taken(s, b.name, id)) throw new HttpError(409, dup(s));
    db.prepare("UPDATE labels SET name=?, color=?, icon=?, emoji=?, fill=?, outline=?, pattern=?, pattern_color=?, text_color=? WHERE id=?").run(...values(b), id);
    return one(id, s);
  });

  app.delete("/api/labels/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const s = scopeOf(req, true);
    const w = where(s);
    const r = db.prepare(`DELETE FROM labels WHERE id=? AND ${w.sql}`).run(id, w.arg);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });

  // ── Rappels : ceux qui sont échus (à afficher) et ceux à venir ──
  // Seulement sur une tâche que la personne voit ENCORE (même règle que la liste des tâches) : un rappel posé avant un
  // retrait d'équipe ou la fin d'un partage ne montre plus le titre ni la date (les rappels orphelins sont aussi supprimés
  // à la perte d'accès, purgeReminders).
  const SEL = `SELECT r.id, r.task_id taskId, t.title, r.urgency, r.fire_at fireAt, r.anchor, r.offset_minutes offsetMinutes, r.at_local "at", r.repeat_every "repeat", r.repeat_until "until"
               FROM reminders r JOIN tasks t ON t.id = r.task_id
               WHERE r.user_id = ?1 AND r.fire_at IS NOT NULL AND r.dismissed_at IS NULL AND t.status <> 'fait' AND t.cancelled_at IS NULL AND t.archived_at IS NULL
                 AND ${visibleToSql("t", "?1")}`;
  const URGENCY = "CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";
  // fire_at est comparé en texte et souvent stocké sans millisecondes (« …:00Z », Temporal) : « maintenant » au même
  // format, sinon un rappel de la seconde en cours (« Z » > « . ») ne serait pas encore échu.
  const nowIso = (t = Date.now()) => new Date(Math.floor(t / 1000) * 1000).toISOString().replace(".000Z", "Z");

  app.get("/api/reminders/due", async (req): Promise<DueReminder[]> =>
    db.prepare(`${SEL} AND r.fire_at <= ?2 ORDER BY ${URGENCY}, r.fire_at LIMIT 100`).all(req.user!.id, nowIso()) as DueReminder[],
  );

  app.get("/api/reminders/upcoming", async (req): Promise<DueReminder[]> => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }), req.query);
    const t = Date.now();
    return db.prepare(`${SEL} AND r.fire_at > ?2 AND r.fire_at <= ?3 ORDER BY r.fire_at LIMIT 100`).all(req.user!.id, nowIso(t), nowIso(t + q.days * 864e5)) as DueReminder[];
  });

  // Rappels du jour : échus non traités + ceux qui sonnent d'ici la fin de la journée (fuseau de l'instance).
  app.get("/api/reminders/today", async (req): Promise<DueReminder[]> => {
    const tz = timezone(db);
    const tomorrow = Temporal.PlainDate.from(todayIn(tz)).add({ days: 1 }).toString();
    return db.prepare(`${SEL} AND r.fire_at < ?2 ORDER BY ${URGENCY}, r.fire_at LIMIT 50`).all(req.user!.id, toInstant(tomorrow, "00:00", tz)) as DueReminder[];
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
