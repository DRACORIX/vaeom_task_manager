# Tutoriel : équipes et droits

Une **équipe** (un service, un groupe de projet…) regroupe des comptes et possède un **calendrier d'équipe** partagé. Ses droits disent ce que chacun peut faire sur ce calendrier.

> Les tâches **personnelles** restent privées dans tous les cas : ni l'administrateur ni le responsable ne les voient (ADR-004).

## Qui fait quoi
| Action | Administrateur | Responsable d'équipe | Membre avec « Gérer les membres » | Membre |
|---|---|---|---|---|
| Créer, renommer, supprimer une équipe | ✓ | | | |
| Nommer ou retirer un responsable | ✓ | | | |
| Ajouter ou retirer des membres | ✓ | ✓ | ✓ | |
| Régler les droits des membres | ✓ | ✓ | ✓ | |
| Utiliser le calendrier de l'équipe | si membre | ✓ (tous les droits) | selon ses droits | selon ses droits |

## Les droits
| Droit | Permet sur le calendrier de l'équipe |
|---|---|
| Voir le calendrier | Voir les tâches de l'équipe dans son agenda |
| Ajouter des tâches | Créer une tâche dans le calendrier de l'équipe |
| Modifier | Changer titre, notes, importance, « faite » |
| Replanifier | Changer la date et les horaires |
| Supprimer | Supprimer une tâche de l'équipe |
| Gérer les membres | Ajouter, retirer des membres et régler leurs droits |

- Cocher un droit coche aussi « Voir », qui est nécessaire à tous les autres.
- Un responsable a tous les droits, et ses cases sont verrouillées.
- **L'auteur** d'une tâche garde toujours tous les droits sur elle.

## 1. Créer une équipe (administrateur)
1. **Administration → Équipes → Nouvelle équipe**.
2. Saisir le nom (« Service juridique »), puis **Créer**.

## 2. Inviter des membres
1. Sélectionner l'équipe dans la liste de gauche.
2. Dans « Inviter quelqu'un », taper au moins 2 lettres du nom ou de l'identifiant.
3. Choisir le rôle (**Membre** ou **Responsable**, administrateur seulement), puis cliquer sur la personne.
4. La personne voit l'invitation en haut de son tableau de bord : **Accepter** ou **Refuser**. Tant qu'elle n'a pas répondu, l'invitation figure dans **Invitations en attente** (bouton **Retirer**).
   - À l'acceptation, un membre reçoit par défaut **Voir** et **Ajouter des tâches**.

## 3. Régler les droits
Cocher ou décocher les cases sur la ligne du membre. L'enregistrement est immédiat et inscrit au journal (« equipe.droits »).

Exemples :
- **Assistant(e)** qui organise l'agenda du service : Voir, Ajouter, Replanifier.
- **Stagiaire** : Voir seulement.
- **Adjoint(e)** du responsable : tous les droits, dont Gérer les membres.

## 4. Responsables
- **Couronne** sur la ligne d'un membre : le nommer responsable, ou le repasser membre (administrateur seulement).
- Un responsable voit l'entrée **Mes équipes** dans le menu et gère ses équipes depuis là.

## 5. Retirer un membre, supprimer une équipe
- **Retirer** (icône sur la ligne) : la personne n'accède plus au calendrier de l'équipe. Ses propres tâches ne bougent pas.
- **Supprimer l'équipe** (administrateur), avec une confirmation : les tâches du calendrier d'équipe **reviennent à leurs auteurs**, en privé. Rien n'est effacé.

## Dans l'agenda
- Créer une tâche d'équipe : **Nouvelle tâche → Calendrier : Équipe X**. Le choix n'apparaît que si vous avez « Ajouter » dans cette équipe.
- Filtrer l'affichage : liste **Tous mes calendriers / Le mien / Équipe X** en haut de l'agenda.
- Repères visuels :
  - les tâches d'équipe ont un liseré gris et le nom de l'équipe ;
  - les tâches personnelles ont un liseré orange.

## Sécurité (pour l'administrateur système)
- Toutes les règles sont appliquées **par le serveur**. Une tâche d'une équipe dont on n'est pas membre répond « introuvable », sans révéler son existence.
- Tests : `apps/server/test/teams.test.ts`.
- Journal : création et suppression d'équipe, invitation (envoyée, retirée, acceptée, refusée), ajout et retrait de membre, changement de droits.

## Version 0.6.0 (2026-11-20) : invitations, désactivation de compte (notes techniques)
- **Migration 9** : `users.disabled_at` (désactivation par l'admin, distincte de `locked_until` anti-force brute) ; table `team_invitations` (unique par équipe et personne).
- **Invitations** : `POST/GET /api/teams/:id/invitations`, `DELETE /api/teams/:id/invitations/:invId` (gestionnaires : admin ou droit « gérer », sinon 403 ou 404) ; `GET /api/invitations/mine` ; `POST /api/invitations/:id/accepter|refuser` (la personne invitée seule, sinon 404). `PUT /api/teams/:id/members/:userId` n'ajoute plus un non-membre que pour l'administrateur ; un responsable reçoit 403 « Invitez la personne ».
- **Comptes** : `POST /api/admin/users/:id/desactiver|reactiver|deverrouiller` ; la désactivation supprime les sessions et les invitations ; `loadSession` ignore un compte désactivé ; la connexion répond 403 seulement après un mot de passe correct.
- **Vérifier** : `npm run verify` (tests `teams.test.ts`, `users.test.ts`).

## Version 0.8.0 (2026-11-22) : partage de calendrier personnel, motif d'absence (notes techniques)
- **Migration 11** : `calendar_shares(owner_id, grantee_id, perms, accepted_at)` unique par paire, propriétaire ≠ invité ; `absence_reason_grants(absence_id, team_id | user_id)` (exactement l'un des deux).
- **Routes** : `GET/POST /api/shares`, `PATCH /api/shares/:id` (propriétaire), `POST /api/shares/:id/accepter` (invité), `DELETE /api/shares/:id` (l'un ou l'autre ; retire aussi les motifs montrés à l'invité, ses rappels et ses étiquettes sur les tâches personnelles partagées). Droits : `(perms & (voir|modifier|replanifier|supprimer)) | voir`.
- **Tâches** : `SELECT` joint `calendar_shares` (accepté, tâche sans équipe) ; `GET /api/tasks?owner=<id>` pour un calendrier partagé ; sans `owner`, seules mes tâches et celles de mes équipes (la charge ne compte pas les calendriers partagés).
- **Absences** : `?owner=<id>` (partage accepté avec « voir », sinon 404). Motif envoyé si absence à moi, ou destinataire `user_id` = moi, ou `team_id` = l'équipe affichée. Entrée `reasonTeams`/`reasonUsers` : mes équipes et mes partages **acceptés** seulement (400 sinon). Destinataires chargés en une requête pour toute la liste.
- **Vérifier** : `npm run verify` (`shares.test.ts`).

## Version 0.10.0 (2026-11-22) : attribution et bilan hebdomadaire (notes techniques)
- **Migration 13** : `tasks.assignee_id`, `assigned_by` (SET NULL à la suppression du compte), `assign_state`, `prop_date/prop_start/prop_end/prop_by`.
- **Routes** : `POST /api/tasks/:id/attribution` (`accepter` | `attente` | `refuser` | `proposer` + date/heures), `GET /api/tasks/a-decider`, `GET /api/tasks/semaine` (lundi → dimanche, fuseau de l'instance : à faire = prévues ≤ dimanche non faites non annulées, faites = `done_at` dans la semaine).
- **Champs** : `Task.assignment` (dont `actions` et `myTurn`, calculés par le serveur), `Task.mine` (attribuée à moi, ou à moi sans attribution).
- **Vérifier** : `npm run verify` (`assignment.test.ts`).
