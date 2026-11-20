# Historique des versions

Format : `vX.Y.Z` + type (`f` fonctionnalité, `b` correctif, `s` sécurité, `d` documentation). `X` changement profond, `Y` lot de fonctionnalités, `Z` correctif. Le tag Git et l'image Docker portent `vX.Y.Z` sans suffixe.

## v0.3.0f — 2026-11-20
**Vue semaine au choix** (agenda et tableau de bord)
- Semaine par semaine (lundi → vendredi ou dimanche), **aujourd'hui en premier** (fenêtre glissante : mer, jeu, ven, lun, mar…) ou **hier puis aujourd'hui**. Les week-ends masqués sont sautés. Réglage dans l'agenda et dans Compte → Affichage.

**Tableau de bord**
- Aperçu au survol de toutes les tâches (journée, semaine, listes) avec les actions rapides.
- Frise « Aujourd'hui » refaite : rail aligné, points centrés, repère « maintenant » à sa place.
- Charge colorée : vert (léger), jaune, orange, rouge, bordeaux au-delà de 90 % de la journée habituelle, avec texte équivalent.
- Icône **journée surchargée** (plus de 8 h ou plus de 90 %) : au survol, conseils santé (pauses, eau, repos des yeux, durées légales) et liens officiels (INRS, Service-Public, ministère du Travail).

**Projet**
- Branches `developpement` (travail courant) et `production` (versions publiées) ; script d'installation servi depuis `production`.
- Version réelle affichée en pied de menu, y compris en local (`X.Y.Z-dev`).

## v0.2.1s — 2026-11-20
- Image updater : cosign recompilé avec Go 1.27.4 (CVE-2026-97054, HIGH, Go stdlib), exception de délai documentée.

## v0.2.0f — 2026-11-19
**Étiquettes**
- Fond, contour et forme réglables séparément, chacun avec sa couleur ; texte noir, blanc ou automatique, avec contrôle de lisibilité.
- 50 icônes, ou un emoji ; couleurs mémorisées dans le compte.
- Motifs allégés ; grand aperçu (horaires, description, auteur).

**Liste des tâches**
- Glisser-déposer entre colonnes, avec confirmation désactivable.
- Notification « Tâche déplacée dans … » avec **Annuler l'action**.
- Cartes plus riches (description, horaires, échéance, rappels, équipe, étiquettes, auteur) avec un dégradé de la couleur d'étiquette.

**Agenda**
- Option « Heures habituelles » (vue Semaine et Jour).
- La ligne « Journée » est masquée quand elle est vide.
- Survol d'une tâche : détail et actions Faite, Déplacer, Annuler la tâche, Ouvrir.
- Aujourd'hui et le passé sont plus lisibles.

**Absences**
- Congés, RTT, arrêts, formation, temps bloqué ; journée, matin ou après-midi.
- Le motif reste privé : les collègues ne voient que « absent ».

**Tableau de bord**
- Quatre chiffres compacts et la journée en tête.
- Puis la semaine (week-ends selon la préférence), les listes semaine ou mois, « à planifier » et l'historique des tâches faites.
- Le temps prévu est rapporté à la durée de la journée.

**Inscription**
- Questionnaire d'affichage facultatif. Les réglages sont aussi modifiables dans Compte → Affichage.

**Interface**
- Curseur main sur tout élément cliquable, curseur « interdit » avec explication sur ce qui est désactivé.
- La cloche des rappels s'ouvre au premier plan.

**Serveur**
- Migration 7.
- Préférences et absences validées côté serveur.
- Horodatage « fait » et annulation des tâches.

## v0.1.0 — 2026-11-18
- Socle : authentification, tâches, agenda, équipes et droits, jours fériés, mises à jour signées.
