# Tutoriel : agenda, jours fériés et fuseau horaire

L'**Agenda** (menu Tâches → Agenda) réunit vos tâches et celles des équipes dont vous voyez le calendrier. La page d'accueil est le **tableau de bord** de la semaine.

## Les vues
| Vue | Touche | Contenu |
|---|---|---|
| 3 mois | `1` | Trois mois en colonnes ; jours vides repliés (« 12 – 18 · libre »), jours chargés dépliés |
| Mois | `2` | Le mois en grille. Jusqu'à 3 tâches par jour, puis « + N autres » |
| Semaine | `3` | Les 7 jours (ou 5) heure par heure, avec une ligne « Journée » pour les tâches sans heure |
| Jour | `4` | Une journée heure par heure |

- **Naviguer** : `←` / `→`, ou les flèches à côté de **Aujourd'hui**.
- **Revenir à aujourd'hui** : `t`.
- **Dans la vue Mois**, cliquer sur le numéro d'un jour ouvre ce jour.
- Les raccourcis sont des touches simples, sans conflit avec le navigateur, et ne s'activent pas pendant une saisie.

## Jours ouvrables seulement
Les jours non travaillés (samedi et dimanche par défaut, ou par exemple vendredi et samedi) se cochent dans **Compte → Affichage**, avec le **premier jour de la semaine** (lundi par défaut). La case **Jours ouvrables seulement** (menu **Affichage**) les masque en vue Mois, 3 et 5 mois et Semaine ; sinon ils restent affichés, légèrement grisés. Ces réglages sont enregistrés dans le compte (validés par le serveur).

## Repères
- **Aujourd'hui** : numéro sur pastille orange. En vue Semaine et Jour, une **ligne orange** marque l'heure actuelle.
- **Passé** : estompé. **Futur** : normal.
- **Tâche importante** : fond rouge hachuré qui défile très lentement, et petite flamme. L'animation s'arrête si le système demande de réduire les animations.
- **Jour férié** : étiquette tramée (« Toussaint ») et colonne légèrement teintée, comme les jours non travaillés.
- **Tâche faite** : barrée, en gris.

## La barre d'outils
- **Ligne du haut** : les flèches et **Aujourd'hui** (toujours à gauche, à la même place), puis la période affichée.
- **Ligne du bas, juste au-dessus de la grille** : la vue, les jours affichés, la boîte **Calendriers affichés**, le menu **Affichage**, puis **Absence** et **Nouvelle tâche** alignés à droite (ils passent à la ligne sur un écran étroit).

## Deux calendriers
Dans la boîte **Calendriers affichés** :
1. **Le mien** (ou **L'équipe**) : un seul calendrier ; **Deux calendriers** : deux à la fois.
2. Choisir le **calendrier 1** (bleu, repère rond) et le **calendrier 2** (orange, repère en losange) parmi le vôtre, vos équipes et les calendriers partagés avec vous.
3. Disposition : **Superposés** (les deux dans les mêmes jours) ou **Côte à côte** (chaque jour coupé en deux, 1 à gauche, 2 à droite).
4. **×** retire le deuxième calendrier.

Chaque tâche porte le repère de son calendrier, dans les deux dispositions ; la forme (rond, losange) double la couleur, et le survol du repère donne le nom du calendrier. Il n'y a plus de légende sous la barre. Une nouvelle tâche va dans le calendrier 1.

## Ajouter une tâche
- **Nouvelle tâche**, ou la touche `n`.
- Ou cliquer sur une case vide (un jour en vue Mois, une heure ou la ligne « Journée » en vue Semaine ou Jour) : un petit menu propose **Nouvelle tâche ici** (date et heure déjà remplies) ou **Caler une tâche existante…** (liste des tâches de votre calendrier, celles à planifier d'abord, avec recherche ; une confirmation suit).

La fenêtre montre d'abord le **titre** (obligatoire, 200 caractères au plus) et les **notes** (facultatives, 10 000 caractères au plus), puis le **calendrier** (le vôtre, privé, ou celui d'une équipe où vous avez « Ajouter »). Le reste s'ajoute par des boutons :

| Bouton | Section ajoutée |
|---|---|
| **+ Date** | Jour, début, fin (facultative : sinon début + durée estimée, 30 min par défaut), durée estimée. Sans date, la tâche reste « à planifier » (liste **Tâches**) ; sans heure, elle occupe la journée |
| **+ Échéance** | Date limite, heure facultative |
| **+ Étiquettes** | Étiquettes du calendrier de la tâche ; lien **Gérer** si vous avez le droit de les modifier |
| **+ Rappel** | Rappels (10 au plus), visibles de vous seul |
| **+ Attribuer** | Membres de l'équipe à qui la tâche est confiée (20 au plus) |
| **+ Liste** | Liste de contrôle (50 éléments au plus) ; sans date, la tâche devient une « liste de tâches » |
| **+ Répéter** | Tâche récurrente (création seulement) : chaque jour (option jours ouvrés), chaque semaine (jours choisis), chaque mois (le 15, le 2e mardi, le dernier vendredi, le premier ou dernier jour ouvré), chaque année ; fin jamais, à une date ou après N fois ; résumé et 5 prochaines dates |

- La **croix** d'une section la retire et **vide ses valeurs**.
- Un trait sépare chaque catégorie ; le **(i)** d'une section affiche son aide.
- En modification, les sections déjà renseignées sont ouvertes d'office.
- En bas : **Importante** (hachures rouges dans l'agenda) et, pour une tâche existante, **Faite**.

**Annuler** (ou `Échap`) ferme la fenêtre sans rien enregistrer.

**Planning à côté du formulaire** : sur grand écran, un planning de 1, 2 ou 3 jours s'affiche à droite (sur petit écran : **Voir le planning**). Il commence au jour de la tâche, sinon à aujourd'hui, et suit la date saisie ; flèches, **Aujourd'hui** et choix de date pour naviguer. La tâche saisie y apparaît en pointillés et chaque jour montre sa charge (« 5 h 30 prévues sur 8 h »). Un clic sur un créneau remplit jour, début et fin en gardant la durée ; **+ Sans heure** la pose sur la journée. Les chevauchements, absences, jours fériés et dates passées sont signalés sous la grille, sans empêcher d'enregistrer. Sans le droit de replanifier, le planning se consulte seulement.

## Modifier, terminer, supprimer
Cliquer sur une tâche. Selon vos droits :
- les champs sont modifiables ou grisés ;
- la case **Faite** est proposée ;
- **Supprimer** apparaît si vous avez le droit.

Une **tâche récurrente** porte une icône de répétition ; le survol donne la règle. La modifier ou la supprimer demande : **cette occurrence seulement**, ou **cette occurrence et les suivantes** (les suivantes non commencées sont recréées ; celles déjà commencées ne bougent pas). Chaque occurrence est une vraie tâche, créée jusqu'à 90 jours à l'avance. Détails : [ADR-009](../adr/009-taches-recurrentes.md).

**Déplacer par glisser-déposer** : glisser une tâche prévue vers un autre jour (heures gardées), un autre créneau (au quart d'heure, durée gardée) ou la ligne « Journée » (heures retirées). Une confirmation rappelle l'ancienne et la nouvelle place et signale les chevauchements ; **Annuler l'action** dans le message qui suit la remet en place : le serveur remet aussi chaque attribution telle qu'avant (acceptée, en attente, autre date proposée), sans nouvelle demande ni notification, et retire la notification « replanifiée » du déplacement (seule la personne qui a déplacé, dans les 5 minutes, si la tâche n'a pas changé depuis). En côte à côte, déposer dans la moitié de l'autre calendrier ne change pas le calendrier de la tâche. Il faut le droit de replanifier.

Les changements faits par d'autres (tâches, absences, membres d'une équipe) apparaissent sans recharger la page.

Voir [équipes et droits](equipes-et-droits.md).

## Jours fériés (administrateur)
**Administration → Paramètres → Jours fériés** :
1. **Pays** : France (11 jours légaux, fêtes mobiles calculées chaque année : Pâques, Ascension, Pentecôte), ou Aucun.
2. **Alsace-Moselle** : ajoute le Vendredi saint et la Saint-Étienne.
3. **Décocher** un jour que l'entreprise travaille (souvent le lundi de Pentecôte).
4. **Jours de l'entreprise** : ajouter une date et un libellé (« Pont de l'Ascension », « Fermeture annuelle »).
5. **Enregistrer** : l'agenda de tout le monde est à jour, et le changement est inscrit au journal.

## Fuseau horaire (administrateur)
**Administration → Paramètres → Fuseau horaire**. Choisir celui du pays de l'installation (par défaut `Europe/Paris`).

- Les heures sont stockées en temps universel (UTC) et affichées dans ce fuseau.
- Une réunion à 9 h reste à 9 h après le passage à l'heure d'été ou d'hiver.
- Une heure qui n'existe pas (2 h 30 le jour du passage à l'heure d'été) est décalée à 3 h 30.

Détails techniques : ADR-005 (`docs/adr/005-temps-et-fuseaux.md`).

## Échéances, durées, superpositions, rappels (palier 1, 2026-11-19)
- **Échéance** (`deadline_date`, `deadline_at` si heure) : distincte du jour prévu, affichée avec un drapeau.
- **Durée estimée** (5 min à 1 semaine) : sert à « À planifier » et à calculer la fin si seul le début est donné.
- **Superposition** : deux créneaux qui se chevauchent sont acceptés et affichés côte à côte.
- **Rappels** (table `reminders`), par personne :
  - ancre « début » ou « échéance », délai de 0 à 1 an, urgence info, normal ou urgent ;
  - instant de déclenchement calculé en UTC (9 h locale si pas d'heure) et recalculé quand la date change ;
  - affichés dans la cloche, à traiter par « Vu » ou « Plus tard ».
- **Étiquettes** (`labels`, `task_labels`) : personnelles, couleur, icône (liste fermée), motif (liste fermée). Elles sont validées par le serveur.

## Version 0.2.0 (2026-11-19) : affichage personnel, absences, survol
- **Préférences** (table `user_prefs`, JSON validé par Zod à chaque écriture) : week-ends, journée habituelle (début, fin), agenda limité aux heures habituelles, confirmation avant glisser-déposer, couleurs mémorisées (24 au plus). `GET` et `PATCH /api/auth/preferences` ; un `PATCH` partiel est fusionné puis revalidé en entier (fin de journée après le début).
- **Absences** (table `absences`) : motif dans une liste fermée, période journée, matin ou après-midi (demi-journée = un seul jour), un an au plus. `GET /api/absences?from&to[&team]` : sans `team`, les siennes ; avec `team`, aussi celles des membres si l'on a « voir », **motif et note masqués**. Écriture et suppression : l'auteur seul (sinon 404).
- **Tâches** : `doneAt` (horodaté par le serveur au passage à « fait », effacé à la réouverture) et `cancelled` (annulation réversible, droit « Modifier »). Les rappels d'une tâche annulée ne sonnent plus.
- **Étiquettes v2** : fond, contour, forme (motif) et couleur du texte séparés, emoji facultatif (un seul, vérifié par le serveur). Migration 7 : « Plein » devient un fond, « Contour » un contour.
- **Vérifier** : `npm run verify` (tests `preferences-absences.test.ts`, `planning.test.ts`).

## Version 0.3.0 (2026-11-20) : vue semaine glissante, charge colorée
- **Préférence `weekStart`** : `lundi` (semaine civile), `jour` (fenêtre glissante qui commence au jour affiché), `veille` (le jour précédent en 1re colonne). Liste fermée validée par Zod côté serveur ; toute autre valeur → 400. Calcul des colonnes : `weekDays()` dans `apps/web/src/lib/dates.ts` (week-ends masqués sautés, 5 ou 7 colonnes).
- **Charge** : `loadLevel()` dans `apps/web/src/lib/load.ts`, temps prévu / journée habituelle ; seuils 40, 60, 75, 90 % ; surcharge au-delà de 8 h ou de 90 %. Affichage seul : le temps prévu vient des tâches renvoyées par le serveur.
- **Vérifier** : `npm run verify` (tests `apps/web/test/dates.test.ts`, `preferences-absences.test.ts`).

## Version 0.4.0 (2026-11-20) : rappels du jour, jour J positionnable, saisie protégée
- **Préférences** : `weekStart` vaut `lundi` ou `jour` ; `todayIndex` (entier 0 à 6) donne la colonne du jour J. Une ancienne valeur `veille` est relue comme `jour` + colonne 2 (`prefsOf`). Valeurs hors contrat → 400.
- **`GET /api/reminders/today`** : rappels non traités dont l'instant est avant minuit (fuseau de l'instance, calcul serveur), triés par urgence. Test dans `planning.test.ts`.
- **Charge** : somme des tâches non annulées (faites comprises).
- **Fenêtre de tâche** : garde de saisie (`useBlocker` du routeur « données », `beforeunload`, Échap). Le routeur passe de `BrowserRouter` à `createBrowserRouter`.
- **Performance** : pages en `React.lazy` (sauf tableau de bord et connexion), `placeholderData` pour garder la période affichée pendant le chargement de la suivante, squelettes. Animations en CSS (aucune dépendance ajoutée).

## Version 0.5.0 (2026-11-20) : rappels v2, tâches passées
- **Rappels** (migration 8, table `reminders` recréée) : `anchor` ∈ `debut | echeance | date` ; `at_local` (date + heure murale) pour `date` ; `repeat_every` (`jour | semaine | mois`) et `repeat_until` (date civile) vont ensemble (contrainte CHECK). En entrée, `maintenant` est converti par le serveur en `date` à l'heure courante. Validation Zod : date requise pour `date`, répétition seulement sur une date précise, fin ≥ début, un an au plus, 10 rappels au plus.
- **Vu sur un rappel répété** : le serveur avance `at_local` jusqu'à la première occurrence future (`nextOccurrence`, Temporal) ; au-delà de `repeat_until`, le rappel est clos.
- **Réenregistrement** : un rappel identique (mêmes paramètres, même instant) garde son `dismissed_at`.
- **Tâches passées** : `GET /api/tasks/review` (mes tâches à créneau terminé depuis moins de 7 jours, ni faites ni annulées, sans « Plus tard ») ; `POST /api/tasks/:id/review/later` (table `task_reviews`, effacée si la tâche est replanifiée).
- **Vérifier** : `npm run verify` (tests « rappels v2 et tâches passées » dans `planning.test.ts`).

## Version 0.16.0 : préférences d'affichage v2, archivage des tâches
- **Préférences** : `nonWorkingDays` (jours ISO 1 à 7, au plus 6, sans doublon, rangés par le serveur ; défaut [6, 7]), `firstDayOfWeek` (1 à 7, défaut 1), `workdaysOnly` (défaut false, remplace `weekends`), `archiveAfter` (`immediat | 1h | 1j | 1sem | 1mois`, défaut `1sem` ; 1 mois = 30 jours). L'ancienne clé `weekends` est relue par `prefsOf` (`weekends: false` → `workdaysOnly: true`) puis disparaît à la prochaine écriture ; en `PATCH` (onglet resté ouvert pendant la mise à jour), un booléen `weekends` est converti (`false` → `workdaysOnly: true`, `true` → `false`, sauf si `workdaysOnly` est aussi envoyé) puis ignoré, jamais enregistré ; toute autre valeur est refusée (400). Calcul des colonnes : `weekDays()`, `startOfWeek(d, first)`, `monthGrid(d, first)` dans `apps/web/src/lib/dates.ts`. Le bilan `GET /api/tasks/semaine` part du `firstDayOfWeek` de la personne (calcul serveur).
- **Archivage** (migration 17) : `tasks.archive_from` (début du délai : passage à « fait » ou « annulée », ou restauration ; NULL = tâche ouverte) et `tasks.archived_at`, posés par le serveur seul. Délai = préférence du **propriétaire** (auteur) de la tâche, aussi pour une tâche d'équipe. Balayage toutes les 60 s (`apps/server/src/archive.ts`, une requête globale par lots de 500, 20 lots au plus par passage) sur l'index partiel `tasks_to_archive` ; `immediat` archive à la transition. Rouvrir une tâche efface `archive_from` et `archived_at`.
- **Lecture** : `GET /api/tasks` et `GET /api/tasks/a-decider` (attributions multiples comprises) excluent les archivées (`archived_at IS NULL`) ; dans le bilan de la semaine, « à faire » les exclut, « faites » les compte (sinon « immédiatement » n'afficherait jamais rien de fait). `Task.archivedAt` est exposé ; l'export RGPD contient `archivedAt`.
- **API** : `GET /api/tasks/archives?team=&avant=&limit=` (calendrier personnel sans `team`, sinon celui de l'équipe ; mêmes règles de visibilité que les tâches ; pagination par clé `archivedAt~id`, 1 à 100 par page, paramètres stricts) → `{ items, next }` ; index `tasks_archived_owner` et `tasks_archived_team`. `POST /api/tasks/:id/restaurer` : même droit qu'archiver (`canRestoreOf`, v0.19.0), 404 si la tâche n'est pas visible, 409 si elle n'est pas archivée ; l'état ne change pas, le délai repart de la restauration (au moins 1 heure si le propriétaire archive « immédiatement »).
- **Temps réel** : archivage immédiat, rouverture d'une tâche archivée, restauration et balayage publient `{type:"tasks"}` aux personnes concernées (propriétaire, membres de l'équipe avec « voir », personnes attribuées, partages acceptés avec « voir ») : `concernedBy()` en une requête pour tout le lot ; le balayage publie une fois par passage et par personne, et ne calcule rien si personne n'est connecté. Les attributions ajoutées et retirées publient aussi `{type:"tasks"}` (et `notifications` aux retirées). Côté web, `tasks` invalide aussi la vue « Archives ».
- **Vérifier** : `npm run verify` (tests `archive.test.ts`, `preferences-absences.test.ts`, `raccords-v016.test.ts`, `apps/web/test/dates.test.ts`).

## Version 0.17.0 : listes de contrôle, archivage manuel, fenêtre de tâche, barre de l'agenda
- **Listes de contrôle** (migration 20) : table `task_checklist_items(id, task_id, position 0..49, text 1..200, done, done_at, done_by)`, cascade à la suppression de la tâche, `done_by` à NULL à la suppression du compte ; index `(task_id, position)` et index partiel `done_by`. Entrée : `checklist: { id?, text, done? }[]` (50 au plus, `.strict()`) dans `POST /api/tasks` et `PATCH /api/tasks/:id` ; la liste envoyée **remplace** la liste stockée, l'ordre du tableau fait foi, un élément envoyé avec son `id` le garde (un `id` d'une autre tâche ou répété = 400). `done_at` et `done_by` sont posés par le serveur (une coche inchangée garde les siens). `done` absent : élément existant = coche en base inchangée (même si elle a changé depuis le chargement du client) ; nouvel élément = non coché. Cocher un seul élément : `PATCH /api/tasks/:id/checklist/:itemId` `{ done }`. Réponse : `Task.checklist`, `Task.canCheck` ; listes d'une page lues en une requête (`json_each`). Une modification de liste publie `{type:"tasks"}` aux personnes concernées. Export RGPD : `checklist` de chaque tâche.
- **Archivage manuel** : `POST /api/tasks/:id/archiver` (droit « modifier », 409 si déjà archivée) pose `archived_at` à l'heure du serveur, tâche ouverte ou terminée ; `Task.canArchive`. Une tâche **ouverte** archivée garde `archive_from` à NULL : restaurée (`POST …/restaurer`), elle n'a pas de délai et le balayage ne la reprend pas ; terminée ensuite, elle reste archivée (`coalesce`). Tâche **ouverte** archivée : chaque personne attribuée (sauf l'auteur de l'action) reçoit une notification `archivee` (« Tâche archivée par X : « titre » », lien `/taches`, temps réel, même transaction) ; l'audit `tache.archivee` reste sans titre. Rappels (`/api/reminders/*`) et tâches passées (`GET /api/tasks/review`) excluent les tâches archivées.
- **Fenêtre de tâche** (`TaskDialog.tsx`) : sections ouvertes à la demande (`+ Date`, `+ Échéance`, `+ Étiquettes`, `+ Rappel`, `+ Attribuer`, `+ Liste`) ; retirer une section vide ses champs avant l'envoi ; aides dans `InfoTip` ; éditeur de liste réutilisable `ChecklistEditor.tsx`. La liste complète n'est envoyée que si elle a changé, et `done` seulement pour une coche changée dans la fenêtre par rapport à la liste chargée à l'ouverture (`checklistPayload`) : une coche faite entre-temps par une autre personne est préservée ; sans « modifier », chaque coche part par la route dédiée.
- **Pages Tâches** : filtres partagés avec le tableau de bord (`TaskFilters.tsx` : tri mémorisé dans `localStorage`, catégorie, recherche `matchesSearch` en texte brut, sans accents ni casse, tous les mots requis), appliqués côté client sur la liste déjà chargée. La création rapide par titre est retirée.
- **Agenda** : groupe « Calendriers affichés » ; repère `Mark` (rond `cal-a`, losange `cal-b`) aussi en côte à côte, avec un nom accessible (« calendrier 1 : … ») ; légende supprimée.
- **Vérifier** : `npm run verify` (`checklist-archive-rights.test.ts`, `apps/web/test/checklist-editor.test.tsx`, `task-filters.test.ts`, `contrast.test.ts`).

## Version 0.18.0 : tâches récurrentes, archives en lecture seule, temps réel partout
- **Tâches récurrentes** ([ADR-009](../adr/009-taches-recurrentes.md)) : règle fermée `Recurrence` (`packages/shared/src/recurrence.ts`) : `freq` ∈ `jour` (intervalle 1 à 31, `workdaysOnly`), `semaine` (1 à 52, `weekdays` ISO 1 à 7, au moins un), `mois` (1 à 12, `monthly` : `{jour 1..31}`, `{rang 1..4 ou -1, jour de semaine}` ou `{ouvre premier|dernier}`), `an` (1 à 10) ; `end` ∈ `jamais`, `date` (incluse), `nombre` (1 à 1 000, converti à la création en date de la N-ième occurrence). Dates bornées à 2000-2199 ; le 31 d'un mois court devient son dernier jour (29 février → 28). Jours ouvrés : `nonWorkingDays` du propriétaire (série personnelle) ou samedi-dimanche (série d'équipe), plus les jours fériés de l'instance, lus à la génération. Calcul en numéros de jour UTC (dates civiles), heures murales converties en instants par occurrence dans le fuseau de l'instance (ADR-005).
- **Migration 21** : `task_series(owner_id, team_id, rule, template, start_date, until_date, generated_until, ended_at, created_at, updated_at)` (règle ≤ 1 000 caractères, modèle ≤ 64 Kio, JSON validé), `task_series_skips(series_id, series_date)`, `tasks.series_id` (`ON DELETE SET NULL`), `tasks.series_date` ; index `task_series_extend` (partiel, séries actives), `task_series_owner`, `task_series_team`, unique partiel `tasks_series(series_id, series_date)`.
- **Génération** (`apps/server/src/recurrence.ts`) : horizon glissant de 90 jours (`HORIZON_DAYS`), 150 occurrences au plus par série et par passage, retard rattrapé sur 31 jours au plus (`MAX_PAST_DAYS`, aussi la limite de début d'une série dans le passé). Balayage au démarrage puis toutes les heures, lots de 100 séries, 10 lots au plus par passage, une transaction courte par série. Occurrence non commencée = `a_faire`, ni annulée ni archivée, `updated_at = created_at`.
- **API** : `recurrence` dans `POST /api/tasks` (date obligatoire ; tâche calée sur la première date de la règle, échéance à 366 jours au plus) ; `GET /api/series/:id`, `POST /api/series/apercu`, `PUT /api/series/:id/suivantes` `{ from, task }`, `DELETE /api/series/:id/occurrences/:taskId`, `POST /api/series/:id/arreter` ; `DELETE /api/tasks/:id` sur une occurrence retient sa date dans `task_series_skips`. `Task.seriesId`, `Task.recurrenceSummary` (une requête pour toutes les séries d'une liste). Accepter une attribution d'occurrence accepte les suivantes encore proposées.
- **Archives** : une tâche archivée est en lecture seule (409 sur `PATCH`, attribution, coche) ; la rouvrir passe par la restauration. La restauration supprime les notifications `archivee` non lues de la tâche et prévient les personnes concernées (`notifications`). **Migration 22** : index `notifications_task(task_id)`. Notification `archivee` : lien `/taches?vue=archives` (la page Tâches lit `?vue=archives` au chargement et quand l'adresse change).
- **Temps réel** (`apps/server/src/signals.ts`) : un `preHandler` relève, avant toute écriture (`POST`, `PUT`, `PATCH`, `DELETE`), qui voit l'objet ; un `onSend` (réponse 2xx seulement) relève qui le voit après et publie l'union. Tâche : `concernedBy()` avant et après (rien si `updated_at` n'a pas changé) ; création : à partir de l'identifiant renvoyé. Équipe : `teams` à tous ses membres, `tasks` et `absences` à qui gagne ou perd la vue. Étiquettes : `teams` et `tasks` aux membres qui voient l'équipe (étiquettes personnelles : soi et ses partages acceptés avec « voir »). Absences : `absences` à soi, aux membres avec « voir » de ses équipes et à ses partages acceptés avec « voir ». Partage de calendrier : `tasks` et `absences` aux deux personnes tant que le partage est (ou était) accepté. Rien n'est calculé si personne n'est connecté ; une requête refusée ne publie rien. Hors requête, le balayage des archives et la génération des occurrences publient eux-mêmes `tasks` (`signalTasks`, `archive.ts`).
- **Navigateur** (`apps/web/src/lib/live.ts`) : `tasks` invalide aussi les rappels (`reminders-due`, `reminders-today`) ; `teams` invalide les équipes et les étiquettes ; `absences` les absences. Anti-rebond : relecture 300 ms après le dernier signal (`LIVE_DEBOUNCE_MS`), 2 s au plus après le premier (`LIVE_MAX_WAIT_MS`), signaux relayés par un autre onglet compris.
- **Pages Tâches** : **Archives** et **Nouvelle tâche** à droite de la ligne de recherche ; icône de répétition sur les cartes ; bouton Annuler selon `canCancel`, Restaurer selon `canRestore`.
- **Vérifier** : `npm run verify` (`recurrence-rules.test.ts`, `recurrence.test.ts`, `droits-temps-reel.test.ts`, `archive.test.ts`, `apps/web/test/recurrence-editor.test.tsx`, `live.test.tsx`).

## Version 0.19.0 : planning du formulaire, glisser-déposer, case vide
- **Aide au placement** (`apps/web/src/lib/planning.ts`) : `durationOf` (créneau actuel, sinon estimation, sinon 60 min), `placeAt` (durée conservée, bornée à 23:59), `snap` (pas de 15 min), `moveSlot` / `sameSlot` (déplacement de l'agenda), `warningsFor` (chevauchements avec les tâches minutées non faites ni annulées, absences filtrées sur les personnes attribuées, férié, jour non travaillé, date passée). Purement indicatif : le serveur revérifie à l'enregistrement.
- **Planning du formulaire** (`apps/web/src/components/DayPlanner.tsx`, dans `TaskDialog.tsx`) : 1 à 3 jours (choix mémorisé dans `localStorage`, clé `vaeom.planif.jours`), départ au jour de la tâche sinon aujourd'hui (fuseau de l'instance), suit la date saisie. Lit le calendrier du champ « Calendrier » (équipe, sinon calendrier personnel du propriétaire), ses absences et les fériés avec les mêmes clés de requête que l'agenda (`["tasks", du, au, calendrier]`, `["absences", …]`, `["holidays", …]`) : les signaux `tasks` et `absences` le rafraîchissent en direct. Un bouton par heure et par jour (souris : quart d'heure ; clavier : début de l'heure), « + Sans heure » par jour ; bloc fantôme pour la tâche saisie, sans doublon avec sa version enregistrée ; charge par jour d'après les heures de travail ; avertissements en `aria-live="polite"`. Lecture seule sans `canReschedule`.
- **Agenda** (`apps/web/src/components/AgendaMove.tsx`, `Agenda.tsx`) : `SlotMenu` (menu de case vide, navigation au clavier, Échap), `PickTask` (`GET /api/tasks?owner|team&ouvertes=1` sans période : le serveur ne renvoie que les tâches non archivées, ni faites ni annulées, sans date d'abord, 500 au plus ; le client garde celles avec `canReschedule`, 100 affichées au plus), `MoveDialog` (confirmation, `PATCH /api/tasks/:id` avec `date`/`startTime`/`endTime`, erreur 403/409 affichée sans fermer, toast avec « Annuler l'action »). Glisser-déposer HTML5 natif (type `text/x-vaeom-task`) sur les blocs « prévue » avec `canReschedule` ; cibles déclarées par `dnd.zone(clé, case)` ; la ligne « Journée » apparaît pendant un glisser. Le serveur revérifie « replanifier » et refuse une tâche archivée (409). Un changement de date garde l'occurrence dans sa série (seul un changement de calendrier l'en sort).
- **Droits** : `canRestoreOf` (`apps/server/src/task-rights.ts`) = même règle qu'archiver, sur une tâche archivée ; route `POST /api/tasks/:id/restaurer` et indicateur `canRestore`.
- **Vérifier** : `npm run verify` (`apps/web/test/planning.test.ts`, `day-planner.test.tsx`, `agenda-dnd.test.tsx`, `apps/server/test/archive.test.ts`, `droits-temps-reel.test.ts`).
