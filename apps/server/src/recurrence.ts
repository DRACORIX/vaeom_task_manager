import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  MAX_ASSIGNEES, type OffDay, Recurrence, SERIES_MAX_DATE, SeriesEdit, type SeriesInfo, type SeriesPreview, SeriesPreviewInput, type TaskInput, type TimeSlot, TimeSlots,
  dayNumber, fromDayNumber, hasPerm, holidaysBetween, isoWeekday, recurrenceDates, recurrenceProblem, recurrenceSummary, seriesUntil, slotsProblem,
} from "@vaeom/shared";
import type { z } from "zod";
import { concernedBy, signalTasks } from "./archive.js";
import { audit } from "./audit.js";
import { type Db, now, tx } from "./db.js";
import { publish } from "./events.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { prefsOf } from "./prefs.js";
import { holidayConfig, timezone } from "./settings.js";
import { columns, fireAt } from "./tasks.js";
import { slotColsProblem, writeSlots } from "./slots.js";
import { seriesRightsOf } from "./task-rights.js";
import { memberOf } from "./teams.js";
import { toLocal } from "./time.js";

/**
 * Tâches récurrentes (ADR-009) : une série (règle + tâche modèle) et des occurrences matérialisées (vraies tâches liées par
 * series_id + series_date). Les occurrences sont créées sur un horizon glissant, à la création de la série puis par un
 * balayage périodique, par lots bornés ; l'index unique (series_id, series_date) rend chaque génération idempotente.
 */

/** Horizon glissant : occurrences créées jusqu'à aujourd'hui + HORIZON_DAYS. */
export const HORIZON_DAYS = 90;
/** Une série commence au plus tant de jours dans le passé ; un retard du balayage (serveur arrêté) n'est pas rattrapé au-delà. */
export const MAX_PAST_DAYS = 31;
/** Occurrences créées au plus par série et par passage (une série quotidienne remplit son horizon en un passage). */
const MAX_PER_PASS = 150;
const SWEEP_BATCH = 100; // séries par lot
const SWEEP_MAX_BATCHES = 10; // au plus 1 000 séries par passage ; le reste au passage suivant
/** Séries actives au plus : par personne (séries personnelles), par équipe. Au-delà : 409. */
export const MAX_SERIES_PERSONAL = 50;
export const MAX_SERIES_TEAM = 200;
/** Séries actives d'une même personne dans une équipe (S-64) : un seul membre n'épuise pas le quota de l'équipe. */
export const MAX_SERIES_TEAM_MEMBER = 50;
/** Créations de série et « et les suivantes » : au plus SERIES_RATE.max par personne et par fenêtre glissante. */
export const SERIES_RATE = { max: 20, windowMs: 10 * 60_000 };
/** Jours non travaillés d'une série d'équipe : samedi et dimanche (les préférences sont personnelles). */
const TEAM_OFF_DAYS = [6, 7];

type In = z.output<typeof TaskInput>;
type TplReminder = { userId: number; anchor: "debut" | "echeance"; offsetMinutes: number; urgency: "info" | "normal" | "urgent" };
/** Tâche modèle : contenu sans état (ni statut, ni coche, ni réponse d'attribution), dates relatives à l'occurrence. */
type Template = {
  title: string; description: string; important: boolean;
  startTime: string | null; endTime: string | null; estimateMinutes: number | null;
  /** Plusieurs créneaux le même jour (ADR-011) : reproduits sur la date de chaque occurrence ; absent = un seul créneau. */
  slots?: TimeSlot[];
  deadlineOffset: number | null; deadlineTime: string | null; // échéance = date de l'occurrence + deadlineOffset jours
  labelIds: number[]; checklist: string[]; assigneeIds: number[]; reminders: TplReminder[];
};
type SeriesRow = {
  id: number; owner_id: number; team_id: number | null; rule: string; template: string;
  start_date: string; until_date: string | null; generated_until: string; ended_at: string | null;
};

const addDays = (d: string, n: number) => fromDayNumber(dayNumber(d) + n);
const minDate = (a: string, b: string | null) => (b !== null && b < a ? b : a);
const todayAt = (tz: string, at = new Date()) => toLocal(at.toISOString(), tz).date;

function ruleOf(s: Pick<SeriesRow, "rule">): Recurrence | null {
  try {
    const r = Recurrence.safeParse(JSON.parse(s.rule));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
function templateOfRow(s: Pick<SeriesRow, "template">): Template | null {
  try {
    const t = JSON.parse(s.template) as Template;
    if (!(t && typeof t.title === "string" && Array.isArray(t.labelIds) && Array.isArray(t.checklist) && Array.isArray(t.assigneeIds) && Array.isArray(t.reminders))) return null;
    // Créneaux du modèle : revérifiés comme une saisie (une donnée illisible arrête la série au lieu de produire des tâches fausses).
    if (t.slots !== undefined) {
      const slots = TimeSlots.safeParse(t.slots);
      if (!slots.success || slots.data.length < 2 || slotsProblem("2000-01-01", slots.data)) return null;
      t.slots = slots.data;
    }
    return t;
  } catch {
    return null;
  }
}

/**
 * Jours non travaillés : ceux du propriétaire (préférences) pour une série personnelle, samedi et dimanche pour une série
 * d'équipe ; plus les jours fériés de l'instance. Fériés calculés par année, à la demande (une fin « après N fois » peut
 * parcourir des années).
 */
function offDays(db: Db, ownerId: number, teamId: number | null): OffDay {
  const week = new Set(teamId ? TEAM_OFF_DAYS : prefsOf(db, ownerId).nonWorkingDays);
  const cfg = holidayConfig(db);
  const years = new Map<number, Set<number>>();
  return (n) => {
    if (week.has(isoWeekday(n))) return true;
    const y = Number(fromDayNumber(n).slice(0, 4));
    let set = years.get(y);
    if (!set) years.set(y, (set = new Set(holidaysBetween(`${y}-01-01`, `${y}-12-31`, cfg).map((h) => dayNumber(h.date)))));
    return set.has(n);
  };
}

/** Modèle tiré d'une tâche validée (TaskInput) ; `keep` = rappels d'autres personnes conservés (modification par un tiers). */
function templateOf(b: In, uid: number, keep: TplReminder[] = []): Template {
  const offset = b.deadlineDate && b.date ? dayNumber(b.deadlineDate) - dayNumber(b.date) : null;
  if (offset !== null && Math.abs(offset) > 366) throw new HttpError(400, "Tâche récurrente : l'échéance est à un an au plus de la date");
  return {
    title: b.title, description: b.description, important: b.important,
    // Créneaux : la saisie a été vérifiée (slots fait foi quand il est donné, startTime / endTime concordent).
    startTime: b.slots ? (b.slots[0]?.startTime ?? null) : b.startTime,
    endTime: b.slots ? (b.slots.length > 1 ? b.slots.at(-1)!.endTime : (b.slots[0]?.endTime ?? null)) : b.endTime,
    ...(b.slots && b.slots.length > 1 ? { slots: b.slots } : {}),
    estimateMinutes: b.estimateMinutes,
    deadlineOffset: offset, deadlineTime: offset === null ? null : b.deadlineTime,
    labelIds: [...new Set(b.labelIds)],
    checklist: b.checklist.map((c) => c.text),
    assigneeIds: b.teamId ? (b.assigneeIds ?? (b.assigneeId ? [b.assigneeId] : [])) : [],
    // Seuls les rappels relatifs (avant le début, avant l'échéance) ont un sens pour chaque occurrence.
    reminders: [
      ...keep.filter((r) => r.userId !== uid),
      ...b.reminders.flatMap((r) => (r.anchor === "debut" || r.anchor === "echeance" ? [{ userId: uid, anchor: r.anchor, offsetMinutes: r.offsetMinutes, urgency: r.urgency }] : [])),
    ],
  };
}

/**
 * Avant de créer une série (création d'une tâche ou « et les suivantes ») : règle cohérente avec la date, début au plus
 * MAX_PAST_DAYS jours dans le passé, au moins une date. La tâche est calée sur la première date de la règle à partir de
 * sa date (l'échéance suit du même nombre de jours). Modifie `b` ; renvoie la règle.
 */
export function prepareSeries(db: Db, b: In, ownerId: number): Recurrence {
  const rule = b.recurrence;
  if (!rule || !b.date) throw new HttpError(400, "Une tâche récurrente demande une date");
  const problem = recurrenceProblem(rule, b.date);
  if (problem) throw new HttpError(400, problem);
  const today = todayAt(timezone(db));
  if (dayNumber(b.date) < dayNumber(today) - MAX_PAST_DAYS) throw new HttpError(400, `Une tâche récurrente commence au plus ${MAX_PAST_DAYS} jours dans le passé`);
  templateOf(b, 0); // bornes du modèle (échéance)
  const until = rule.end.type === "date" ? rule.end.until : SERIES_MAX_DATE;
  const first = recurrenceDates(rule, b.date, { to: until, max: 1, isOff: offDays(db, ownerId, b.teamId) })[0];
  if (!first) throw new HttpError(400, "Aucune date ne correspond à cette règle de répétition");
  if (first !== b.date) {
    if (b.deadlineDate) b.deadlineDate = addDays(b.deadlineDate, dayNumber(first) - dayNumber(b.date));
    b.date = first;
  }
  return rule;
}

// Compteur en mémoire, par base (une instance = un processus) et par personne : chaque écriture de série en crée jusqu'à
// MAX_PER_PASS tâches, la limite globale par adresse ne suffit pas.
const seriesHits = new WeakMap<Db, Map<number, number[]>>();
/** Limite de débit propre aux séries (création, « et les suivantes ») : 429 au-delà. */
function seriesRate(db: Db, uid: number, at = Date.now()) {
  let m = seriesHits.get(db);
  if (!m) seriesHits.set(db, (m = new Map()));
  const recent = (m.get(uid) ?? []).filter((t) => t > at - SERIES_RATE.windowMs);
  if (recent.length >= SERIES_RATE.max) {
    m.set(uid, recent);
    throw new HttpError(429, "Trop de séries créées ou modifiées en peu de temps : réessayez dans quelques minutes");
  }
  recent.push(at);
  m.set(uid, recent);
}

/** Nouvelle série (création d'une tâche récurrente) : limite de débit, puis plafond des séries actives (409). */
export function guardNewSeries(db: Db, uid: number, teamId: number | null) {
  seriesRate(db, uid);
  if (teamId) {
    const n = (db.prepare("SELECT count(*) n FROM task_series WHERE team_id=? AND ended_at IS NULL").get(teamId) as { n: number }).n;
    if (n >= MAX_SERIES_TEAM) throw new HttpError(409, `Cette équipe a déjà ${MAX_SERIES_TEAM} tâches récurrentes actives : arrêtez-en une avant d'en créer une autre`);
    const mine = (db.prepare("SELECT count(*) n FROM task_series WHERE team_id=? AND owner_id=? AND ended_at IS NULL").get(teamId, uid) as { n: number }).n;
    if (mine >= MAX_SERIES_TEAM_MEMBER) throw new HttpError(409, `Vous avez déjà ${MAX_SERIES_TEAM_MEMBER} tâches récurrentes actives dans cette équipe : arrêtez-en une avant d'en créer une autre`);
  } else {
    const n = (db.prepare("SELECT count(*) n FROM task_series WHERE owner_id=? AND team_id IS NULL AND ended_at IS NULL").get(uid) as { n: number }).n;
    if (n >= MAX_SERIES_PERSONAL) throw new HttpError(409, `Vous avez déjà ${MAX_SERIES_PERSONAL} tâches récurrentes personnelles actives : arrêtez-en une avant d'en créer une autre`);
  }
}

/**
 * Auteur encore habilité à faire vivre sa série : compte actif ; série d'équipe : membre avec « Ajouter ». Sinon la
 * série est arrêtée (plus aucune occurrence générée au nom d'une personne qui n'en a plus le droit).
 */
function ownerAllowed(db: Db, s: Pick<SeriesRow, "owner_id" | "team_id">): boolean {
  const u = db.prepare("SELECT disabled_at FROM users WHERE id=?").get(s.owner_id) as { disabled_at: string | null } | undefined;
  if (!u || u.disabled_at) return false;
  if (s.team_id === null) return true;
  return hasPerm(memberOf(db, s.team_id, s.owner_id)?.perms ?? 0, "ajouter");
}

/**
 * Arrête les séries actives de cette personne (d'une équipe seulement si `teamId` est donné) : retrait d'un membre,
 * perte de « Ajouter », compte désactivé. Les occurrences déjà créées restent. Dans la transaction de l'appelant.
 * Audit : identifiants seulement.
 */
export function endSeriesOf(db: Db, req: FastifyRequest | null, w: { ownerId: number; teamId?: number }, why: string) {
  const rows = (w.teamId === undefined
    ? db.prepare("SELECT id FROM task_series WHERE owner_id=? AND ended_at IS NULL").all(w.ownerId)
    : db.prepare("SELECT id FROM task_series WHERE owner_id=? AND team_id=? AND ended_at IS NULL").all(w.ownerId, w.teamId)) as { id: number }[];
  if (!rows.length) return 0;
  const ts = now();
  db.prepare("UPDATE task_series SET ended_at=?, updated_at=? WHERE id IN (SELECT value FROM json_each(?))").run(ts, ts, JSON.stringify(rows.map((r) => r.id)));
  for (const r of rows) audit(db, req, "tache.serie_arretee", `série #${r.id} : ${why}`);
  return rows.length;
}

/** Étiquettes et personnes du modèle encore valables (une requête chacune) ; état d'attribution de chaque personne. */
function contextOf(db: Db, s: SeriesRow, tpl: Template) {
  const labels = tpl.labelIds.length
    ? (s.team_id
      ? db.prepare("SELECT id FROM labels WHERE team_id=? AND id IN (SELECT value FROM json_each(?))").all(s.team_id, JSON.stringify(tpl.labelIds))
      : db.prepare("SELECT id FROM labels WHERE owner_id=? AND team_id IS NULL AND id IN (SELECT value FROM json_each(?))").all(s.owner_id, JSON.stringify(tpl.labelIds))) as { id: number }[]
    : [];
  // Membres actifs avec « voir » ; acceptée d'office pour soi (l'auteur) ou si la personne a déjà accepté une occurrence de la série.
  const people = s.team_id && tpl.assigneeIds.length
    ? (db.prepare(`SELECT m.user_id u, EXISTS(SELECT 1 FROM tasks k JOIN task_assignees x ON x.task_id = k.id
          WHERE k.series_id = ?1 AND x.user_id = m.user_id AND x.state = 'acceptee') acc
        FROM team_members m JOIN users us ON us.id = m.user_id
        WHERE m.team_id = ?2 AND (m.perms & 1) = 1 AND us.disabled_at IS NULL AND m.user_id IN (SELECT value FROM json_each(?3))`)
      .all(s.id, s.team_id, JSON.stringify(tpl.assigneeIds.slice(0, MAX_ASSIGNEES))) as { u: number; acc: number }[])
    : [];
  return { labels: labels.map((l) => l.id), people: people.map((p) => ({ id: p.u, state: p.u === s.owner_id || p.acc ? "acceptee" : "proposee" })) };
}

/**
 * Prolonge une série jusqu'à min(fin, aujourd'hui + HORIZON_DAYS), au plus MAX_PER_PASS occurrences, sans recréer une date
 * déjà présente ni une occurrence supprimée seule. À appeler dans une transaction. Renvoie les tâches créées.
 */
function extendSeries(db: Db, s: SeriesRow, tz: string, today: string, ts = now()): number[] {
  const rule = ruleOf(s);
  const tpl = templateOfRow(s);
  if (!rule || !tpl) {
    db.prepare("UPDATE task_series SET ended_at=?, updated_at=? WHERE id=?").run(ts, ts, s.id); // donnée illisible : série arrêtée
    return [];
  }
  const lo = [addDays(s.generated_until, 1), s.start_date, addDays(today, -MAX_PAST_DAYS)].sort().at(-1)!;
  const hi = minDate(addDays(today, HORIZON_DAYS), s.until_date);
  if (lo > hi) return [];
  const dates = recurrenceDates(rule, s.start_date, { from: lo, to: hi, max: MAX_PER_PASS, isOff: offDays(db, s.owner_id, s.team_id) });
  const taken = new Set((db.prepare(`SELECT series_date d FROM tasks WHERE series_id=?1 AND series_date BETWEEN ?2 AND ?3
    UNION ALL SELECT series_date FROM task_series_skips WHERE series_id=?1 AND series_date BETWEEN ?2 AND ?3`).all(s.id, lo, hi) as { d: string }[]).map((r) => r.d));
  const todo = dates.filter((d) => !taken.has(d));
  const ids: number[] = [];
  if (todo.length) {
    const ctx = contextOf(db, s, tpl);
    const insTask = db.prepare(`INSERT INTO tasks(owner_id,team_id,title,description,status,important,due_date,start_at,end_at,deadline_date,deadline_at,estimate_minutes,created_at,updated_at,series_id,series_date)
      VALUES(?,?,?,?,'a_faire',?,?,?,?,?,?,?,?,?,?,?)`);
    const insLabel = db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)");
    const insItem = db.prepare("INSERT INTO task_checklist_items(task_id,position,text,done) VALUES(?,?,?,0)");
    const insWho = db.prepare("INSERT INTO task_assignees(task_id,user_id,assigned_by,state,state_at,assigned_at) VALUES(?,?,?,?,?,?)");
    const insRem = db.prepare(`INSERT INTO reminders(task_id,user_id,anchor,offset_minutes,at_local,repeat_every,repeat_until,urgency,fire_at,dismissed_at,created_at)
      VALUES(?,?,?,?,NULL,NULL,NULL,?,?,NULL,?)`);
    // Rappels : seulement pour des personnes qui voient encore la tâche (auteur, membre avec « voir »).
    const remUsers = new Set(tpl.reminders.map((r) => r.userId).filter((u) => u === s.owner_id || (s.team_id && hasPerm(memberOf(db, s.team_id, u)?.perms ?? 0, "voir"))));
    for (const date of todo) {
      const c = columns({
        date, startTime: tpl.startTime, endTime: tpl.endTime, estimateMinutes: tpl.estimateMinutes, slots: tpl.slots ?? null,
        deadlineDate: tpl.deadlineOffset === null ? null : addDays(date, tpl.deadlineOffset), deadlineTime: tpl.deadlineTime,
      }, tz);
      const id = Number(insTask.run(s.owner_id, s.team_id, tpl.title, tpl.description, tpl.important ? 1 : 0, c.due_date, c.start_at, c.end_at, c.deadline_date, c.deadline_at,
        tpl.estimateMinutes, ts, ts, s.id, date).lastInsertRowid);
      // Jour du passage à l'heure d'été : des créneaux dans l'heure sautée ne sont plus dans l'ordre une fois convertis.
      // L'occurrence garde alors seulement l'enveloppe (un créneau du début du premier à la fin du dernier) plutôt que
      // des créneaux qui se chevauchent et bloqueraient toute modification ; elle se corrige dans le formulaire.
      writeSlots(db, id, slotColsProblem(c.slots) ? [] : c.slots);
      for (const l of ctx.labels) insLabel.run(id, l);
      tpl.checklist.slice(0, 50).forEach((text, i) => insItem.run(id, i, text));
      for (const p of ctx.people) insWho.run(id, p.id, s.owner_id, p.state, ts, ts);
      for (const r of tpl.reminders.slice(0, 10)) {
        if (!remUsers.has(r.userId)) continue;
        const at = fireAt(c, { anchor: r.anchor, offsetMinutes: r.offsetMinutes, at: null }, tz);
        if (at && at > ts) insRem.run(id, r.userId, r.anchor, r.offsetMinutes, r.urgency, at, ts); // pas de rappel déjà passé
      }
      ids.push(id);
    }
  }
  const cursor = dates.length >= MAX_PER_PASS ? dates.at(-1)! : hi;
  db.prepare("UPDATE task_series SET generated_until=? WHERE id=? AND generated_until < ?").run(cursor, s.id, cursor);
  return ids;
}

const SERIES_COLS = "s.id, s.owner_id, s.team_id, s.rule, s.template, s.start_date, s.until_date, s.generated_until, s.ended_at";

/** Crée une série dont la tâche `taskId` (déjà créée, calée par prepareSeries) est la première occurrence. Dans la transaction. */
function insertSeries(db: Db, o: { ownerId: number; teamId: number | null; rule: Recurrence; tpl: Template; first: string; ts: string }): SeriesRow {
  const until = seriesUntil(o.rule, o.first, offDays(db, o.ownerId, o.teamId));
  const id = Number(db.prepare(`INSERT INTO task_series(owner_id,team_id,rule,template,start_date,until_date,generated_until,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(o.ownerId, o.teamId, JSON.stringify(o.rule), JSON.stringify(o.tpl), o.first, until, addDays(o.first, -1), o.ts, o.ts).lastInsertRowid);
  return db.prepare(`SELECT ${SERIES_COLS} FROM task_series s WHERE s.id=?`).get(id) as SeriesRow;
}

/**
 * Création d'une tâche récurrente (POST /api/tasks, même transaction) : la tâche créée devient la première occurrence,
 * les suivantes sont générées jusqu'à l'horizon. Audit : identifiants seulement.
 */
export function startSeries(db: Db, req: FastifyRequest, taskId: number, b: In, ts: string) {
  const uid = req.user!.id;
  const s = insertSeries(db, { ownerId: uid, teamId: b.teamId, rule: b.recurrence!, tpl: templateOf(b, uid), first: b.date!, ts });
  db.prepare("UPDATE tasks SET series_id=?, series_date=? WHERE id=?").run(s.id, s.start_date, taskId);
  db.prepare("UPDATE task_series SET generated_until=? WHERE id=?").run(s.start_date, s.id);
  const tz = timezone(db);
  const ids = extendSeries(db, { ...s, generated_until: s.start_date }, tz, todayAt(tz), ts);
  signalTasks(db, [taskId, ...ids]);
  audit(db, req, "tache.serie_creee", `série #${s.id} : tâche #${taskId}, ${ids.length + 1} occurrence(s)`);
}

/** Résumés des séries de ces tâches, en une requête. */
export function seriesSummaries(db: Db, rows: { series_id?: number | null }[]): Map<number, string> {
  const ids = [...new Set(rows.flatMap((r) => (r.series_id ? [r.series_id] : [])))];
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const list = db.prepare("SELECT id, rule, start_date FROM task_series WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) as { id: number; rule: string; start_date: string }[];
  for (const s of list) {
    const r = ruleOf(s);
    if (r) out.set(s.id, recurrenceSummary(r, s.start_date));
  }
  return out;
}

/** Occurrence supprimée seule (DELETE /api/tasks/:id) : sa date est retenue, la série ne la recrée pas. */
export function rememberSkip(db: Db, taskId: number) {
  db.prepare(`INSERT INTO task_series_skips(series_id, series_date) SELECT series_id, series_date FROM tasks WHERE id=? AND series_id IS NOT NULL
    ON CONFLICT DO NOTHING`).run(taskId);
}

/**
 * Accepter une occurrence accepte aussi les occurrences suivantes de la série encore proposées à cette personne, sans
 * contre-proposition en cours (une seule réponse par série ; refuser ne vaut que pour l'occurrence). Dans la transaction.
 */
export function acceptFollowing(db: Db, taskId: number, userId: number) {
  db.prepare(`UPDATE task_assignees SET state='acceptee' WHERE user_id=?1 AND state='proposee' AND prop_date IS NULL AND task_id IN (
      SELECT k.id FROM tasks t JOIN tasks k ON k.series_id = t.series_id AND k.series_date > t.series_date
      WHERE t.id = ?2 AND t.series_id IS NOT NULL AND k.archived_at IS NULL AND k.status <> 'fait')`).run(userId, taskId);
}

/**
 * Balayage : prolonge les séries en retard sur l'horizon, par lots bornés, une transaction courte par série. Une série
 * dont l'auteur est désactivé, ou n'a plus « Ajouter » dans l'équipe, est arrêtée au lieu d'être prolongée.
 */
export function sweepSeries(db: Db, at = new Date(), onError?: (e: unknown) => void): number {
  const tz = timezone(db);
  const today = todayAt(tz, at);
  const horizon = addDays(today, HORIZON_DAYS);
  const failed: number[] = [];
  const stmt = db.prepare(`SELECT ${SERIES_COLS} FROM task_series s WHERE s.ended_at IS NULL AND s.generated_until < ?1
    AND (s.until_date IS NULL OR s.generated_until < s.until_date) AND s.id NOT IN (SELECT value FROM json_each(?2))
    ORDER BY s.generated_until LIMIT ${SWEEP_BATCH}`);
  const created: number[] = [];
  for (let i = 0; i < SWEEP_MAX_BATCHES; i++) {
    const rows = stmt.all(horizon, JSON.stringify(failed)) as SeriesRow[];
    for (const s of rows) {
      try {
        created.push(...tx(db, () => {
          if (ownerAllowed(db, s)) return extendSeries(db, s, tz, today);
          const ts = now();
          db.prepare("UPDATE task_series SET ended_at=?, updated_at=? WHERE id=? AND ended_at IS NULL").run(ts, ts, s.id);
          audit(db, null, "tache.serie_arretee", `série #${s.id} : auteur désactivé ou sans « Ajouter »`);
          return [];
        }));
      } catch (e) {
        failed.push(s.id); // reprise au passage suivant ; les autres séries avancent
        onError?.(e);
      }
    }
    if (rows.length < SWEEP_BATCH) break;
  }
  signalTasks(db, created);
  return created.length;
}

/** Balayage périodique (service web) : au démarrage puis toutes les heures. Une erreur est journalisée, jamais fatale. */
export function startSeriesSweeper(db: Db, onError: (e: unknown) => void, everyMs = 3_600_000) {
  const run = () => {
    try {
      sweepSeries(db, new Date(), onError);
    } catch (e) {
      onError(e);
    }
  };
  run();
  const h = setInterval(run, everyMs);
  h.unref();
  return () => clearInterval(h);
}

/** Occurrence encore « non commencée » : à faire, ni annulée ni archivée, jamais modifiée depuis sa génération. */
/**
 * Défense en profondeur : une occurrence sortie du calendrier de sa série (autre équipe, autre propriétaire) n'est jamais
 * touchée par les routes de la série (elle en sort d'ailleurs à ce moment-là : series_id remis à NULL).
 */
const sameCal = (team: number, owner: number) => `team_id IS ?${team} AND owner_id = ?${owner}`;
const UNTOUCHED = "status = 'a_faire' AND cancelled_at IS NULL AND archived_at IS NULL AND updated_at = created_at";

export async function seriesRoutes(app: FastifyInstance, db: Db) {
  /**
   * Série vue par uid : même visibilité que ses tâches (série personnelle : son auteur ; série d'équipe : membre avec
   * « voir », l'auteur sorti de l'équipe compris, S-29 ; calendrier personnel partagé avec « voir »). Gérer la série : règle de seriesRightsOf (task-rights.ts) ; personnelle = son propriétaire seul ; équipe =
   * l'auteur avec « Ajouter », une autre personne avec « Supprimer » (plus « Modifier » et « Ajouter » pour les suivantes).
   */
  const load = (id: number, uid: number) => {
    const s = db.prepare(`SELECT ${SERIES_COLS} FROM task_series s
      LEFT JOIN team_members m ON m.team_id = s.team_id AND m.user_id = ?1
      LEFT JOIN calendar_shares sh ON s.team_id IS NULL AND sh.owner_id = s.owner_id AND sh.grantee_id = ?1 AND sh.accepted_at IS NOT NULL
      WHERE s.id = ?2 AND ((s.team_id IS NULL AND s.owner_id = ?1) OR (s.team_id IS NOT NULL AND (m.perms & 1) = 1) OR (s.team_id IS NULL AND (sh.perms & 1) = 1))`).get(uid, id) as SeriesRow | undefined;
    if (!s) throw new HttpError(404, "Série introuvable");
    const m = s.team_id ? memberOf(db, s.team_id, uid) : null;
    const tp = m && hasPerm(m.perms, "voir") ? m.perms : 0;
    return { s, ...seriesRightsOf(s, uid, tp) };
  };
  const pivotOf = (s: SeriesRow, taskId: number) => {
    const t = db.prepare(`SELECT id, series_date, status, cancelled_at, archived_at FROM tasks WHERE id=?1 AND series_id=?2 AND ${sameCal(3, 4)}`).get(taskId, s.id, s.team_id, s.owner_id) as
      { id: number; series_date: string; status: string; cancelled_at: string | null; archived_at: string | null } | undefined;
    if (!t) throw new HttpError(404, "Cette tâche n'est pas une occurrence de la série");
    return t;
  };
  /** Supprime ces tâches et prévient (temps réel) les personnes qui les voyaient. */
  const dropTasks = (ids: number[]) => {
    if (!ids.length) return;
    const who = concernedBy(db, ids);
    db.prepare("DELETE FROM tasks WHERE id IN (SELECT value FROM json_each(?))").run(JSON.stringify(ids));
    publish(db, who, { type: "tasks" });
  };
  /** Série sans plus aucune occurrence : supprimée. */
  const dropIfEmpty = (id: number) => db.prepare("DELETE FROM task_series WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM tasks WHERE series_id=?1)").run(id);
  /** Personnes attribuables (membres actifs avec « voir ») et étiquettes du calendrier : le modèle est vérifié comme une tâche. */
  const checkTemplate = (s: SeriesRow, t: In) => {
    const who = t.assigneeIds ?? (t.assigneeId ? [t.assigneeId] : []);
    if (who.length) {
      if (!s.team_id) throw new HttpError(400, "Seule une tâche d'équipe s'attribue à quelqu'un");
      const n = (db.prepare(`SELECT count(*) n FROM team_members m JOIN users u ON u.id = m.user_id
        WHERE m.team_id = ? AND (m.perms & 1) = 1 AND u.disabled_at IS NULL AND m.user_id IN (SELECT value FROM json_each(?))`).get(s.team_id, JSON.stringify(who)) as { n: number }).n;
      if (n !== new Set(who).size) throw new HttpError(400, "Une des personnes choisies n'est pas membre active de l'équipe");
    }
    if (t.labelIds.length) {
      const ids = JSON.stringify(t.labelIds);
      const n = (s.team_id
        ? db.prepare("SELECT count(*) n FROM labels WHERE team_id=? AND id IN (SELECT value FROM json_each(?))").get(s.team_id, ids)
        : db.prepare("SELECT count(*) n FROM labels WHERE owner_id=? AND team_id IS NULL AND id IN (SELECT value FROM json_each(?))").get(s.owner_id, ids)) as { n: number };
      if (n.n !== new Set(t.labelIds).size) throw new HttpError(400, "Étiquette inconnue : une série porte les étiquettes de son calendrier");
    }
  };

  // Aperçu d'une règle : résumé et 5 prochaines dates, calculés comme pour la vraie série (jours non travaillés, fériés).
  app.post("/api/series/apercu", async (req): Promise<SeriesPreview> => {
    const b = parse(SeriesPreviewInput, req.body);
    const uid = req.user!.id;
    if (b.teamId && !hasPerm(memberOf(db, b.teamId, uid)?.perms ?? 0, "voir")) throw new HttpError(404, "Équipe introuvable");
    const problem = recurrenceProblem(b.recurrence, b.date);
    if (problem) throw new HttpError(400, problem);
    const isOff = offDays(db, uid, b.teamId);
    const until = b.recurrence.end.type === "date" ? b.recurrence.end.until : SERIES_MAX_DATE;
    const dates = recurrenceDates(b.recurrence, b.date, { to: until, max: b.recurrence.end.type === "nombre" ? Math.min(5, b.recurrence.end.count) : 5, isOff });
    return { summary: recurrenceSummary(b.recurrence, dates[0] ?? b.date), dates, until: dates.length ? seriesUntil(b.recurrence, dates[0]!, isOff) : null };
  });

  app.get("/api/series/:id", async (req): Promise<SeriesInfo> => {
    const { s, canEdit, canDelete } = load(IdParam(req.params), req.user!.id);
    const rule = ruleOf(s);
    if (!rule) throw new HttpError(409, "Règle de répétition illisible");
    return {
      id: s.id, teamId: s.team_id, ownerId: s.owner_id, recurrence: rule, summary: recurrenceSummary(rule, s.start_date),
      startDate: s.start_date, untilDate: s.until_date, ended: !!s.ended_at, canEdit, canDelete,
    };
  });

  /**
   * « Cette occurrence et les suivantes » : la série est coupée à cette occurrence (ou à la nouvelle date si elle est
   * avant). L'occurrence modifiée et les suivantes non commencées sont recréées selon la nouvelle règle et le nouveau
   * modèle ; les occurrences commencées (modifiées, cochées, faites, attribution acceptée à la main…) restent telles quelles,
   * rattachées à la nouvelle série (leur date n'est pas recréée). Les dates supprimées seules le restent.
   */
  app.put("/api/series/:id/suivantes", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const body = parse(SeriesEdit, req.body);
    const t = body.task as In;
    const { s, canEdit } = load(id, uid);
    seriesRate(db, uid);
    if (!canEdit) throw new HttpError(403, s.team_id && s.owner_id !== uid ? "Droit insuffisant : modifier la série d'une autre personne demande « Modifier », « Ajouter » et « Supprimer »" : "Droit insuffisant : gérer votre série demande « Ajouter » dans l'équipe");
    if (s.ended_at) throw new HttpError(409, "Cette série est arrêtée");
    if ((t.teamId ?? null) !== s.team_id) throw new HttpError(400, "Une série reste dans son calendrier");
    const pivot = pivotOf(s, body.from);
    if (pivot.status === "fait" || pivot.cancelled_at || pivot.archived_at) throw new HttpError(409, "Occurrence terminée : modifiez la série depuis une occurrence à venir");
    checkTemplate(s, t);
    const old = templateOfRow(s);
    const rule = prepareSeries(db, t, s.owner_id);
    const tpl = templateOf(t, uid, old?.reminders ?? []);
    const cut = minDate(pivot.series_date, t.date!);
    const ts = now();
    const r = tx(db, () => {
      const drop = (db.prepare(`SELECT id FROM tasks WHERE series_id=?1 AND series_date >= ?2 AND ${sameCal(4, 5)} AND (id = ?3 OR (${UNTOUCHED}))`).all(s.id, cut, pivot.id, s.team_id, s.owner_id) as { id: number }[]).map((x) => x.id);
      dropTasks(drop);
      const next = insertSeries(db, { ownerId: s.owner_id, teamId: s.team_id, rule, tpl, first: t.date!, ts });
      db.prepare(`UPDATE tasks SET series_id=?1 WHERE series_id=?2 AND series_date >= ?3 AND ${sameCal(4, 5)}`).run(next.id, s.id, cut, s.team_id, s.owner_id);
      db.prepare("UPDATE task_series_skips SET series_id=?1 WHERE series_id=?2 AND series_date >= ?3").run(next.id, s.id, cut);
      db.prepare("UPDATE task_series SET until_date=?, ended_at=?, updated_at=? WHERE id=?").run(minDate(addDays(cut, -1), s.until_date), ts, ts, s.id);
      dropIfEmpty(s.id);
      const tz = timezone(db);
      const ids = extendSeries(db, next, tz, todayAt(tz), ts);
      signalTasks(db, ids);
      return { seriesId: next.id, removed: drop.length, created: ids.length, first: ids[0] ?? null };
    });
    audit(db, req, "tache.serie_modifiee", `série #${s.id} → #${r.seriesId}, depuis la tâche #${pivot.id} : ${r.removed} retirée(s), ${r.created} créée(s)`);
    return r;
  });

  // Supprimer cette occurrence et les suivantes (sauf celles déjà faites) ; la série s'arrête avant elle.
  app.delete("/api/series/:id/occurrences/:taskId", async (req, reply) => {
    const id = IdParam(req.params);
    const taskId = IdParam({ id: (req.params as { taskId: string }).taskId });
    const uid = req.user!.id;
    const { s, canDelete } = load(id, uid);
    if (!canDelete) throw new HttpError(403, s.team_id && s.owner_id === uid ? "Droit insuffisant : gérer votre série demande « Ajouter » dans l'équipe" : "Droit insuffisant : supprimer la série demande « Supprimer »");
    const pivot = pivotOf(s, taskId);
    const ts = now();
    const removed = tx(db, () => {
      const drop = (db.prepare(`SELECT id FROM tasks WHERE series_id=?1 AND series_date >= ?2 AND ${sameCal(4, 5)} AND (id = ?3 OR (status <> 'fait' AND archived_at IS NULL))`)
        .all(s.id, pivot.series_date, pivot.id, s.team_id, s.owner_id) as { id: number }[]).map((x) => x.id);
      dropTasks(drop);
      db.prepare("UPDATE task_series SET until_date=?, ended_at=coalesce(ended_at, ?), updated_at=? WHERE id=?").run(minDate(addDays(pivot.series_date, -1), s.until_date), ts, ts, s.id);
      dropIfEmpty(s.id);
      return drop.length;
    });
    audit(db, req, "tache.serie_supprimee", `série #${s.id}, depuis la tâche #${pivot.id} : ${removed} retirée(s)`);
    return noContent(reply);
  });

  // Arrêter la série : plus aucune occurrence après aujourd'hui ; celles d'après, non commencées, sont retirées.
  app.post("/api/series/:id/arreter", async (req, reply) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const { s, canDelete } = load(id, uid);
    if (!canDelete) throw new HttpError(403, s.team_id && s.owner_id === uid ? "Droit insuffisant : gérer votre série demande « Ajouter » dans l'équipe" : "Droit insuffisant : arrêter la série demande « Supprimer »");
    if (s.ended_at) throw new HttpError(409, "Cette série est déjà arrêtée");
    const today = todayAt(timezone(db));
    const ts = now();
    const removed = tx(db, () => {
      const drop = (db.prepare(`SELECT id FROM tasks WHERE series_id=?1 AND series_date > ?2 AND ${sameCal(3, 4)} AND ${UNTOUCHED}`).all(s.id, today, s.team_id, s.owner_id) as { id: number }[]).map((x) => x.id);
      dropTasks(drop);
      db.prepare("UPDATE task_series SET until_date=?, ended_at=?, updated_at=? WHERE id=?").run(minDate(today, s.until_date), ts, ts, s.id);
      dropIfEmpty(s.id);
      return drop.length;
    });
    audit(db, req, "tache.serie_arretee", `série #${s.id} : ${removed} retirée(s)`);
    return noContent(reply);
  });
}
