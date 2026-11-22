# Historique des versions

Format : `vX.Y.Z` + type (`f` fonctionnalité, `b` correctif, `s` sécurité, `d` documentation). `X` changement profond, `Y` lot de fonctionnalités, `Z` correctif. Le tag Git et l'image Docker portent `vX.Y.Z` sans suffixe.

## v0.11.0f — 2026-11-22
**Notifications**
- La **cloche** regroupe désormais les **notifications** et les rappels : invitation à une équipe, partage de calendrier, **tâche attribuée** (par qui, pour quand) et chaque réponse (acceptée, en attente, autre date proposée, refusée, date acceptée, date changée). Cliquer ouvre l'objet et marque la notification lue ; **Tout marquer lu**. Migration 14.
- **En direct** : une notification qui arrive pendant que l'application est ouverte s'affiche en bas à droite (vérifiée toutes les 30 s) et met à jour le tableau de bord.
- Le serveur rédige les textes, garde 60 jours (200 au plus), remplace une notification non lue répétée au lieu d'en empiler, et ne montre jamais une tâche que la personne ne voit plus.

**Équipes**
- **Mes équipes** est toujours dans le menu. Un simple membre y voit ses équipes, leurs membres et les droits (lecture seule), et un bouton **Calendrier de l'équipe**. Sans équipe : « Vous ne gérez aucune équipe et n'êtes rattaché(e) à aucune équipe ». Les invitations en attente s'y affichent aussi.
- Tâche attribuée : dans l'agenda, **icône de personne + nom** (« Vous ») et « à accepter » tant que ce n'est pas fait ; au survol et dans la tâche : **par qui et quand** elle a été attribuée.

**Agenda**
- **Deux calendriers à la fois** : liste **+ Ajouter un calendrier** à côté du calendrier choisi.

**Étiquettes**
- **10 étiquettes proposées** à la création d'un compte (Urgent, Important, Facultatif, En attente, Bloqué, À relancer, Client, Réunion, Administratif, Juridique) ; bouton **Ajouter les étiquettes proposées** pour les comptes existants (seulement celles qui manquent).

**Interface**
- Bouton du profil (bas du menu) : prénom et nom seulement.

## v0.10.0f — 2026-11-22
**Tâches d'équipe attribuées**
- **Attribuer à** un membre de l'équipe (ou à soi) en créant ou modifiant une tâche d'équipe ; un membre peut attribuer au responsable et inversement.
- La personne répond depuis **À décider** (tableau de bord) ou la fenêtre de la tâche : **Accepter**, **En attente**, **Proposer une autre date**, **Refuser**. Une date proposée n'est appliquée qu'une fois acceptée par l'autre personne. Migration 13.
- La personne attribuée peut marquer la tâche faite sans le droit « Modifier » ; une tâche acceptée puis replanifiée par un autre lui est reproposée.

**Thème au choix**
- **Compte → Thème** : Sable, Océan, Pastel ou **Marine sombre**. Préférence enregistrée par le serveur (suit la personne sur tous ses appareils) ; confirmation seulement après sa réponse. Contrastes WCAG AA vérifiés pour chaque thème par les tests.

**Tableau de bord : bilan de la semaine**
- « À faire cette semaine » et « Faites cette semaine » sont calculés par le serveur et **repartent de zéro chaque lundi** : une semaine à 100 % n'apparaît plus comme faite la semaine suivante ; les tâches en retard restent à faire.
- Les chiffres et listes portent sur **mes** tâches (les miennes et celles qui me sont attribuées), pas celles des collègues de l'équipe.

**Corrections**
- Agenda : un calendrier mémorisé sur le navigateur mais plus accessible (autre compte, équipe quittée, partage retiré) revient à « Tous mes calendriers » au lieu d’afficher « Calendrier introuvable ».
- Attributions remises en cohérence quand une équipe est supprimée, un membre retiré ou désactivé, un compte supprimé.

## v0.9.0f — 2026-11-22
**Sous-administrateurs**
- L'administrateur nomme ou révoque un **sous-administrateur** (bouton bouclier, page Utilisateurs) ; effet immédiat, journalisé. Migration 12.
- Le sous-administrateur gère les comptes **utilisateurs** (créer, réinitialiser, désactiver, exporter, supprimer), les **équipes** et lit le **Journal**. Il ne touche pas aux comptes d'administration (boutons grisés avec la raison, refus du serveur), ni aux paramètres, mises à jour et réponses au support.

**Corrections**
- Page Utilisateurs : plus de débordement horizontal quand l'encadré « Inscription libre » n'est pas affiché.

## v0.8.0f — 2026-11-22
**Partager mon calendrier**
- Nouveau menu **Partages** : inviter une personne à voir son calendrier personnel, avec les droits choisis (voir, modifier, replanifier, supprimer). Elle **accepte ou refuse** depuis son tableau de bord ; droits modifiables et accès retirable à tout moment.
- Agenda : **Calendrier de …** dans la liste des calendriers. Ces tâches ne comptent pas dans votre charge.

**Absences : motif visible au choix**
- Dans la fenêtre Absence, **Rendre le motif visible pour** : ses équipes et/ou les personnes avec qui l'on partage son calendrier. Par défaut, toujours « absent » seulement ; la note reste privée. Destinataires vérifiés par le serveur. Migration 11.

**Projet**
- En développement, la version (nom des sauvegardes de migration) suit le `package.json`.

## v0.7.1b — 2026-11-22
**Corrections**
- Grands écrans : l'agrandissement général (texte, icônes ×1 à ×1,5) est retiré ; seul le calendrier prend la place disponible. Les tâches hautes y montrent plus de détails (étiquettes, début de la description), contenu calé en haut de la case.

**Projet**
- Branche `main` supprimée : `production` est la branche par défaut, `developpement` la branche de travail. CI sur ces deux branches.
- Fichiers de travail hors dépôt : `CLAUDE.md` retiré (ADR-003 révisée), ajouté à `.gitignore` et `.dockerignore`.

## v0.7.0f — 2026-11-22
**Comptes**
- **Réinitialiser le mot de passe** depuis Utilisateurs : mot de passe temporaire affiché une fois, sessions fermées, compte déverrouillé. Pas sur soi ni sur l'administrateur local.
- **Mot de passe temporaire à changer** : après une création ou une réinitialisation par un admin, la personne choisit son mot de passe avant tout le reste (imposé par le serveur). Mention « temporaire » dans la liste. Migration 10.
- **Supprimer un compte** : tâches personnelles supprimées, tâches d'équipe confiées à un membre actif ayant le droit « Modifier » dans chaque équipe concernée (pas d'élévation de droits), confirmation par l'identifiant, export proposé avant. Journalisé.
- **Exporter les données** (RGPD) : chacun dans Compte → Mes données ; l'administrateur pour un compte (journalisé). JSON sans secret ni donnée d'autrui.

**Corrections**
- Déconnexion : l'écran ne revenait pas à la connexion alors que le serveur avait bien fermé la session (régression de la v0.6.1, jamais publiée).

## v0.6.1b — 2026-11-22
**Corrections**
- Version du pied de menu figée en `0.2.1-dev` : en développement, le serveur relit maintenant `package.json` à chaque appel (`DEV_VERSION_FILE`), sans redémarrage.
- « C'est passé » → **Déplacer** proposait la date d'origine, si bien que valider ne changeait rien : la date proposée est maintenant le lendemain, à la même heure ; **Valider** reste grisé tant que le créneau est identique.
- Les confirmations (« Tâche déplacée… », « Marquée faite », retour arrière) ne s'affichent qu'**après** la réponse du serveur, et seulement si la tâche renvoyée porte le changement. La confirmation ne se perd plus quand la carte se referme entre-temps.
- La déconnexion n'est affichée que si le serveur l'a faite.

**Améliorations**
- **Session expirée** : retour automatique à l'écran de connexion, avec un message ; on retrouve la même page une fois reconnecté.
- **Tâches** : colonne **Annulée** (glisser, ou bouton ⊘), pour sortir une tâche abandonnée de « En cours » ; la flèche ← la rétablit.
- **Grands écrans** : contenu élargi (jusqu'à 110 rem), grille de l'agenda qui remplit la hauteur de l'écran ; les tâches hautes montrent plus de détails (étiquettes, description). Tailles de texte et d'icônes inchangées.

**Projet**
- Historique Git réécrit : un seul auteur (DRACORIX), sans co-auteur.

## v0.6.0f — 2026-11-20
**Équipes : invitations**
- Un responsable ou un administrateur **invite** ; la personne **accepte ou refuse** depuis son tableau de bord. Personne n'entre dans une équipe sans son accord.
- Invitations en attente visibles par les gestionnaires, avec **Retirer**. Seul un administrateur invite comme responsable. Migration 9 (`team_invitations`).

**Comptes**
- L'administrateur **désactive** un compte (sessions fermées, connexion refusée, invitations retirées), le **réactive**, ou **déverrouille** un compte bloqué après trop d'échecs. Impossible sur son propre compte ou sur le dernier administrateur actif. Journalisé.
- Un compte désactivé n'apparaît plus dans la recherche de personnes.

**Projet**
- Nettoyage : exports morts retirés (`Username`, `validTiming`), dépendance `zod` en double retirée de l'interface (fournie par le paquet partagé), notes techniques rangées par sujet (équipes, comptes) au lieu de s'empiler dans le tutoriel de l'agenda.

## v0.5.0f — 2026-11-20
**Rappels v2**
- Rappel **maintenant**, à une **date précise**, ou avant le début ou l'échéance ; jusqu'à 10 rappels par tâche.
- **Répétition** chaque jour, semaine ou mois jusqu'à une date (un an au plus) : « Vu » passe à l'occurrence suivante. Plusieurs jours précis = plusieurs rappels.
- Réenregistrer une tâche ne refait plus sonner les rappels déjà vus (correctif).
- Migration 8 : table des rappels recréée (ancre « date », heure murale, répétition), données conservées.

**Tâches passées**
- Une carte demande quoi faire d'une tâche dont le créneau est passé : Faite, Déplacer, Annuler (garder ou supprimer), Plus tard. Liste calculée par le serveur (`GET /api/tasks/review`), « Plus tard » mémorisé et levé si la tâche est replanifiée.

**Lisibilité**
- Texte des tâches sur trame (hachures, motifs) détaché par un léger halo de la couleur du fond (agenda, tableau de bord, liste).
- Liste des tâches : poignée de glisser-déposer en haut à droite, plus grande.

## v0.4.0f — 2026-11-20
**Tableau de bord**
- Bandeau **Rappels du jour** en haut : rappels échus ou qui sonnent aujourd'hui (calculés par le serveur), avec Ouvrir, 1 h, Vu.
- Le repère « maintenant » descend avec l'heure, dans la tâche en cours (journée et colonne du jour), comme dans l'agenda.
- Listes : étiquettes, puis icônes, puis titre ; tri par importance (défaut), date, durée ou étiquette ; filtre par catégorie (étiquette).
- La charge compte les tâches faites ; seules les tâches annulées en sortent. Les tâches annulées restent visibles, barrées.

**Tâches**
- Annuler une tâche : **la garder barrée** (rétablissable) ou **la supprimer** (définitif, droit « Supprimer »).
- Fenêtre de tâche : confirmation avant de fermer, d'annuler, de changer de page ou de quitter l'onglet si la saisie n'est pas enregistrée.
- Liste des tâches : titres alignés, importantes en tête de colonne.

**Agenda**
- En-tête sur deux lignes : période et navigation, puis Absence et Nouvelle tâche ; en dessous la vue, le calendrier et un menu **Affichage** (semaine ou jour J à la colonne choisie, week-ends, heures habituelles).
- Jour J à la 1re, 2e, 3e… colonne (remplace « Hier, puis aujourd'hui »).
- Squelette de chargement au lieu d'une grille vide ; données gardées pendant la navigation.

**Fluidité**
- Pages chargées à la demande (le premier affichage ne charge que le tableau de bord), squelettes de chargement.
- Animations courtes en CSS pur (aucune bibliothèque) : apparition des listes, menus, fenêtres, jauges, coche, repère « maintenant ». Coupées si le système demande moins d'animations.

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
