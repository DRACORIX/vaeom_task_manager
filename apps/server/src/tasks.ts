import { sweepAssignments } from "./assignments.js";
import { markRead, notify, whenText } from "./notifications.js";
import type { FastifyInstance } from "fastify";
import {
  ALL_PERMS, IgnoreParam, SERIES_PAGE, TASK_SORT_IDS, type ArchivePage, type AssignAction, AssignInput, type Assignment, type ChecklistItem, ChecklistItemInput, ChecklistToggle, CivilDate, MAX_ASSIGNEES, MAX_CHECKLIST, type Reminder, type WeekSummary, type ReminderData, type Task, TaskInput, TaskPatch, type TeamPermId, hasPerm, timingProblem,
  type TimeSlot, slotsInputProblem, slotsStartingAt,
} from "@vaeom/shared";
import { z } from "zod";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { timezone } from "./settings.js";
import { memberOf } from "./teams.js";
import { toInstant, toLocal, todayIn } from "./time.js";
import { displayName } from "./users.js";
import { LABEL_COLS, toLabel } from "./labels.js";
import { peopleByIds } from "./avatars.js";
import { archiveTransition, restoreArchived } from "./archive.js";
import { audit } from "./audit.js";
import { prefsOf } from "./prefs.js";
import { publish } from "./events.js";
import { ARCHIVE_DENIED, STRONG_DENIED, canArchiveOf, canCancelOf, canCheckOf, canDeleteOf, canRestoreOf, flagsOf, notArchived, permsOf, purgeReminders } from "./task-rights.js";
import { applyUndo, captureBefore, rememberMove, takeMove } from "./move-undo.js";
import { type ListOptions, compactSql, criteriaSql, listOptions, orderSql } from "./task-filters.js";
import { acceptFollowing, guardNewSeries, prepareSeries, rememberSkip, seriesSummaries, startSeries } from "./recurrence.js";
import { type SlotCols, sameSlotCols, slotColsProblem, slotRowsOf, slotsByTask, writeSlots } from "./slots.js";

type Row = {
  id: number; owner_id: number; team_id: number | null; title: string; description: string; status: Task["status"]; important: number;
  due_date: string | null; start_at: string | null; end_at: string | null; deadline_date: string | null; deadline_at: string | null;
  estimate_minutes: number | null; done_at: string | null; started_at: string | null; cancelled_at: string | null; archived_at: string | null; created_at: string; updated_at: string;
  series_id: number | null; archived_by: number | null;
  series_total?: number | null; series_upcoming?: number | null; // liste compactée seulement (compactSql)
  username: string; first_name: string; last_name: string; perms: number | null;
};
/** Une attribution (table task_assignees), avec les noms de la personne attribuée et de celle qui a attribué (à défaut, l'auteur). */
type Entry = {
  task_id: number; user_id: number; assigned_by: number | null; state: NonNullable<Assignment["state"]>; state_at: string | null; assigned_at: string;
  prop_date: string | null; prop_start: string | null; prop_end: string | null; prop_by: number | null;
  a_username: string; a_first: string; a_last: string; g_username: string | null; g_first: string | null; g_last: string | null;
};
const ENTRIES = `SELECT x.*, a.username a_username, a.first_name a_first, a.last_name a_last, g.username g_username, g.first_name g_first, g.last_name g_last
  FROM task_assignees x JOIN tasks t ON t.id = x.task_id JOIN users a ON a.id = x.user_id LEFT JOIN users g ON g.id = coalesce(x.assigned_by, t.owner_id)`;

// Visibilité (ADR-004) : mes tâches personnelles, celles des calendriers d'équipe où j'ai « voir » (y compris celles
// dont je suis l'auteur : sorti de l'équipe ou privé de « voir », je ne les lis ni ne les modifie plus), et les tâches
// personnelles des personnes qui m'ont partagé leur calendrier (partage accepté, « voir »). Le rôle admin ne donne aucun
// accès. Même règle en SQL autonome : visibleToSql (task-rights.ts).
// ?1 = utilisateur courant ; les « ? » suivants sont numérotés 2, 3… par SQLite.
const SELECT = `
  SELECT t.*, u.username, u.first_name, u.last_name, coalesce(m.perms, s.perms) perms
  FROM tasks t JOIN users u ON u.id = t.owner_id
  LEFT JOIN team_members m ON m.team_id = t.team_id AND m.user_id = ?1
  LEFT JOIN calendar_shares s ON t.team_id IS NULL AND s.owner_id = t.owner_id AND s.grantee_id = ?1 AND s.accepted_at IS NOT NULL
  WHERE ((t.team_id IS NULL AND t.owner_id = ?1) OR (t.team_id IS NOT NULL AND (m.perms & 1) = 1) OR (t.team_id IS NULL AND (s.perms & 1) = 1))`;

// « Mes » tâches (charge, bilan, tableau de bord) : attribuées à moi (parmi d'autres, éventuellement), ou à moi sans
// attribution (tâche d'équipe : seulement si j'y ai encore « voir »).
const MINE = `(t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?1)
  OR (t.owner_id = ?1 AND NOT EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id)
    AND (t.team_id IS NULL OR EXISTS (SELECT 1 FROM team_members mm WHERE mm.team_id = t.team_id AND mm.user_id = ?1 AND (mm.perms & 1) = 1))))`;
// C'est à moi de répondre : on m'a attribué la tâche (ou proposé une date) et je n'ai pas encore accepté,
// ou une personne à qui je l'ai attribuée (moi, ou à défaut l'auteur) propose une autre date.
// Chaque branche passe par un index : (user_id, state), assigned_by, tasks(owner_id).
const PROPOSED_TO_ME = "x.prop_by IS NOT NULL AND x.prop_by <> ?1 AND x.user_id <> ?1";
const MY_TURN = `t.id IN (
  SELECT task_id FROM task_assignees WHERE user_id = ?1 AND state <> 'acceptee' AND (prop_by IS NULL OR prop_by <> ?1)
  UNION SELECT x.task_id FROM task_assignees x WHERE x.assigned_by = ?1 AND ${PROPOSED_TO_ME}
  UNION SELECT x.task_id FROM tasks t2 JOIN task_assignees x ON x.task_id = t2.id WHERE t2.owner_id = ?1 AND x.assigned_by IS NULL AND ${PROPOSED_TO_ME})`;

/** Requêtes exposées aux tests de plan d'exécution (index utilisés, pas de balayage complet). */
export const TASK_SQL = { SELECT, MINE, MY_TURN } as const;

export type TaskRange = { from?: string; to?: string; team?: number; owner?: number; ouvertes?: boolean; page?: number };
/** Sans période : tâches servies par pages de TASK_PAGE (en-tête x-vaeom-suite quand il en reste). */
export const TASK_PAGE = 500;
/** Période d'une liste : 400 jours au plus (une année d'agenda et ses bords). */
export const MAX_PERIOD_DAYS = 400;
/** Plafonds de volume (S-06) : tâches dont une personne est l'auteur, tâches d'une équipe (archives comprises). */
export const MAX_TASKS_OWNER = 20_000;
export const MAX_TASKS_TEAM = 50_000;
/** Description servie dans les listes : un extrait ; le texte complet est lu par GET /api/tasks/:id. */
export const DESCRIPTION_EXCERPT = 500;

/**
 * GET /api/tasks : tâches non archivées visibles (SELECT), d'un calendrier ou par défaut de MES calendriers (le mien et
 * mes équipes, sans les calendriers partagés), sur une période (jour prévu OU échéance dedans) si from et to sont donnés.
 * Les candidates sont d'abord relevées par une UNION de branches indexées, sans fonction sur les colonnes indexées :
 * calendrier (auteur : tasks_owner_due / tasks_owner_deadline ; équipe où j'ai « voir » : team_members_user puis
 * tasks_team_due / tasks_team_deadline) × (jour prévu | échéance) ; la requête principale les lit par clé primaire
 * et garde tous ses filtres (visibilité, archives, calendrier) : mêmes résultats qu'un filtre direct, sans balayer tasks.
 * Paramètres numérotés : ?1 moi, puis ?2… dans l'ordre d'ajout.
 */
export function taskListSql(q: TaskRange, uid: number, list: ListOptions | null = null) {
  const args: (string | number)[] = [uid];
  const p = (v: string | number) => `?${args.push(v)}`;
  const period = q.from && q.to ? { from: p(q.from), to: p(q.to) } : null;
  // Une source (calendrier) → ses tâches de la période : deux branches (jour prévu, échéance), chacune servie par un index.
  const branches = (from: string, where: string) =>
    period
      ? `SELECT k.id ${from} WHERE ${where} AND k.due_date BETWEEN ${period.from} AND ${period.to}
         UNION SELECT k.id ${from} WHERE ${where} AND k.deadline_date IS NOT NULL AND k.deadline_date BETWEEN ${period.from} AND ${period.to}`
      : `SELECT k.id ${from} WHERE ${where}`;
  const owner = q.owner === undefined ? null : q.owner === uid ? "?1" : p(q.owner);
  const team = q.team === undefined ? null : p(q.team);
  const candidates = owner
    ? branches("FROM tasks k", `k.owner_id = ${owner}`)
    : team
      ? branches("FROM tasks k", `k.team_id = ${team}`)
      : `${branches("FROM tasks k", "k.owner_id = ?1")}
         UNION ${branches("FROM team_members m2 JOIN tasks k ON k.team_id = m2.team_id", "m2.user_id = ?1 AND (m2.perms & 1) = 1")}`;
  // Les tâches archivées ne sont lues que par la vue « Archives ».
  let sql = `${SELECT} AND t.archived_at IS NULL AND t.id IN (${candidates})`;
  if (team) sql += ` AND t.team_id = ${team}`;
  // Calendrier personnel (le mien, ou partagé avec moi : la jointure SELECT vérifie le partage accepté) : tâches sans équipe.
  if (owner) sql += ` AND t.owner_id = ${owner} AND t.team_id IS NULL`;
  // Par défaut : mes calendriers (le mien et mes équipes), sans les calendriers partagés (pas dans ma charge).
  else sql += " AND (t.owner_id = ?1 OR t.team_id IS NOT NULL)";
  // Liste des tâches (task-filters.ts) : critères du filtre (des ET sur la liste visible), série dépliée, tri choisi et
  // compactage des séries, tous AVANT la limite. Pages de TASK_PAGE (série dépliée : SERIES_PAGE).
  if (list) {
    if (list.series) sql += ` AND t.series_id = ${p(list.series)}`;
    if (list.criteria) sql += criteriaSql(list.criteria, list.bounds, p);
    const size = list.series ? SERIES_PAGE : TASK_PAGE;
    const tail = ` LIMIT ${size + 1} OFFSET ${(q.page ?? 0) * size}`;
    const order = orderSql(list.sort);
    return { sql: list.compact ? compactSql(sql, order, list.bounds.today, tail, p) : `${sql} ORDER BY ${order}${tail}`, args };
  }
  // « ouvertes » (liste « Caler une tâche » de l'agenda) : ni faites ni annulées, celles à planifier (sans date) d'abord,
  // 500 au plus : les tâches sans date ne sont jamais évincées par les tâches datées.
  if (q.ouvertes) {
    sql += " AND t.status <> 'fait' AND t.cancelled_at IS NULL";
    sql += " ORDER BY t.due_date IS NOT NULL, t.due_date, t.start_at IS NOT NULL, t.start_at, t.updated_at DESC, t.id LIMIT 500";
  } else {
    sql += " ORDER BY t.due_date IS NULL, t.due_date, t.start_at IS NOT NULL, t.start_at, t.updated_at DESC, t.id";
    // Sur une période : 2000 au plus. Sans période : par pages (une de plus est lue pour savoir s'il en reste).
    sql += period ? " LIMIT 2000" : ` LIMIT ${TASK_PAGE + 1} OFFSET ${(q.page ?? 0) * TASK_PAGE}`;
  }
  return { sql, args };
}

/** Description d'une tâche : complète, ou extrait (coupé entre deux caractères, jamais au milieu d'une paire UTF-16). */
const descriptionOf = (d: string, full: boolean) => {
  const chars = full || d.length <= DESCRIPTION_EXCERPT ? null : Array.from(d);
  if (!chars || chars.length <= DESCRIPTION_EXCERPT) return { description: d, descriptionComplete: true };
  return { description: chars.slice(0, DESCRIPTION_EXCERPT).join(""), descriptionComplete: false };
};

const nameOf = (u: string | null, f: string | null, l: string | null) => (u ? displayName({ username: u, first_name: f ?? "", last_name: l ?? "" }) : "un compte supprimé");

/**
 * Une attribution vue par uid. Parties : la personne attribuée et celle qui a attribué (à défaut, l'auteur). Les actions
 * permises sont celles d'avant, pour CETTE attribution. L'état et la contre-proposition ne sont montrés qu'aux parties,
 * à l'auteur et à qui a « Modifier » : une autre personne attribuée voit le nom, pas la réponse.
 */
function assignmentOf(e: Entry, r: Row, uid: number): Assignment {
  const other = e.assigned_by ?? r.owner_id;
  const party = uid === e.user_id || uid === other;
  const sees = party || hasPerm(permsOf(r, uid), "modifier");
  const pending = e.prop_date !== null;
  const myTurn = pending ? party && e.prop_by !== uid : uid === e.user_id && e.state !== "acceptee";
  const actions: AssignAction[] = [];
  if (myTurn) actions.push("accepter");
  if (uid === e.user_id && e.state !== "en_attente" && e.state !== "acceptee") actions.push("attente");
  if (party && e.user_id !== other) actions.push("proposer");
  if (uid === e.user_id && e.user_id !== other) actions.push("refuser");
  const assigneeName = nameOf(e.a_username, e.a_first, e.a_last);
  const byName = nameOf(e.g_username, e.g_first, e.g_last);
  return {
    assigneeId: e.user_id, assigneeName, byId: e.assigned_by, byName, assignedAt: e.assigned_at,
    stateAt: sees ? e.state_at : null, state: sees ? e.state : null,
    proposal: sees && pending ? { date: e.prop_date!, startTime: e.prop_start, endTime: e.prop_end, byId: e.prop_by, byName: e.prop_by === e.user_id ? assigneeName : byName } : null,
    myTurn, actions,
  };
}

/** Liste demandée (nouvelle forme assigneeIds, ou ancienne assigneeId) ; undefined = inchangée. */
const wantedAssignees = (b: { assigneeId?: number | null; assigneeIds?: number[] }): number[] | undefined =>
  b.assigneeIds !== undefined ? b.assigneeIds : b.assigneeId !== undefined ? (b.assigneeId ? [b.assigneeId] : []) : undefined;
const MORNING = "09:00"; // ancre des rappels pour une date sans heure

/** Élément de liste de contrôle tel que stocké (position = rang dans la liste). */
type CheckRow = { id: number; task_id: number; text: string; done: number };
type CheckInput = z.output<typeof ChecklistItemInput>;

/**
 * Liste envoyée comparée à la liste actuelle de la tâche (le serveur fait foi) : un id doit désigner un élément de
 * CETTE tâche, une seule fois ; au plus MAX_CHECKLIST éléments. content = textes, ajouts, suppressions ou ordre
 * changent (droit « modifier ») ; done = des coches changent (qui peut cocher).
 */
function planChecklist(current: CheckRow[], wanted: CheckInput[]) {
  if (wanted.length > MAX_CHECKLIST) throw new HttpError(400, `${MAX_CHECKLIST} éléments au plus dans une liste`);
  const byId = new Map(current.map((c) => [c.id, c]));
  const seen = new Set<number>();
  for (const w of wanted) {
    if (w.id === undefined) continue;
    if (!byId.has(w.id)) throw new HttpError(400, "Élément de liste inconnu : il n'appartient pas à cette tâche");
    if (seen.has(w.id)) throw new HttpError(400, "Un même élément figure deux fois dans la liste");
    seen.add(w.id);
  }
  const content = wanted.length !== current.length || wanted.some((w, i) => w.id !== current[i]!.id || w.text !== current[i]!.text);
  // done absent sur un élément existant = coche inchangée (jamais lue comme « décoché ») ; nouvel élément : absent = non coché.
  const done = wanted.some((w) => (w.id === undefined ? !!w.done : w.done !== undefined && !!byId.get(w.id)!.done !== w.done));
  return { content, done };
}
const addMin = (t: string, m: number) => {
  const total = Math.min(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + m, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/**
 * Horaires d'une tâche. `slots` (ADR-011) : créneaux de la journée, déjà vérifiés ; donné, il fait foi (startTime et
 * endTime sont alors ignorés) ; absent, la forme d'avant (un seul créneau startTime-endTime).
 */
type Timing = {
  date: string | null; startTime: string | null; endTime: string | null; deadlineDate: string | null; deadlineTime: string | null; estimateMinutes: number | null;
  slots?: readonly TimeSlot[] | null;
};

/** Créneau unique ou aucun : startTime / endTime ; plusieurs : enveloppe (début du premier, fin du dernier) et détail. */
function hoursOf(t: Timing): { startTime: string | null; endTime: string | null; multi: readonly TimeSlot[] | null } {
  if (!t.slots) return { startTime: t.startTime, endTime: t.endTime, multi: null };
  if (t.slots.length > 1) return { startTime: t.slots[0]!.startTime, endTime: t.slots.at(-1)!.endTime, multi: t.slots };
  return { startTime: t.slots[0]?.startTime ?? null, endTime: t.slots[0]?.endTime ?? null, multi: null };
}

/**
 * Colonnes temporelles à stocker : instants UTC pour les heures, dates civiles sinon (ADR-005). `slots` : créneaux à
 * écrire dans task_slots (vide pour un seul créneau) ; start_at / end_at = enveloppe.
 */
export function columns(t: Timing, tz: string) {
  const h = hoursOf(t);
  const end = h.startTime && !h.endTime ? addMin(h.startTime, t.estimateMinutes ?? 30) : h.endTime;
  const date = t.date;
  return {
    due_date: date,
    start_at: date && h.startTime ? toInstant(date, h.startTime, tz) : null,
    end_at: date && h.startTime && end ? toInstant(date, end, tz) : null,
    deadline_date: t.deadlineDate,
    deadline_at: t.deadlineDate && t.deadlineTime ? toInstant(t.deadlineDate, t.deadlineTime, tz) : null,
    slots: (date && h.multi ? h.multi.map((s) => ({ start_at: toInstant(date, s.startTime, tz), end_at: toInstant(date, s.endTime!, tz) })) : []) as SlotCols[],
  };
}

/** columns() pour une saisie (création, modification, proposition acceptée) : créneaux dans l'heure sautée refusés (400). */
function inputColumns(t: Timing, tz: string) {
  const c = columns(t, tz);
  const bad = slotColsProblem(c.slots);
  if (bad) throw new HttpError(400, bad);
  return c;
}

/**
 * Créneaux voulus par un PATCH (ADR-011), ou null : forme d'avant (startTime / endTime, un seul créneau).
 * - `slots` donné : il fait foi ; startTime / endTime du corps, s'ils sont donnés, doivent concorder (400 sinon).
 * - `slots` absent sur une tâche à plusieurs créneaux : startTime null = heures retirées ; date ou début changés = tous
 *   les créneaux décalés du même écart (déplacement, glisser-déposer, ancien formulaire), refusé s'ils débordent du
 *   jour ; endTime donné doit être la fin du dernier créneau après décalage, sinon 409 (un onglet qui ne connaît pas les
 *   créneaux les écraserait sans les avoir vus).
 */
function slotsOfPatch(p: z.output<typeof TaskPatch>, curStart: string | null, cur: readonly TimeSlot[], date: string | null): TimeSlot[] | null {
  if (p.slots !== undefined) {
    const bad = slotsInputProblem({ date, startTime: p.startTime, endTime: p.endTime, slots: p.slots });
    if (bad) throw new HttpError(400, bad);
    return p.slots;
  }
  if (cur.length < 2) return null;
  if (p.startTime === null) return [];
  if (p.startTime === undefined && p.endTime === undefined) return [...cur];
  const shifted = slotsStartingAt(cur, p.startTime ?? curStart!);
  if (!shifted) throw new HttpError(400, "Ce déplacement ferait déborder un créneau sur un autre jour");
  if (p.endTime !== undefined && p.endTime !== shifted.at(-1)!.endTime) throw new HttpError(409, "Cette tâche a plusieurs créneaux : rechargez la page pour la modifier");
  return shifted;
}

/** Instant de déclenchement d'un rappel, ou null si son ancre (début, échéance) n'existe pas. */
export function fireAt(c: ReturnType<typeof columns>, r: Pick<ReminderData, "anchor" | "offsetMinutes" | "at">, tz: string): string | null {
  if (r.anchor === "date" && r.at) return toInstant(r.at.slice(0, 10), r.at.slice(11), tz);
  const base =
    r.anchor === "debut"
      ? (c.start_at ?? (c.due_date ? toInstant(c.due_date, MORNING, tz) : null))
      : (c.deadline_at ?? (c.deadline_date ? toInstant(c.deadline_date, MORNING, tz) : null));
  return base ? new Date(Date.parse(base) - r.offsetMinutes * 60e3).toISOString() : null;
}

/** « Maintenant » devient une date précise (heure murale de l'instance, à la minute) ; le reste est revérifié. */
function normalize(list: ReminderData[], tz: string): ReminderData[] {
  const nowLocal = toLocal(new Date().toISOString(), tz);
  return list.map((r) => {
    const x = r.anchor === "maintenant" ? { ...r, anchor: "date" as const, at: `${nowLocal.date}T${nowLocal.time}`, offsetMinutes: 0 } : r;
    if (x.anchor === "date") x.offsetMinutes = 0;
    else x.at = null;
    if (x.repeat && x.until && x.at && x.until < x.at.slice(0, 10)) throw new HttpError(400, "La fin de la répétition doit suivre le premier rappel");
    return x;
  });
}

function checkReminders(c: ReturnType<typeof columns>, list: ReminderData[]) {
  for (const r of list) {
    if (r.anchor === "debut" && !c.due_date) throw new HttpError(400, "Rappel avant le début : donnez d'abord une date à la tâche");
    if (r.anchor === "echeance" && !c.deadline_date) throw new HttpError(400, "Rappel avant l'échéance : indiquez d'abord une échéance");
  }
}

// Page d'archives : curseur « instant d'archivage~id » de la dernière tâche reçue (pagination par clé, indexée).
const ArchiveQuery = z.object({
  team: z.coerce.number().int().positive().optional(),
  avant: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z~[1-9]\d{0,14}$/, "curseur invalide").optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

/** Corps attendu vide (aucune donnée du client n'est lue). */
const NoBody = z.object({}).strict();

const CHECK_DENIED = "Droit insuffisant : cocher la liste demande le droit « Modifier » ou d'être attribué à la tâche";

const Range = z.object({ from: CivilDate.optional(), to: CivilDate.optional(), team: z.coerce.number().int().positive().optional(), owner: z.coerce.number().int().positive().optional(),
  ouvertes: z.enum(["1"]).optional().transform((v) => v === "1"), page: z.coerce.number().int().min(0).max(199).optional(),
  // Liste des tâches (task-filters.ts) : vue compactée, tri (liste fermée), filtre enregistré, chaque occurrence, série dépliée.
  vue: z.enum(["liste"]).optional(), tri: z.enum(TASK_SORT_IDS).optional(), sens: z.enum(["asc", "desc"]).optional(),
  filtre: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), occurrences: z.enum(["1"]).optional().transform((v) => v === "1"),
  serie: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  // Critères du filtre retirés pour cette fois (pastilles), liste fermée de jetons ; le filtre enregistré ne change pas.
  ignorer: IgnoreParam.optional() });

/**
 * Lectures coûteuses (listes de tâches, archives) : limite de débit propre, plus stricte que la limite générale (300 par
 * minute), comptée par compte (clé héritée de security.ts). Chaque requête reste bornée (pages, extraits).
 */
export const LIST_RATE = { max: 200, timeWindow: "1 minute" } as const;

export async function taskRoutes(app: FastifyInstance, db: Db) {
  const load = (id: number, userId: number) => db.prepare(`${SELECT} AND t.id = ?`).get(userId, id) as Row | undefined;
  /** Peut replanifier la tâche maintenant : l'auteur (membre avec « voir » pour une tâche d'équipe), ou le droit « Replanifier ». */
  const canReschedule = (r: Row, userId: number) => {
    if (userId === r.owner_id && !r.team_id) return true;
    const perms = r.team_id ? (memberOf(db, r.team_id, userId)?.perms ?? 0) : r.owner_id === userId ? ALL_PERMS : 0;
    return userId === r.owner_id ? hasPerm(perms, "voir") : hasPerm(perms, "replanifier");
  };
  const need = (r: Row, userId: number, perm: TeamPermId) => {
    if (!hasPerm(permsOf(r, userId), perm)) throw new HttpError(403, "Droit insuffisant sur ce calendrier");
  };
  const requireTeamPerm = (teamId: number, userId: number, perm: TeamPermId) => {
    const m = memberOf(db, teamId, userId);
    if (!m) throw new HttpError(404, "Équipe introuvable");
    if (!hasPerm(m.perms, perm)) throw new HttpError(403, "Droit insuffisant sur ce calendrier");
  };
  /**
   * Étiquettes du calendrier de la tâche : celles de l'équipe pour une tâche d'équipe, celles du propriétaire pour une tâche
   * personnelle. Une étiquette d'un autre calendrier (ou inexistante) est refusée, avec un message qui dit pourquoi.
   */
  const checkLabels = (teamId: number | null, ownerId: number, ids: number[], uid: number) => {
    if (!ids.length) return;
    // Auteur d'une tâche d'équipe sorti de l'équipe (ou sans « voir ») : il n'utilise pas les étiquettes de l'équipe.
    const m = teamId ? memberOf(db, teamId, uid) : null;
    if (teamId && (!m || !hasPerm(m.perms, "voir"))) throw new HttpError(403, "Étiquettes de l'équipe réservées à ses membres");
    const marks = ids.map(() => "?").join(",");
    const n = (teamId
      ? db.prepare(`SELECT count(*) n FROM labels WHERE team_id=? AND id IN (${marks})`).get(teamId, ...ids)
      : db.prepare(`SELECT count(*) n FROM labels WHERE owner_id=? AND team_id IS NULL AND id IN (${marks})`).get(ownerId, ...ids)) as { n: number };
    if (n.n !== new Set(ids).size) throw new HttpError(400, teamId ? "Étiquette inconnue : une tâche d'équipe ne porte que les étiquettes de son équipe" : "Étiquette inconnue : une tâche personnelle ne porte que les étiquettes de son propriétaire");
  };

  /**
   * Plafonds de volume (S-06) : tâches dont la personne est l'auteur, tâches d'une équipe (archives comprises : elles
   * occupent le disque aussi). `ownerId` null : seule l'équipe est vérifiée (tâche déplacée vers une équipe).
   */
  // Plafonds S-06 sur les tâches actives seulement : les archives ne bloquent jamais une équipe ancienne.
  const guardVolume = (ownerId: number | null, teamId: number | null) => {
    if (teamId && (db.prepare("SELECT count(*) n FROM tasks WHERE team_id=? AND archived_at IS NULL").get(teamId) as { n: number }).n >= MAX_TASKS_TEAM) {
      throw new HttpError(409, `Cette équipe a atteint ${MAX_TASKS_TEAM} tâches actives (hors archives) : terminez-en ou supprimez-en avant d'en ajouter`);
    }
    if (ownerId && (db.prepare("SELECT count(*) n FROM tasks WHERE owner_id=? AND archived_at IS NULL").get(ownerId) as { n: number }).n >= MAX_TASKS_OWNER) {
      throw new HttpError(409, `Vous avez atteint ${MAX_TASKS_OWNER} tâches actives (hors archives) : terminez-en ou supprimez-en avant d'en ajouter`);
    }
  };

  /** Attribuable : tâche d'équipe, au plus MAX_ASSIGNEES personnes, toutes actives et membres de l'équipe avec « voir » (une requête). */
  const assignable = (teamId: number | null, ids: number[]) => {
    if (!ids.length) return;
    if (!teamId) throw new HttpError(400, "Seule une tâche d'équipe s'attribue à quelqu'un");
    if (ids.length > MAX_ASSIGNEES) throw new HttpError(400, `${MAX_ASSIGNEES} personnes au plus`);
    const n = (db.prepare(`SELECT count(*) n FROM team_members m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = ? AND (m.perms & 1) = 1 AND u.disabled_at IS NULL AND m.user_id IN (SELECT value FROM json_each(?))`).get(teamId, JSON.stringify(ids)) as { n: number }).n;
    if (n !== new Set(ids).size) throw new HttpError(400, ids.length > 1 ? "Une des personnes choisies n'est pas membre active de l'équipe" : "Cette personne n'est pas membre active de l'équipe");
  };
  const entriesOf = (ids: number[]) =>
    ids.length ? (db.prepare(`${ENTRIES} WHERE x.task_id IN (SELECT value FROM json_each(?)) ORDER BY x.assigned_at, x.user_id`).all(JSON.stringify(ids)) as Entry[]) : [];
  const whenOf = (taskId: number, tz: string) => {
    const t = db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(taskId) as { due_date: string | null; start_at: string | null; end_at: string | null };
    return whenText(t.due_date, t.start_at ? toLocal(t.start_at, tz).time : null, t.end_at ? toLocal(t.end_at, tz).time : null, slotsByTask(db, [taskId], tz).get(taskId));
  };
  /**
   * Remplace la liste des personnes attribuées : celles qui restent gardent leur état et leur réponse ; les nouvelles
   * sont attribuées par `by` (à soi = acceptée d'office ; à un autre = proposée, il répond et il est prévenu) ; les
   * personnes retirées perdent leur attribution et leurs notifications non lues sur la tâche. Renvoie les nouvelles.
   */
  const setAssignees = (taskId: number, ids: number[], by: number, before: number[]): number[] => {
    const removed = before.filter((u) => !ids.includes(u));
    const added = ids.filter((u) => !before.includes(u));
    if (removed.length) {
      const list = JSON.stringify(removed);
      db.prepare("DELETE FROM task_assignees WHERE task_id=? AND user_id IN (SELECT value FROM json_each(?))").run(taskId, list);
      db.prepare("DELETE FROM notifications WHERE task_id=? AND read_at IS NULL AND user_id IN (SELECT value FROM json_each(?))").run(taskId, list);
      // Temps réel : la tâche quitte leur charge (« à décider », tableau de bord) et leur cloche perd la notification.
      publish(db, removed, { type: "tasks" });
      publish(db, removed, { type: "notifications" });
    }
    if (!added.length) return added;
    // Les nouvelles personnes (y compris soi-même, que notify() ne prévient pas) relisent leurs tâches.
    publish(db, added, { type: "tasks" });
    const ts = now();
    const ins = db.prepare("INSERT INTO task_assignees(task_id,user_id,assigned_by,state,state_at,assigned_at) VALUES(?,?,?,?,?,?)");
    for (const u of added) ins.run(taskId, u, by, u === by ? "acceptee" : "proposee", ts, ts);
    const detail = whenOf(taskId, timezone(db));
    for (const u of added) notify(db, u, "attribution", { actor: by, taskId, detail });
    return added;
  };
  /** La date de la tâche a changé : chaque personne attribuée (hors `keep`) doit la revoir, et en est prévenue. */
  const repropose = (taskId: number, keep: number[], by: number, detail: string) => {
    const list = JSON.stringify(keep);
    const users = db.prepare("SELECT user_id FROM task_assignees WHERE task_id=? AND user_id NOT IN (SELECT value FROM json_each(?))").all(taskId, list) as { user_id: number }[];
    if (!users.length) return;
    db.prepare("UPDATE task_assignees SET state='proposee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL WHERE task_id=? AND user_id NOT IN (SELECT value FROM json_each(?))").run(taskId, list);
    for (const u of users) notify(db, u.user_id, "replanifiee", { actor: by, taskId, detail });
  };

  /** Listes de contrôle de toutes ces tâches en une requête (index task_checklist_items_task), dans l'ordre. */
  const checklistsOf = (ids: number[]) =>
    ids.length ? (db.prepare("SELECT id, task_id, text, done FROM task_checklist_items WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY task_id, position").all(JSON.stringify(ids)) as CheckRow[]) : [];
  /**
   * Remplace la liste (même transaction que la tâche, vérifiée avant par planChecklist) : l'ordre du tableau fait foi ;
   * un élément conservé garde son identifiant ; une coche qui change est horodatée par le serveur, avec son auteur.
   * Élément existant envoyé sans done : sa coche en base est laissée telle quelle (NULL → coalesce), même si elle a
   * changé depuis que le client a chargé la liste.
   */
  const writeChecklist = (taskId: number, wanted: CheckInput[], uid: number, ts: string) => {
    const kept = wanted.flatMap((w) => (w.id === undefined ? [] : [w.id]));
    db.prepare("DELETE FROM task_checklist_items WHERE task_id=? AND id NOT IN (SELECT value FROM json_each(?))").run(taskId, JSON.stringify(kept));
    const upd = db.prepare(`UPDATE task_checklist_items SET position=?1, text=?2, done=coalesce(?3, done),
      done_at = CASE WHEN ?3 IS NULL OR done = ?3 THEN done_at WHEN ?3 = 1 THEN ?4 ELSE NULL END,
      done_by = CASE WHEN ?3 IS NULL OR done = ?3 THEN done_by WHEN ?3 = 1 THEN ?5 ELSE NULL END WHERE id=?6 AND task_id=?7`);
    const ins = db.prepare("INSERT INTO task_checklist_items(task_id,position,text,done,done_at,done_by) VALUES(?,?,?,?,?,?)");
    wanted.forEach((w, i) => {
      if (w.id !== undefined) upd.run(i, w.text, w.done === undefined ? null : w.done ? 1 : 0, ts, uid, w.id, taskId);
      else ins.run(taskId, i, w.text, w.done ? 1 : 0, w.done ? ts : null, w.done ? uid : null);
    });
  };
  /** Remplace les étiquettes de la tâche (toutes du même calendrier, vérifiées avant). */
  const setLabels = (taskId: number, ids: number[]) => {
    db.prepare("DELETE FROM task_labels WHERE task_id=?").run(taskId);
    for (const id of new Set(ids)) db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)").run(taskId, id);
  };
  /** Tâche passée dans un autre calendrier : les étiquettes de l'ancien calendrier tombent. */
  const dropForeignLabels = (taskId: number, teamId: number | null, ownerId: number) => {
    if (teamId) db.prepare("DELETE FROM task_labels WHERE task_id=? AND label_id NOT IN (SELECT id FROM labels WHERE team_id=?)").run(taskId, teamId);
    else db.prepare("DELETE FROM task_labels WHERE task_id=? AND label_id NOT IN (SELECT id FROM labels WHERE owner_id=? AND team_id IS NULL)").run(taskId, ownerId);
  };
  const setReminders = (taskId: number, userId: number, list: ReminderData[], c: ReturnType<typeof columns>, tz: string) => {
    // Un rappel inchangé garde son état « vu » : réenregistrer la tâche ne refait pas sonner les rappels déjà traités.
    const old = db.prepare("SELECT anchor, offset_minutes, at_local, repeat_every, repeat_until, urgency, fire_at, dismissed_at FROM reminders WHERE task_id=? AND user_id=?").all(taskId, userId) as {
      anchor: string; offset_minutes: number; at_local: string | null; repeat_every: string | null; repeat_until: string | null; urgency: string; fire_at: string | null; dismissed_at: string | null;
    }[];
    db.prepare("DELETE FROM reminders WHERE task_id=? AND user_id=?").run(taskId, userId);
    for (const r of list) {
      const when = r.anchor === "maintenant" ? new Date().toISOString() : fireAt(c, r, tz);
      const i = old.findIndex((o) => o.anchor === r.anchor && o.offset_minutes === r.offsetMinutes && o.at_local === r.at && o.repeat_every === r.repeat && o.repeat_until === r.until && o.urgency === r.urgency && o.fire_at === when);
      const kept = i >= 0 ? old.splice(i, 1)[0]!.dismissed_at : null;
      db.prepare("INSERT INTO reminders(task_id,user_id,anchor,offset_minutes,at_local,repeat_every,repeat_until,urgency,fire_at,dismissed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
        taskId, userId, r.anchor === "maintenant" ? "date" : r.anchor, r.offsetMinutes, r.at, r.repeat, r.until, r.urgency, when, kept, now(),
      );
    }
  };
  /** Après un changement de dates, tous les rappels de la tâche (de chacun) sont recalculés. */
  const recompute = (taskId: number, c: ReturnType<typeof columns>, tz: string) => {
    // Les rappels à date précise ne dépendent pas des dates de la tâche : inchangés.
    const rows = db.prepare("SELECT id, anchor, offset_minutes FROM reminders WHERE task_id=? AND anchor <> 'date'").all(taskId) as { id: number; anchor: "debut" | "echeance"; offset_minutes: number }[];
    for (const r of rows) {
      db.prepare("UPDATE reminders SET fire_at=?, dismissed_at=NULL WHERE id=?").run(fireAt(c, { anchor: r.anchor, offsetMinutes: r.offset_minutes, at: null }, tz), r.id);
    }
    // Replanifiée : la question « tâche passée » pourra être reposée.
    db.prepare("DELETE FROM task_reviews WHERE task_id=?").run(taskId);
  };

  /** `full` : description complète (détail d'une tâche) ; sinon un extrait de DESCRIPTION_EXCERPT caractères (listes). */
  function present(rows: Row[], uid: number, tz: string, full = false): Task[] {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const marks = ids.map(() => "?").join(",");
    const labels = db
      .prepare(`SELECT tl.task_id, ${LABEL_COLS} FROM task_labels tl JOIN labels l ON l.id=tl.label_id WHERE tl.task_id IN (${marks}) ORDER BY l.name`)
      .all(...ids) as (Parameters<typeof toLabel>[0] & { task_id: number })[];
    const rems = db
      .prepare(`SELECT id, task_id, anchor, offset_minutes, at_local, repeat_every, repeat_until, urgency, fire_at, dismissed_at FROM reminders WHERE user_id=? AND task_id IN (${marks}) ORDER BY anchor = 'date', at_local, offset_minutes DESC`)
      .all(uid, ...ids) as {
        id: number; task_id: number; anchor: Reminder["anchor"]; offset_minutes: number; at_local: string | null; repeat_every: Reminder["repeat"]; repeat_until: string | null;
        urgency: Reminder["urgency"]; fire_at: string | null; dismissed_at: string | null;
      }[];
    // Attributions de toutes les tâches en une requête, regroupées par tâche.
    const byTask = new Map<number, Entry[]>();
    for (const e of entriesOf(ids)) byTask.set(e.task_id, [...(byTask.get(e.task_id) ?? []), e]);
    // Pastilles : auteur, personnes attribuées et qui les a attribuées, hors moi (une seule requête pour toutes les tâches).
    const involved = (r: Row) =>
      [...new Set([r.owner_id, ...(byTask.get(r.id) ?? []).flatMap((e) => [e.user_id, e.assigned_by ?? r.owner_id])])].filter((x) => x !== uid);
    const people = peopleByIds(db, rows.flatMap(involved));
    // Listes de contrôle de toutes les tâches en une requête, regroupées par tâche.
    const checks = new Map<number, ChecklistItem[]>();
    const series = seriesSummaries(db, rows);
    // Créneaux détaillés (tâches à 2 créneaux ou plus) de toutes les tâches en une requête.
    const slots = slotsByTask(db, ids, tz);
    for (const c of checklistsOf(ids)) checks.set(c.task_id, [...(checks.get(c.task_id) ?? []), { id: c.id, text: c.text, done: !!c.done }]);
    return rows.map((r) => {
      const assignees = (byTask.get(r.id) ?? []).map((e) => assignmentOf(e, r, uid));
      const start = r.start_at ? toLocal(r.start_at, tz) : null;
      const endTime = r.end_at ? toLocal(r.end_at, tz).time : null;
      const dl = r.deadline_at ? toLocal(r.deadline_at, tz) : null;
      return {
        id: r.id, title: r.title, ...descriptionOf(r.description, full), status: r.status, important: !!r.important,
        date: start?.date ?? r.due_date, startTime: start?.time ?? null, endTime,
        slots: slots.get(r.id) ?? (start ? [{ startTime: start.time, endTime }] : []),
        deadlineDate: dl?.date ?? r.deadline_date, deadlineTime: dl?.time ?? null, estimateMinutes: r.estimate_minutes,
        teamId: r.team_id, ownerId: r.owner_id, ownerName: displayName(r),
        // Étiquettes d'une tâche d'équipe : montrées aux seuls membres actuels ayant « voir » (pas à un ancien membre auteur).
        labels: r.team_id && !((r.perms ?? 0) & 1) ? [] : labels.filter((l) => l.task_id === r.id).map(toLabel),
        reminders: rems.filter((x) => x.task_id === r.id).map((x) => ({
          id: x.id, anchor: x.anchor, offsetMinutes: x.offset_minutes, at: x.at_local, repeat: x.repeat_every, until: x.repeat_until,
          urgency: x.urgency, fireAt: x.fire_at, dismissed: !!x.dismissed_at,
        })),
        ...flagsOf(r, uid, assignees.some((a) => a.assigneeId === uid)), // droits (task-rights.ts) ; tâche archivée : lecture seule
        cancelled: !!r.cancelled_at, doneAt: r.done_at, archivedAt: r.archived_at, checklist: checks.get(r.id) ?? [],
        createdAt: r.created_at, updatedAt: r.updated_at,
        assignees,
        // Compatibilité (onglets d'avant v0.16.0, qui supposent un état toujours connu) : mon attribution, sinon la
        // première dont l'état m'est montré ; null si je n'en vois aucun (l'ancien onglet n'affiche alors pas d'attribution).
        assignment: assignees.find((a) => a.assigneeId === uid) ?? assignees.find((a) => a.state !== null) ?? null,
        people: involved(r).flatMap((id) => people.get(id) ?? []),
        mine: assignees.length ? assignees.some((a) => a.assigneeId === uid) : r.owner_id === uid,
        seriesId: r.series_id ?? null, recurrenceSummary: (r.series_id && series.get(r.series_id)) || null,
      };
    });
  }

  const presentOne = (id: number, uid: number) => present([load(id, uid)!], uid, timezone(db), true)[0]!;

  /**
   * Liste : sur une période (from et to, MAX_PERIOD_DAYS jours au plus), ou par pages de TASK_PAGE (?page=0, 1…) ; l'en-tête
   * x-vaeom-suite: 1 dit qu'une page suivante existe. Descriptions réduites à un extrait (descriptionComplete).
   */
  app.get("/api/tasks", { config: { rateLimit: LIST_RATE } }, async (req, reply) => {
    const uid = req.user!.id;
    const q = parse(Range, req.query);
    if (q.from && q.to && (Date.parse(q.to) - Date.parse(q.from)) / 864e5 > MAX_PERIOD_DAYS) throw new HttpError(400, `Période de ${MAX_PERIOD_DAYS} jours au plus`);
    if ((q.vue || q.tri || q.sens || q.filtre || q.serie || q.occurrences || q.ignorer) && (q.from || q.to || q.ouvertes)) throw new HttpError(400, "Tri et filtres de la liste : sans période ni « ouvertes »");
    const tz = timezone(db);
    const list = listOptions(db, uid, q, tz);
    const { sql, args } = taskListSql(q, uid, list);
    let rows = db.prepare(sql).all(...args) as Row[];
    const size = list?.series ? SERIES_PAGE : TASK_PAGE;
    if (!(q.from && q.to) && !q.ouvertes && rows.length > size) {
      rows = rows.slice(0, size);
      reply.header("x-vaeom-suite", "1");
    }
    const out = present(rows, uid, tz);
    // Ligne de série compactée : occurrences retenues et à venir (le client déplie avec ?serie=).
    if (list?.compact) rows.forEach((r, i) => { out[i]!.seriesGroup = r.series_id ? { total: r.series_total ?? 1, upcoming: r.series_upcoming ?? 0 } : null; });
    return out;
  });

  // Détail d'une tâche visible (description complète) ; 404 sinon, sans dire si elle existe.
  app.get("/api/tasks/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    if (!load(id, uid)) throw new HttpError(404, "Introuvable");
    return presentOne(id, uid);
  });

  app.post("/api/tasks", async (req, reply) => {
    const b = parse(TaskInput, req.body);
    const uid = req.user!.id;
    if (b.teamId) requireTeamPerm(b.teamId, uid, "ajouter");
    const assignees = wantedAssignees(b) ?? [];
    assignable(b.teamId, assignees);
    checkLabels(b.teamId, uid, b.labelIds, uid);
    // Tâche récurrente : calée sur la première date de la règle (ADR-009).
    if (b.recurrence) {
      guardNewSeries(db, uid, b.teamId); // débit propre et plafond des séries actives
      prepareSeries(db, b, uid);
    }
    const tz = timezone(db);
    const c = inputColumns(b, tz);
    const reminders = normalize(b.reminders, tz);
    checkReminders(c, reminders);
    planChecklist([], b.checklist); // nouvelle tâche : aucun identifiant d'élément n'est valable
    guardVolume(uid, b.teamId);
    const ts = now();
    const id = tx(db, () => {
      const id = Number(
        db.prepare(
          `INSERT INTO tasks(owner_id,team_id,title,description,status,important,due_date,start_at,end_at,deadline_date,deadline_at,estimate_minutes,done_at,started_at,cancelled_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(uid, b.teamId, b.title, b.description, b.status, b.important ? 1 : 0, c.due_date, c.start_at, c.end_at, c.deadline_date, c.deadline_at, b.estimateMinutes, b.status === "fait" ? ts : null, b.status === "en_cours" ? ts : null, b.cancelled ? ts : null, ts, ts).lastInsertRowid,
      );
      writeSlots(db, id, c.slots);
      setLabels(id, b.labelIds);
      setReminders(id, uid, reminders, c, tz);
      setAssignees(id, assignees, uid, []);
      writeChecklist(id, b.checklist, uid, ts);
      archiveTransition(db, { taskId: id, ownerId: uid, by: uid }, false, b.status === "fait" || b.cancelled, ts);
      if (b.recurrence) startSeries(db, req, id, b, ts);
      return id;
    });
    if (b.checklist.length) audit(db, req, "tache.liste_modifiee", `tâche #${id} : ${b.checklist.length} élément(s)`);
    return reply.code(201).send(presentOne(id, uid));
  });

  app.patch("/api/tasks/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const p = parse(TaskPatch, req.body);
    if (!Object.keys(p).length) throw new HttpError(400, "Aucune modification demandée");
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    notArchived(r);
    const tz = timezone(db);
    const cur = present([r], uid, tz, true)[0]!;
    const before = cur.assignees.map((a) => a.assigneeId);
    const isAssignee = before.includes(uid);
    // Ancienne forme (onglet ouvert avant la mise à jour) : une seule personne. Sur une tâche qui en a plusieurs, elle
    // écraserait la liste sans que l'onglet l'ait vue : refusée, l'onglet doit être rechargé.
    if (p.assigneeId !== undefined && before.length > 1) throw new HttpError(409, "Cette tâche est attribuée à plusieurs personnes : rechargez la page");
    // Une personne attribuée fait avancer la tâche (statut, coches de la liste) sans le droit « modifier ».
    const assigneeStatus = !!r.team_id && isAssignee && Object.keys(p).length > 0 && Object.keys(p).every((k) => k === "status" || k === "checklist");
    // Liste de contrôle : textes, ajouts, suppressions ou ordre = « modifier » ; coches seules = qui peut cocher.
    const checklist = p.checklist ? planChecklist(checklistsOf([id]), p.checklist) : null;
    if (checklist?.content) need(r, uid, "modifier");
    else if (checklist?.done && !canCheckOf(r, uid, isAssignee)) throw new HttpError(403, CHECK_DENIED);
    if (!assigneeStatus && ["title", "description", "status", "important", "labelIds"].some((k) => k in p)) need(r, uid, "modifier");
    // Annuler ou rétablir (une valeur qui change ; renvoyer la même est permis) : droit propre (task-rights.ts).
    if (p.cancelled !== undefined && p.cancelled !== !!r.cancelled_at && !canCancelOf(r, uid)) throw new HttpError(403, r.team_id ? STRONG_DENIED : "Droit insuffisant sur ce calendrier");
    const nextTeam = p.teamId !== undefined ? p.teamId : r.team_id;
    const wanted = wantedAssignees(p);
    const assigneesChanged = wanted !== undefined && (wanted.length !== before.length || wanted.some((u) => !before.includes(u)));
    if (assigneesChanged) {
      need(r, uid, "modifier");
      assignable(nextTeam, wanted);
    }
    // Créneaux (ADR-011) : même droit que les dates.
    const timingKeys = ["date", "startTime", "endTime", "deadlineDate", "deadlineTime", "estimateMinutes", "slots"];
    const timingChanged = timingKeys.some((k) => k in p);
    if (timingChanged) need(r, uid, "replanifier");
    if ("teamId" in p && p.teamId !== r.team_id) {
      if (r.owner_id !== uid) throw new HttpError(403, "Seul l'auteur déplace une tâche vers un autre calendrier");
      // Sortir une tâche de son équipe la retire du calendrier de l'équipe : même droit que la supprimer (sinon, sortie
      // puis suppression dans le calendrier personnel contourneraient « Supprimer »).
      if (r.team_id !== null && !canDeleteOf(r, uid)) throw new HttpError(403, "Droit insuffisant : sortir votre tâche de l'équipe demande le droit « Ajouter » dans cette équipe");
      if (p.teamId) {
        requireTeamPerm(p.teamId, uid, "ajouter");
        guardVolume(null, p.teamId);
      }
    }
    const pick = <K extends Exclude<keyof Timing, "slots">>(k: K): Timing[K] => (p[k] !== undefined ? (p[k] as Timing[K]) : cur[k]);
    const curSlots = cur.slots ?? [];
    const nextSlots = slotsOfPatch(p, cur.startTime, curSlots, pick("date"));
    // Changer de jour ou de début sans donner la fin : la fin est recalculée (durée conservée).
    const keepDuration = !nextSlots && ("date" in p || "startTime" in p) && !("endTime" in p) && cur.startTime && cur.endTime;
    const next: Timing = {
      date: pick("date"), startTime: pick("startTime"), endTime: keepDuration ? null : pick("endTime"),
      deadlineDate: pick("deadlineDate"), deadlineTime: pick("deadlineTime"), estimateMinutes: pick("estimateMinutes"),
    };
    if (nextSlots) {
      // Les créneaux font foi : startTime / endTime en sont tirés (vérifiés avant contre ceux du corps, slotsOfPatch).
      next.slots = nextSlots;
      next.startTime = nextSlots[0]?.startTime ?? null;
      next.endTime = nextSlots.length > 1 ? nextSlots.at(-1)!.endTime : (nextSlots[0]?.endTime ?? null);
    }
    if (keepDuration && next.startTime) {
      const dur = (Date.parse(`1970-01-01T${cur.endTime}:00Z`) - Date.parse(`1970-01-01T${cur.startTime}:00Z`)) / 60e3;
      next.endTime = addMin(next.startTime, dur);
    }
    const problem = timingProblem(next);
    if (problem) throw new HttpError(400, problem);
    // Replanification réelle (une valeur change), pas seulement un formulaire renvoyé tel quel.
    const slotsMoved = nextSlots !== null && JSON.stringify(nextSlots.length > 1 ? nextSlots : []) !== JSON.stringify(curSlots.length > 1 ? curSlots : []);
    const moved = (["date", "startTime", "endTime"] as const).some((k) => next[k] !== cur[k]) || slotsMoved;
    // Étiquettes : celles du calendrier (après un éventuel changement). Calendrier personnel d'un autre : celles de son
    // propriétaire, qu'on ne change pas (renvoyer les mêmes est accepté).
    let labelIds = p.labelIds;
    if (labelIds && !nextTeam && r.owner_id !== uid) {
      const same = new Set(labelIds).size === cur.labels.length && cur.labels.every((l) => labelIds!.includes(l.id));
      if (!same) throw new HttpError(403, "Les étiquettes d'un calendrier personnel sont celles de son propriétaire");
      labelIds = undefined;
    }
    if (labelIds) checkLabels(nextTeam, r.owner_id, labelIds, uid);
    const c = inputColumns(next, tz);
    const reminders = p.reminders ? normalize(p.reminders, tz) : null;
    if (reminders) checkReminders(c, reminders);
    const status = p.status ?? r.status;
    const ts = now();
    // Valeurs à enregistrer (horodatages décidés par le serveur, jamais fournis par le client).
    const { slots: slotCols, ...cols } = c;
    const row = {
      title: p.title ?? r.title, description: p.description ?? r.description, status, important: (p.important ?? !!r.important) ? 1 : 0,
      team_id: nextTeam, ...cols, estimate_minutes: next.estimateMinutes,
      done_at: status === "fait" ? (r.done_at ?? ts) : null,
      // Prise en charge : posée au passage de « à faire » à « en cours », effacée au retour à « à faire », gardée une fois
      // faite (rouvrir une tâche faite, ou annuler par erreur son passage à « fait », la remet à sa place dans « En cours »).
      started_at: status === "en_cours" ? (r.status === "a_faire" ? ts : (r.started_at ?? ts)) : status === "a_faire" ? null : r.started_at,
      cancelled_at: p.cancelled === undefined ? r.cancelled_at : p.cancelled ? (r.cancelled_at ?? ts) : null,
    };
    // N'écrire que ce qui change réellement (S-28) : un PATCH vide de sens (valeurs identiques, rappels seuls) ne date pas
    // la tâche (updated_at), ne signale rien à l'équipe et ne casse ni le retour arrière d'un autre ni le suivi des séries.
    // Créneaux détaillés : comparés aux instants stockés (un créneau du milieu peut changer sans toucher à l'enveloppe).
    const slotsChanged = !sameSlotCols(slotCols, slotRowsOf(db, id));
    const rowChanged = (Object.keys(row) as (keyof typeof row)[]).some((k) => row[k] !== r[k]) || slotsChanged;
    const datesChanged = (["due_date", "start_at", "end_at", "deadline_date", "deadline_at"] as const).some((k) => row[k] !== r[k]);
    const currentLabels = (db.prepare("SELECT label_id FROM task_labels WHERE task_id=?").all(id) as { label_id: number }[]).map((x) => x.label_id);
    const labelsChanged = !!labelIds && (new Set(labelIds).size !== currentLabels.length || labelIds.some((l) => !currentLabels.includes(l)));
    const checklistChanged = !!p.checklist && !!(checklist?.content || checklist?.done);
    const acceptsByDone = status === "fait" && isAssignee && cur.assignees.some((a) => a.assigneeId === uid && a.state !== "acceptee");
    const taskChanged = rowChanged || labelsChanged || assigneesChanged || checklistChanged || acceptsByDone;
    if (!taskChanged && !reminders) return cur;
    // Archivage immédiat (règle « immédiatement » de l'auteur) au passage à « fait » ou « annulée » : il n'est attribué à
    // la personne qui agit (archived_by, droit de restaurer) que si elle est l'auteur ou a le droit « Archiver » (S-61).
    const mayArchive = r.owner_id === uid || canArchiveOf(r, uid);
    // Déplacement seul (jour, heures) : le serveur garde de quoi l'annuler exactement (move-undo.ts).
    const pureMove = moved && Object.keys(p).every((k) => k === "date" || k === "startTime" || k === "endTime" || k === "slots");
    // Lu juste avant la transaction : rien ne s'intercale (traitement synchrone, une seule connexion).
    const undoCopy = pureMove && taskChanged ? captureBefore(db, id) : null;
    tx(db, () => {
      if (!taskChanged) {
        // Rappels seuls (les miens) : la tâche ne change pas ; seuls mes onglets relisent.
        setReminders(id, uid, reminders!, c, tz);
        publish(db, [uid], { type: "tasks" });
        return;
      }
      db.prepare(
        `UPDATE tasks SET title=?, description=?, status=?, important=?, team_id=?, due_date=?, start_at=?, end_at=?, deadline_date=?, deadline_at=?,
         estimate_minutes=?, done_at=?, started_at=?, cancelled_at=?, updated_at=? WHERE id=?`,
      ).run(
        row.title, row.description, row.status, row.important, row.team_id, row.due_date, row.start_at, row.end_at, row.deadline_date, row.deadline_at,
        row.estimate_minutes, row.done_at, row.started_at, row.cancelled_at, ts, id,
      );
      if (slotsChanged) writeSlots(db, id, slotCols);
      // Terminée (faite ou annulée) : le délai d'archivage commence ; rouverte : elle sort des archives.
      archiveTransition(db, { taskId: id, ownerId: r.owner_id, by: uid, mayArchive }, r.status === "fait" || !!r.cancelled_at, status === "fait" || !!row.cancelled_at, ts);
      if (labelsChanged) setLabels(id, labelIds!);
      if (nextTeam !== r.team_id) {
        dropForeignLabels(id, nextTeam, r.owner_id);
        // Occurrence changée de calendrier : elle sort de sa série (sa date n'est pas recréée) ; la série ne la touche plus.
        if (r.series_id) {
          rememberSkip(db, id);
          db.prepare("UPDATE tasks SET series_id=NULL, series_date=NULL WHERE id=?").run(id);
        }
      }
      const added = assigneesChanged && wanted ? setAssignees(id, wanted, uid, before) : [];
      // Changement de calendrier : une attribution ne suit que si la personne est membre active du nouveau calendrier avec « voir ».
      sweepAssignments(db, { taskId: id });
      // Replanifiée : la nouvelle date est proposée à chaque personne attribuée, sauf à qui replanifie et aux nouvelles (déjà prévenues).
      if (moved) repropose(id, [uid, ...added], uid, whenText(next.date, next.startTime, next.endTime, next.slots) || "sans date");
      if (status === "fait" && isAssignee) {
        db.prepare("UPDATE task_assignees SET state='acceptee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL WHERE task_id=? AND user_id=? AND state <> 'acceptee'").run(id, uid);
      }
      if (datesChanged) recompute(id, c, tz);
      if (reminders) setReminders(id, uid, reminders, c, tz);
      if (checklistChanged) writeChecklist(id, p.checklist!, uid, ts);
      if ("status" in p || moved) markRead(db, uid, { taskId: id });
      // Changement de calendrier : les rappels des personnes qui ne voient plus la tâche disparaissent (S-12).
      if (nextTeam !== r.team_id) purgeReminders(db, { taskIds: [id] });
    });
    if (undoCopy) rememberMove(db, id, uid, undoCopy);
    if (checklistChanged) audit(db, req, "tache.liste_modifiee", `tâche #${id} : ${p.checklist!.length} élément(s)`);
    if (nextTeam !== r.team_id) audit(db, req, "tache.calendrier_change", `tâche #${id} : ${r.team_id ? `équipe #${r.team_id}` : "personnel"} → ${nextTeam ? `équipe #${nextTeam}` : "personnel"}`);
    return presentOne(id, uid);
  });

  // « Annuler l'action » d'un déplacement : remet le créneau et chaque attribution exactement comme avant (état, réponse),
  // sans rien redemander ni notifier. Seule la personne qui a déplacé, avec « replanifier », et tant que rien n'a changé
  // depuis ; le serveur ne lit que sa propre copie (move-undo.ts), jamais une liste envoyée par le client.
  app.post("/api/tasks/:id/annuler-deplacement", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    parse(NoBody, req.body ?? {});
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    notArchived(r);
    need(r, uid, "replanifier");
    const snap = takeMove(db, id, uid);
    if (!snap) throw new HttpError(409, "Retour arrière impossible : délai dépassé ou déplacement fait par une autre personne");
    if (snap.stamp !== r.updated_at) throw new HttpError(409, "Retour arrière impossible : la tâche a changé depuis le déplacement");
    const told = tx(db, () => applyUndo(db, id, snap, now()));
    // Après validation de la transaction : cloche des personnes concernées (les listes : signals.ts, après la réponse).
    if (told.length) publish(db, told, { type: "notifications" });
    audit(db, req, "tache.deplacement_annule", `tâche #${id}`);
    return presentOne(id, uid);
  });

  // Répondre à une attribution : accepter (la tâche, ou la date proposée par l'autre partie), mettre en attente,
  // proposer une autre date, refuser (la tâche revient sans attribution). Le serveur vérifie qui peut quoi.
  app.post("/api/tasks/:id/attribution", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const b = parse(AssignInput, req.body);
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    notArchived(r);
    const entries = r.team_id ? entriesOf([id]) : [];
    if (!entries.length) throw new HttpError(400, "Cette tâche n'est attribuée à personne");
    // L'attribution visée : celle indiquée, sinon la mienne, sinon l'unique attribution de la tâche.
    const target = b.assigneeId ?? (entries.some((e) => e.user_id === uid) ? uid : entries.length === 1 ? entries[0]!.user_id : null);
    if (target === null) throw new HttpError(400, "Précisez la personne attribuée concernée");
    const e = entries.find((x) => x.user_id === target);
    if (!e) throw new HttpError(404, "Attribution introuvable");
    const a = assignmentOf(e, r, uid);
    if (!a.actions.includes(b.action)) throw new HttpError(403, b.action === "accepter" ? "Ce n'est pas à vous de répondre" : "Action réservée aux personnes concernées");
    // Accepter une contre-proposition change la date de la tâche : il faut que l'une des deux parties puisse replanifier
    // (droit « Replanifier » dans l'équipe, ou être l'auteur), droits lus maintenant (S-30). Sinon deux personnes sans ce
    // droit déplaceraient la tâche par proposition puis acceptation.
    if (b.action === "accepter" && e.prop_date && !canReschedule(r, uid) && !(e.prop_by !== null && canReschedule(r, e.prop_by))) {
      throw new HttpError(403, "Droit insuffisant : accepter cette date demande le droit « Replanifier » (à vous ou à la personne qui l'a proposée)");
    }
    const tz = timezone(db);
    const other = uid === e.user_id ? (e.assigned_by ?? r.owner_id) : e.user_id;
    const one = "WHERE task_id=? AND user_id=?";
    tx(db, () => {
      markRead(db, uid, { taskId: id });
      if (b.action === "accepter") { if (!e.prop_date) notify(db, other, "acceptee", { actor: uid, taskId: id, detail: "" }); } // date acceptée : prévenue plus bas
      else if (b.action === "attente") notify(db, other, "attente", { actor: uid, taskId: id });
      else if (b.action === "refuser") notify(db, other, "refusee", { actor: uid, taskId: id });
      else notify(db, other, "proposition", { actor: uid, taskId: id, detail: whenText(b.date, b.startTime ?? null, b.endTime ?? null) });
      if (b.action === "accepter" && e.prop_date) {
        // Date proposée par l'autre partie : elle devient celle de la tâche (durée conservée si seule l'heure de début est donnée).
        const cur = present([r], uid, tz)[0]!;
        const dur = cur.startTime && cur.endTime ? (Date.parse(`1970-01-01T${cur.endTime}:00Z`) - Date.parse(`1970-01-01T${cur.startTime}:00Z`)) / 60e3 : null;
        const end = e.prop_end ?? (e.prop_start && dur ? addMin(e.prop_start, dur) : null);
        const next: Timing = { date: e.prop_date, startTime: e.prop_start, endTime: end, deadlineDate: cur.deadlineDate, deadlineTime: cur.deadlineTime, estimateMinutes: cur.estimateMinutes };
        // Plusieurs créneaux (ADR-011) : une proposition reste un seul horaire. Tous les créneaux sont décalés pour que le
        // premier commence à l'heure proposée (durées et écarts gardés, fin proposée ignorée) ; sans heure proposée, ils
        // gardent leurs heures sur la date proposée. Refusé si un créneau sortait de la journée.
        const curSlots = cur.slots ?? [];
        if (curSlots.length > 1) {
          const moved = e.prop_start ? slotsStartingAt(curSlots, e.prop_start) : curSlots;
          if (!moved) throw new HttpError(400, "Cette heure ferait déborder un créneau de la tâche sur un autre jour : proposez une heure plus tôt");
          next.slots = moved;
          next.startTime = moved[0]!.startTime;
          next.endTime = moved.at(-1)!.endTime;
        }
        const problem = timingProblem(next);
        if (problem) throw new HttpError(400, problem);
        const c = inputColumns(next, tz);
        db.prepare("UPDATE tasks SET due_date=?, start_at=?, end_at=?, updated_at=? WHERE id=?").run(c.due_date, c.start_at, c.end_at, now(), id);
        writeSlots(db, id, c.slots);
        recompute(id, c, tz);
        // Prévenue de l'horaire réellement retenu (créneaux décalés compris), pas de la fin proposée qui a pu être ignorée.
        notify(db, other, "date_acceptee", { actor: uid, taskId: id, detail: whenText(next.date, next.startTime, next.endTime, next.slots) });
        // Les autres personnes attribuées doivent revoir la nouvelle date.
        if ((["date", "startTime", "endTime"] as const).some((k) => next[k] !== cur[k])) repropose(id, [e.user_id, uid], uid, whenText(next.date, next.startTime, next.endTime, next.slots));
      }
      if (b.action === "accepter") db.prepare(`UPDATE task_assignees SET state='acceptee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL ${one}`).run(id, e.user_id);
      else if (b.action === "attente") db.prepare(`UPDATE task_assignees SET state='en_attente' ${one}`).run(id, e.user_id);
      else if (b.action === "refuser") db.prepare(`DELETE FROM task_assignees ${one}`).run(id, e.user_id);
      else {
        const problem = timingProblem({ date: b.date, startTime: b.startTime ?? null, endTime: b.endTime ?? null });
        if (problem) throw new HttpError(400, problem);
        // Tâche à plusieurs créneaux : l'heure proposée sera le début du premier ; refusée tout de suite si l'ensemble débordait du jour.
        const many = slotRowsOf(db, id).map((s) => ({ startTime: toLocal(s.start_at, tz).time, endTime: toLocal(s.end_at, tz).time }));
        if (many.length > 1 && b.startTime && !slotsStartingAt(many, b.startTime)) throw new HttpError(400, "Cette heure ferait déborder un créneau de la tâche sur un autre jour : proposez une heure plus tôt");
        db.prepare(`UPDATE task_assignees SET state='proposee', prop_date=?, prop_start=?, prop_end=?, prop_by=? ${one}`).run(b.date, b.startTime ?? null, b.endTime ?? null, uid, id, e.user_id);
      }
      if (b.action === "accepter" && r.series_id) acceptFollowing(db, id, e.user_id); // une réponse vaut pour les occurrences suivantes
      db.prepare("UPDATE tasks SET updated_at=? WHERE id=?").run(now(), id);
    });
    return presentOne(id, uid);
  });

  // Ce qui attend ma réponse (attributions, dates proposées).
  app.get("/api/tasks/a-decider", async (req) => {
    const uid = req.user!.id;
    const rows = db.prepare(`${SELECT} AND t.archived_at IS NULL AND ${MY_TURN} ORDER BY t.due_date IS NULL, t.due_date, t.updated_at DESC LIMIT 100`).all(uid) as Row[];
    return present(rows, uid, timezone(db));
  });

  // Bilan de la semaine en cours (7 jours depuis mon premier jour de la semaine, fuseau de l'instance), sur MES tâches,
  // Repart de zéro chaque premier jour de la semaine : « à faire » = prévues cette semaine ou en retard, ni faites ni annulées,
  // hors archives comme toute liste ; « faites » = passées à « fait » cette semaine, archivées comprises (sinon une
  // personne qui archive « immédiatement » ne verrait jamais rien de fait : c'est un bilan, pas une liste).
  app.get("/api/tasks/semaine", async (req): Promise<WeekSummary> => {
    const uid = req.user!.id;
    const tz = timezone(db);
    const today = Temporal.PlainDate.from(todayIn(tz));
    const start = today.subtract({ days: (today.dayOfWeek - prefsOf(db, uid).firstDayOfWeek + 7) % 7 });
    const end = start.add({ days: 6 });
    const [ws, we] = [start.toString(), end.toString()];
    const from = new Date(toInstant(ws, "00:00", tz)).toISOString(); // même format que done_at (now())
    const to = new Date(toInstant(start.add({ days: 7 }).toString(), "00:00", tz)).toISOString();
    const base = `FROM tasks t WHERE ${MINE} AND t.cancelled_at IS NULL`;
    const one = (sql: string, ...p: string[]) => (db.prepare(`SELECT count(*) n ${base} AND ${sql}`).get(uid, ...p) as { n: number }).n;
    const open = "t.archived_at IS NULL AND t.status <> 'fait' AND t.due_date IS NOT NULL AND t.due_date <= ?";
    const todo = one(open, we);
    const late = one(`${open} AND t.due_date < ?`, we, ws);
    const important = one(`${open} AND t.important = 1`, we);
    const done = one("t.status = 'fait' AND t.done_at >= ? AND t.done_at < ?", from, to);
    return { weekStart: ws, weekEnd: we, todo, late, important, done, pct: todo + done ? Math.round((done / (todo + done)) * 100) : 0 };
  });

  // Tâches passées à traiter : mes tâches à créneau terminé depuis moins de 7 jours, ni faites ni annulées,
  // pour lesquelles je n'ai pas répondu « Plus tard ». Le serveur décide ; l'interface ne fait que poser la question.
  app.get("/api/tasks/review", async (req) => {
    const uid = req.user!.id;
    const t = Date.now();
    const rows = db.prepare(`${SELECT} AND t.owner_id = ?1 AND t.status <> 'fait' AND t.cancelled_at IS NULL AND t.archived_at IS NULL
      AND coalesce(t.end_at, t.start_at) IS NOT NULL AND coalesce(t.end_at, t.start_at) <= ? AND coalesce(t.end_at, t.start_at) > ?
      AND NOT EXISTS (SELECT 1 FROM task_reviews v WHERE v.task_id = t.id AND v.user_id = ?1)
      ORDER BY coalesce(t.end_at, t.start_at) LIMIT 20`).all(uid, new Date(t).toISOString(), new Date(t - 7 * 864e5).toISOString()) as Row[];
    return present(rows, uid, timezone(db));
  });

  app.post("/api/tasks/:id/review/later", async (req, reply) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    if (!load(id, uid)) throw new HttpError(404, "Introuvable");
    db.prepare("INSERT INTO task_reviews(task_id,user_id,dismissed_at) VALUES(?,?,?) ON CONFLICT(task_id,user_id) DO UPDATE SET dismissed_at=excluded.dismissed_at").run(id, uid, now());
    return noContent(reply);
  });

  // Archives : tâches terminées archivées, mêmes règles de visibilité que les tâches (jointure SELECT). Sans « team » :
  // mon calendrier personnel ; avec : celui de l'équipe (vide si je n'y ai pas « voir »). La plus récemment archivée d'abord.
  app.get("/api/tasks/archives", { config: { rateLimit: LIST_RATE } }, async (req): Promise<ArchivePage> => {
    const q = parse(ArchiveQuery, req.query);
    const uid = req.user!.id;
    let sql = `${SELECT} AND t.archived_at IS NOT NULL`;
    const args: (string | number)[] = [uid];
    if (q.team) {
      sql += " AND t.team_id = ?";
      args.push(q.team);
    } else sql += " AND t.owner_id = ?1 AND t.team_id IS NULL";
    if (q.avant) {
      const [at, id] = q.avant.split("~") as [string, string];
      sql += " AND (t.archived_at < ? OR (t.archived_at = ? AND t.id < ?))";
      args.push(at, at, Number(id));
    }
    sql += " ORDER BY t.archived_at DESC, t.id DESC LIMIT ?";
    args.push(q.limit + 1);
    const rows = db.prepare(sql).all(...args) as Row[];
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return { items: present(page, uid, timezone(db)), next: rows.length > q.limit && last ? `${last.archived_at}~${last.id}` : null };
  });

  // Restaurer : la tâche sort des archives, son état (faite, annulée) ne change pas ; le délai d'archivage repart.
  // Même droit qu'archiver (task-rights.ts) : tâche d'équipe d'un autre = « Archiver, restaurer » ; la personne qui l'a
  // archivée la restaure aussi, tant qu'elle la voit (canRestoreOf).
  app.post("/api/tasks/:id/restaurer", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    if (!r.archived_at) throw new HttpError(409, "Cette tâche n'est pas dans les archives");
    if (!canRestoreOf(r, uid)) throw new HttpError(403, r.team_id ? ARCHIVE_DENIED : "Droit insuffisant sur ce calendrier");
    if (!restoreArchived(db, id, r.owner_id)) throw new HttpError(409, "Cette tâche n'est pas dans les archives");
    audit(db, req, "tache.restauree", `tâche #${id}`); // sans le titre ; temps réel : signals.ts
    return presentOne(id, uid);
  });

  // Cocher / décocher un élément de la liste : qui peut modifier la tâche, ou une personne attribuée. Horodaté par le serveur.
  app.patch("/api/tasks/:id/checklist/:itemId", async (req) => {
    const id = IdParam(req.params);
    const itemId = IdParam({ id: (req.params as { itemId: string }).itemId });
    const uid = req.user!.id;
    const b = parse(ChecklistToggle, req.body);
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    notArchived(r);
    const isAssignee = !!db.prepare("SELECT 1 FROM task_assignees WHERE task_id=? AND user_id=?").get(id, uid);
    if (!canCheckOf(r, uid, isAssignee)) throw new HttpError(403, CHECK_DENIED);
    const item = db.prepare("SELECT done FROM task_checklist_items WHERE id=? AND task_id=?").get(itemId, id) as { done: number } | undefined;
    if (!item) throw new HttpError(404, "Élément introuvable");
    if (!!item.done !== b.done) {
      const ts = now();
      tx(db, () => {
        db.prepare("UPDATE task_checklist_items SET done=?, done_at=?, done_by=? WHERE id=? AND task_id=?").run(b.done ? 1 : 0, b.done ? ts : null, b.done ? uid : null, itemId, id);
        db.prepare("UPDATE tasks SET updated_at=? WHERE id=?").run(ts, id);
      });
      audit(db, req, b.done ? "tache.liste_cochee" : "tache.liste_decochee", `tâche #${id}, élément #${itemId}`);
    }
    return presentOne(id, uid);
  });

  // Archiver maintenant (heure du serveur), terminée ou non : droit « archiver » (task-rights.ts). L'auteur de l'action est
  // noté (archived_by) : il pourra la restaurer.
  // Une tâche archivée ouverte n'a pas de délai d'archivage : restaurée, elle n'est pas réarchivée par le balayage.
  app.post("/api/tasks/:id/archiver", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    if (r.archived_at) throw new HttpError(409, "Cette tâche est déjà archivée");
    if (!canArchiveOf(r, uid)) throw new HttpError(403, r.team_id ? ARCHIVE_DENIED : "Droit insuffisant sur ce calendrier");
    const ts = now();
    const open = r.status !== "fait" && !r.cancelled_at;
    tx(db, () => {
      if (!Number(db.prepare("UPDATE tasks SET archived_at=?, archived_by=?, updated_at=? WHERE id=? AND archived_at IS NULL").run(ts, uid, ts, id).changes)) {
        throw new HttpError(409, "Cette tâche est déjà archivée");
      }
      // Tâche encore ouverte : chaque personne attribuée est prévenue (sauf l'auteur de l'action ; notify l'ignore).
      if (open) {
        const users = db.prepare("SELECT user_id FROM task_assignees WHERE task_id=? ORDER BY user_id").all(id) as { user_id: number }[];
        for (const u of users) notify(db, u.user_id, "archivee", { actor: uid, taskId: id });
      }
    });
    audit(db, req, "tache.archivee", `tâche #${id}`); // sans le titre ; temps réel : signals.ts
    return presentOne(id, uid);
  });

  app.delete("/api/tasks/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    // Archivée ou non : supprimer une tâche archivée est le ménage des archives, sans la restaurer d'abord.
    if (!canDeleteOf(r, uid)) throw new HttpError(403, r.team_id ? STRONG_DENIED : "Droit insuffisant sur ce calendrier");
    rememberSkip(db, id); // occurrence d'une série : la date n'est pas recréée
    db.prepare("DELETE FROM tasks WHERE id=?").run(id);
    // Trace de la suppression (S-63) : identifiants seulement, jamais le titre (les gestionnaires lisent l'audit).
    audit(db, req, "tache.supprimee", `tâche #${id}${r.team_id ? `, équipe #${r.team_id}` : ""}, auteur #${r.owner_id}`);
    return noContent(reply);
  });
}
