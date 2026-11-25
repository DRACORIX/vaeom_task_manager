import { ARCHIVE_DELAYS, type ArchiveDelay } from "@vaeom/shared";
import type { Db } from "./db.js";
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

/** Archive les tâches dont le délai est écoulé. Renvoie le nombre de tâches archivées. Idempotent. */
export function sweepArchives(db: Db, at = new Date()): number {
  const t = at.getTime();
  const before = (id: ArchiveDelay) => new Date(t - delayMs(id)).toISOString();
  // Parcours de l'index partiel tasks_to_archive (terminées, non archivées, délai commencé) ; le délai de chaque
  // propriétaire est lu dans ses préférences (JSON) : une valeur absente ou illisible vaut le défaut « 1 semaine ».
  const stmt = db.prepare(`UPDATE tasks SET archived_at = ?1 WHERE id IN (
    SELECT t.id FROM tasks t LEFT JOIN user_prefs p ON p.user_id = t.owner_id
    WHERE t.archived_at IS NULL AND t.archive_from IS NOT NULL AND t.archive_from <= ?1
      AND (t.status = 'fait' OR t.cancelled_at IS NOT NULL)
      AND t.archive_from <= CASE CASE WHEN json_valid(p.data) THEN json_extract(p.data, '$.archiveAfter') END
        WHEN 'immediat' THEN ?1 WHEN '1h' THEN ?2 WHEN '1j' THEN ?3 WHEN '1mois' THEN ?5 ELSE ?4 END
    LIMIT ${BATCH})`);
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = Number(stmt.run(at.toISOString(), before("1h"), before("1j"), before("1sem"), before("1mois")).changes);
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/**
 * Après un changement d'état d'une tâche (même transaction) : terminée → le délai commence (archivage immédiat
 * si c'est la règle du propriétaire) ; rouverte → plus de délai et plus d'archive.
 */
export function archiveTransition(db: Db, taskId: number, ownerId: number, wasClosed: boolean, isClosed: boolean, ts: string) {
  if (!wasClosed && isClosed) {
    const now = prefsOf(db, ownerId).archiveAfter === "immediat";
    db.prepare("UPDATE tasks SET archive_from=?, archived_at=? WHERE id=?").run(ts, now ? ts : null, taskId);
  } else if (wasClosed && !isClosed) {
    db.prepare("UPDATE tasks SET archive_from=NULL, archived_at=NULL WHERE id=?").run(taskId);
  }
}

/**
 * Restaurer = sortir de l'archive sans changer l'état (fait/annulée) ; le délai repart de la restauration
 * (au moins RESTORE_GRACE_MS si le propriétaire archive immédiatement). Renvoie false si la tâche n'était pas archivée.
 */
export function restoreArchived(db: Db, taskId: number, ownerId: number, at = new Date()): boolean {
  const from = new Date(at.getTime() + Math.max(0, RESTORE_GRACE_MS - delayMs(prefsOf(db, ownerId).archiveAfter))).toISOString();
  return Number(db.prepare("UPDATE tasks SET archived_at=NULL, archive_from=?, updated_at=? WHERE id=? AND archived_at IS NOT NULL").run(from, at.toISOString(), taskId).changes) === 1;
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
