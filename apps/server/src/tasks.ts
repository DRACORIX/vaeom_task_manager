import { sweepAssignments } from "./assignments.js";
import { markRead, notify, whenText } from "./notifications.js";
import type { FastifyInstance } from "fastify";
import {
  ALL_PERMS, type ArchivePage, type AssignAction, AssignInput, type Assignment, CivilDate, type Reminder, type WeekSummary, type ReminderData, type Task, TaskInput, TaskPatch, type TeamPermId, hasPerm, timingProblem,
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
import { prefsOf } from "./prefs.js";

type Row = {
  id: number; owner_id: number; team_id: number | null; title: string; description: string; status: Task["status"]; important: number;
  due_date: string | null; start_at: string | null; end_at: string | null; deadline_date: string | null; deadline_at: string | null;
  estimate_minutes: number | null; done_at: string | null; cancelled_at: string | null; archived_at: string | null; created_at: string; updated_at: string;
  username: string; first_name: string; last_name: string; perms: number | null;
  assignee_id: number | null; assigned_by: number | null; assign_state: Assignment["state"] | null; assigned_at: string | null; assign_state_at: string | null;
  prop_date: string | null; prop_start: string | null; prop_end: string | null; prop_by: number | null;
  a_username: string | null; a_first: string | null; a_last: string | null;
  g_username: string | null; g_first: string | null; g_last: string | null;
};

// Visibilité (ADR-004) : mes tâches, celles des calendriers d'équipe où j'ai « voir », et les tâches personnelles
// des personnes qui m'ont partagé leur calendrier (partage accepté, « voir »). Le rôle admin ne donne aucun accès.
// ?1 = utilisateur courant ; les « ? » suivants sont numérotés 2, 3… par SQLite.
const SELECT = `
  SELECT t.*, u.username, u.first_name, u.last_name, coalesce(m.perms, s.perms) perms,
         a.username a_username, a.first_name a_first, a.last_name a_last, g.username g_username, g.first_name g_first, g.last_name g_last
  FROM tasks t JOIN users u ON u.id = t.owner_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN users g ON g.id = coalesce(t.assigned_by, t.owner_id)
  LEFT JOIN team_members m ON m.team_id = t.team_id AND m.user_id = ?1
  LEFT JOIN calendar_shares s ON t.team_id IS NULL AND s.owner_id = t.owner_id AND s.grantee_id = ?1 AND s.accepted_at IS NOT NULL
  WHERE (t.owner_id = ?1 OR (t.team_id IS NOT NULL AND (m.perms & 1) = 1) OR (t.team_id IS NULL AND (s.perms & 1) = 1))`;

// « Mes » tâches (charge, bilan, tableau de bord) : attribuées à moi et acceptées (ou à décider), ou à moi sans attribution.
const MINE = "(t.assignee_id = ?1 OR (t.assignee_id IS NULL AND t.owner_id = ?1))";
// C'est à moi de répondre : on m'a attribué la tâche (ou proposé une date) et je n'ai pas encore accepté,
// ou la personne à qui je l'ai attribuée propose une autre date.
const MY_TURN = `((t.assignee_id = ?1 AND t.assign_state <> 'acceptee' AND (t.prop_by IS NULL OR t.prop_by <> ?1))
  OR (t.assignee_id IS NOT NULL AND t.assignee_id <> ?1 AND coalesce(t.assigned_by, t.owner_id) = ?1 AND t.prop_by IS NOT NULL AND t.prop_by <> ?1))`;

const nameOf = (u: string | null, f: string | null, l: string | null) => (u ? displayName({ username: u, first_name: f ?? "", last_name: l ?? "" }) : "un compte supprimé");

/** Attribution vue par uid : parties = la personne attribuée et celle qui a attribué (à défaut, l'auteur). */
function assignmentOf(r: Row, uid: number): Assignment | null {
  if (!r.assignee_id || !r.assign_state || !r.team_id) return null;
  const other = r.assigned_by ?? r.owner_id;
  const party = uid === r.assignee_id || uid === other;
  const pending = r.prop_date !== null;
  const myTurn = pending ? party && r.prop_by !== uid : uid === r.assignee_id && r.assign_state !== "acceptee";
  const actions: AssignAction[] = [];
  if (myTurn) actions.push("accepter");
  if (uid === r.assignee_id && r.assign_state !== "en_attente" && r.assign_state !== "acceptee") actions.push("attente");
  if (party && r.assignee_id !== other) actions.push("proposer");
  if (uid === r.assignee_id && r.assignee_id !== other) actions.push("refuser");
  return {
    assigneeId: r.assignee_id, assigneeName: nameOf(r.a_username, r.a_first, r.a_last),
    byId: r.assigned_by, byName: nameOf(r.g_username, r.g_first, r.g_last), assignedAt: r.assigned_at, stateAt: r.assign_state_at, state: r.assign_state,
    proposal: pending ? { date: r.prop_date!, startTime: r.prop_start, endTime: r.prop_end, byId: r.prop_by, byName: r.prop_by === r.assignee_id ? nameOf(r.a_username, r.a_first, r.a_last) : nameOf(r.g_username, r.g_first, r.g_last) } : null,
    myTurn, actions,
  };
}

/** Droits effectifs : l'auteur a tout ; sinon ceux de son rôle dans l'équipe, ou ceux du partage de calendrier. */
const permsOf = (r: Row, userId: number) => (r.owner_id === userId ? ALL_PERMS : (r.perms ?? 0));
const MORNING = "09:00"; // ancre des rappels pour une date sans heure
const addMin = (t: string, m: number) => {
  const total = Math.min(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + m, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

type Timing = { date: string | null; startTime: string | null; endTime: string | null; deadlineDate: string | null; deadlineTime: string | null; estimateMinutes: number | null };

/** Colonnes temporelles à stocker : instants UTC pour les heures, dates civiles sinon (ADR-005). */
function columns(t: Timing, tz: string) {
  const end = t.startTime && !t.endTime ? addMin(t.startTime, t.estimateMinutes ?? 30) : t.endTime;
  return {
    due_date: t.date,
    start_at: t.date && t.startTime ? toInstant(t.date, t.startTime, tz) : null,
    end_at: t.date && t.startTime && end ? toInstant(t.date, end, tz) : null,
    deadline_date: t.deadlineDate,
    deadline_at: t.deadlineDate && t.deadlineTime ? toInstant(t.deadlineDate, t.deadlineTime, tz) : null,
  };
}

/** Instant de déclenchement d'un rappel, ou null si son ancre (début, échéance) n'existe pas. */
function fireAt(c: ReturnType<typeof columns>, r: Pick<ReminderData, "anchor" | "offsetMinutes" | "at">, tz: string): string | null {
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

const Range = z.object({ from: CivilDate.optional(), to: CivilDate.optional(), team: z.coerce.number().int().positive().optional(), owner: z.coerce.number().int().positive().optional() });

export async function taskRoutes(app: FastifyInstance, db: Db) {
  const load = (id: number, userId: number) => db.prepare(`${SELECT} AND t.id = ?`).get(userId, id) as Row | undefined;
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

  /** Attribuable : tâche d'équipe, personne active et membre de l'équipe avec « voir ». */
  const assignable = (teamId: number | null, assigneeId: number) => {
    if (!teamId) throw new HttpError(400, "Seule une tâche d'équipe s'attribue à quelqu'un");
    const m = memberOf(db, teamId, assigneeId);
    const active = db.prepare("SELECT 1 FROM users WHERE id=? AND disabled_at IS NULL").get(assigneeId);
    if (!m || !hasPerm(m.perms, "voir") || !active) throw new HttpError(400, "Cette personne n'est pas membre active de l'équipe");
  };
  /** Attribuer (ou retirer) : à soi = acceptée d'office ; à un autre = proposée, il répond. Toute contre-proposition est effacée. */
  const setAssignee = (taskId: number, assigneeId: number | null, by: number) => {
    db.prepare("UPDATE tasks SET assignee_id=?, assigned_by=?, assigned_at=?, assign_state=?, prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL WHERE id=?")
      .run(assigneeId, assigneeId ? by : null, assigneeId ? now() : null, assigneeId ? (assigneeId === by ? "acceptee" : "proposee") : null, taskId);
    // La personne attribuée est prévenue (notification), avec la date prévue s'il y en a une.
    if (assigneeId && assigneeId !== by) {
      const t = db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(taskId) as { due_date: string | null; start_at: string | null; end_at: string | null };
      const tz = timezone(db);
      notify(db, assigneeId, "attribution", { actor: by, taskId, detail: whenText(t.due_date, t.start_at ? toLocal(t.start_at, tz).time : null, t.end_at ? toLocal(t.end_at, tz).time : null) });
    }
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

  function present(rows: Row[], uid: number, tz: string): Task[] {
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
    // Pastilles : auteur, personne attribuée et qui l'a attribuée, hors moi (une seule requête pour toutes les tâches).
    const involved = (r: Row) => [...new Set([r.owner_id, r.assignee_id, r.assignee_id ? (r.assigned_by ?? r.owner_id) : null])].filter((x): x is number => !!x && x !== uid);
    const people = peopleByIds(db, rows.flatMap(involved));
    return rows.map((r) => {
      const p = permsOf(r, uid);
      const start = r.start_at ? toLocal(r.start_at, tz) : null;
      const dl = r.deadline_at ? toLocal(r.deadline_at, tz) : null;
      return {
        id: r.id, title: r.title, description: r.description, status: r.status, important: !!r.important,
        date: start?.date ?? r.due_date, startTime: start?.time ?? null, endTime: r.end_at ? toLocal(r.end_at, tz).time : null,
        deadlineDate: dl?.date ?? r.deadline_date, deadlineTime: dl?.time ?? null, estimateMinutes: r.estimate_minutes,
        teamId: r.team_id, ownerId: r.owner_id, ownerName: displayName(r),
        // Étiquettes d'une tâche d'équipe : montrées aux seuls membres actuels ayant « voir » (pas à un ancien membre auteur).
        labels: r.team_id && !((r.perms ?? 0) & 1) ? [] : labels.filter((l) => l.task_id === r.id).map(toLabel),
        reminders: rems.filter((x) => x.task_id === r.id).map((x) => ({
          id: x.id, anchor: x.anchor, offsetMinutes: x.offset_minutes, at: x.at_local, repeat: x.repeat_every, until: x.repeat_until,
          urgency: x.urgency, fireAt: x.fire_at, dismissed: !!x.dismissed_at,
        })),
        canEdit: hasPerm(p, "modifier"), canReschedule: hasPerm(p, "replanifier"), canDelete: hasPerm(p, "supprimer"),
        canLabel: r.team_id ? hasPerm(p, "modifier") : r.owner_id === uid,
        cancelled: !!r.cancelled_at, doneAt: r.done_at, archivedAt: r.archived_at, createdAt: r.created_at, updatedAt: r.updated_at,
        assignment: assignmentOf(r, uid),
        people: involved(r).flatMap((id) => people.get(id) ?? []),
        mine: r.assignee_id ? r.assignee_id === uid : r.owner_id === uid,
      };
    });
  }

  app.get("/api/tasks", async (req) => {
    const q = parse(Range, req.query);
    const uid = req.user!.id;
    // Les tâches archivées ne sont lues que par la vue « Archives ».
    let sql = `${SELECT} AND t.archived_at IS NULL`;
    const args: (string | number)[] = [uid];
    if (q.from && q.to) {
      // Une tâche apparaît si son jour prévu OU son échéance tombe dans la période.
      sql += " AND (t.due_date BETWEEN ? AND ? OR substr(coalesce(t.deadline_date, ''),1,10) BETWEEN ? AND ?)";
      args.push(q.from, q.to, q.from, q.to);
    }
    if (q.team) {
      sql += " AND t.team_id = ?";
      args.push(q.team);
    }
    if (q.owner && q.owner !== uid) {
      // Calendrier personnel partagé avec moi : ses tâches sans équipe (la jointure SELECT vérifie le partage accepté).
      sql += " AND t.owner_id = ? AND t.team_id IS NULL";
      args.push(q.owner);
    } else if (q.owner === uid) {
      sql += " AND t.owner_id = ?1 AND t.team_id IS NULL";
    } else {
      // Par défaut : mes calendriers (le mien et mes équipes), sans les calendriers partagés (pas dans ma charge).
      sql += " AND (t.owner_id = ?1 OR t.team_id IS NOT NULL)";
    }
    sql += " ORDER BY t.due_date IS NULL, t.due_date, t.start_at IS NOT NULL, t.start_at, t.updated_at DESC LIMIT 2000";
    return present(db.prepare(sql).all(...args) as Row[], uid, timezone(db));
  });

  app.post("/api/tasks", async (req, reply) => {
    const b = parse(TaskInput, req.body);
    const uid = req.user!.id;
    if (b.teamId) requireTeamPerm(b.teamId, uid, "ajouter");
    if (b.assigneeId) assignable(b.teamId, b.assigneeId);
    checkLabels(b.teamId, uid, b.labelIds, uid);
    const tz = timezone(db);
    const c = columns(b, tz);
    const reminders = normalize(b.reminders, tz);
    checkReminders(c, reminders);
    const ts = now();
    const id = tx(db, () => {
      const id = Number(
        db.prepare(
          `INSERT INTO tasks(owner_id,team_id,title,description,status,important,due_date,start_at,end_at,deadline_date,deadline_at,estimate_minutes,done_at,cancelled_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(uid, b.teamId, b.title, b.description, b.status, b.important ? 1 : 0, c.due_date, c.start_at, c.end_at, c.deadline_date, c.deadline_at, b.estimateMinutes, b.status === "fait" ? ts : null, b.cancelled ? ts : null, ts, ts).lastInsertRowid,
      );
      setLabels(id, b.labelIds);
      setReminders(id, uid, reminders, c, tz);
      if (b.assigneeId) setAssignee(id, b.assigneeId, uid);
      archiveTransition(db, id, uid, false, b.status === "fait" || b.cancelled, ts);
      return id;
    });
    return reply.code(201).send(present([load(id, uid)!], uid, tz)[0]);
  });

  app.patch("/api/tasks/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const p = parse(TaskPatch, req.body);
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    const tz = timezone(db);
    const cur = present([r], uid, tz)[0]!;
    // La personne attribuée fait avancer sa tâche (statut) sans le droit « modifier ».
    const assigneeStatus = !!r.team_id && r.assignee_id === uid && Object.keys(p).length > 0 && Object.keys(p).every((k) => k === "status");
    if (!assigneeStatus && ["title", "description", "status", "important", "labelIds", "cancelled"].some((k) => k in p)) need(r, uid, "modifier");
    const nextTeam = p.teamId !== undefined ? p.teamId : r.team_id;
    const assigneeChanged = p.assigneeId !== undefined && p.assigneeId !== r.assignee_id;
    if (assigneeChanged) {
      need(r, uid, "modifier");
      if (p.assigneeId) assignable(nextTeam, p.assigneeId);
    }
    const timingKeys = ["date", "startTime", "endTime", "deadlineDate", "deadlineTime", "estimateMinutes"];
    const timingChanged = timingKeys.some((k) => k in p);
    if (timingChanged) need(r, uid, "replanifier");
    if ("teamId" in p && p.teamId !== r.team_id) {
      if (r.owner_id !== uid) throw new HttpError(403, "Seul l'auteur déplace une tâche vers un autre calendrier");
      if (p.teamId) requireTeamPerm(p.teamId, uid, "ajouter");
    }
    const pick = <K extends keyof Timing>(k: K): Timing[K] => (p[k] !== undefined ? (p[k] as Timing[K]) : cur[k]);
    // Changer de jour ou de début sans donner la fin : la fin est recalculée (durée conservée).
    const keepDuration = ("date" in p || "startTime" in p) && !("endTime" in p) && cur.startTime && cur.endTime;
    const next: Timing = {
      date: pick("date"), startTime: pick("startTime"), endTime: keepDuration ? null : pick("endTime"),
      deadlineDate: pick("deadlineDate"), deadlineTime: pick("deadlineTime"), estimateMinutes: pick("estimateMinutes"),
    };
    if (keepDuration && next.startTime) {
      const dur = (Date.parse(`1970-01-01T${cur.endTime}:00Z`) - Date.parse(`1970-01-01T${cur.startTime}:00Z`)) / 60e3;
      next.endTime = addMin(next.startTime, dur);
    }
    const problem = timingProblem(next);
    if (problem) throw new HttpError(400, problem);
    // Replanification réelle (une valeur change), pas seulement un formulaire renvoyé tel quel.
    const moved = (["date", "startTime", "endTime"] as const).some((k) => next[k] !== cur[k]);
    // Étiquettes : celles du calendrier (après un éventuel changement). Calendrier personnel d'un autre : celles de son
    // propriétaire, qu'on ne change pas (renvoyer les mêmes est accepté).
    let labelIds = p.labelIds;
    if (labelIds && !nextTeam && r.owner_id !== uid) {
      const same = new Set(labelIds).size === cur.labels.length && cur.labels.every((l) => labelIds!.includes(l.id));
      if (!same) throw new HttpError(403, "Les étiquettes d'un calendrier personnel sont celles de son propriétaire");
      labelIds = undefined;
    }
    if (labelIds) checkLabels(nextTeam, r.owner_id, labelIds, uid);
    const c = columns(next, tz);
    const reminders = p.reminders ? normalize(p.reminders, tz) : null;
    if (reminders) checkReminders(c, reminders);
    const status = p.status ?? r.status;
    const ts = now();
    tx(db, () => {
      db.prepare(
        `UPDATE tasks SET title=?, description=?, status=?, important=?, team_id=?, due_date=?, start_at=?, end_at=?, deadline_date=?, deadline_at=?,
         estimate_minutes=?, done_at=?, cancelled_at=?, updated_at=? WHERE id=?`,
      ).run(
        p.title ?? r.title, p.description ?? r.description, status, (p.important ?? !!r.important) ? 1 : 0,
        p.teamId !== undefined ? p.teamId : r.team_id, c.due_date, c.start_at, c.end_at, c.deadline_date, c.deadline_at, next.estimateMinutes,
        // Horodatage décidé par le serveur, jamais fourni par le client.
        status === "fait" ? (r.done_at ?? ts) : null,
        p.cancelled === undefined ? r.cancelled_at : p.cancelled ? (r.cancelled_at ?? ts) : null,
        ts, id,
      );
      // Terminée (faite ou annulée) : le délai d'archivage commence ; rouverte : elle sort des archives.
      archiveTransition(db, id, r.owner_id, r.status === "fait" || !!r.cancelled_at, status === "fait" || (p.cancelled === undefined ? !!r.cancelled_at : p.cancelled), ts);
      if (labelIds) setLabels(id, labelIds);
      if (nextTeam !== r.team_id) dropForeignLabels(id, nextTeam, r.owner_id);
      if (assigneeChanged) setAssignee(id, p.assigneeId ?? null, uid);
      // Changement de calendrier : l'attribution ne suit que si la personne est membre du nouveau calendrier.
      else if (nextTeam !== r.team_id && r.assignee_id && (!nextTeam || !memberOf(db, nextTeam, r.assignee_id))) setAssignee(id, null, uid);
      // Replanifiée par un autre que la personne attribuée : la nouvelle date lui est proposée.
      else if (moved && r.assignee_id && r.assignee_id !== uid) {
        db.prepare("UPDATE tasks SET assign_state='proposee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL WHERE id=?").run(id);
        notify(db, r.assignee_id, "replanifiee", { actor: uid, taskId: id, detail: whenText(next.date, next.startTime, next.endTime) || "sans date" });
      }
      if (status === "fait" && r.assignee_id === uid && r.assign_state !== "acceptee") db.prepare("UPDATE tasks SET assign_state='acceptee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL WHERE id=?").run(id);
      if (timingChanged) recompute(id, c, tz);
      if (reminders) setReminders(id, uid, reminders, c, tz);
      sweepAssignments(db); // changement de calendrier : attribution gardée seulement si la personne y est membre active avec « voir »
      if ("status" in p || moved) markRead(db, uid, { taskId: id });
      // Tâche retirée à quelqu'un : ses notifications d'attribution non lues ne la lui proposent plus.
      if (assigneeChanged && r.assignee_id) db.prepare("DELETE FROM notifications WHERE user_id=? AND task_id=? AND read_at IS NULL").run(r.assignee_id, id);
    });
    return present([load(id, uid)!], uid, tz)[0];
  });

  // Répondre à une attribution : accepter (la tâche, ou la date proposée par l'autre partie), mettre en attente,
  // proposer une autre date, refuser (la tâche revient sans attribution). Le serveur vérifie qui peut quoi.
  app.post("/api/tasks/:id/attribution", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const b = parse(AssignInput, req.body);
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    const a = assignmentOf(r, uid);
    if (!a) throw new HttpError(400, "Cette tâche n'est attribuée à personne");
    if (!a.actions.includes(b.action)) throw new HttpError(403, b.action === "accepter" ? "Ce n'est pas à vous de répondre" : "Action réservée aux personnes concernées");
    const tz = timezone(db);
    const other = uid === r.assignee_id ? (r.assigned_by ?? r.owner_id) : r.assignee_id;
    tx(db, () => {
      markRead(db, uid, { taskId: id });
      if (b.action === "accepter") notify(db, other, r.prop_date ? "date_acceptee" : "acceptee", { actor: uid, taskId: id, detail: r.prop_date ? whenText(r.prop_date, r.prop_start, r.prop_end) : "" });
      else if (b.action === "attente") notify(db, other, "attente", { actor: uid, taskId: id });
      else if (b.action === "refuser") notify(db, other, "refusee", { actor: uid, taskId: id });
      else notify(db, other, "proposition", { actor: uid, taskId: id, detail: whenText(b.date, b.startTime ?? null, b.endTime ?? null) });
      if (b.action === "accepter" && r.prop_date) {
        // Date proposée par l'autre partie : elle devient celle de la tâche (durée conservée si seule l'heure de début est donnée).
        const cur = present([r], uid, tz)[0]!;
        const dur = cur.startTime && cur.endTime ? (Date.parse(`1970-01-01T${cur.endTime}:00Z`) - Date.parse(`1970-01-01T${cur.startTime}:00Z`)) / 60e3 : null;
        const end = r.prop_end ?? (r.prop_start && dur ? addMin(r.prop_start, dur) : null);
        const next: Timing = { date: r.prop_date, startTime: r.prop_start, endTime: end, deadlineDate: cur.deadlineDate, deadlineTime: cur.deadlineTime, estimateMinutes: cur.estimateMinutes };
        const problem = timingProblem(next);
        if (problem) throw new HttpError(400, problem);
        const c = columns(next, tz);
        db.prepare("UPDATE tasks SET due_date=?, start_at=?, end_at=?, updated_at=? WHERE id=?").run(c.due_date, c.start_at, c.end_at, now(), id);
        recompute(id, c, tz);
      }
      if (b.action === "accepter") db.prepare("UPDATE tasks SET assign_state='acceptee', prop_date=NULL, prop_start=NULL, prop_end=NULL, prop_by=NULL, updated_at=? WHERE id=?").run(now(), id);
      else if (b.action === "attente") db.prepare("UPDATE tasks SET assign_state='en_attente', updated_at=? WHERE id=?").run(now(), id);
      else if (b.action === "refuser") {
        setAssignee(id, null, uid);
        db.prepare("UPDATE tasks SET updated_at=? WHERE id=?").run(now(), id);
      } else {
        const problem = timingProblem({ date: b.date, startTime: b.startTime ?? null, endTime: b.endTime ?? null });
        if (problem) throw new HttpError(400, problem);
        db.prepare("UPDATE tasks SET assign_state='proposee', prop_date=?, prop_start=?, prop_end=?, prop_by=?, updated_at=? WHERE id=?")
          .run(b.date, b.startTime ?? null, b.endTime ?? null, uid, now(), id);
      }
    });
    return present([load(id, uid)!], uid, tz)[0];
  });

  // Ce qui attend ma réponse (attributions, dates proposées).
  app.get("/api/tasks/a-decider", async (req) => {
    const uid = req.user!.id;
    const rows = db.prepare(`${SELECT} AND t.archived_at IS NULL AND ${MY_TURN} ORDER BY t.due_date IS NULL, t.due_date, t.updated_at DESC LIMIT 100`).all(uid) as Row[];
    return present(rows, uid, timezone(db));
  });

  // Bilan de la semaine en cours (7 jours depuis mon premier jour de la semaine, fuseau de l'instance), sur MES tâches,
  // archivées comprises (c'est un bilan, pas une liste). Repart de zéro chaque premier jour de la semaine :
  // « faites » = passées à « fait » cette semaine ; « à faire » = prévues cette semaine ou en retard, ni faites ni annulées.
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
    const open = "t.status <> 'fait' AND t.due_date IS NOT NULL AND t.due_date <= ?";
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
    const rows = db.prepare(`${SELECT} AND t.owner_id = ?1 AND t.status <> 'fait' AND t.cancelled_at IS NULL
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
  app.get("/api/tasks/archives", async (req): Promise<ArchivePage> => {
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
  // Droit « Modifier » sur la tâche (l'auteur a tous les droits).
  app.post("/api/tasks/:id/restaurer", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    need(r, uid, "modifier");
    if (!restoreArchived(db, id, r.owner_id)) throw new HttpError(409, "Cette tâche n'est pas dans les archives");
    return present([load(id, uid)!], uid, timezone(db))[0];
  });

  app.delete("/api/tasks/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    need(r, uid, "supprimer");
    db.prepare("DELETE FROM tasks WHERE id=?").run(id);
    return noContent(reply);
  });
}
