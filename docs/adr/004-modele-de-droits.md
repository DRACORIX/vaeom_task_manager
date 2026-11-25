# ADR-004 : modèle de droits

## Statut
Acceptée (2026-11-19), validée par l'humain le 2026-11-19 (« on go pour la suite »).

**Mise en œuvre au palier 1** : rôles d'instance, équipes, membres avec droits, **calendrier d'équipe** (`tasks.team_id`) et `can()` appliqué aux routes de tâches (`apps/server/src/tasks.ts`, `teams.ts`). **v0.8.0** : partage du **calendrier personnel** avec une personne (`calendar_shares` : invitation, acceptation, masque borné à voir/modifier/replanifier/supprimer), pris en compte par la même requête de visibilité et `permsOf`. **v0.10.0** : attribution d'une tâche d'équipe à un membre (`tasks.assignee_id`, `assigned_by`, `assign_state` ∈ {proposée, acceptée, en attente}, contre-proposition `prop_*`, migration 13). Parties : la personne attribuée et celle qui a attribué ; les actions permises sont calculées par le serveur (`assignmentOf`), une contre-proposition n'est appliquée qu'après accord de l'autre partie. La personne attribuée change le statut sans « modifier » ; réattribuer exige « modifier » ; personne attribuée = membre actif avec « voir ». **v0.16.0** : archives des tâches terminées (migration 17) : la liste `GET /api/tasks/archives` passe par la même requête de visibilité que les tâches (calendrier personnel ou d'équipe avec « voir ») ; restaurer (`POST /api/tasks/:id/restaurer`) exige « modifier » ; le délai d'archivage est celui du propriétaire (auteur) de la tâche, jamais une valeur envoyée par le client. Attribution à 1..20 personnes (table `task_assignees`, migration 18) ; chaque attribution a ses deux parties et ses actions ; l'état et la contre-proposition d'une attribution ne sont montrés qu'à ses parties, à l'auteur et à qui a « modifier ». Restent pour le palier 5 : les partages tâche par tâche (`task_grants`), la permission « proposer » et la demande d'accès.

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
| Créer, verrouiller, réinitialiser, supprimer un compte | ✓ | ✓ (sauf un admin ou un sous-admin) | |
| Créer une équipe, nommer ses responsables | ✓ | ✓ | |
| Lire l'audit | ✓ | ✓ | |
| Répondre au support (statut des tickets) | ✓ | | |

**v0.9.0** : `sous_admin` est stocké dans `users.sub_admin` (migration 12 : changer le `CHECK` de `users.role` aurait imposé de recréer la table, avec ses suppressions en cascade). Le rôle est calculé à chaque requête (`roleSql`/`roleOf`, `apps/server/src/security.ts`) : nommer ou révoquer prend effet sans reconnexion. Routes : `config.role = "admin"` (administrateur seul) ou `"gestion"` (administrateur ou sous-admin) ; une garde refuse au sous-admin toute action sur un compte admin ou sous-admin (`sub-admin.test.ts`). Équipes : un sous-admin ne s'ajoute pas, ne s'invite pas et ne change pas ses propres droits (sinon il se donnerait accès au contenu) ; il ne modifie ni ne retire un admin ou un sous-admin (il peut l'inviter : accord requis) ; il ne se désigne pas repreneur des tâches d'un compte supprimé. Pouvoirs hérités, assumés : l'export d'un compte contient ses tâches personnelles, et la réinitialisation donne un mot de passe temporaire ; les deux sont journalisés.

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
  | 16 | `supprimer` | Supprimer une tâche de l'équipe |
  | 32 | `gerer` | Ajouter, retirer des membres et régler leurs droits (sauf responsables) |

  - Tout droit implique `voir`. Un **responsable** a les 6 (63).
  - Seul un **admin** nomme ou retire un responsable.
- **L'auteur d'une tâche** a toujours tous les droits sur elle, et lui seul la déplace d'un calendrier à l'autre.
- **Tâche sans équipe** : privée, visible de son seul auteur.
- **Palier 5** : partages tâche par tâche (`task_grants(task_id, grantee_type, grantee_id, perms, source)`) avec le même masque, plus `proposer` (une modification en attente que l'auteur valide).

### 4. Demande d'accès (responsable → membre)
`access_requests(id, team_id, requester_id, target_id, perms, status, created_at, decided_at)`, où `status` ∈ {`en_attente`, `acceptee`, `refusee`, `revoquee`}.
- **Refus** : aucun effet, sans justification demandée. Le responsable voit seulement le statut « refusée ».
- **Acceptation** : les tâches que le membre marque « visible du service » reçoivent un grant `team` avec `source = demande:<id>`. Ce marquage est proposé par défaut pour les nouvelles tâches, et le membre peut le retirer tâche par tâche.
- **Révocation** par le membre, à tout moment : les grants `demande:<id>` sont supprimés en une transaction et l'action est journalisée.

### 5. Une seule fonction d'autorisation
- Règle unique : `permsOf(tâche, utilisateur)` (auteur → tout, sinon droits de l'équipe) + `hasPerm()`, dans `apps/server/src/tasks.ts`. La requête de liste applique la même règle en SQL (auteur, ou membre avec le bit `voir`).
- Toute route l'appelle. Les requêtes de liste filtrent par une sous-requête SQL qui suit la même règle (`visible_task_ids(user)`), testée pour donner le même résultat que `can`.
- **Ressource invisible → 404**, jamais 403 : on ne révèle pas son existence (pas d'énumération d'identifiants).
- Refus par défaut : une action inconnue renvoie `false`.

### 6. Suppression d'un compte
1. Export proposé à la personne (ICS VTODO + JSON) ; un admin peut aussi le déclencher.
2. Les tâches partagées à une équipe sont transférées à un responsable de cette équipe.
3. Les tâches privées sont supprimées.
4. Le compte est supprimé. L'audit conserve le nom d'utilisateur en texte.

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
