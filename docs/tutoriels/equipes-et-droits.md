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
| Modifier | Changer titre, notes, importance, « faite » ; poser les étiquettes de l'équipe sur une tâche ; écrire, réordonner et cocher sa liste de contrôle |
| Replanifier | Changer la date et les horaires |
| Supprimer, annuler (tâches des autres) | Supprimer, annuler (ou rétablir) une tâche **créée par un autre membre** |
| Gérer les membres | Inviter, retirer des membres et régler leurs droits |
| Gérer les étiquettes | Créer, renommer, recolorer, supprimer les étiquettes de l'équipe |
| Archiver, restaurer (tâches des autres) | Archiver une tâche **créée par un autre membre**, ou la sortir des archives |

- Cocher un droit coche aussi « Voir », qui est nécessaire à tous les autres.
- Un responsable a tous les droits, et ses cases sont verrouillées.
- **L'auteur** d'une tâche peut toujours la modifier et la replanifier ; pour l'annuler, l'archiver, la restaurer ou la supprimer, il lui faut « Ajouter des tâches » (ou le droit correspondant : « Supprimer, annuler » ou « Archiver, restaurer »).
- Une **personne attribuée** à une tâche peut la marquer faite et cocher sa liste, même sans « Modifier ».

### Qui peut quoi sur une tâche d'équipe
| Action | Sa tâche | Tâche d'un autre |
|---|---|---|
| Modifier | toujours | « Modifier » |
| Replanifier | toujours | « Replanifier » |
| Annuler, supprimer | avec « Ajouter des tâches » ou « Supprimer, annuler » | « Supprimer, annuler » |
| Archiver | avec « Ajouter des tâches » ou « Archiver, restaurer » | « Archiver, restaurer » |
| Restaurer (sortir des archives) | avec « Ajouter des tâches » ou « Archiver, restaurer » ; ou si c'est vous qui l'avez archivée | « Archiver, restaurer » ; ou si c'est vous qui l'avez archivée |

Une tâche **archivée** est en lecture seule : on la restaure avant de la modifier, de cocher sa liste ou d'y répondre. On peut en revanche la supprimer directement (ménage des archives, droit « Supprimer, annuler »). Les boutons Annuler et Archiver n'apparaissent qu'avec le droit ; Restaurer est grisé sans lui.

**Restaurer ce qu'on a archivé** : si c'est **votre action** qui a archivé la tâche (bouton **Archiver**, ou vous l'avez marquée faite ou annulée et son auteur archive « immédiatement »), vous pouvez toujours la restaurer, même sans « Archiver, restaurer », tant que vous voyez le calendrier de l'équipe. Une tâche archivée par le délai (archivage automatique) ne donne ce droit à personne.

**Avant la version qui a séparé ces droits**, « Supprimer, annuler, archiver » ne faisait qu'un : la mise à jour a donné « Archiver, restaurer » à toute personne (et toute invitation en attente) qui avait « Supprimer », pour que personne ne perde de droit. Retirez-le ensuite à qui ne doit que supprimer, ou l'inverse.

Une **tâche récurrente** suit les mêmes règles, occurrence par occurrence. Gérer la série elle-même (« et les suivantes », supprimer les suivantes, « Arrêter la série ») : la vôtre, avec « Ajouter des tâches » ; celle d'une autre personne, avec « Supprimer, annuler (tâches des autres) » (plus « Modifier » et « Ajouter des tâches » pour « et les suivantes », qui peut retirer des occurrences). Une série s'arrête d'elle-même quand son auteur quitte l'équipe, perd « Ajouter des tâches » ou que son compte est désactivé (les occurrences déjà créées restent). Au plus 50 séries personnelles actives par personne et 200 par équipe.

Sortir **votre** tâche de l'équipe (vers votre calendrier ou une autre équipe) demande « Ajouter des tâches » dans cette équipe, comme la supprimer.

### « Gérer les étiquettes » ou « Modifier » ?
Les deux droits portent sur des choses différentes :
- **Modifier** agit sur les **tâches** : choisir, parmi les étiquettes de l'équipe, celles que porte une tâche. Le membre utilise le jeu d'étiquettes tel qu'il est.
- **Gérer les étiquettes** agit sur le **jeu d'étiquettes** lui-même (onglet **Étiquettes** de l'espace de l'équipe) : en créer, les renommer, changer leur apparence, en supprimer. Supprimer une étiquette la retire de toutes les tâches de l'équipe, d'où un droit à part.

Un membre invité reçoit par défaut **Voir**, **Ajouter des tâches** et **Modifier** : il voit le calendrier, y crée des tâches et fait avancer celles des autres (titre, notes, statut, liste, étiquettes posées), mais ne les annule, ne les archive ni ne les supprime, et ne touche pas au jeu d'étiquettes de l'équipe. Donnez **Archiver, restaurer** à qui range le calendrier commun (sans pouvoir rien effacer), **Supprimer, annuler** à qui peut effacer, et **Gérer les étiquettes** à une ou deux personnes qui tiennent le jeu d'étiquettes à jour, pour qu'il reste cohérent.

## Où se gère une équipe
- **Équipe → Mes équipes** (administration : **Équipe → Équipes**, toutes les équipes) est une simple liste : un clic ouvre l'**espace de l'équipe** ; le bouton **Gérer** (si vous gérez l'équipe) ouvre directement son onglet **Membres**. Vos invitations en attente s'affichent en haut de cette page. Sans équipe : « Vous ne faites partie d'aucune équipe pour l'instant. »
- Toute la gestion (inviter, invitations en attente, droits, responsables, retrait, suppression de l'équipe) se fait dans l'onglet **Membres** de l'espace de l'équipe (`/equipes/<id>?onglet=membres`). Avec « Gérer les membres » ou l'administration, vous y gérez l'équipe ; sinon, vous y voyez la liste des membres et de leurs droits, en lecture seule (sans case ni bouton).
- L'administration qui n'est pas membre de l'équipe ne voit que cet onglet : les tâches de l'équipe ne lui sont pas visibles.
- Le serveur revérifie chaque action : masquer un bouton n'est qu'un confort, jamais la protection.

## 1. Créer une équipe (administrateur)
1. **Équipe → Équipes → Nouvelle équipe**.
2. Saisir le nom (« Service juridique »), puis **Créer** : l'équipe s'ouvre sur son onglet **Membres**, prête pour les invitations.

## 2. Inviter des membres
1. Ouvrir l'équipe, onglet **Membres** (bouton **Gérer** dans la liste des équipes).
2. Dans « Inviter quelqu'un », taper au moins 3 lettres du prénom ou du nom, puis **Choisir** la personne. L'annuaire ne montre que le nom affiché, jamais l'identifiant de connexion (v0.21.0) ; le compte de secours n'y figure pas.
3. Choisir le rôle (**Membre** ou **Responsable** : administrateur seulement) et cocher les droits. Par défaut : **Voir**, **Ajouter des tâches** et **Modifier**. On ne peut pas donner un droit qu'on n'a pas.
4. Relire le **récapitulatif** (personne, rôle, droits), puis **Inviter**. Rien n'est envoyé avant ce bouton ; **Annuler** abandonne.
5. La personne est prévenue aussitôt (cloche, haut du tableau de bord) : **Accepter** ou **Refuser**. Tant qu'elle n'a pas répondu, l'invitation figure dans **Invitations en attente** (bouton **Retirer**). À l'acceptation, elle reçoit les droits choisis, bornés à ceux que l'invitant a encore à ce moment ; une invitation disparaît si l'invitant perd « Gérer les membres ».

**Garde-fous de l'administration** (v0.21.0) : un administrateur ou un sous-administrateur ne s'ajoute pas et ne s'invite pas lui-même dans une équipe (un responsable l'invite) ; il n'ajoute, n'invite ni ne donne de droits à un compte qu'il a créé ou réinitialisé depuis moins de 7 jours, ni tant que le mot de passe temporaire qu'il a donné n'a pas été changé (il connaît ce mot de passe). Les responsables de l'équipe reçoivent une notification à chaque ajout fait par l'administration.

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
- **Couronne** sur la ligne d'un membre : le **nommer responsable** ; icône de personne sur la ligne d'un responsable : le **repasser membre** (administrateur seulement).
- Une **confirmation** s'affiche sous la ligne, avec les droits avant et après ; rien n'est envoyé avant **Nommer responsable** ou **Repasser membre**, **Annuler** (ou `Échap`) abandonne. La personne est prévenue. Un responsable repassé membre reçoit les droits par défaut (Voir, Ajouter des tâches, Modifier), modifiables ensuite.
- Un responsable gère ses équipes depuis l'onglet **Membres** de leur espace (menu **Équipe**, nom de l'équipe, ou **Mes équipes → Gérer**).
- La notification « Vos droits dans l'équipe … ont changé » ouvre cet onglet.

## 5. Retirer un membre, supprimer une équipe
- **Retirer** (icône sur la ligne) : une confirmation s'affiche ; le bouton **Retirer** ne s'active qu'après un compte à rebours de 5 secondes. La personne n'accède plus au calendrier de l'équipe (pour revenir, il faut une nouvelle invitation). Ses propres tâches ne bougent pas.
- **Supprimer l'équipe** (administrateur, bouton en bas à droite) : un récapitulatif dit combien de membres perdent l'accès ; le bouton **Supprimer** ne s'active qu'après 5 secondes. Les tâches du calendrier d'équipe **reviennent à leurs auteurs**, en privé. Rien n'est effacé. On revient ensuite à la liste des équipes.

## Dans l'agenda
- Créer une tâche d'équipe : depuis l'espace de l'équipe (onglet Tâches ou Agenda, **Nouvelle tâche**), ou **Nouvelle tâche → Calendrier : Équipe X**. Le choix n'apparaît que si vous avez « Ajouter » dans cette équipe.
- Attribuer une tâche : **Attribuer à**, une ou plusieurs personnes (20 au plus) ; la case **Tout le monde**, en tête de la liste, coche tous les membres attribuables (désactivée si l'équipe en compte plus de 20).
- Les changements (tâches, membres, droits, étiquettes, absences) apparaissent chez les autres membres sans recharger la page.
- Afficher deux calendriers ensemble : boîte **Calendriers affichés**, **Deux calendriers** (calendrier 1 en bleu avec un rond, calendrier 2 en orange avec un losange).
- Les tâches d'équipe portent une petite icône de groupe et le nom de l'équipe.

## Sécurité (pour l'administrateur système)
- Toutes les règles sont appliquées **par le serveur**. Une tâche d'une équipe dont on n'est pas membre répond « introuvable », sans révéler son existence.
- Tests : `apps/server/test/teams.test.ts`.
- Journal : création et suppression d'équipe, invitation (envoyée, retirée, acceptée, refusée), ajout et retrait de membre, changement de droits ; sur les tâches, liste de contrôle modifiée ou cochée, archivage manuel, restauration, déplacement annulé et séries récurrentes (identifiants seulement).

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
- **Remplacé en v0.18.0** : archiver n'exige plus « modifier » dans une tâche d'équipe (voir ci-dessous) ; défaut d'invitation 7 au lieu de 3.

## Version 0.18.0 : droits fins, confirmations, temps réel (notes techniques)
- **Droits** (`apps/server/src/task-rights.ts`, ADR-004 § 3 bis) : tâche d'équipe : `canDeleteOf` = `canCancelOf` = `canArchiveOf` = bit 16 (`supprimer`), ou auteur avec `ajouter` ; tâche personnelle : supprimer = `supprimer`, annuler et archiver = `modifier` (l'auteur a tout). Restaurer (`POST /api/tasks/:id/restaurer`) : `modifier` (l'auteur a tout). `PATCH /api/tasks/:id` avec `cancelled` qui change : `canCancelOf` (renvoyer la même valeur est permis). Refus : 403 avec le message `STRONG_DENIED` pour une tâche d'équipe.
- **Tâche archivée** : `notArchived()` (409 « Tâche archivée : restaurez-la d'abord ») sur `PATCH /api/tasks/:id`, `POST /api/tasks/:id/attribution`, `PATCH /api/tasks/:id/checklist/:itemId` ; `POST …/archiver` sur une archivée = 409 ; `DELETE /api/tasks/:id` reste permis.
- **Indicateurs** (`flagsOf`) : `canEdit`, `canReschedule`, `canLabel`, `canCheck`, `canArchive`, `canCancel` faux pour une tâche archivée ; `canRestore` = archivée et `modifier` ; `canDelete` indépendant de l'archivage.
- **Libellés** : bit 16 « Supprimer, annuler, archiver (tâches des autres) » dans `TEAM_PERMS` ; `SHARE_PERMS` garde « Supprimer » pour les partages (`rightsChange(…, SHARE_MASK, SHARE_PERMS)`).
- **Défauts** : `DEFAULT_MEMBER_PERMS` = `voir | ajouter | modifier` (7), utilisé par l'invitation et par « Repasser membre » (`Teams.tsx`).
- **Confirmations** (`components/ConfirmCountdown.tsx`) : dans la page (jamais `window.confirm`), focus sur « Annuler », `Échap` annule, compte à rebours de 5 s (`DANGER_DELAY`) pour « Supprimer l'équipe » et « Retirer » ; deux annonces `aria-live` polies seulement. Le message de réussite n'est affiché que si l'équipe renvoyée par le serveur porte bien le changement.
- **« Tout le monde »** (`components/EveryoneCheckbox.tsx`) : porte sur tous les membres attribuables, état indéterminé si une partie seulement ; désactivée au-delà de `MAX_ASSIGNEES` (20) ou si l'ajout dépasserait la limite ; le serveur revérifie.
- **Temps réel** (`apps/server/src/signals.ts`) : écritures sur les membres (`PUT`/`DELETE /api/teams/:id/members/:userId`), l'équipe (`/api/admin/teams/:id`), les invitations acceptées : signal `teams` à tous les membres ; `tasks` et `absences` seulement à qui gagne ou perd la vue (membre ajouté, modifié, retiré ; tous ceux qui voyaient, à la suppression). Rien si l'état de l'équipe (nom, membres, rôles, droits) n'a pas changé.
- **Vérifier** : `npm run verify` (`droits-temps-reel.test.ts`, `apps/web/test/confirmations.test.tsx`, `perms-review.test.ts`).

## Version 0.19.1 : temps réel complet (notes techniques)
- **Membres** : retirer un membre ou lui ôter « voir » fait relire les tâches où il était attribué chez leurs lecteurs ; une entrée ou une sortie d'équipe fait relire les absences des membres qui voient l'équipe.
- **Invitations d'équipe** : envoi, retrait et réponse (acceptée ou refusée) mettent à jour la liste des invitations en attente chez les gestionnaires de l'équipe, et chez la personne invitée sur ses autres appareils.
- **Compte désactivé ou supprimé** : l'audience (tâches attribuées, où il est partie ou dont il est l'auteur, équipes, absences, partages) est relevée avant la suppression en cascade, puis prévenue.
- **Nom ou photo changés** : signal aux membres de ses équipes et à ses partenaires de partage, seulement si la valeur change réellement, et jamais vers un partage encore en attente.
- **Nouveaux types de signaux** (liste fermée) : `shares`, `calendrier`, `support`, `compte` ; le flux commence par `event: hello` (version du serveur) et une fermeture voulue est annoncée par `event: fin`.
- **Vérifier** : `npm run verify` (`droits-temps-reel.test.ts`, `events.test.ts`, `apps/web/test/live.test.tsx`).

## Archivage : droit « Archiver, restaurer » et retour arrière d'un déplacement (notes techniques)
- **Droit** : bit 128 `archiver` (« Archiver, restaurer (tâches des autres) ») dans `TEAM_PERMS` ; le bit 16 devient « Supprimer, annuler (tâches des autres) ». `ALL_PERMS` = 255 (bornes Zod de `MemberInput` et `InvitationInput`, `normalizePerms`, masque par défaut de `rightsChange`). Partages de calendrier (`SHARE_MASK`, borne 63) inchangés.
- **Règles** (`apps/server/src/task-rights.ts`) : tâche d'équipe d'un autre : `canDeleteOf` et `canCancelOf` = bit 16 ; `canArchiveOf` et `canRestoreOf` = bit 128 ; la sienne : `ajouter` (ou le bit visé). Refus : `STRONG_DENIED` (supprimer, annuler) ou `ARCHIVE_DENIED` (archiver, restaurer). Séries : inchangées (bit 16).
- **Migration 23** : `team_members` reconstruite (contrainte `CHECK(perms BETWEEN 0 AND 255)`), `perms | 128` pour tout membre et toute invitation en attente qui a le bit 16, une ligne d'audit `equipe.droits_reprise` par membre. Nouvelle colonne `tasks.archived_by` (référence `users`, `ON DELETE SET NULL`, index partiel).
- **`archived_by`** : posé par `POST /api/tasks/:id/archiver` et par `archiveTransition` quand un passage à « fait » / « annulée » archive aussitôt (personne qui agit) ; NULL pour le balayage (`sweepArchives`) ; effacé à la restauration et à la réouverture. `canRestoreOf` est aussi vrai si `archived_by` = soi et que la ligne (requête de visibilité) porte « voir » : une personne sortie de l'équipe (même l'auteur) ou sans « voir » ne restaure plus. `Task.canRestore` est calculé par le serveur ; la route revérifie.
- **Annuler un déplacement** (`apps/server/src/move-undo.ts`) : un `PATCH /api/tasks/:id` qui ne change que `date`, `startTime`, `endTime` (et change réellement le créneau) garde en mémoire, pour la tâche et la personne qui déplace, l'état d'avant : créneau, chaque attribution (état, `state_at`, contre-proposition), rappels, questions « tâche passée », notifications « replanifiée » non lues. `POST /api/tasks/:id/annuler-deplacement` (corps vide strict) remet tout tel quel, sans notification nouvelle, si : même personne, droit « replanifier », tâche non archivée, moins de 5 minutes (`UNDO_TTL_MS`), `updated_at` inchangé depuis le déplacement. Usage unique ; 409 sinon. Le client n'envoie aucune liste de personnes ni d'état. Copie en mémoire (au plus 2000) : un redémarrage fait expirer les retours arrière en cours.
- **Retour arrière, cas limites** : un rappel n'est remis que s'il porte encore les valeurs posées par le déplacement (un report ou un « vu » fait depuis, qui n'avance pas `updated_at`, est gardé) ; une contre-proposition dont l'auteur a été supprimé depuis revient avec `prop_by` NULL, comme `ON DELETE SET NULL`.
- **Onglet d'avant la mise à jour** : `PUT /api/teams/:id/members/:userId` et `POST /api/teams/:id/invitations` exigent l'en-tête `x-vaeom-version` égal à la version en service (`api.ts` l'envoie sur chaque écriture : version du serveur au chargement de la page, `lib/live.ts`) ; absent ou différent : 409 « Nouvelle version installée : rechargez la page ». Limité aux droits : ailleurs, un champ absent laisse la valeur inchangée.
- **Temps réel** : archiver, restaurer et annuler un déplacement passent par `signals.ts` (`tasks` aux personnes qui voient la tâche, avant et après) ; la cloche des personnes attribuées se relit (`notifications`). Rien sur un refus.
- **Journal** : `tache.restauree`, `tache.deplacement_annule` (identifiant de la tâche seulement).
- **Vérifier** : `npm run verify` (`archivage-droits.test.ts`, `droits-temps-reel.test.ts`, `checklist-archive-rights.test.ts`, `migrations-robustesse.test.ts`).

## Gestion dans l'onglet « Membres » et menu repliable (notes techniques)
- **Web** : `pages/Teams.tsx` ne fait plus que lister (liens `/equipes/:id`, et `/equipes/:id?onglet=membres` pour qui gère), créer une équipe (administration) et afficher mes invitations. La gestion (`TeamPanel`, `AddMember`, `RoleConfirm`) est dans `components/TeamMembers.tsx`, rendue par l'onglet « Membres » de `pages/TeamSpace.tsx` ; sans la gestion, une liste en lecture seule (`ReadOnlyMembers`) et aucune requête aux invitations de l'équipe. Aucune route serveur ne change de règle.
- **Notification `droits`** d'équipe : lien `/equipes/:id?onglet=membres` (calculé à la lecture : vaut aussi pour les notifications déjà enregistrées). L'invitation garde le lien `/equipes`, où se trouvent les invitations en attente.
- **Menu repliable** : préférence `navCollapsed` (`packages/shared`, `prefFields`) : tableau des sections repliées parmi `personnel`, `equipe`, `administration`, `aide` ; Zod strict, 4 au plus, sans doublon, rangé dans l'ordre canonique ; défaut `[]`. Préférences non chargées : tout déplié. La section de la page affichée (`sectionOf`, `components/NavSection.tsx`) s'affiche dépliée à chaque arrivée sur une page ; la replier l'enregistre aussi comme repliée (elle reste repliée depuis les pages des autres sections). Bouton avec `aria-expanded` et `aria-controls`, contenu replié `inert`, transition coupée par `prefers-reduced-motion`.
- **Vérifier** : `npm run verify` (`apps/web/test/equipes-nav.test.tsx`, `apps/server/test/prefs-nav.test.ts`, `audit-1b-droits.test.ts`, `checklist-archive-rights.test.ts`).
