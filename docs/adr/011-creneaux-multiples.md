# ADR-011 : plusieurs créneaux horaires le même jour

## Statut
Acceptée (2026-12-09). Mise en œuvre : règles partagées `packages/shared/src/slots.ts` (réexportées par `index.ts`, champ `slots` de `TaskInput` / `TaskPatch` / `Task`), serveur `apps/server/src/slots.ts` et branchements dans `tasks.ts`, `move-undo.ts`, `recurrence.ts`, `notifications.ts` (`whenText`), `export.ts`, migration 25. Interface : `TaskDialog.tsx` (« Ajouter un créneau »), `lib/planning.ts` (charge, conflits, déplacement), `pages/Agenda.tsx` et `AgendaMove.tsx` (un bloc par créneau, glisser-déposer), `DayPlanner.tsx`, `TaskHover.tsx`, `Dashboard.tsx`, `Tasks.tsx`, `TaskFilters.tsx`, `AssignBox.tsx`. Tests : `apps/server/test/creneaux.test.ts`, `apps/web/test/creneaux.test.tsx`.

## Contexte
Demande : « plusieurs créneaux pour une même tâche, toujours le même jour (ex. 11 h à 12 h, 15 h à 16 h, 18 h à 19 h) ». Des créneaux sur des jours différents relèvent d'une série ([ADR-009](009-taches-recurrentes.md)), pas de ce chantier.

Avant cette décision, une tâche a une date civile (`due_date`) et un seul créneau : deux instants `start_at` / `end_at` (ADR-005), servis comme `date`, `startTime`, `endTime`. Tout le reste s'appuie sur ces colonnes :
- tri et pagination des listes (`ORDER BY t.start_at`) ;
- rappels « avant le début » (`fireAt`) ;
- question « tâche passée » (`coalesce(end_at, start_at)`) ;
- annulation d'un déplacement (`move-undo.ts`), propositions d'une personne attribuée, séries, export.

Contraintes : le serveur fait foi (bornes, validation, instants calculés par lui) ; une tâche à un seul créneau doit se comporter et se présenter exactement comme avant (clients ouverts avant la mise à jour, exports, séries existantes) ; migration additive et sûre.

## Décision

### 1. Modèle et stockage
- **API** : nouveau champ `slots`, liste de créneaux `{ startTime, endTime }` (heures murales) sur la date de la tâche.
  - `Task.slots` est toujours servi : `[]` sans heure, un créneau pour une tâche classique, 2 à 8 sinon.
  - `startTime` / `endTime` restent renseignés : début du premier créneau, fin du dernier (l'**enveloppe**). Un client d'avant voit donc la tâche de 11:00 à 19:00, sans rien casser.
- **Stockage** :
  - `tasks.start_at` / `tasks.end_at` = enveloppe (début du premier créneau, fin du dernier). Le tri, les rappels « avant le début » et les « récemment terminées » restent justes sans changement.
  - Le détail est dans `task_slots(task_id, position, start_at, end_at)`, clé primaire `(task_id, position)`, position 0 à 7, clé étrangère `ON DELETE CASCADE` (migration 25, appliquée dans la transaction unique des migrations).
  - La table n'est remplie qu'à partir de **2 créneaux** : une tâche à un seul créneau n'y a aucune ligne et reste lue et écrite comme avant.
- **Instants** calculés par le serveur avec le fuseau de l'installation (`toInstant`, ADR-005), créneau par créneau : 11 h reste 11 h au changement d'heure.

### 2. Règles (partagées entre formulaire et serveur : `slotsProblem`, `slotsInputProblem`)
- au plus **8** créneaux ;
- une **date** obligatoire ;
- chaque créneau a un début avant sa fin ;
- un créneau sans heure de fin n'est permis que **seul** (sa fin vaut alors début + durée estimée, comme avant) ;
- pas de **chevauchement** (« Les créneaux 1 et 2 se chevauchent ») ; deux créneaux **contigus** (11:00-12:00 puis 12:00-13:00) sont permis ;
- **triés** par heure de début : le serveur refuse une liste non triée, le formulaire trie avant l'envoi ;
- tous le même jour : ce sont des heures murales de la date de la tâche, la fin après le début, donc jamais au-delà de minuit ;
- si `startTime` / `endTime` sont envoyés avec `slots`, ils doivent valoir le début du premier et la fin du dernier ;
- `slots: []` retire toutes les heures.
- passage à l'heure d'été : une heure qui n'existe pas ce jour-là (02:00 à 03:00 à Paris) est décalée vers l'avant à la conversion ; si les créneaux ne sont alors plus dans l'ordre, la saisie est refusée avec un message clair (`slotColsProblem`), au lieu d'enregistrer des créneaux qui se chevauchent et bloqueraient la tâche.

### 3. Modification (`PATCH /api/tasks/:id`)
- `slots` donné : il fait foi.
- `slots` absent sur une tâche à plusieurs créneaux (ancien onglet, glisser-déposer, « Déplacer » du survol) :
  - date seule : mêmes heures sur la nouvelle date ;
  - début changé : **tous** les créneaux sont décalés du même écart, refusé (400) si l'un sortait de la journée ;
  - `startTime: null` : heures retirées ;
  - un `endTime` qui ne correspond pas à la fin du dernier créneau après décalage est refusé (**409**, « rechargez la page »). Un onglet qui ne connaît pas les créneaux les écraserait sans les avoir vus (même principe que `assigneeId` sur une tâche à plusieurs personnes).
- **Droit** : modifier les créneaux = même droit que modifier les dates (« Replanifier » ; tâche personnelle : le propriétaire).
- **Déplacement seul** (date, heures, créneaux) : `move-undo.ts` garde aussi les créneaux détaillés ; « Annuler l'action » les remet exactement.

### 4. Séries (ADR-009)
- La tâche modèle d'une série peut avoir des créneaux (`template.slots`, seulement à partir de 2). Chaque occurrence les reçoit sur sa date.
- « Cette occurrence et les suivantes » les propage comme les autres champs.
- Une occurrence peut ensuite avoir ses propres créneaux (PATCH de cette occurrence seulement).
- Occurrence générée le jour du passage à l'heure d'été avec des créneaux dans l'heure sautée : elle garde seulement l'enveloppe (un créneau du début du premier à la fin du dernier), modifiable dans le formulaire ; les autres jours gardent leurs créneaux.
- Des créneaux de modèle illisibles (non triés, qui se chevauchent…) arrêtent la série au balayage, comme un modèle illisible : pas de tâches fausses.

### 5. Propositions d'une personne attribuée
- Une proposition (`AssignInput` « proposer ») reste **un seul horaire**.
- L'accepter sur une tâche à plusieurs créneaux **décale l'ensemble** : le premier créneau commence à l'heure proposée, durées et écarts gardés, la fin proposée est ignorée. Sans heure proposée, les créneaux gardent leurs heures sur la date proposée.
- Une heure qui ferait déborder un créneau sur le jour suivant est refusée dès la proposition (400), et de nouveau à l'acceptation.
- Le formulaire de proposition le dit et ne montre pas de fin.

### 6. Affichage, charge, conflits
- **Texte** (notifications `whenText`, survol, carte de la liste, tableau de bord, confirmation de déplacement, attributions) : format existant, heures à la suite, « mar. 9 déc. · 11:00–12:00, 15:00–16:00, 18:00–19:00 ». Le journal d'audit ne contient que des identifiants, jamais d'heures (inchangé).
- **Charge** (planning du formulaire, tableau de bord, tri par durée) : somme des durées des créneaux, pas l'enveloppe.
- **Conflits** (avertissements indicatifs) : vérifiés créneau par créneau ; un trou entre deux créneaux n'est pas un chevauchement.
- **Agenda** (semaine, jour) et **planning du formulaire** : un bloc par créneau, chacun ouvre la même tâche, avec « créneau 2/3 ». En vue mois, la pastille montre l'heure de début et « +2 ».
- **Glisser-déposer** : déplacer un bloc décale tous les créneaux du même écart (même jour d'arrivée), avec la confirmation existante ; refusé, avec un message, si un créneau débordait sur un autre jour.

### 7. Export
`export.ts` ajoute à chaque tâche `slots: [{ startAt, endAt }]` (instants UTC) : le détail pour une tâche à plusieurs créneaux, sinon le créneau unique, ou `[]`. `startAt` / `endAt` restent l'enveloppe. Ajout compatible : un lecteur d'avant l'ignore. Il n'existe pas d'import de tâches : rien d'autre à rendre compatible.

## Alternatives considérées
1. **Une tâche par créneau** (tâches liées) : rejeté. Statut, liste de contrôle, attributions et rappels seraient dupliqués ou devraient être synchronisés ; « faite » à 12 h ne vaudrait pas pour 15 h.
2. **Tous les créneaux dans `task_slots`, même un seul** : rejeté. Chaque tâche existante devrait y être recopiée par la migration, chaque lecture ferait une jointure de plus, et l'enveloppe devrait de toute façon rester dans `tasks` pour le tri et les rappels.
3. **Créneaux en JSON dans une colonne de `tasks`** : rejeté. Pas de contrainte de base (nombre, clé étrangère) et plus difficile à interroger ; une table fille bornée par une clé primaire reste simple.
4. **`startTime` / `endTime` = premier créneau** (au lieu de l'enveloppe) : rejeté. Les colonnes `start_at` / `end_at` doivent être l'enveloppe pour le tri et les « récemment terminées » ; l'API reste alignée sur elles.

## Conséquences
- **[+]** Une tâche à un seul créneau ne change ni de forme ni de stockage ; les requêtes indexées et les rappels n'ont pas changé.
- **[+]** Une seule requête de plus par liste (`task_slots` par clé primaire, pour toutes les tâches de la page).
- **[-]** Un client d'avant la mise à jour voit l'enveloppe (11:00-19:00) et ne peut pas changer la fin d'une tâche à plusieurs créneaux (409, « rechargez la page »).
- **[-]** Le rappel « avant le début » ne vaut que pour le premier créneau.
- **[!]** Points ouverts :
  - rappels par créneau ;
  - export ICS (ADR-005), qui devra produire un événement par créneau ;
  - proposition d'une personne attribuée avec plusieurs créneaux.
