import { roleOf } from "./security.js";
import type { Db } from "./db.js";
import { now } from "./db.js";
import { timezone } from "./settings.js";

/**
 * Export complet des données d'une personne (RGPD, droit à la portabilité) : profil, préférences, étiquettes,
 * tâches dont elle est l'auteur (avec étiquettes, rappels et liste de contrôle), attributions reçues (sa réponse), absences, demandes de support.
 * Jamais de haché de mot de passe, de session ni de donnée d'une autre personne (messages du support : les siens
 * et les réponses reçues, sans l'identité de qui a répondu).
 */
export function exportUser(db: Db, userId: number) {
  const all = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p) as T[];
  const u = db.prepare("SELECT username, first_name, last_name, email, role, sub_admin, created_at FROM users WHERE id=?").get(userId) as
    { username: string; first_name: string; last_name: string; email: string | null; role: string; sub_admin: number; created_at: string };
  const prefs = db.prepare("SELECT data FROM user_prefs WHERE user_id=?").get(userId) as { data: string } | undefined;
  // Étiquettes d'équipe exportées seulement si la personne est encore membre avec « voir ».
  const labelsOf = db.prepare(`SELECT l.name FROM task_labels tl JOIN labels l ON l.id=tl.label_id WHERE tl.task_id=?
    AND (l.team_id IS NULL OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=l.team_id AND m.user_id=${Number(userId)} AND (m.perms & 1) = 1)) ORDER BY l.name`);
  const remindersOf = db.prepare(
    "SELECT anchor, offset_minutes offsetMinutes, at_local at, repeat_every repeat, repeat_until until, urgency, fire_at fireAt, dismissed_at dismissedAt FROM reminders WHERE task_id=? AND user_id=?",
  );
  const checklistOf = db.prepare("SELECT text, done, done_at doneAt FROM task_checklist_items WHERE task_id=? ORDER BY position");
  const tasks = all<Record<string, unknown> & { id: number }>(
    `SELECT t.id, t.title, t.description, t.status, t.important, t.due_date date, t.start_at startAt, t.end_at endAt,
            t.deadline_date deadlineDate, t.deadline_at deadlineAt, t.estimate_minutes estimateMinutes,
            t.done_at doneAt, t.cancelled_at cancelledAt, t.archived_at archivedAt, tm.name team, t.created_at createdAt, t.updated_at updatedAt
       FROM tasks t LEFT JOIN teams tm ON tm.id=t.team_id WHERE t.owner_id=? ORDER BY t.id`, userId,
  ).map(({ id, important, ...t }) => ({
    ...t,
    important: important === 1,
    labels: (labelsOf.all(id) as { name: string }[]).map((l) => l.name),
    reminders: remindersOf.all(id, userId),
    checklist: (checklistOf.all(id) as { text: string; done: number; doneAt: string | null }[]).map((c) => ({ ...c, done: c.done === 1 })),
  }));
  const msgOf = db.prepare("SELECT body, created_at createdAt, (author_id = ?) mine FROM ticket_messages WHERE ticket_id=? ORDER BY id");
  const tickets = all<{ id: number; subject: string; category: string; status: string; createdAt: string }>(
    "SELECT id, subject, category, status, created_at createdAt FROM tickets WHERE author_id=? ORDER BY id", userId,
  ).map(({ id, ...k }) => ({ ...k, messages: (msgOf.all(userId, id) as { body: string; createdAt: string; mine: number }[]).map((m) => ({ ...m, mine: m.mine === 1 })) }));
  return {
    format: "vaeom-export",
    version: 1,
    exportedAt: now(),
    timezone: timezone(db),
    profile: { username: u.username, firstName: u.first_name, lastName: u.last_name, email: u.email, role: roleOf(u), createdAt: u.created_at },
    preferences: prefs ? (JSON.parse(prefs.data) as unknown) : null,
    labels: all("SELECT name, color, icon, pattern, fill, outline, pattern_color patternColor, text_color text, emoji, created_at createdAt FROM labels WHERE owner_id=? ORDER BY name", userId),
    tasks,
    absences: all("SELECT type, start_date startDate, end_date endDate, period, note, created_at createdAt FROM absences WHERE user_id=? ORDER BY start_date", userId),
    teams: all("SELECT t.name, m.role FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=? ORDER BY t.name", userId),
    // Tâches d'équipe qui lui sont attribuées : sa propre réponse (état, date qu'elle propose), sans l'identité des autres.
    assignments: all(
      `SELECT k.title task, tm.name team, x.state, x.assigned_at assignedAt, x.state_at stateAt,
              CASE WHEN x.prop_by = x.user_id THEN x.prop_date END proposedDate, CASE WHEN x.prop_by = x.user_id THEN x.prop_start END proposedStart,
              CASE WHEN x.prop_by = x.user_id THEN x.prop_end END proposedEnd
         FROM task_assignees x JOIN tasks k ON k.id=x.task_id LEFT JOIN teams tm ON tm.id=k.team_id WHERE x.user_id=? ORDER BY x.assigned_at`, userId,
    ),
    tickets,
  };
}
