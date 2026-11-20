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
4. **Continuer** : vous êtes connecté.

Pour les connexions suivantes, saisissez cet identifiant **ou** l'adresse e-mail si vous l'avez renseignée.

Si le lien « Créer un compte » n'apparaît pas, l'inscription libre est fermée sur cette installation : demandez un compte à un administrateur.

## 2. Créer un compte pour quelqu'un (administrateur)
1. **Administration → Utilisateurs → Nouveau compte**.
2. Saisir le prénom, le nom et éventuellement l'e-mail, puis **Créer**.
3. L'écran affiche l'**identifiant** et un **mot de passe temporaire**. Il ne sera plus jamais affiché. **Copier** les place dans le presse-papiers.
4. Transmettre ces informations **en main propre ou par téléphone**, jamais par e-mail ou messagerie.
5. La personne se connecte, puis change le mot de passe dans **Compte**.

Si le mot de passe temporaire est perdu avant transmission, un administrateur système le régénère sur le serveur avec `reset-mdp <identifiant>` ([guide d'administration](administration-systeme.md), §3.2).

## 3. Ouvrir ou fermer l'inscription libre
**Administration → Utilisateurs**, encadré **Inscription libre** : un interrupteur Ouverte / Fermée. Chaque changement est inscrit au journal.

Recommandation :
- **Ouverte** si l'outil n'est joignable que depuis le réseau de l'entreprise ;
- **Fermée** s'il est accessible depuis Internet : seuls les administrateurs créent alors les comptes.

Protections actives dans tous les cas :
- 5 inscriptions par heure et par adresse IP ;
- un compte inscrit est toujours « utilisateur », jamais administrateur ;
- chaque inscription apparaît au journal (« Inscription »).

## 4. Rechercher un compte
La liste **Utilisateurs** se filtre par nom, prénom, identifiant ou e-mail, avec 25 comptes par page. Elle reste rapide même avec 800 comptes.

## 5. Ce qu'un administrateur ne voit pas
Les administrateurs gèrent les **comptes**, pas le **contenu** : ils ne voient pas les tâches des personnes. Voir l'ADR-004.

## Dépannage
| Message | Cause | Solution |
|---|---|---|
| « Adresse e-mail déjà utilisée » | Un compte existe avec cet e-mail | Se connecter avec cet e-mail, ou en saisir un autre |
| « Inscription fermée » | Un admin a fermé l'inscription | Demander un compte à un administrateur |
| « Trop de requêtes » | Plus de 5 inscriptions en une heure depuis la même adresse | Attendre une heure |
| « Identifiants invalides » | Erreur d'identifiant ou de mot de passe (le message ne précise pas lequel, par sécurité) | Vérifier ; au bout de 10 échecs, le compte est verrouillé 15 min (l'administrateur peut le **déverrouiller** dans Utilisateurs) |
| « Compte désactivé : contactez un administrateur » | L'administrateur a désactivé le compte | L'administrateur le **réactive** dans Utilisateurs |
