import type { Db } from "./db.js";

// Membre actif de l'équipe de la tâche, avec « voir » (bit 1).
const ACTIVE_MEMBER = (col: string) => `EXISTS (SELECT 1 FROM team_members m JOIN users u ON u.id = m.user_id
  WHERE m.team_id = tasks.team_id AND m.user_id = tasks.${col} AND (m.perms & 1) = 1 AND u.disabled_at IS NULL)`;

/**
 * Remet les attributions en cohérence après un changement d'équipe ou de compte (retrait d'un membre, perte de « voir »,
 * compte désactivé ou supprimé, équipe supprimée, tâche devenue personnelle) :
 * - la personne attribuée n'est plus membre active avec « voir » → plus d'attribution ;
 * - la personne qui a attribué ne l'est plus → l'auteur devient l'autre partie ;
 * - l'auteur d'une contre-proposition a disparu → la proposition est retirée.
 * Appelé dans la même transaction que le changement (idempotent, indexé sur assignee_id).
 */
export function sweepAssignments(db: Db) {
  db.exec(`
    UPDATE tasks SET assignee_id = NULL, assigned_by = NULL, assign_state = NULL, prop_date = NULL, prop_start = NULL, prop_end = NULL, prop_by = NULL
      WHERE (assignee_id IS NOT NULL OR assign_state IS NOT NULL) AND (assignee_id IS NULL OR team_id IS NULL OR NOT ${ACTIVE_MEMBER("assignee_id")});
    UPDATE tasks SET assigned_by = NULL WHERE assigned_by IS NOT NULL AND NOT ${ACTIVE_MEMBER("assigned_by")};
    UPDATE tasks SET prop_date = NULL, prop_start = NULL, prop_end = NULL, prop_by = NULL
      WHERE prop_date IS NOT NULL AND (prop_by IS NULL OR (prop_by <> assignee_id AND prop_by <> coalesce(assigned_by, owner_id)));`);
}
