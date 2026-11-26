import { ALL_PERMS, hasPerm } from "@vaeom/shared";
import { HttpError } from "./http.js";

/**
 * Droits sur une tâche (ADR-004), calculés par le serveur seul. `perms` = droits de la personne dans l'équipe de la tâche
 * (tâche d'équipe) ou du partage accepté (tâche personnelle d'un autre), tels que lus par la requête de visibilité.
 */
export type RightsRow = { owner_id: number; team_id: number | null; perms: number | null; archived_at: string | null };

/** Droits effectifs : l'auteur a tout ; sinon ceux de son rôle dans l'équipe, ou ceux du partage de calendrier. */
export const permsOf = (r: RightsRow, uid: number) => (r.owner_id === uid ? ALL_PERMS : (r.perms ?? 0));

export const ARCHIVED = "Tâche archivée : restaurez-la d'abord";
/** Tâche archivée = lecture seule : toute modification est refusée tant qu'elle n'est pas restaurée (409). */
export function notArchived(r: RightsRow) {
  if (r.archived_at) throw new HttpError(409, ARCHIVED);
}

/**
 * Supprimer, annuler (ou rétablir), archiver :
 * - tâche d'équipe : la sienne avec « Ajouter » (ou « Supprimer ») ; celle d'un autre avec « Supprimer, annuler, archiver »
 *   (bit supprimer) seulement, « Modifier » n'y suffit pas ;
 * - tâche personnelle : règles d'avant (supprimer = « Supprimer », annuler et archiver = « Modifier » ; l'auteur a tout).
 */
function teamStrong(r: RightsRow, uid: number) {
  const tp = r.perms ?? 0;
  return hasPerm(tp, "supprimer") || (r.owner_id === uid && hasPerm(tp, "ajouter"));
}
export const canDeleteOf = (r: RightsRow, uid: number) => (r.team_id !== null ? teamStrong(r, uid) : hasPerm(permsOf(r, uid), "supprimer"));
export const canCancelOf = (r: RightsRow, uid: number) => !r.archived_at && (r.team_id !== null ? teamStrong(r, uid) : hasPerm(permsOf(r, uid), "modifier"));
export const canArchiveOf = canCancelOf;
/** Restaurer (sortir des archives) : même droit qu'archiver, sur une tâche archivée (décision du 2026-11-26). */
export const canRestoreOf = (r: RightsRow, uid: number) => !!r.archived_at && (r.team_id !== null ? teamStrong(r, uid) : hasPerm(permsOf(r, uid), "modifier"));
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

export const STRONG_DENIED = "Droit insuffisant : supprimer, annuler ou archiver la tâche d'une autre personne demande le droit « Supprimer, annuler, archiver » ; la vôtre, le droit « Ajouter »";
