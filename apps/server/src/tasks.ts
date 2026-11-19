import type { FastifyInstance } from "fastify";
import { ALL_PERMS, CivilDate, type Task, TaskInput, TaskPatch, type TeamPermId, hasPerm, validTiming } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { timezone } from "./settings.js";
import { memberOf } from "./teams.js";
import { toInstant, toLocal } from "./time.js";
import { displayName } from "./users.js";

type Row = {
  id: number; owner_id: number; team_id: number | null; title: string; description: string; status: Task["status"]; important: number;
  due_date: string | null; start_at: string | null; end_at: string | null; created_at: string; updated_at: string;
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

function toTask(r: Row, userId: number, tz: string): Task {
  const p = permsOf(r, userId);
  const start = r.start_at ? toLocal(r.start_at, tz) : null;
  return {
    id: r.id, title: r.title, description: r.description, status: r.status, important: !!r.important,
    date: start?.date ?? r.due_date, startTime: start?.time ?? null, endTime: r.end_at ? toLocal(r.end_at, tz).time : null,
    teamId: r.team_id, ownerId: r.owner_id, ownerName: displayName(r),
    canEdit: hasPerm(p, "modifier"), canReschedule: hasPerm(p, "replanifier"), canDelete: hasPerm(p, "supprimer"),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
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
  const timing = (date: string | null, start: string | null, end: string | null, tz: string) =>
    date && start && end
      ? { due_date: date, start_at: toInstant(date, start, tz), end_at: toInstant(date, end, tz) }
      : { due_date: date, start_at: null, end_at: null };

  app.get("/api/tasks", async (req) => {
    const q = parse(Range, req.query);
    const uid = req.user!.id;
    let sql = SELECT;
    const args: (string | number)[] = [uid];
    if (q.from && q.to) {
      sql += " AND t.due_date BETWEEN ? AND ?";
      args.push(q.from, q.to);
    }
    if (q.team) {
      sql += " AND t.team_id = ?";
      args.push(q.team);
    }
    sql += " ORDER BY t.due_date IS NULL, t.due_date, t.start_at IS NOT NULL, t.start_at, t.updated_at DESC LIMIT 2000";
    const tz = timezone(db);
    return (db.prepare(sql).all(...args) as Row[]).map((r) => toTask(r, uid, tz));
  });

  app.post("/api/tasks", async (req, reply) => {
    const b = parse(TaskInput, req.body);
    const uid = req.user!.id;
    if (b.teamId) requireTeamPerm(b.teamId, uid, "ajouter");
    const tz = timezone(db);
    const t = timing(b.date, b.startTime, b.endTime, tz);
    const ts = now();
    const id = Number(
      db.prepare(
        "INSERT INTO tasks(owner_id,team_id,title,description,status,important,due_date,start_at,end_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      ).run(uid, b.teamId, b.title, b.description, b.status, b.important ? 1 : 0, t.due_date, t.start_at, t.end_at, ts, ts).lastInsertRowid,
    );
    return reply.code(201).send(toTask(load(id, uid)!, uid, tz));
  });

  app.patch("/api/tasks/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const p = parse(TaskPatch, req.body);
    const r = load(id, uid);
    if (!r) throw new HttpError(404, "Introuvable");
    const tz = timezone(db);
    const cur = toTask(r, uid, tz);
    if (["title", "description", "status", "important"].some((k) => k in p)) need(r, uid, "modifier");
    if ("date" in p || "startTime" in p || "endTime" in p) need(r, uid, "replanifier");
    if ("teamId" in p && p.teamId !== r.team_id) {
      if (r.owner_id !== uid) throw new HttpError(403, "Seul l'auteur déplace une tâche vers un autre calendrier");
      if (p.teamId) requireTeamPerm(p.teamId, uid, "ajouter");
    }
    const next = {
      date: p.date !== undefined ? p.date : cur.date,
      startTime: p.startTime !== undefined ? p.startTime : cur.startTime,
      endTime: p.endTime !== undefined ? p.endTime : cur.endTime,
    };
    if (!validTiming(next)) throw new HttpError(400, "Créneau : date, début et fin requis, la fin après le début");
    const t = timing(next.date, next.startTime, next.endTime, tz);
    db.prepare("UPDATE tasks SET title=?, description=?, status=?, important=?, team_id=?, due_date=?, start_at=?, end_at=?, updated_at=? WHERE id=?").run(
      p.title ?? r.title, p.description ?? r.description, p.status ?? r.status, (p.important ?? !!r.important) ? 1 : 0,
      p.teamId !== undefined ? p.teamId : r.team_id, t.due_date, t.start_at, t.end_at, now(), id,
    );
    return toTask(load(id, uid)!, uid, tz);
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
