import { ARCHIVE_DELAYS, type ArchiveDelay } from "@vaeom/shared";
import type { Db } from "./db.js";
import { hubOf, publish } from "./events.js";
import { prefsOf } from "./prefs.js";

/**
 * Archivage des tâches terminées (faites ou annulées), décidé par le serveur seul.
 * - archive_from : début du délai (passage à « fait »/« annulée », ou restauration) ; NULL = tâche ouverte.
 * - Délai : préférence « archiveAfter » du PROPRIÉTAIRE (auteur) de la tâche, y compris pour une tâche d'équipe.
 * - Une tâche est archivée quand archive_from + délai <= maintenant : balayage périodique par lots bornés,
 *   ou immédiatement à la transition si le propriétaire a choisi « immédiatement ».
 * - Rouvrir la tâche (ni faite ni annulée) l'efface de l'archive.
 */

const BATCH = 500; // lignes par instruction : verrou d'écriture tenu très peu de temps
const MAX_BATCHES = 20; // au plus 10 000 tâches par passage ; le reste au passage suivant
/** Une tâche restaurée reste visible au moins ce temps, même si son propriétaire archive « immédiatement ». */
export const RESTORE_GRACE_MS = 3_600_000;

const delayMs = (id: ArchiveDelay) => ARCHIVE_DELAYS.find((d) => d.id === id)!.ms;

/**
 * Personnes qui voient ces tâches : propriétaire, membres de l'équipe avec « voir », personnes attribuées et partages
 * acceptés avec « voir » d'un calendrier personnel. Une seule requête pour tout le lot (pas de N+1), chaque branche indexée.
 */
export function concernedBy(db: Db, taskIds: number[]): number[] {
  if (!taskIds.length) return [];
  const rows = db.prepare(`WITH ids(id) AS (SELECT value FROM json_each(?1))
    SELECT t.owner_id u FROM tasks t WHERE t.id IN ids
    UNION SELECT m.user_id FROM tasks t JOIN team_members m ON m.team_id = t.team_id WHERE t.id IN ids AND (m.perms & 1) = 1
    UNION SELECT x.user_id FROM task_assignees x WHERE x.task_id IN ids
    UNION SELECT s.grantee_id FROM tasks t JOIN calendar_shares s ON s.owner_id = t.owner_id
      WHERE t.id IN ids AND +t.team_id IS NULL AND s.accepted_at IS NOT NULL AND (s.perms & 1) = 1`).all(JSON.stringify(taskIds)) as { u: number }[];
  return rows.map((r) => r.u);
}

/**
 * Temps réel : les listes de ces tâches changent ; un seul signal par personne. Rien si personne n'écoute. Les routes
 * sont signalées par signals.ts (après la réponse) ; ici, ce qui se passe hors requête (balayage des archives).
 */
export function signalTasks(db: Db, taskIds: number[]) {
  if (!taskIds.length || !hubOf(db)?.size) return;
  publish(db, concernedBy(db, taskIds), { type: "tasks" });
}

/** Archive les tâches dont le délai est écoulé. Renvoie le nombre de tâches archivées. Idempotent. */
export function sweepArchives(db: Db, at = new Date()): number {
  const t = at.getTime();
  const before = (id: ArchiveDelay) => new Date(t - delayMs(id)).toISOString();
  // Parcours de l'index partiel tasks_to_archive (terminées, non archivées, délai commencé) ; le délai de chaque
  // propriétaire est lu dans ses préférences (JSON) : une valeur absente ou illisible vaut le défaut « 1 semaine ».
  // Archivée par le temps, pas par une personne : archived_by reste NULL (personne n'a de droit de restauration à ce titre).
  const stmt = db.prepare(`UPDATE tasks SET archived_at = ?1, archived_by = NULL WHERE id IN (
    SELECT t.id FROM tasks t LEFT JOIN user_prefs p ON p.user_id = t.owner_id
    WHERE t.archived_at IS NULL AND t.archive_from IS NOT NULL AND t.archive_from <= ?1
      AND (t.status = 'fait' OR t.cancelled_at IS NOT NULL)
      AND t.archive_from <= CASE CASE WHEN json_valid(p.data) THEN json_extract(p.data, '$.archiveAfter') END
        WHEN 'immediat' THEN ?1 WHEN '1h' THEN ?2 WHEN '1j' THEN ?3 WHEN '1mois' THEN ?5 ELSE ?4 END
    LIMIT ${BATCH}) RETURNING id`);
  const archived: number[] = [];
  for (let i = 0; i < MAX_BATCHES; i++) {
    const rows = stmt.all(at.toISOString(), before("1h"), before("1j"), before("1sem"), before("1mois")) as { id: number }[];
    for (const r of rows) archived.push(r.id);
    if (rows.length < BATCH) break;
  }
  // Un seul signal par passage et par personne concernée, calculé pour tout le passage en une requête.
  signalTasks(db, archived);
  return archived.length;
}

/**
 * Après un changement d'état d'une tâche (même transaction) : terminée → le délai commence (archivage immédiat
 * si c'est la règle du propriétaire) ; rouverte → plus de délai et plus d'archive. `by` : personne dont l'action change
 * l'état ; archivée aussitôt, c'est elle qui l'a archivée (archived_by : elle pourra la restaurer), seulement si elle
 * en a le droit (`mayArchive` : l'auteur, ou le droit « Archiver ») ; sinon l'archivage est celui de la règle de
 * l'auteur, comme par le balayage (archived_by NULL : il ne donne à personne le droit de restaurer).
 */
export function archiveTransition(db: Db, t: { taskId: number; ownerId: number; by: number; mayArchive?: boolean }, wasClosed: boolean, isClosed: boolean, ts: string) {
  if (!wasClosed && isClosed) {
    const now = prefsOf(db, t.ownerId).archiveAfter === "immediat";
    const by = now && t.mayArchive !== false ? t.by : null;
    // Déjà archivée à la main (encore ouverte) : elle le reste, avec son auteur (SET lit les valeurs d'avant).
    db.prepare("UPDATE tasks SET archive_from=?1, archived_at=coalesce(archived_at, ?2), archived_by = CASE WHEN archived_at IS NULL THEN ?3 ELSE archived_by END WHERE id=?4")
      .run(ts, now ? ts : null, by, t.taskId);
  } else if (wasClosed && !isClosed) {
    // Rouverte : plus de délai (une tâche archivée est en lecture seule : on la restaure avant de la rouvrir).
    db.prepare("UPDATE tasks SET archived_at=NULL, archive_from=NULL, archived_by=NULL WHERE id=?").run(t.taskId);
  }
}

/**
 * Restaurer = sortir de l'archive sans changer l'état (fait/annulée) ; pour une tâche terminée, le délai repart de la restauration
 * (au moins RESTORE_GRACE_MS si le propriétaire archive immédiatement). Renvoie false si la tâche n'était pas archivée.
 */
export function restoreArchived(db: Db, taskId: number, ownerId: number, at = new Date()): boolean {
  const from = new Date(at.getTime() + Math.max(0, RESTORE_GRACE_MS - delayMs(prefsOf(db, ownerId).archiveAfter))).toISOString();
  // Tâche ouverte (archivée à la main) : pas de délai, le balayage ne la reprend pas.
  const ok = Number(db.prepare(`UPDATE tasks SET archived_at=NULL, archived_by=NULL, archive_from = CASE WHEN status = 'fait' OR cancelled_at IS NOT NULL THEN ? END, updated_at=?
    WHERE id=? AND archived_at IS NOT NULL`).run(from, at.toISOString(), taskId).changes) === 1;
  if (ok) {
    // La notification « tâche archivée » encore non lue n'a plus d'objet : elle disparaît de chaque cloche.
    const told = db.prepare("DELETE FROM notifications WHERE task_id=? AND kind='archivee' AND read_at IS NULL RETURNING user_id").all(taskId) as { user_id: number }[];
    if (told.length) publish(db, told.map((n) => n.user_id), { type: "notifications" });
  }
  return ok;
}

/** Balayage périodique (service web uniquement). Une erreur est journalisée, jamais fatale. */
export function startArchiveSweeper(db: Db, onError: (e: unknown) => void, everyMs = 60_000) {
  const run = () => {
    try {
      sweepArchives(db);
    } catch (e) {
      onError(e);
    }
  };
  run();
  const h = setInterval(run, everyMs);
  h.unref();
  return () => clearInterval(h);
}
