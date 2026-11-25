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
| Modifier | Changer titre, notes, importance, « faite » ; poser les étiquettes de l'équipe sur une tâche ; écrire, réordonner et cocher sa liste de contrôle ; l'archiver |
| Replanifier | Changer la date et les horaires |
| Supprimer | Supprimer une tâche de l'équipe |
| Gérer les membres | Inviter, retirer des membres et régler leurs droits |
| Gérer les étiquettes | Créer, renommer, recolorer, supprimer les étiquettes de l'équipe |

- Cocher un droit coche aussi « Voir », qui est nécessaire à tous les autres.
- Un responsable a tous les droits, et ses cases sont verrouillées.
- **L'auteur** d'une tâche garde toujours tous les droits sur elle.
- Une **personne attribuée** à une tâche peut la marquer faite et cocher sa liste, même sans « Modifier ».

### « Gérer les étiquettes » ou « Modifier » ?
Les deux droits portent sur des choses différentes :
- **Modifier** agit sur les **tâches** : choisir, parmi les étiquettes de l'équipe, celles que porte une tâche. Le membre utilise le jeu d'étiquettes tel qu'il est.
- **Gérer les étiquettes** agit sur le **jeu d'étiquettes** lui-même (onglet **Étiquettes** de l'espace de l'équipe) : en créer, les renommer, changer leur apparence, en supprimer. Supprimer une étiquette la retire de toutes les tâches de l'équipe, d'où un droit à part.

Un membre invité reçoit par défaut **Voir** et **Ajouter des tâches** : il voit le calendrier et y crée des tâches (il a tous les droits sur celles qu'il crée), mais ne modifie pas celles des autres et ne touche pas aux étiquettes de l'équipe. Donnez **Modifier** à qui doit classer ou faire avancer les tâches des autres, et **Gérer les étiquettes** à une ou deux personnes qui tiennent le jeu d'étiquettes à jour, pour qu'il reste cohérent.

## 1. Créer une équipe (administrateur)
1. **Administration → Équipes → Nouvelle équipe**.
2. Saisir le nom (« Service juridique »), puis **Créer**.

## 2. Inviter des membres
1. Sélectionner l'équipe dans la liste de gauche.
2. Dans « Inviter quelqu'un », taper au moins 2 lettres du nom ou de l'identifiant, puis **Choisir** la personne.
3. Choisir le rôle (**Membre** ou **Responsable** : administrateur seulement) et cocher les droits. Par défaut : **Voir** et **Ajouter des tâches**. On ne peut pas donner un droit qu'on n'a pas.
4. Relire le **récapitulatif** (personne, rôle, droits), puis **Inviter**. Rien n'est envoyé avant ce bouton ; **Annuler** abandonne.
5. La personne est prévenue aussitôt (cloche, haut du tableau de bord) : **Accepter** ou **Refuser**. Tant qu'elle n'a pas répondu, l'invitation figure dans **Invitations en attente** (bouton **Retirer**). À l'acceptation, elle reçoit les droits choisis.

## 3. Régler les droits
1. Cocher ou décocher les cases sur la ligne du membre : rien n'est encore envoyé, la ligne est marquée « modifié ». On peut changer plusieurs personnes d'un coup.
2. **Enregistrer les droits** : un récapitulatif liste, pour chaque personne, les droits **ajoutés** et **retirés**.
3. **Confirmer et envoyer** enregistre (chaque changement est inscrit au journal, « equipe.droits ») ; **Revenir** reprend le brouillon, **Annuler** le jette.
4. Chaque personne reçoit une **notification** « droits » en temps réel (« Vos droits dans l'équipe … ont changé : ajoutés : …, retirés : … »). Aucune notification si rien ne change réellement ; un responsable ou un gestionnaire ne change jamais ses propres droits.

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
- Créer une tâche d'équipe : depuis l'espace de l'équipe (onglet Tâches ou Agenda, **Nouvelle tâche**), ou **Nouvelle tâche → Calendrier : Équipe X**. Le choix n'apparaît que si vous avez « Ajouter » dans cette équipe.
- Afficher deux calendriers ensemble : boîte **Calendriers affichés**, **Deux calendriers** (calendrier 1 en bleu avec un rond, calendrier 2 en orange avec un losange).
- Les tâches d'équipe portent une petite icône de groupe et le nom de l'équipe.

## Sécurité (pour l'administrateur système)
- Toutes les règles sont appliquées **par le serveur**. Une tâche d'une équipe dont on n'est pas membre répond « introuvable », sans révéler son existence.
- Tests : `apps/server/test/teams.test.ts`.
- Journal : création et suppression d'équipe, invitation (envoyée, retirée, acceptée, refusée), ajout et retrait de membre, changement de droits ; sur les tâches, liste de contrôle modifiée ou cochée et archivage manuel (identifiants seulement).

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
- **Remplacé en v0.16.0** par la table `task_assignees` (ci-dessous) : les colonnes d'attribution de `tasks` ne sont plus lues ni écrites.

## Version 0.16.0 : attribution à plusieurs personnes (notes techniques)
- **Migration 18** : table `task_assignees(task_id, user_id, assigned_by, state, state_at, prop_date, prop_start, prop_end, prop_by, assigned_at)`, clé `(task_id, user_id)` (`WITHOUT ROWID`), index `(user_id, state)` et `assigned_by` (partiel). Cascade à la suppression de la tâche ou du compte attribué ; `assigned_by`/`prop_by` à NULL à la suppression de leur compte. `state_at` posé par un déclencheur (changement d'état ou de proposition).
- **Reprise** : chaque tâche d'équipe attribuée (`assignee_id` + `assign_state`) devient une ligne ; les colonnes `tasks.assignee_id`, `assigned_by`, `assign_state`, `assigned_at`, `assign_state_at`, `prop_*` sont ensuite **vidées** et restent dans le schéma (migrations append-only) sans être lues ni écrites ; l'index `tasks_assignee` et le déclencheur `tasks_assign_state_at` sont supprimés.
- **Entrée** : `assigneeIds: number[]` (20 au plus, sans doublon, membres actifs de l'équipe avec « voir », vérifiés en une requête). L'ancienne forme `assigneeId` reste acceptée (= `[id]` ou `[]`) ; donner les deux = 400. En modification, la liste remplace l'ancienne : les personnes gardées conservent leur état, les nouvelles sont notifiées, les retirées perdent leurs notifications non lues sur la tâche.
- **Réponse** : `POST /api/tasks/:id/attribution` accepte `assigneeId` (l'attribution visée). Par défaut : la mienne, sinon l'unique attribution ; sinon 400. Attribution absente = 404 ; action non permise sur cette attribution = 403. Une date acceptée s'applique à la tâche et est reproposée aux autres personnes attribuées.
- **Champs** : `Task.assignees: Assignment[]` (une par personne, ordre d'attribution) ; `Task.assignment` est conservé pour les onglets ouverts avant la mise à jour (= la mienne, sinon la première). `Assignment.state`, `stateAt` et `proposal` valent `null` pour qui n'est ni partie (personne attribuée, qui a attribué), ni auteur, ni titulaire de « Modifier » : une personne attribuée ne voit pas la réponse d'une autre.
- **Requêtes** : attributions de toutes les tâches d'une liste en une requête (`json_each`) ; « à décider » et « mes tâches » par sous-requêtes indexées ; `sweepAssignments(db, { taskId | teamId })` limite le balayage à la tâche ou à l'équipe concernée.
- **Export RGPD** : section `assignments` (titre, équipe, état, dates, date que la personne a proposée), sans l'identité des autres.
- **Vérifier** : `npm run verify` (`assignment.test.ts`, `assignment-multi.test.ts`).

## Version 0.17.0 : droits confirmés, notification « droits », listes de contrôle (notes techniques)
- **Droits en brouillon** (web) : les cases d'une équipe (`Teams.tsx`) et d'un partage (`Shares.tsx`) modifient un état local ; `RightsBar` et `DiffText` (`components/PermsReview.tsx`) affichent les droits ajoutés et retirés puis envoient, après confirmation, un `PUT /api/teams/:id/members/:userId` par personne (ou `PATCH /api/shares/:id`). Le serveur revérifie chaque envoi (un gestionnaire ne donne pas un droit qu'il n'a pas, ne change pas ses propres droits).
- **Invitation** : `POST /api/teams/:id/invitations` reçoit le rôle et le masque choisis dans le formulaire (défaut client `voir | ajouter` = 3, responsable = 127) ; masque normalisé par le serveur (`normalizePerms`), borné aux droits de l'invitant ; la personne invitée reçoit la notification `invitation` en temps réel.
- **Notification `droits`** (migration 20 : contrainte `CHECK` de `notifications.kind` élargie, table reconstruite) : `rightsChange()` (`notifications.ts`) calcule le changement réel (rôle, droits ajoutés, retirés) ; `null` = aucune notification. Équipe : `detail` = « changements|nom de l'équipe » (nom figé), lien `/equipes/:id`, montrée tant que la personne est membre ; partage accepté : lien `/partages`, montrée tant que le partage existe, supprimée avec lui. Écriture des droits et notification dans la même transaction ; `notify` ignore l'auteur lui-même. Contrairement aux autres types, une « droits » non lue n'est pas remplacée par la suivante (chaque changement garde son détail) : au plus `RIGHTS_MAX` = 20 non lues par personne et par équipe (partage : par personne qui partage), les plus anciennes supprimées.
- **Reprise 63 → 127** (migration 20) : `team_members.perms` passe de 63 à 127 pour les membres (`role = 'membre'`) ajoutés avant l'application de la migration 15 (`added_at` < `schema_migrations.applied_at` de la 15), qui n'avaient jamais reçu le bit 64 « Gérer les étiquettes ». Exclus : les membres pour lesquels une entrée d'audit `equipe.droits` de cette équipe (détail « équipe : identifiant (rôle, droits) », équipe reconnue par son nom actuel ; nom qui ne correspond plus à aucune équipe = exclu par prudence) est postérieure à la migration 15 : leur 63 a été choisi. Une ligne d'audit système par membre promu (`equipe.droits_reprise`, sans auteur : équipe et identifiant).
- **Listes de contrôle** : cocher (`PATCH /api/tasks/:id/checklist/:itemId`, corps `{ done }` strict) est permis à qui a « modifier » ou est attribué (`canCheckOf`) ; dans `PATCH /api/tasks/:id`, `planChecklist()` compare la liste envoyée à la liste stockée : contenu changé (texte, ajout, suppression, ordre) = « modifier », coches seules = droit de cocher ; `done` absent sur un élément existant = coche inchangée en base (une liste périmée n'annule pas la coche d'une autre personne) ; une personne attribuée peut envoyer `status` et `checklist` sans « modifier ». `Task.canCheck` est calculé par le serveur.
- **Archivage manuel** : `POST /api/tasks/:id/archiver` exige « modifier » ; `Task.canArchive` = « modifier » et tâche non archivée. Tâche ouverte : les personnes attribuées reçoivent une notification `archivee` (sauf l'auteur de l'action).
- **Vérifier** : `npm run verify` (`checklist-archive-rights.test.ts`, `apps/web/test/perms-review.test.ts`, `checklist-editor.test.tsx`).
