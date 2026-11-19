import type { FastifyInstance } from "fastify";
import {
  ALL_PERMS, CivilDate, type Reminder, type ReminderInput, type Task, TaskInput, TaskPatch, type TeamPermId, hasPerm, timingProblem,
} from "@vaeom/shared";
import { z } from "zod";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { timezone } from "./settings.js";
import { memberOf } from "./teams.js";
import { toInstant, toLocal } from "./time.js";
import { displayName } from "./users.js";
import { LABEL_COLS, toLabel } from "./labels.js";

type Row = {
  id: number; owner_id: number; team_id: number | null; title: string; description: string; status: Task["status"]; important: number;
  due_date: string | null; start_at: string | null; end_at: string | null; deadline_date: string | null; deadline_at: string | null;
  estimate_minutes: number | null; done_at: string | null; cancelled_at: string | null; created_at: string; updated_at: string;
  username: string; first_name: string; last_name: string; perms: number | null;
};

// Visibilité (ADR-004) : mes tâches, plus celles des calendriers d'équipe où j'ai « voir ». Le rôle admin ne donne aucun accès.
// ?1 = utilisateur courant ; les « ? » suivants sont numérotés 2, 3… par SQLite.
const SELECT = `
  SELECT t.*, u.username, u.first_name, u.last_name, m.perms
  FROM tasks t JOIN users u ON u.id = t.owner_id
  LEFT JOIN team_members m ON m.team_id = t.team_id AND m.user_id = ?1
  WHERE (t.owner_id = ?1 OR (t.team_id IS NOT NULL AND (m.perms & 1) = 1))`;

/** Droits effectifs : l'auteur a tout ; sinon ceux de son rôle dans l'équipe du calendrier. */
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
function fireAt(c: ReturnType<typeof columns>, r: Pick<ReminderInput, "anchor" | "offsetMinutes">, tz: string): string | null {
  const base =
    r.anchor === "debut"
      ? (c.start_at ?? (c.due_date ? toInstant(c.due_date, MORNING, tz) : null))
      : (c.deadline_at ?? (c.deadline_date ? toInstant(c.deadline_date, MORNING, tz) : null));
  return base ? new Date(Date.parse(base) - r.offsetMinutes * 60e3).toISOString() : null;
}

function checkReminders(c: ReturnType<typeof columns>, list: ReminderInput[]) {
  for (const r of list) {
    if (r.anchor === "debut" && !c.due_date) throw new HttpError(400, "Rappel avant le début : donnez d'abord une date à la tâche");
    if (r.anchor === "echeance" && !c.deadline_date) throw new HttpError(400, "Rappel avant l'échéance : indiquez d'abord une échéance");
  }
}

const Range = z.object({ from: CivilDate.optional(), to: CivilDate.optional(), team: z.coerce.number().int().positive().optional() });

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
  const ownLabels = (userId: number, ids: number[]) => {
    if (!ids.length) return;
    const n = (db.prepare(`SELECT count(*) n FROM labels WHERE owner_id=? AND id IN (${ids.map(() => "?").join(",")})`).get(userId, ...ids) as { n: number }).n;
    if (n !== new Set(ids).size) throw new HttpError(400, "Étiquette inconnue");
  };

  /** Remplace mes étiquettes sur la tâche (celles des autres restent) et mes rappels. */
  const setLabels = (taskId: number, userId: number, ids: number[]) => {
    db.prepare("DELETE FROM task_labels WHERE task_id=? AND label_id IN (SELECT id FROM labels WHERE owner_id=?)").run(taskId, userId);
    for (const id of new Set(ids)) db.prepare("INSERT INTO task_labels(task_id,label_id) VALUES(?,?)").run(taskId, id);
  };
  const setReminders = (taskId: number, userId: number, list: ReminderInput[], c: ReturnType<typeof columns>, tz: string) => {
    db.prepare("DELETE FROM reminders WHERE task_id=? AND user_id=?").run(taskId, userId);
    for (const r of list) {
      db.prepare("INSERT INTO reminders(task_id,user_id,anchor,offset_minutes,urgency,fire_at,created_at) VALUES(?,?,?,?,?,?,?)").run(
        taskId, userId, r.anchor, r.offsetMinutes, r.urgency, fireAt(c, r, tz), now(),
      );
    }
  };
  /** Après un changement de dates, tous les rappels de la tâche (de chacun) sont recalculés. */
  const recompute = (taskId: number, c: ReturnType<typeof columns>, tz: string) => {
    const rows = db.prepare("SELECT id, anchor, offset_minutes FROM reminders WHERE task_id=?").all(taskId) as { id: number; anchor: "debut" | "echeance"; offset_minutes: number }[];
    for (const r of rows) {
      db.prepare("UPDATE reminders SET fire_at=?, dismissed_at=NULL WHERE id=?").run(fireAt(c, { anchor: r.anchor, offsetMinutes: r.offset_minutes }, tz), r.id);
    }
  };

  function present(rows: Row[], uid: number, tz: string): Task[] {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const marks = ids.map(() => "?").join(",");
    const labels = db
      .prepare(`SELECT tl.task_id, ${LABEL_COLS} FROM task_labels tl JOIN labels l ON l.id=tl.label_id WHERE tl.task_id IN (${marks}) ORDER BY l.name`)
      .all(...ids) as (Parameters<typeof toLabel>[0] & { task_id: number })[];
    const rems = db
      .prepare(`SELECT id, task_id, anchor, offset_minutes, urgency, fire_at, dismissed_at FROM reminders WHERE user_id=? AND task_id IN (${marks}) ORDER BY offset_minutes DESC`)
      .all(uid, ...ids) as { id: number; task_id: number; anchor: "debut" | "echeance"; offset_minutes: number; urgency: Reminder["urgency"]; fire_at: string | null; dismissed_at: string | null }[];
    return rows.map((r) => {
      const p = permsOf(r, uid);
      const start = r.start_at ? toLocal(r.start_at, tz) : null;
      const dl = r.deadline_at ? toLocal(r.deadline_at, tz) : null;
      return {
        id: r.id, title: r.title, description: r.description, status: r.status, important: !!r.important,
        date: start?.date ?? r.due_date, startTime: start?.time ?? null, endTime: r.end_at ? toLocal(r.end_at, tz).time : null,
        deadlineDate: dl?.date ?? r.deadline_date, deadlineTime: dl?.time ?? null, estimateMinutes: r.estimate_minutes,
        teamId: r.team_id, ownerId: r.owner_id, ownerName: displayName(r),
        labels: labels.filter((l) => l.task_id === r.id).map(toLabel),
        reminders: rems.filter((x) => x.task_id === r.id).map((x) => ({ id: x.id, anchor: x.anchor, offsetMinutes: x.offset_minutes, urgency: x.urgency, fireAt: x.fire_at, dismissed: !!x.dismissed_at })),
        canEdit: hasPerm(p, "modifier"), canReschedule: hasPerm(p, "replanifier"), canDelete: hasPerm(p, "supprimer"),
        cancelled: !!r.cancelled_at, doneAt: r.done_at, createdAt: r.created_at, updatedAt: r.updated_at,
      };
    });
  }

  app.get("/api/tasks", async (req) => {
    const q = parse(Range, req.query);
    const uid = req.user!.id;
    let sql = SELECT;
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
    sql += " ORDER BY t.due_date IS NULL, t.due_date, t.start_at IS NOT NULL, t.start_at, t.updated_at DESC LIMIT 2000";
    return present(db.prepare(sql).all(...args) as Row[], uid, timezone(db));
  });

  app.post("/api/tasks", async (req, reply) => {
    const b = parse(TaskInput, req.body);
    const uid = req.user!.id;
    if (b.teamId) requireTeamPerm(b.teamId, uid, "ajouter");
    ownLabels(uid, b.labelIds);
    const tz = timezone(db);
    const c = columns(b, tz);
    checkReminders(c, b.reminders);
    const ts = now();
    const id = tx(db, () => {
      const id = Number(
        db.prepare(
          `INSERT INTO tasks(owner_id,team_id,title,description,status,important,due_date,start_at,end_at,deadline_date,deadline_at,estimate_minutes,done_at,cancelled_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(uid, b.teamId, b.title, b.description, b.status, b.important ? 1 : 0, c.due_date, c.start_at, c.end_at, c.deadline_date, c.deadline_at, b.estimateMinutes, b.status === "fait" ? ts : null, b.cancelled ? ts : null, ts, ts).lastInsertRowid,
      );
      setLabels(id, uid, b.labelIds);
      setReminders(id, uid, b.reminders, c, tz);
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
    if (["title", "description", "status", "important", "labelIds", "cancelled"].some((k) => k in p)) need(r, uid, "modifier");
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
    if (p.labelIds) ownLabels(uid, p.labelIds);
    const c = columns(next, tz);
    if (p.reminders) checkReminders(c, p.reminders);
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
      if (p.labelIds) setLabels(id, uid, p.labelIds);
      if (timingChanged) recompute(id, c, tz);
      if (p.reminders) setReminders(id, uid, p.reminders, c, tz);
    });
    return present([load(id, uid)!], uid, tz)[0];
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
