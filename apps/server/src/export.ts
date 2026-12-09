import { roleOf } from "./security.js";
import type { Db } from "./db.js";
import { now } from "./db.js";
import { timezone } from "./settings.js";

/**
 * Qui demande l'export :
 * - « soi » : la personne elle-même, export complet de ses données ;
 * - « gestion » : un administrateur ou un sous-administrateur pour la personne (S-13). Ses tâches PERSONNELLES sont
 *   complètes ; ses tâches d'ÉQUIPE et ses attributions sont réduites à des identifiants (numéro de tâche, d'équipe,
 *   dates techniques) : leur contenu (titre, notes, liste de contrôle, souvent écrits à plusieurs) appartient à l'équipe,
 *   et la gestion n'a aucun droit sur les tâches des équipes (ADR-004).
 */
export type ExportScope = "soi" | "gestion";

type TaskRow = {
  id: number; team_id: number | null; title: string; description: string; status: string; important: number; date: string | null;
  startAt: string | null; endAt: string | null; deadlineDate: string | null; deadlineAt: string | null; estimateMinutes: number | null;
  doneAt: string | null; cancelledAt: string | null; archivedAt: string | null; team: string | null; createdAt: string; updatedAt: string;
};

/** Regroupe des lignes par tâche (ou ticket), dans l'ordre de lecture. */
function groupBy<T extends Record<string, unknown>, K extends keyof T>(rows: T[], key: K): Map<T[K], Omit<T, K>[]> {
  const m = new Map<T[K], Omit<T, K>[]>();
  for (const r of rows) {
    const { [key]: k, ...rest } = r;
    const list = m.get(k as T[K]);
    if (list) list.push(rest);
    else m.set(k as T[K], [rest]);
  }
  return m;
}

/**
 * Données d'une personne (RGPD, droit d'accès et à la portabilité) : profil, préférences, étiquettes, tâches dont elle
 * est l'auteur (avec étiquettes, rappels et liste de contrôle), attributions reçues (sa réponse), absences, demandes de
 * support. Jamais de haché de mot de passe, de session ni de donnée d'une autre personne (messages du support : les
 * siens et les réponses reçues, sans l'identité de qui a répondu).
 * Requêtes groupées (une par sorte de donnée, jamais une par tâche) : le coût ne croît pas avec le nombre d'allers-retours.
 * Les tâches sont produites une à une (itérateur) : exportUserJson les sérialise au fil de l'eau.
 */
function collect(db: Db, userId: number, scope: ExportScope) {
  const all = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p) as T[];
  const full = scope === "soi";
  const u = db.prepare("SELECT username, first_name, last_name, email, role, sub_admin, created_at FROM users WHERE id=?").get(userId) as
    { username: string; first_name: string; last_name: string; email: string | null; role: string; sub_admin: number; created_at: string };
  const prefs = db.prepare("SELECT data FROM user_prefs WHERE user_id=?").get(userId) as { data: string } | undefined;
  // Tâches exportées en entier : toutes (soi), ou seulement les personnelles (gestion).
  const fullTask = full ? "" : " AND t.team_id IS NULL";
  // Étiquettes d'équipe exportées seulement si la personne est encore membre avec « voir ».
  const labels = groupBy(all<{ task_id: number; name: string }>(
    `SELECT tl.task_id, l.name FROM task_labels tl JOIN tasks t ON t.id = tl.task_id JOIN labels l ON l.id = tl.label_id
      WHERE t.owner_id = ?1${fullTask}
        AND (l.team_id IS NULL OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = l.team_id AND m.user_id = ?1 AND (m.perms & 1) = 1))
      ORDER BY tl.task_id, l.name`, userId), "task_id");
  const reminders = groupBy(all<Record<string, unknown> & { task_id: number }>(
    `SELECT r.task_id, r.anchor, r.offset_minutes offsetMinutes, r.at_local at, r.repeat_every repeat, r.repeat_until until, r.urgency, r.fire_at fireAt, r.dismissed_at dismissedAt
       FROM reminders r JOIN tasks t ON t.id = r.task_id WHERE r.user_id = ?1 AND t.owner_id = ?1${fullTask} ORDER BY r.task_id, r.id`, userId), "task_id");
  const checklists = groupBy(all<{ task_id: number; text: string; done: number; doneAt: string | null }>(
    `SELECT c.task_id, c.text, c.done, c.done_at doneAt FROM task_checklist_items c JOIN tasks t ON t.id = c.task_id
      WHERE t.owner_id = ?${fullTask} ORDER BY c.task_id, c.position`, userId), "task_id");
  // Créneaux détaillés (ADR-011) des tâches à plusieurs créneaux ; les autres exportent leur créneau unique (startAt, endAt).
  const slots = groupBy(all<{ task_id: number; startAt: string; endAt: string }>(
    `SELECT s.task_id, s.start_at startAt, s.end_at endAt FROM task_slots s JOIN tasks t ON t.id = s.task_id
      WHERE t.owner_id = ?${fullTask} ORDER BY s.task_id, s.position`, userId), "task_id");
  const taskRows = db.prepare(
    `SELECT t.id, t.team_id, t.title, t.description, t.status, t.important, t.due_date date, t.start_at startAt, t.end_at endAt,
            t.deadline_date deadlineDate, t.deadline_at deadlineAt, t.estimate_minutes estimateMinutes,
            t.done_at doneAt, t.cancelled_at cancelledAt, t.archived_at archivedAt, tm.name team, t.created_at createdAt, t.updated_at updatedAt
       FROM tasks t LEFT JOIN teams tm ON tm.id=t.team_id WHERE t.owner_id=? ORDER BY t.id`,
  );
  function* tasks() {
    for (const r of taskRows.iterate(userId) as Iterable<TaskRow>) {
      if (!full && r.team_id !== null) {
        // Tâche d'équipe vue par la gestion : identifiants seulement.
        yield { id: r.id, teamId: r.team_id, createdAt: r.createdAt, updatedAt: r.updatedAt, contentOmitted: true };
        continue;
      }
      const { id, important, team_id: _team, ...t } = r;
      yield {
        ...t,
        important: important === 1,
        // Toujours présent (ajout compatible : les lecteurs d'avant l'ignorent) ; startAt / endAt restent l'enveloppe.
        slots: slots.get(id) ?? (t.startAt ? [{ startAt: t.startAt, endAt: t.endAt }] : []),
        labels: (labels.get(id) ?? []).map((l) => l.name),
        reminders: reminders.get(id) ?? [],
        checklist: (checklists.get(id) ?? []).map((c) => ({ ...c, done: c.done === 1 })),
      };
    }
  }
  const messages = groupBy(all<{ ticket_id: number; body: string; createdAt: string; mine: number }>(
    `SELECT m.ticket_id, m.body, m.created_at createdAt, (m.author_id = ?1) mine FROM ticket_messages m JOIN tickets k ON k.id = m.ticket_id
      WHERE k.author_id = ?1 ORDER BY m.ticket_id, m.id`, userId), "ticket_id");
  const tickets = all<{ id: number; subject: string; category: string; status: string; createdAt: string }>(
    "SELECT id, subject, category, status, created_at createdAt FROM tickets WHERE author_id=? ORDER BY id", userId,
  ).map(({ id, ...k }) => ({ ...k, messages: (messages.get(id) ?? []).map((m) => ({ ...m, mine: m.mine === 1 })) }));
  const head = {
    format: "vaeom-export",
    version: 1,
    exportedAt: now(),
    timezone: timezone(db),
    scope,
    profile: { username: u.username, firstName: u.first_name, lastName: u.last_name, email: u.email, role: roleOf(u), createdAt: u.created_at },
    preferences: prefs ? (JSON.parse(prefs.data) as unknown) : null,
    // Filtres enregistrés de la liste des tâches (critères tels qu'enregistrés : identifiants d'étiquettes) ; team =
    // environnement (null : « Mes tâches »). Équipe quittée (ou droit « voir » retiré) : son nom actuel n'est pas donné.
    taskFilters: all<{ name: string; team: string | null; criteria: string; isDefault: number; createdAt: string }>(
      `SELECT f.name, CASE WHEN f.team_id IS NULL THEN NULL
          WHEN EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = f.team_id AND m.user_id = f.user_id AND (m.perms & 1) = 1) THEN tm.name
          ELSE '(équipe quittée)' END team,
        f.criteria, f.is_default isDefault, f.created_at createdAt FROM task_filters f LEFT JOIN teams tm ON tm.id = f.team_id WHERE f.user_id=? ORDER BY f.id`, userId)
      .map((f) => ({ ...f, criteria: JSON.parse(f.criteria) as unknown, isDefault: f.isDefault === 1 })),
    labels: all("SELECT name, color, icon, pattern, fill, outline, pattern_color patternColor, text_color text, emoji, created_at createdAt FROM labels WHERE owner_id=? ORDER BY name", userId),
  };
  const tail = {
    absences: all("SELECT type, start_date startDate, end_date endDate, period, note, created_at createdAt FROM absences WHERE user_id=? ORDER BY start_date", userId),
    teams: all("SELECT t.name, m.role FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=? ORDER BY t.name", userId),
    // Tâches d'équipe qui lui sont attribuées : sa propre réponse (état, date qu'elle propose), sans l'identité des autres ;
    // pour la gestion, sans le titre de la tâche (numéro de tâche et d'équipe seulement).
    assignments: all(
      `SELECT ${full ? "k.title task, tm.name team," : "x.task_id taskId, k.team_id teamId,"} x.state, x.assigned_at assignedAt, x.state_at stateAt,
              CASE WHEN x.prop_by = x.user_id THEN x.prop_date END proposedDate, CASE WHEN x.prop_by = x.user_id THEN x.prop_start END proposedStart,
              CASE WHEN x.prop_by = x.user_id THEN x.prop_end END proposedEnd
         FROM task_assignees x JOIN tasks k ON k.id=x.task_id LEFT JOIN teams tm ON tm.id=k.team_id WHERE x.user_id=? ORDER BY x.assigned_at`, userId,
    ),
    tickets,
  };
  return { head, tasks, tail };
}

/** Export sous forme d'objet (petits volumes, tests). */
export function exportUser(db: Db, userId: number, scope: ExportScope = "soi") {
  const { head, tasks, tail } = collect(db, userId, scope);
  return { ...head, tasks: [...tasks()], ...tail };
}

/**
 * Même export, en morceaux de JSON produits au fil de l'eau (une tâche à la fois) : la réponse peut partir en flux
 * (Readable.from) sans construire en mémoire un objet de toutes les tâches ni une chaîne géante. Le texte assemblé est
 * identique à JSON.stringify(exportUser(...)).
 */
export function* exportUserJson(db: Db, userId: number, scope: ExportScope = "soi"): Generator<string> {
  const { head, tasks, tail } = collect(db, userId, scope);
  const h = JSON.stringify(head);
  yield `${h.slice(0, -1)},"tasks":[`;
  let first = true;
  for (const t of tasks()) {
    yield `${first ? "" : ","}${JSON.stringify(t)}`;
    first = false;
  }
  yield `],${JSON.stringify(tail).slice(1)}`;
}
