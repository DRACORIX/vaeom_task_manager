import { ALL_PERMS, hasPerm } from "@vaeom/shared";
import type { Db } from "./db.js";
import { HttpError } from "./http.js";

/**
 * Visibilité d'une tâche (ADR-004), en SQL, pour une personne donnée par une colonne ou un paramètre (`u`) : ses tâches
 * personnelles ; une tâche d'équipe seulement si elle est membre avec « voir » (l'auteur sorti de l'équipe ne la voit
 * plus) ; une tâche personnelle d'une autre personne qui lui a partagé son calendrier (partage accepté, « voir »).
 * Même règle que la requête des tâches (tasks.ts, SELECT) ; sert aux rappels et aux notifications.
 */
export const visibleToSql = (t: string, u: string) => `(
  (${t}.team_id IS NULL AND ${t}.owner_id = ${u})
  OR (${t}.team_id IS NOT NULL AND EXISTS (SELECT 1 FROM team_members vm WHERE vm.team_id = ${t}.team_id AND vm.user_id = ${u} AND (vm.perms & 1) = 1))
  OR (${t}.team_id IS NULL AND EXISTS (SELECT 1 FROM calendar_shares vs WHERE vs.owner_id = ${t}.owner_id AND vs.grantee_id = ${u} AND vs.accepted_at IS NOT NULL AND (vs.perms & 1) = 1)))`;

/**
 * Perte d'accès (retrait d'une équipe, perte de « voir », équipe supprimée, partage retiré, tâche changée de calendrier) :
 * les rappels que ces personnes avaient posés sur des tâches qu'elles ne voient plus sont supprimés (ils montraient le
 * titre et la date à jour). Portée : des personnes (index reminders_user_fire) ou des tâches. Dans la transaction de
 * l'appelant. Rend le nombre de rappels supprimés.
 */
export function purgeReminders(db: Db, scope: { userIds?: number[]; taskIds?: number[] }): number {
  const cond: string[] = [];
  const args: string[] = [];
  if (scope.userIds?.length) {
    cond.push("r.user_id IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(scope.userIds));
  }
  if (scope.taskIds?.length) {
    cond.push("r.task_id IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(scope.taskIds));
  }
  if (!cond.length) return 0;
  return Number(db.prepare(`DELETE FROM reminders WHERE id IN (SELECT r.id FROM reminders r JOIN tasks t ON t.id = r.task_id
    WHERE ${cond.join(" AND ")} AND NOT ${visibleToSql("t", "r.user_id")})`).run(...args).changes);
}

/**
 * Droits sur une tâche (ADR-004), calculés par le serveur seul. `perms` = droits de la personne dans l'équipe de la tâche
 * (tâche d'équipe) ou du partage accepté (tâche personnelle d'un autre), tels que lus par la requête de visibilité.
 * `archived_by` = personne dont l'action a archivé la tâche (bouton « Archiver », ou passage à « fait »/« annulée »
 * archivé aussitôt) ; NULL si c'est le balayage périodique.
 */
type RightsRow = { owner_id: number; team_id: number | null; perms: number | null; archived_at: string | null; archived_by?: number | null };

/** Droits effectifs : l'auteur a tout ; sinon ceux de son rôle dans l'équipe, ou ceux du partage de calendrier. */
export const permsOf = (r: RightsRow, uid: number) => (r.owner_id === uid ? ALL_PERMS : (r.perms ?? 0));

const ARCHIVED = "Tâche archivée : restaurez-la d'abord";
/** Tâche archivée = lecture seule : toute modification est refusée tant qu'elle n'est pas restaurée (409). */
export function notArchived(r: RightsRow) {
  if (r.archived_at) throw new HttpError(409, ARCHIVED);
}

/**
 * Tâche d'équipe : la sienne avec « Ajouter » (ou le droit visé) ; celle d'un autre avec le droit visé seulement,
 * « Modifier » n'y suffit pas (décision du 2026-11-30) :
 * - supprimer, annuler (ou rétablir) : « Supprimer, annuler » (bit 16) ;
 * - archiver, restaurer : « Archiver, restaurer » (bit 128).
 * Tâche personnelle : règles d'avant (supprimer = « Supprimer », annuler, archiver et restaurer = « Modifier » ; l'auteur a tout).
 */
function teamRight(r: RightsRow, uid: number, perm: "supprimer" | "archiver") {
  const tp = r.perms ?? 0;
  return hasPerm(tp, perm) || (r.owner_id === uid && hasPerm(tp, "ajouter"));
}
export const canDeleteOf = (r: RightsRow, uid: number) => (r.team_id !== null ? teamRight(r, uid, "supprimer") : hasPerm(permsOf(r, uid), "supprimer"));
export const canCancelOf = (r: RightsRow, uid: number) => !r.archived_at && (r.team_id !== null ? teamRight(r, uid, "supprimer") : hasPerm(permsOf(r, uid), "modifier"));
export const canArchiveOf = (r: RightsRow, uid: number) => !r.archived_at && (r.team_id !== null ? teamRight(r, uid, "archiver") : hasPerm(permsOf(r, uid), "modifier"));
/**
 * Restaurer (sortir des archives) : même droit qu'archiver (décision du 2026-11-26) ; en plus, la personne qui l'a archivée
 * la restaure toujours (décision du 2026-11-30), tant qu'elle la voit encore : `perms` doit contenir « voir » (sortie de
 * l'équipe, ou réduite à rien, elle ne la restaure plus ; la ligne vient de la requête de visibilité).
 */
export const canRestoreOf = (r: RightsRow, uid: number) =>
  !!r.archived_at && ((r.team_id !== null ? teamRight(r, uid, "archiver") : hasPerm(permsOf(r, uid), "modifier")) || (r.archived_by === uid && hasPerm(r.perms ?? 0, "voir")));
/** Peut cocher : qui peut modifier la tâche, ou une personne attribuée (comme pour la marquer « fait ») ; jamais archivée. */
export const canCheckOf = (r: RightsRow, uid: number, isAssignee: boolean) => !r.archived_at && (hasPerm(permsOf(r, uid), "modifier") || isAssignee);

/**
 * Gérer une série (ADR-009), même règle que pour ses tâches :
 * - série personnelle : son propriétaire seul ;
 * - série d'équipe, auteur : « Ajouter » dans l'équipe pour tout (modifier les suivantes, supprimer, arrêter) ;
 * - série d'équipe d'un autre : supprimer ou arrêter = « Supprimer » ; « et les suivantes » retire des occurrences
 *   (fin raccourcie, moins de dates) : « Modifier » + « Ajouter » + « Supprimer ».
 * `teamPerms` = droits de uid dans l'équipe de la série (0 s'il n'en est plus membre actif).
 */
export function seriesRightsOf(s: { owner_id: number; team_id: number | null }, uid: number, teamPerms: number) {
  if (s.team_id === null) return { canEdit: s.owner_id === uid, canDelete: s.owner_id === uid };
  if (s.owner_id === uid) {
    const add = hasPerm(teamPerms, "ajouter");
    return { canEdit: add, canDelete: add };
  }
  const del = hasPerm(teamPerms, "supprimer");
  return { canEdit: del && hasPerm(teamPerms, "modifier") && hasPerm(teamPerms, "ajouter"), canDelete: del };
}

/** Indicateurs envoyés au client (il ne fait qu'afficher ; chaque route revérifie). */
export function flagsOf(r: RightsRow, uid: number, isAssignee: boolean) {
  const p = permsOf(r, uid);
  const open = !r.archived_at;
  return {
    canEdit: open && hasPerm(p, "modifier"),
    canReschedule: open && hasPerm(p, "replanifier"),
    canDelete: canDeleteOf(r, uid),
    canLabel: open && (r.team_id ? hasPerm(p, "modifier") : r.owner_id === uid),
    canCheck: canCheckOf(r, uid, isAssignee),
    canArchive: canArchiveOf(r, uid),
    canCancel: canCancelOf(r, uid),
    canRestore: canRestoreOf(r, uid),
  };
}

export const STRONG_DENIED = "Droit insuffisant : supprimer ou annuler la tâche d'une autre personne demande le droit « Supprimer, annuler » ; la vôtre, le droit « Ajouter »";
export const ARCHIVE_DENIED = "Droit insuffisant : archiver ou restaurer la tâche d'une autre personne demande le droit « Archiver, restaurer » ; la vôtre, le droit « Ajouter »";
