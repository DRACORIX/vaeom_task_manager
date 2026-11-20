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

## Voir les week-ends
La case **Voir les week-ends** affiche ou masque samedi et dimanche, en vue Mois comme en vue Semaine. Le choix est mémorisé sur ce navigateur.

## Repères
- **Aujourd'hui** : numéro sur pastille orange. En vue Semaine et Jour, une **ligne orange** marque l'heure actuelle.
- **Passé** : estompé. **Futur** : normal.
- **Tâche importante** : fond rouge hachuré qui défile très lentement, et petite flamme. L'animation s'arrête si le système demande de réduire les animations.
- **Jour férié** : étiquette tramée (« Toussaint ») et colonne légèrement teintée, comme les week-ends.
- **Tâche faite** : barrée, en gris.

## Ajouter une tâche
- **Nouvelle tâche**, ou la touche `n`.
- Ou cliquer :
  - sur un jour en vue Mois (tâche « journée ») ;
  - sur une heure en vue Semaine ou Jour (créneau d'une heure, modifiable).

Dans la fenêtre :
| Champ | Rôle |
|---|---|
| Titre | Obligatoire, 200 caractères au plus |
| Notes | Facultatif, 10 000 caractères au plus |
| Date | Sans date, la tâche reste « à planifier » (liste **Tâches**) |
| Début / Fin | Sans heure, la tâche occupe la journée. Avec heures, il faut les deux, la fin après le début |
| Calendrier | Le vôtre (privé) ou celui d'une équipe où vous avez « Ajouter » |
| Importante | Hachures rouges dans l'agenda |

**Annuler** (ou `Échap`) ferme la fenêtre sans rien enregistrer.

## Modifier, terminer, supprimer
Cliquer sur une tâche. Selon vos droits :
- les champs sont modifiables ou grisés ;
- la case **Faite** est proposée ;
- **Supprimer** apparaît si vous avez le droit.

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
