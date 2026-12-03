# Tutoriel : comptes utilisateurs

Il y a deux façons d'obtenir un compte :

| Méthode | Qui | Mot de passe |
|---|---|---|
| **Inscription libre** depuis la page de connexion | La personne elle-même | Choisi par elle |
| **Création par un administrateur** (Administration → Utilisateurs) | Un administrateur | Temporaire, généré, affiché une seule fois |

## Règles du mot de passe
Ces règles s'appliquent partout : inscription, changement de mot de passe et mots de passe générés.
- 12 caractères au minimum, 128 au maximum ;
- au moins une minuscule, une majuscule, un chiffre et un symbole (`-`, `!`, `?`, `€`, espace exclu…) ;
- les lettres accentuées comptent (`É` est une majuscule).

Pendant la saisie, le formulaire indique :
- chaque règle, cochée dès qu'elle est respectée ;
- « Mot de passe sécurisé » quand toutes le sont ;
- si la confirmation est « Identique » ou « Différente du mot de passe ».

Le bouton d'envoi reste grisé tant que ces conditions ne sont pas remplies. Le serveur revérifie de toute façon les mêmes règles.

> Astuce : une phrase courte fait un bon mot de passe, par exemple `Café-du-matin-7h`.

## 1. S'inscrire soi-même
1. Ouvrir l'adresse de l'outil, puis cliquer sur **Créer un compte**.
2. Saisir le prénom, le nom, l'e-mail (facultatif) et le mot de passe deux fois.
3. **Créer mon compte** : l'écran affiche votre **identifiant**, de la forme `prenom.nom` (sans accents, avec un chiffre en cas d'homonyme : `jean.martin2`).
4. Vous êtes connecté. Un **assistant en trois étapes** (facultatif) propose de régler l'agenda :
   - **Journée type** : heures habituelles de début et de fin (elles servent au « temps prévu » du tableau de bord) ;
   - **Affichage** : jours non travaillés (au moins un jour reste travaillé), premier jour de la semaine, agenda limité aux heures habituelles, jours ouvrables seulement ; un **mini-agenda** d'une semaine montre l'effet en direct ;
   - **C'est prêt** : récapitulatif des choix.
5. **Suivant** / **Précédent** pour naviguer, **Terminer** pour enregistrer (un seul envoi) et ouvrir le tableau de bord, ou **Passer** pour garder les réglages par défaut. Tout se change ensuite dans **Compte → Affichage**.

Pour les connexions suivantes, saisissez cet identifiant **ou** l'adresse e-mail si vous l'avez renseignée.

Si le lien « Créer un compte » n'apparaît pas, l'inscription libre est fermée sur cette installation : demandez un compte à un administrateur.

## 2. Créer un compte pour quelqu'un (administrateur)
1. **Administration → Utilisateurs → Nouveau compte**.
2. Saisir le prénom, le nom et éventuellement l'e-mail, puis **Créer**.
3. L'écran affiche l'**identifiant** et un **mot de passe temporaire**. Il ne sera plus jamais affiché. **Copier** les place dans le presse-papiers.
4. Transmettre ces informations **en main propre ou par téléphone**, jamais par e-mail ou messagerie.
5. La personne se connecte : l'écran **Choisissez votre mot de passe** l'oblige à le remplacer avant tout le reste (le serveur refuse les autres requêtes : 403).

Si le mot de passe temporaire est perdu, l'administrateur en génère un nouveau : bouton **clé** sur la ligne du compte (ou, sur le serveur, `reset-mdp <identifiant>` : [guide d'administration](administration-systeme.md), §3.2).

## 2 bis. Réinitialiser, exporter, supprimer (administrateur)
- **Réinitialiser le mot de passe** (clé) : nouveau temporaire affiché une fois, sessions fermées, double authentification retirée. Pas sur soi ni sur l'administrateur local.
- **Après une création ou une réinitialisation** (v0.21.0) : pendant 7 jours, et tant que le mot de passe temporaire n'est pas changé, la personne qui a créé ou réinitialisé le compte (vous connaissez son mot de passe) ne peut ni l'ajouter ni l'inviter dans une équipe, ni lui donner des droits : un responsable de l'équipe l'invite.
- **Désactiver** : impossible pour l'administrateur local (compte de secours) ; `sudo vaeom reset-admin` le réactive s'il l'avait été avant la v0.21.0.
- **Exporter** (flèche) : JSON du compte, journalisé ; tâches personnelles complètes, tâches d'équipe et attributions réduites à leurs identifiants (v0.21.0 : l'administration ne lit pas le contenu des équipes). Chacun peut aussi exporter ses propres données dans **Compte → Mes données**.
- **Supprimer** (corbeille) : tâches personnelles supprimées, tâches d'équipe confiées à un membre actif ayant « Modifier » dans chaque équipe concernée, confirmation par l'identifiant. Pas sur soi, l'administrateur local ni le dernier administrateur actif.

## 3. Ouvrir ou fermer l'inscription libre
**Administration → Utilisateurs**, encadré **Inscription libre** : un interrupteur Ouverte / Fermée. Chaque changement est inscrit au journal.

**Fermée par défaut** depuis la v0.21.0, y compris sur les serveurs déjà installés : elle ne reste ouverte que si un administrateur l'avait ouverte lui-même.

Recommandation :
- **Ouverte** seulement si l'outil n'est joignable que par les personnes concernées (réseau de l'entreprise) ;
- **Fermée** s'il est accessible depuis Internet : seuls les administrateurs créent alors les comptes.

Protections actives dans tous les cas :
- 5 inscriptions par heure et par adresse IP ;
- un compte inscrit est toujours « utilisateur », jamais administrateur ;
- noms réservés (« Administrateur », « Admin », « Support »…) et caractères invisibles refusés ;
- même réponse que l'adresse e-mail soit déjà utilisée ou non (le compte est alors créé sans adresse, l'inscription au journal le signale) : l'inscription ne permet pas de savoir qui a un compte ;
- chaque inscription apparaît au journal (« Inscription »).

## 4. Rechercher un compte
La liste **Utilisateurs** se filtre par nom, prénom, identifiant ou e-mail, avec 25 comptes par page. Elle reste rapide même avec 800 comptes.

## 5. Ce qu'un administrateur ne voit pas
Les administrateurs gèrent les **comptes**, pas le **contenu** : ils ne voient pas les tâches des personnes. Voir l'ADR-004.

## Dépannage
| Message | Cause | Solution |
|---|---|---|
| « Adresse e-mail déjà utilisée » (profil, création par un admin) | Un compte existe avec cet e-mail | En saisir un autre. À l'inscription libre, ce message n'apparaît plus : le compte est créé sans adresse |
| « Inscription fermée » | Un admin a fermé l'inscription | Demander un compte à un administrateur |
| « Trop de requêtes » | Plus de 5 inscriptions en une heure depuis la même adresse | Attendre une heure |
| « Identifiants invalides » | Erreur d'identifiant ou de mot de passe, ou compte désactivé (le message ne précise pas lequel, par sécurité) | Vérifier ; un administrateur voit dans Utilisateurs si le compte est désactivé (**Réactiver**) |
| « Trop d'essais depuis votre adresse : réessayez dans … » | 5 échecs en 15 min depuis cette adresse : connexions ralenties (v0.21.0) | Attendre, ou se connecter depuis un autre poste ; l'administrateur peut lever le ralentissement (**Déverrouiller**, mention « ralenti ») |
| « Mot de passe trop courant… » ou « Le mot de passe ne doit contenir ni votre identifiant… » | Mot de passe de la liste des mots de passe courants, ou construit sur l'identifiant, le nom, le prénom ou l'e-mail | En choisir un autre, par exemple une phrase de plusieurs mots |
| « Changez d'abord votre mot de passe temporaire » | Mot de passe donné par un administrateur, pas encore remplacé | Se reconnecter : l'écran de changement s'affiche |
| « Cette personne doit être active et avoir le droit « Modifier » dans chaque équipe concernée » | Suppression : la personne choisie ne peut pas reprendre toutes les tâches d'équipe | En choisir une autre, ou lui donner d'abord ce droit |

## Version 0.7.0 (2026-11-22) : notes techniques
- **Migration 10** : `users.must_change_password` (0/1). Mis à 1 par la création de compte par un admin, la réinitialisation (interface ou `reset-mdp`) ; remis à 0 par `POST /api/auth/password` (qui refuse un nouveau mot de passe identique). Tant qu'il vaut 1, le hook `onRequest` n'autorise que `/api/auth/me`, `/api/auth/password`, `/api/auth/logout`, `/api/version` (403 sinon) ; `Me.mustChangePassword` sert seulement à l'affichage.
- **Routes admin** : `POST /api/admin/users/:id/reinitialiser-mdp` (no-store, 20/h), `GET /api/admin/users/:id/export`, `GET /api/admin/users/:id/suppression` (impact + personnes pouvant reprendre), `DELETE /api/admin/users/:id` (corps `{ confirm, transferTo? }` strict). Export de soi : `GET /api/auth/export` (10/h). Tout est journalisé.
- **Suppression** : transaction ; tâches d'équipe réattribuées puis `DELETE FROM users` (cascades) ; tickets conservés, auteur effacé.
- **Vérifier** : `npm run verify` (`account-lifecycle.test.ts`).

## Version 0.17.0 : assistant de création de compte (notes techniques)
- `Register.tsx` : trois étapes (journée type, affichage, récapitulatif) sur un brouillon local des préférences (`dayStart`, `dayEnd`, `nonWorkingDays`, `firstDayOfWeek`, `workdaysOnly`, `workHoursOnly`) ; **un seul** `PATCH /api/auth/preferences` à « Terminer », revalidé en entier par le serveur (fin après le début, au moins un jour travaillé) ; « Passer » n'envoie rien. La mutation reste dans le composant stable (le brouillon n'est pas recréé par la mise à jour optimiste) ; double clic ignoré.
- Aperçu `MiniAgenda.tsx` : ordre des jours depuis le premier jour choisi, jours non travaillés grisés ou masqués, plage horaire et journée habituelle ; décoratif, résumé dans son `aria-label`.
- **Vérifier** : `npm run verify` (`apps/web/test/onboarding.test.tsx`).
