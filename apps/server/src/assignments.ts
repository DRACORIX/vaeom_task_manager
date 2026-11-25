import type { Db } from "./db.js";

// Membre actif de l'équipe de la tâche `t`, avec « voir » (bit 1).
const ACTIVE_MEMBER = (who: string) => `EXISTS (SELECT 1 FROM team_members m JOIN users u ON u.id = m.user_id
  WHERE m.team_id = t.team_id AND m.user_id = ${who} AND (m.perms & 1) = 1 AND u.disabled_at IS NULL)`;

/** Limite du balayage : une tâche, ou les tâches d'une équipe ; sans limite, toutes les attributions. */
export type SweepScope = { taskId?: number; teamId?: number };

/**
 * Remet les attributions (table task_assignees) en cohérence après un changement d'équipe ou de compte (retrait d'un
 * membre, perte de « voir », compte désactivé ou supprimé, équipe supprimée, tâche devenue personnelle) :
 * - une personne attribuée qui n'est plus membre active avec « voir » perd son attribution (les autres gardent la leur) ;
 * - la personne qui a attribué ne l'est plus → l'auteur de la tâche devient l'autre partie ;
 * - l'auteur d'une contre-proposition n'est plus une des deux parties → la proposition est retirée.
 * Appelé dans la même transaction que le changement (idempotent). Une requête par règle, jointures sur clés primaires ;
 * limité à une tâche ou à une équipe quand l'appelant le sait.
 */
export function sweepAssignments(db: Db, scope: SweepScope = {}) {
  const where = scope.taskId ? "t.id = ?" : scope.teamId ? "t.team_id = ?" : "1";
  const arg = scope.taskId ?? scope.teamId;
  const args = arg ? [arg] : [];
  const tasks = `SELECT x.task_id FROM task_assignees x JOIN tasks t ON t.id = x.task_id WHERE ${where}`;
  db.prepare(`DELETE FROM task_assignees WHERE (task_id, user_id) IN (
      SELECT x.task_id, x.user_id FROM task_assignees x JOIN tasks t ON t.id = x.task_id
      WHERE ${where} AND (t.team_id IS NULL OR NOT ${ACTIVE_MEMBER("x.user_id")}))`).run(...args);
  db.prepare(`UPDATE task_assignees SET assigned_by = NULL WHERE assigned_by IS NOT NULL AND task_id IN (${tasks})
      AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_assignees.task_id AND ${ACTIVE_MEMBER("task_assignees.assigned_by")})`).run(...args);
  db.prepare(`UPDATE task_assignees SET prop_date = NULL, prop_start = NULL, prop_end = NULL, prop_by = NULL
      WHERE prop_date IS NOT NULL AND task_id IN (${tasks})
      AND (prop_by IS NULL OR (prop_by <> user_id AND prop_by <> coalesce(assigned_by, (SELECT owner_id FROM tasks WHERE id = task_assignees.task_id))))`).run(...args);
}
