# ADR-009 : tâches récurrentes

## Statut
Acceptée (2026-11-26, validée par l'humain après recette de la v0.18.0). Mise en œuvre : règle et résumé `packages/shared/src/recurrence.ts`, serveur `apps/server/src/recurrence.ts` (branchements minimes dans `tasks.ts`), migration 21, interface `apps/web/src/components/RecurrenceEditor.tsx` et `TaskDialog.tsx`, icône de répétition dans l'agenda (`TaskHover.tsx`) et sur les cartes de la page Tâches (`Tasks.tsx`). Livrée en v0.18.0. Tests : `recurrence-rules.test.ts`, `recurrence.test.ts`, `recurrence-editor.test.tsx`.

Cette décision **remplace le point 5 de l'ADR-005** (RRULE, occurrences calculées et non stockées) pour les tâches.

## Contexte
Demande : « ajouter des tâches récurrentes, par exemple tous les jours de x à x ou toutes les semaines, tous les jeudis et mardis, tous les mois, tous les 1er du mois, jours ouvrés, etc. ».

Une tâche de Vaeom n'est pas un simple événement d'agenda. Elle a un statut (à faire, en cours, fait), une liste de contrôle cochée, des attributions acceptées ou contre-proposées, des rappels, un archivage. Tous les écrans (agenda, tableau de bord, colonnes, « à décider », bilan de la semaine, archives) lisent la table `tasks` par des requêtes indexées.

Contraintes :
- le serveur fait foi : aucune règle libre venant du client, des bornes partout ;
- des requêtes performantes : pas de N+1, pas de génération illimitée ;
- des dates civiles sans dérive au changement d'heure (ADR-005) ;
- un audit qui ne contient que des identifiants (ADR-004).

## Décision

### 1. Occurrences matérialisées
- Une **série** (`task_series`) porte la règle, la tâche modèle (titre, notes, horaires, durée, échéance relative, étiquettes, textes de la liste, personnes attribuées, rappels relatifs), le propriétaire et l'équipe éventuelle, la date de début, la fin éventuelle et un curseur `generated_until`.
- Chaque **occurrence est une vraie tâche** liée par `tasks.series_id` et `tasks.series_date` (date de la règle, qui reste l'identité de l'occurrence même si on la déplace).
- L'index unique partiel `(series_id, series_date)` rend la génération **idempotente** : une date n'a jamais deux occurrences.
- **Horizon glissant** : les occurrences existent jusqu'à aujourd'hui + **90 jours**, au plus **150 par série et par passage**. Le balayage du serveur les prolonge au démarrage puis **toutes les heures**. Il traite des lots de 100 séries (au plus 1 000 par passage), avec une transaction courte par série ; une série en erreur est reprise au passage suivant sans bloquer les autres. Une règle ou un modèle illisible arrête la série.
- Un retard du balayage (serveur arrêté) n'est pas rattrapé au-delà de **31 jours** dans le passé. Une série ne peut pas non plus commencer plus de 31 jours dans le passé.

### 2. Règle fermée (schéma `Recurrence`, strict)
| Fréquence | Intervalle | Options |
|---|---|---|
| `jour` | 1 à 31 | `workdaysOnly` : jours ouvrés seulement |
| `semaine` | 1 à 52 | `weekdays` : 1 à 7 jours ISO, sans doublon (au moins un) |
| `mois` | 1 à 12 | `monthly` : `{jour 1..31}`, `{rang 1..4 ou -1 (dernier), jour de semaine}`, `{ouvre premier ou dernier}` |
| `an` | 1 à 10 | jour et mois de la date de début |

- **Fin** : `jamais`, `date` (jusqu'au, incluse), `nombre` (1 à 1 000). « Après N fois » est converti à la création en date de la N-ième occurrence (`until_date`), calculée avec les jours non travaillés de ce moment. Les dates sont bornées à 2000-2199.
- **Le 31 d'un mois plus court → dernier jour du mois** (et le 29 février d'une règle annuelle → 28 février). Pour une échéance de fin de mois, c'est plus utile que de sauter le mois. Le résumé le dit : « le 31 (ou le dernier jour du mois) ».
- **Jours ouvrés** : jours non travaillés du propriétaire (préférence `nonWorkingDays`) pour une série personnelle, **samedi et dimanche** pour une série d'équipe (les préférences sont personnelles), plus les **jours fériés** de l'instance. Ils ne servent qu'à `jour` + `workdaysOnly` (les jours non ouvrés sont **sautés**, pas décalés) et au premier ou dernier jour ouvré du mois (mois sauté s'il n'y en a aucun). Des jours de semaine choisis explicitement ne sont jamais filtrés.
- **Intervalle** : il est compté depuis la date de début, en semaines ISO (lundi) pour l'hebdomadaire et en mois civils pour le mensuel.
- « **Tous les jours de x à x** » se dit de deux façons : une plage de dates (quotidien + fin « jusqu'au ») ou une plage de jours de semaine (hebdomadaire du lundi au vendredi, résumé « du lundi au vendredi »).
- **Calcul** : numéros de jour en UTC pur (dates civiles), donc sans dérive au changement d'heure. Chaque fréquence saute directement à la première période utile, sans reparcourir la série depuis son début. Une règle qui ne trouve aucune date s'arrête à la borne. Les heures murales du modèle sont converties en instants **par occurrence**, dans le fuseau de l'instance : 9 h reste 9 h en hiver comme en été.
- Le **résumé français** est calculé dans `shared`, à l'identique côté serveur et interface : « Toutes les semaines le mardi et le jeudi, jusqu'au 31/12/2026 ».

### 3. API
- `POST /api/tasks` avec `recurrence` (date obligatoire) : la tâche est calée sur la première date de la règle à partir de sa date, l'échéance suivant du même écart (366 jours au plus). Dans la même transaction, elle devient la première occurrence, la série est créée et les suivantes sont générées jusqu'à l'horizon.
- `PATCH /api/tasks/:id` et `DELETE /api/tasks/:id` : **cette occurrence seulement**. Une occurrence supprimée seule est retenue dans `task_series_skips` : elle n'est jamais recréée, même après un « et les suivantes ».
- `PUT /api/series/:id/suivantes` `{ from, task }` : **cette occurrence et les suivantes**. La série est coupée à cette occurrence (ou à la nouvelle date si elle est avant), puis une nouvelle série est créée avec la nouvelle règle et le nouveau modèle.
  - L'occurrence modifiée et les suivantes **non commencées** sont recréées. Non commencée = à faire, ni annulée ni archivée, et `updated_at = created_at` (jamais modifiée, cochée, déplacée, ni attribution acceptée à la main).
  - Les occurrences commencées restent telles quelles, rattachées à la nouvelle série : leur date n'est pas recréée. L'ancienne série garde son passé et s'arrête ; vide, elle est supprimée.
  - Le calendrier d'une série ne change pas. Une occurrence terminée ne sert pas de point de départ (409).
- `DELETE /api/series/:id/occurrences/:taskId` : supprime cette occurrence et les suivantes, sauf celles déjà faites, et arrête la série.
- `POST /api/series/:id/arreter` : plus aucune occurrence après aujourd'hui ; les occurrences à venir non commencées sont retirées.
- `GET /api/series/:id` (règle, résumé, bornes, `canEdit`, `canDelete`) et `POST /api/series/apercu` (résumé et 5 prochaines dates, calculés comme pour la vraie série).
- `Task` expose `seriesId` et `recurrenceSummary` (une requête pour toutes les séries d'une liste).

### 4. Droits
- **Créer** : comme une tâche (son calendrier, ou le droit « Ajouter » de l'équipe).
- **Chaque occurrence** : exactement les droits d'une tâche.
- **Gérer la série** :
  - calendrier personnel : son **propriétaire seul**. Une personne avec qui il est partagé voit la série et agit sur les occurrences selon ses droits ;
  - équipe, **auteur de la série** : « Ajouter » dans l'équipe pour tout (modifier les suivantes, supprimer, arrêter) ; sans « Ajouter », 403 ;
  - équipe, **autre personne** : « Supprimer » (bit 16, « Supprimer, annuler (tâches des autres) » depuis le 2026-11-30 ; archiver relève désormais du bit 128, sans effet sur les séries) pour supprimer les suivantes ou arrêter ; « et les suivantes » retire des occurrences (fin raccourcie, moins de dates) : « Modifier » + « Ajouter » + « Supprimer ».
  - Même règle que pour une tâche (`seriesRightsOf`, `apps/server/src/task-rights.ts`), appliquée à `GET /api/series/:id` (`canEdit`, `canDelete`) et à chaque route de la série.
- **Série orpheline** : une série d'équipe n'est prolongée que si son auteur est actif et a encore « Ajouter » dans l'équipe ; une série personnelle, que si le compte est actif. Sinon le balayage l'arrête (`ended_at`) au lieu de la prolonger. Elle est aussi arrêtée tout de suite, dans la même transaction, au retrait du membre, à la perte de « Ajouter » et à la désactivation du compte ; les occurrences déjà créées restent. Audit `tache.serie_arretee` (identifiants et motif seulement). Une réactivation ne relance pas la série.
- **Occurrence changée de calendrier** (autre équipe, calendrier personnel) : elle sort de la série (`series_id` remis à NULL, sa date retenue comme une occurrence supprimée seule). Défense en profondeur : les routes de la série ne touchent que les occurrences de son calendrier et de son propriétaire.
- **Plafonds** : 50 séries actives par personne (séries personnelles) et 200 par équipe ; au-delà, 409. Limite de débit propre : 20 créations de série ou « et les suivantes » par 10 minutes et par personne (429), en plus de la limite globale.
- Les droits fins d'une tâche d'équipe ([ADR-004](004-modele-de-droits.md), § 3 bis) valent pour chaque occurrence : annuler, archiver ou supprimer seule l'occurrence d'un autre demande le bit 16 ; une occurrence archivée est en lecture seule.
- La visibilité de `GET /api/series/:id` est celle des tâches. Sinon, la réponse est 404.
- **Attributions** : les occurrences générées sont attribuées comme la tâche modèle, aux membres encore actifs avec « voir ». La personne n'est prévenue qu'une fois (première occurrence). **Accepter une occurrence accepte les suivantes** encore proposées, sans contre-proposition, et celles générées ensuite. Refuser ne vaut que pour l'occurrence.
- **Rappels** : seuls les rappels relatifs (avant le début, avant l'échéance) sont reproduits, pour leur auteur s'il voit encore la tâche. Un rappel déjà passé n'est pas créé.
- **Audit** : `tache.serie_creee`, `tache.serie_modifiee`, `tache.serie_supprimee`, `tache.serie_arretee`, avec des identifiants et des nombres seulement, jamais de titre.

## Alternatives considérées
1. **Occurrences virtuelles calculées à la lecture (RRULE + exceptions, ADR-005 § 5)**, rejeté :
   - chaque écran et chaque requête indexée (agenda, tableau de bord, « à décider », bilan, rappels, archivage) devrait fusionner des tâches réelles et calculées ;
   - le statut, les coches, les attributions et l'archivage d'une occurrence demanderaient de toute façon de la matérialiser à la première modification.
2. **RRULE libre stockée telle quelle** : rejeté. C'est une surface d'attaque (règles à la seconde, expansions illimitées) et l'interface n'en propose qu'une petite partie. La règle fermée reste exportable en RRULE si besoin (ICS).
3. **Tout générer jusqu'à la fin** : rejeté. Une série « jamais » ou de 1 000 occurrences gonflerait la base et les listes. L'horizon de 90 jours couvre l'agenda (trimestre) et le tableau de bord.
4. **Modifier la série en place** au lieu de la couper : rejeté. Le résumé des occurrences passées changerait, et une règle modifiée créerait des doublons avec des occurrences anciennes.

## Conséquences
- **[+]** Tous les écrans fonctionnent sans changement ; chaque occurrence a son statut, sa liste, ses attributions et son archivage. La génération est bornée et idempotente, et ses requêtes sont indexées : `task_series_extend`, `tasks_series`, `task_series_owner` / `_team`.
- **[-]** Une série ne s'étend pas au-delà de 90 jours dans l'agenda : une vue à 5 mois montre les mois lointains sans leurs occurrences jusqu'au passage du balayage.
- **[-]** Les jours non travaillés et les jours fériés sont lus au moment de la génération. Les changer n'affecte que les occurrences pas encore créées, et la date de fin d'un « après N fois » reste celle calculée à la création.
- **[!]** Points ouverts :
  - rendre récurrente une tâche existante (aujourd'hui, seulement à la création) ;
  - reprendre une série dont l'auteur est supprimé : les séries suivent leur propriétaire (`ON DELETE CASCADE`). Les tâches d'équipe transférées gardent leurs occurrences, mais la série s'arrête ;
  - l'export ICS ;
  - la notification d'une série (et non d'une occurrence) aux personnes attribuées.
