# ADR-004 : modèle de droits

## Statut
Acceptée (2026-11-19), validée par l'humain le 2026-11-19 (« on go pour la suite »). Révisée le 2026-12-03 (v0.21.0 : garde-fous de la gestion, § 1 bis ; correction de l'audit de sécurité interne).

**Mise en œuvre au palier 1** : rôles d'instance, équipes, membres avec droits, **calendrier d'équipe** (`tasks.team_id`) et `can()` appliqué aux routes de tâches (`apps/server/src/tasks.ts`, `teams.ts`). **v0.8.0** : partage du **calendrier personnel** avec une personne (`calendar_shares` : invitation, acceptation, masque borné à voir/modifier/replanifier/supprimer), pris en compte par la même requête de visibilité et `permsOf`. **v0.10.0** : attribution d'une tâche d'équipe à un membre (`tasks.assignee_id`, `assigned_by`, `assign_state` ∈ {proposée, acceptée, en attente}, contre-proposition `prop_*`, migration 13). Parties : la personne attribuée et celle qui a attribué ; les actions permises sont calculées par le serveur (`assignmentOf`), une contre-proposition n'est appliquée qu'après accord de l'autre partie. La personne attribuée change le statut sans « modifier » ; réattribuer exige « modifier » ; personne attribuée = membre actif avec « voir ». **v0.16.0** : archives des tâches terminées (migration 17) : la liste `GET /api/tasks/archives` passe par la même requête de visibilité que les tâches (calendrier personnel ou d'équipe avec « voir ») ; restaurer (`POST /api/tasks/:id/restaurer`) exige « modifier » ; le délai d'archivage est celui du propriétaire (auteur) de la tâche, jamais une valeur envoyée par le client. Attribution à 1..20 personnes (table `task_assignees`, migration 18) ; chaque attribution a ses deux parties et ses actions ; l'état et la contre-proposition d'une attribution ne sont montrés qu'à ses parties, à l'auteur et à qui a « modifier ». **v0.17.0** : listes de contrôle (`task_checklist_items`, migration 20) : changer le contenu (textes, ajouts, suppressions, ordre) exige « modifier » ; cocher exige « modifier » ou d'être attribué à la tâche (comme la marquer faite) ; archiver à la main (`POST /api/tasks/:id/archiver`) exige « modifier » ; `canCheck` et `canArchive` sont calculés par le serveur. Un changement de droits (équipe ou partage accepté) notifie la personne concernée (`droits`), sauf s'il ne change rien. L'audit des actions sur les tâches ne contient que des identifiants (§ 7). **v0.18.0** : droits fins dans les tâches d'équipe (§ 3 bis : annuler, archiver et supprimer distingués de « modifier ») ; tâche archivée en lecture seule ; règles regroupées dans `apps/server/src/task-rights.ts`, indicateurs `canCancel` et `canRestore` ; droits par défaut d'un membre invité : `voir | ajouter | modifier` ; tâches récurrentes ([ADR-009](009-taches-recurrentes.md)) : chaque occurrence suit les droits d'une tâche, la série a ses propres règles. **v0.19.0** : restaurer une tâche archivée demande le même droit que l'archiver (`canRestoreOf`) ; un auteur réduit à « voir » ou sorti de l'équipe ne supprime, n'annule, n'archive ni ne restaure plus ses anciennes tâches d'équipe (décision du 2026-11-26). Restent pour le palier 5 : les partages tâche par tâche (`task_grants`), la permission « proposer » et la demande d'accès.

## Contexte
CDC §1-2. Une instance compte de 30 à 800 comptes. Contraintes :
- **anti-micromanagement** : une tâche est privée par défaut, et un responsable ne voit rien sans accord ;
- permissions à la carte ;
- visibilité fixée tâche par tâche ;
- demande d'accès que l'utilisateur accepte ou refuse.

Le contrôle d'accès est le risque n°1 de l'OWASP (A01). Il doit donc être centralisé, refuser par défaut et être testé de façon exhaustive.

## Décision

### 1. Deux axes indépendants
| Axe | Valeurs | Donne accès à |
|---|---|---|
| **Rôle d'instance** (`users.role`) | `admin` (admin local, un seul, `settings.admin_local_id`), `sous_admin`, `utilisateur` | La **gestion des comptes et des équipes** |
| **Droits sur le contenu** | Propriété, partages (`task_grants`), appartenance à une équipe | Les **tâches** |

**Être administrateur ne donne aucun droit sur les tâches des autres.** Un admin gère des comptes, pas du contenu. Il voit les comptes, les équipes et l'audit, jamais les tâches.

| Action d'instance | admin | sous_admin | utilisateur |
|---|---|---|---|
| Paramétrer l'instance (fuseau, etc.) | ✓ | | |
| Nommer ou révoquer un sous-admin | ✓ | | |
| Créer, déverrouiller (lever le ralentissement), réinitialiser, supprimer un compte | ✓ | ✓ (sauf un admin ou un sous-admin) | |
| Créer une équipe, nommer ses responsables | ✓ | ✓ | |
| Lire l'audit | ✓ | ✓ | |
| Répondre au support (statut des tickets) | ✓ | | |

**v0.9.0** : `sous_admin` est stocké dans `users.sub_admin` (migration 12 : changer le `CHECK` de `users.role` aurait imposé de recréer la table, avec ses suppressions en cascade). Le rôle est calculé à chaque requête (`roleSql`/`roleOf`, `apps/server/src/security.ts`) : nommer ou révoquer prend effet sans reconnexion. Routes : `config.role = "admin"` (administrateur seul) ou `"gestion"` (administrateur ou sous-admin) ; une garde refuse au sous-admin toute action sur un compte admin ou sous-admin (`sub-admin.test.ts`). Équipes : un sous-admin ne s'ajoute pas, ne s'invite pas et ne change pas ses propres droits (sinon il se donnerait accès au contenu) ; il ne modifie ni ne retire un admin ou un sous-admin (il peut l'inviter : accord requis) ; il ne se désigne pas repreneur des tâches d'un compte supprimé. Pouvoirs hérités, assumés : l'export d'un compte contient ses tâches personnelles, et la réinitialisation donne un mot de passe temporaire ; les deux sont journalisés (bornés depuis la v0.21.0, § 1 bis).

### 1 bis. Garde-fous de la gestion (v0.21.0, 2026-12-03)
L'audit de sécurité interne a montré deux contournements de « l'admin ne voit pas le contenu » (S-10, S-11) : un administrateur s'ajoutait lui-même à une équipe, ou un sous-admin y ajoutait un compte qu'il venait de créer et dont il connaissait le mot de passe. Décision de l'utilisateur :
- La gestion (admin, sous-admin) **ne s'ajoute ni ne s'invite** dans une équipe, et ne se donne aucun droit (l'admin comme le sous-admin ; un responsable de l'équipe peut l'inviter).
- Elle **n'ajoute, n'invite ni ne donne de droits** à un compte qu'elle a **créé ou réinitialisé depuis moins de 7 jours**, ni tant que le **mot de passe temporaire** qu'elle a donné n'a pas été changé (elle le connaît). L'acceptation d'une telle invitation est aussi refusée. Un responsable de l'équipe, lui, peut inviter ce compte.
- Les **responsables de l'équipe sont prévenus** (notification) de chaque ajout fait par la gestion (ajout direct ou invitation acceptée).
- **Export RGPD fait par la gestion** : tâches personnelles complètes ; tâches d'équipe et attributions réduites à des identifiants (S-13). L'export de ses propres données reste complet.
- **Compte de secours** (admin local) : ne peut plus être désactivé ; `sudo vaeom reset-admin` le réactive (S-09).
- **Annuaire** (invitations, partages) : nom affiché seulement, jamais l'identifiant de connexion ; 3 lettres au moins, recherche sur le prénom et le nom ; compte de secours exclu (S-08). L'identifiant reste visible des membres dans le détail d'une équipe (résiduel).
- Résiduel accepté : un compte inscrit librement (si un admin a ouvert l'inscription) échappe au délai de 7 jours ; une chaîne d'administrateurs complices aussi ([EXCEPTIONS](../securite/EXCEPTIONS.md)). Tests : `audit-1b-droits.test.ts`.

### 2. Équipes
- `team_members(team_id, user_id, role, max_perms)`, avec `role` ∈ {`responsable`, `membre`}. Une équipe peut avoir plusieurs responsables, et un utilisateur peut n'appartenir à aucune équipe.
- Un responsable :
  - invite des comptes de l'instance (l'invitation est acceptée ou refusée par la personne) ;
  - retire des membres ;
  - fixe `max_perms` pour chaque membre : le **plafond** des permissions que ce membre peut recevoir via l'équipe.

### 3. Permissions
- **Sur le calendrier d'une équipe**, en masque de bits (`team_members.perms`, valeurs dans `@vaeom/shared` → `TEAM_PERMS`) :

  | Bit | Droit | Permet |
  |---|---|---|
  | 1 | `voir` | Voir les tâches du calendrier de l'équipe |
  | 2 | `ajouter` | Y créer des tâches |
  | 4 | `modifier` | Changer titre, notes, importance, statut |
  | 8 | `replanifier` | Changer date et horaires |
  | 16 | `supprimer` | « Supprimer, annuler (tâches des autres) » : supprimer, annuler (ou rétablir) la tâche d'un autre membre (§ 3 bis). Jusqu'au 2026-11-30 : « Supprimer, annuler, archiver (tâches des autres) », archiver et restaurer compris |
  | 32 | `gerer` | Ajouter, retirer des membres et régler leurs droits (sauf responsables) |
  | 64 | `etiquettes` | Créer, modifier, supprimer les étiquettes de l'équipe (depuis la v0.12.0, migration 15 ; poser une étiquette existante sur une tâche relève de `modifier`) |
  | 128 | `archiver` | « Archiver, restaurer (tâches des autres) » : archiver la tâche d'un autre membre ou la sortir des archives (depuis le 2026-11-30, migration 23 ; voir la note datée du § 3 bis) |

  - Tout droit implique `voir`. Un **responsable** a les 7 (127). Un membre invité reçoit par défaut `voir | ajouter | modifier` (7, `DEFAULT_MEMBER_PERMS` ; `voir | ajouter` = 3 avant la v0.18.0), modifiable dans l'invitation et borné aux droits de l'invitant ; un responsable repassé membre reçoit les mêmes.
  - **Note du 2026-11-30** : bit 128 ajouté ; le bit 16 devient « Supprimer, annuler (tâches des autres) ». Un responsable a désormais les 8 (255) ; la migration 23 a donné le bit 128 à tout membre et à toute invitation en attente qui avaient le bit 16 (audit `equipe.droits_reprise`). Le texte ci-dessus (« les 7 (127) ») décrit l'état d'avant.
  - Les membres présents avant la migration 15 avec tous les droits d'alors (63) ont reçu `etiquettes` par la migration 20 (127), sauf si leurs droits avaient été changés depuis la migration 15 (audit `equipe.droits` de l'équipe : 63 choisi) ; chaque promotion est auditée (`equipe.droits_reprise`).
  - Seul un **admin** nomme ou retire un responsable.
- **L'auteur d'une tâche** a toujours tous les droits sur elle, et lui seul la déplace d'un calendrier à l'autre.
- **Tâche sans équipe** : privée, visible de son seul auteur.
- **Palier 5** : partages tâche par tâche (`task_grants(task_id, grantee_type, grantee_id, perms, source)`) avec le même masque, plus `proposer` (une modification en attente que l'auteur valide).

### 3 bis. Droits fins dans une tâche d'équipe (v0.18.0)
« Modifier » ne suffit plus pour faire disparaître la tâche d'un autre : annuler, archiver et supprimer relèvent du bit 16.

| Action | Sa tâche (auteur) | Tâche d'un autre membre |
|---|---|---|
| Modifier (titre, notes, importance, statut, liste, étiquettes) | toujours | « Modifier » |
| Replanifier (date, horaires) | toujours | « Replanifier » |
| Annuler (ou rétablir), archiver, supprimer | avec « Ajouter » ou « Supprimer » | « Supprimer » |
| Restaurer (sortir des archives) | « Ajouter » (ou « Supprimer ») | « Supprimer, annuler, archiver » |

- « Sa tâche » : l'auteur garde « tous les droits » (§ 3) pour modifier et replanifier ; pour annuler, archiver, restaurer et supprimer, il lui faut encore « Ajouter » (ou « Supprimer ») dans l'équipe : un membre réduit à « voir » ne fait plus disparaître ses anciennes tâches du calendrier commun.
- **Tâche personnelle** (calendrier partagé) : règles inchangées : annuler et archiver = « Modifier », supprimer = « Supprimer » ; les libellés d'un partage gardent « Supprimer » (`SHARE_PERMS`).
- **Tâche archivée = lecture seule** : modifier, cocher, répondre à une attribution, annuler ou rétablir → 409 tant qu'elle n'est pas restaurée ; archiver de nouveau → 409. La **suppression reste permise** (ménage des archives), avec le droit de supprimer ci-dessus.
- Mise en œuvre : `canDeleteOf`, `canCancelOf`, `canArchiveOf`, `canCheckOf`, `notArchived` et `flagsOf` dans `apps/server/src/task-rights.ts`. Indicateurs envoyés au client : `canEdit`, `canReschedule`, `canLabel`, `canCheck`, `canArchive`, `canCancel` (faux pour une tâche archivée), `canDelete`, `canRestore` (vrai seulement pour une tâche archivée). Le client ne fait qu'afficher ; chaque route revérifie (403 sans le droit, message `STRONG_DENIED`). Tests : `droits-temps-reel.test.ts`.
- Tâches récurrentes : chaque occurrence suit ces règles ; la série aussi (`seriesRightsOf`) : dans une équipe, l'auteur la gère avec « Ajouter », une autre personne la supprime ou l'arrête avec « Supprimer », et modifie les suivantes avec « Modifier » + « Ajouter » + « Supprimer » (des occurrences peuvent être retirées) ; celle d'un calendrier personnel, son seul propriétaire ([ADR-009](009-taches-recurrentes.md), § 4).
- **Note du 2026-11-30 : archiver séparé de supprimer** (décision de l'utilisateur ; le tableau ci-dessus décrit l'état d'avant). Tâche d'équipe d'un autre membre : supprimer, annuler (ou rétablir) = bit 16 « Supprimer, annuler » ; **archiver et restaurer = bit 128 « Archiver, restaurer »**. Sa tâche : « Ajouter » (ou le bit visé), inchangé. Tâche personnelle : inchangé (archiver et restaurer = « Modifier »). En plus, **la personne dont l'action a archivé la tâche la restaure toujours** (`tasks.archived_by`, posé par le bouton « Archiver » ou par un passage à « fait » / « annulée » archivé aussitôt ; jamais par le balayage), à condition de la voir encore (« voir » dans l'équipe ou le partage : sortie de l'équipe, même l'auteur, elle ne la restaure plus). Refus : `STRONG_DENIED` (supprimer, annuler), `ARCHIVE_DENIED` (archiver, restaurer). Séries : inchangées (bit 16). Tests : `archivage-droits.test.ts`.
- **Note du 2026-11-30 : équipe supprimée.** Ses tâches reviennent à leurs auteurs (tâches personnelles) et gardent `archived_by` : la personne qui en avait archivé une peut encore la restaurer tant qu'elle la voit, y compris par un partage de calendrier accepté réduit à « voir » (décision du 2026-11-30 : restaurer ce qu'on a archivé, tant qu'on le voit). Si elle ne la voit plus (aucun partage), elle ne la restaure pas.
- **Note du 2026-11-30 : onglet d'avant une mise à jour.** Les écritures de droits d'équipe (`PUT /api/teams/:id/members/:userId`, `POST /api/teams/:id/invitations`) exigent l'en-tête `x-vaeom-version` égal à la version en service (envoyé par l'interface : version du serveur au chargement de la page) ; sinon 409 « Nouvelle version installée : rechargez la page » : une interface qui ignore un droit (bit 128) ne peut pas le retirer sans le savoir.
- **Note du 2026-12-03 (v0.21.0) : auteur sorti de l'équipe.** Un auteur sorti de l'équipe, ou privé de « voir », **perd la lecture et l'écriture** de ses tâches et séries d'équipe (avant : il les lisait et les modifiait encore, S-29). La propriété (`owner_id`) ne lui donne plus rien dans une équipe sans « voir ». Ses rappels sur ces tâches sont supprimés, comme ceux de toute personne qui perd l'accès (S-12).
- **Note du 2026-12-03 : archivage immédiat sans le droit.** Quand le passage à « fait » ou « annulée » archive aussitôt la tâche (préférence de l'auteur), `archived_by` n'est posé que si la personne qui agit est l'auteur ou a « Archiver, restaurer » ; sinon il reste vide et elle ne gagne pas le droit de restaurer (S-61).
- **Note du 2026-12-03 : contre-proposition et invitations.** Accepter une autre date proposée exige « Replanifier » (ou d'être l'auteur) chez la partie qui accepte (S-30). Les invitations en attente sont retirées quand l'invitant perd « Gérer les membres », et les droits sont recalculés à l'acceptation (bornés par ceux de l'invitant à ce moment, S-31). Un `PATCH` sans changement ni droit n'écrit rien (S-28).
- Sortir une tâche de son équipe (vers le calendrier personnel ou une autre équipe) exige, en plus de « Ajouter » dans l'équipe cible, le droit de la **supprimer** dans l'équipe source (la sienne : « Ajouter » ; sinon on contournerait « Supprimer » en la sortant puis en la supprimant chez soi).

### 4. Demande d'accès (responsable → membre)
`access_requests(id, team_id, requester_id, target_id, perms, status, created_at, decided_at)`, où `status` ∈ {`en_attente`, `acceptee`, `refusee`, `revoquee`}.
- **Refus** : aucun effet, sans justification demandée. Le responsable voit seulement le statut « refusée ».
- **Acceptation** : les tâches que le membre marque « visible du service » reçoivent un grant `team` avec `source = demande:<id>`. Ce marquage est proposé par défaut pour les nouvelles tâches, et le membre peut le retirer tâche par tâche.
- **Révocation** par le membre, à tout moment : les grants `demande:<id>` sont supprimés en une transaction et l'action est journalisée.

### 5. Une seule fonction d'autorisation
- Règle unique : `permsOf(tâche, utilisateur)` (auteur → tout, sinon droits de l'équipe) + `hasPerm()`, dans `apps/server/src/task-rights.ts` depuis la v0.18.0 (avec les règles du § 3 bis). La requête de liste applique la même règle en SQL (auteur, ou membre avec le bit `voir`).
- Toute route l'appelle. Les requêtes de liste filtrent par une sous-requête SQL qui suit la même règle (`visible_task_ids(user)`), testée pour donner le même résultat que `can`.
- **Ressource invisible → 404**, jamais 403 : on ne révèle pas son existence (pas d'énumération d'identifiants).
- Refus par défaut : une action inconnue renvoie `false`.

### 6. Suppression d'un compte
1. Export proposé à la personne (ICS VTODO + JSON) ; un admin peut aussi le déclencher.
2. Les tâches partagées à une équipe sont transférées à un responsable de cette équipe.
3. Les tâches privées sont supprimées.
4. Le compte est supprimé. L'audit conserve le nom d'utilisateur en texte.

### 7. Audit des tâches : des identifiants, jamais de contenu (v0.17.0)
L'audit (table `audit`, recopiée dans `journal.db`) est lu par l'administrateur et le sous-administrateur, qui n'ont aucun droit sur le contenu des tâches (§ 1). Les actions journalisées sur les tâches n'y portent donc **que des identifiants** :

| Action | Détail inscrit |
|---|---|
| `tache.liste_modifiee` | `tâche #<id> : <n> élément(s)` |
| `tache.liste_cochee`, `tache.liste_decochee` | `tâche #<id>, élément #<id>` |
| `tache.archivee` | `tâche #<id>` |
| `tache.serie_creee` (v0.18.0) | `série #<id> : tâche #<id>, <n> occurrence(s)` |
| `tache.serie_modifiee` | `série #<id> → #<id>, depuis la tâche #<id> : <n> retirée(s), <n> créée(s)` |
| `tache.serie_supprimee` | `série #<id>, depuis la tâche #<id> : <n> retirée(s)` |
| `tache.supprimee` (v0.21.0) | `tâche #<id>, équipe #<id>, auteur #<id>` |
| `tache.calendrier_change` (v0.21.0) | `tâche #<id> : équipe #<id> → personnel` (ou l'inverse, ou une autre équipe) |
| `tache.serie_arretee` | `série #<id> : <n> retirée(s)`, ou `série #<id> : <motif>` (arrêt automatique : auteur retiré de l'équipe, sans « Ajouter », compte désactivé) |

Jamais le titre, les notes, le texte d'un élément de liste ni le nom d'une étiquette : l'audit (et son export CSV) ne devient pas un canal de lecture du contenu pour l'administration. L'auteur de l'action, son adresse IP et l'heure sont ceux de toute ligne d'audit. Vérifié par `checklist-archive-rights.test.ts` (« journalisé sans contenu »). Toute nouvelle action d'audit sur une tâche suit la même règle.

## Alternatives considérées
1. **RBAC pur (des rôles globaux qui voient tout)** : rejeté, contraire à l'anti-micromanagement.
2. **ACL génériques sur toutes les ressources** : rejeté, trop large pour 5 permissions sur un seul type de ressource. Elles seraient plus difficiles à tester de façon exhaustive.
3. **Moteur de politiques (Casbin, OPA, Cedar)** : rejeté. C'est une dépendance et un langage en plus, alors que la règle tient en 15 lignes testables.
4. **Accès automatique du responsable à l'équipe** : rejeté par le CDC (la demande et l'accord sont obligatoires).

## Conséquences
- **[+]** Une seule règle, testée sur toute la matrice (rôles × permissions × chemins user/équipe), avec des tests d'IDOR entre équipes et de confidentialité vis-à-vis des admins et des responsables sans accord.
- **[+]** La révocation est exacte grâce à `source`.
- **[-]** La migration 3 doit **reconstruire** `users`, car SQLite ne sait pas modifier une contrainte `CHECK` sur `role`. La reconstruction est faite en transaction après la sauvegarde automatique, avec une copie à l'identique.
- **[!]** Les listes de calendrier pour 800 comptes reposent sur les index `task_grants(grantee_type, grantee_id)` et `team_members(user_id)`.
