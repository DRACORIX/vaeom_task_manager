import type { FastifyInstance } from "fastify";
import {
  ALL_PERMS, CivilDate, type Reminder, type ReminderData, type Task, TaskInput, TaskPatch, type TeamPermId, hasPerm, timingProblem,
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

// Visibilité (ADR-004) : mes tâches, celles des calendriers d'équipe où j'ai « voir », et les tâches personnelles
// des personnes qui m'ont partagé leur calendrier (partage accepté, « voir »). Le rôle admin ne donne aucun accès.
// ?1 = utilisateur courant ; les « ? » suivants sont numérotés 2, 3… par SQLite.
const SELECT = `
  SELECT t.*, u.username, u.first_name, u.last_name, coalesce(m.perms, s.perms) perms
  FROM tasks t JOIN users u ON u.id = t.owner_id
  LEFT JOIN team_members m ON m.team_id = t.team_id AND m.user_id = ?1
  LEFT JOIN calendar_shares s ON t.team_id IS NULL AND s.owner_id = t.owner_id AND s.grantee_id = ?1 AND s.accepted_at IS NOT NULL
  WHERE (t.owner_id = ?1 OR (t.team_id IS NOT NULL AND (m.perms & 1) = 1) OR (t.team_id IS NULL AND (s.perms & 1) = 1))`;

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
        reminders: rems.filter((x) => x.task_id === r.id).map((x) => ({
          id: x.id, anchor: x.anchor, offsetMinutes: x.offset_minutes, at: x.at_local, repeat: x.repeat_every, until: x.repeat_until,
          urgency: x.urgency, fireAt: x.fire_at, dismissed: !!x.dismissed_at,
        })),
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
    ownLabels(uid, b.labelIds);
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
      setLabels(id, uid, b.labelIds);
      setReminders(id, uid, reminders, c, tz);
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
      if (p.labelIds) setLabels(id, uid, p.labelIds);
      if (timingChanged) recompute(id, c, tz);
      if (reminders) setReminders(id, uid, reminders, c, tz);
    });
    return present([load(id, uid)!], uid, tz)[0];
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
