<!-- titre: Gérer les comptes | public: admin | ordre: 10 -->
# Gérer les comptes

**Administration → Utilisateurs.**

## Créer un compte
1. **Nouveau compte** : prénom, nom, e-mail facultatif.
2. **Créer** : l'identifiant (`prenom.nom`) et un **mot de passe temporaire** s'affichent **une seule fois**. Le bouton **Copier** les place dans le presse-papiers.
3. Transmettez-les **en main propre ou par téléphone**, jamais par e-mail.

## Inscription libre
L'encadré **Inscription libre** permet aux personnes de créer leur compte elles-mêmes depuis la page de connexion.
- **Ouverte** : adapté si l'outil n'est accessible que depuis le réseau de l'entreprise.
- **Fermée** : recommandé si l'outil est joignable depuis Internet.

Protections actives dans tous les cas :
- 5 inscriptions par heure et par adresse ;
- un compte inscrit n'est jamais administrateur ;
- chaque inscription est journalisée.

## Rechercher
La recherche porte sur le nom, le prénom, l'identifiant et l'e-mail, avec 25 comptes par page.

## Désactiver, réactiver, déverrouiller
Dans la liste, à droite de chaque compte :
- **Désactiver** (cercle barré), après confirmation : la personne est déconnectée de partout, ne peut plus se connecter (« Compte désactivé : contactez un administrateur ») et ses invitations en attente sont retirées. Ses tâches restent intactes. Vous ne pouvez pas désactiver votre propre compte ni le dernier administrateur actif.
- **Réactiver** : le compte refonctionne, avec le même mot de passe.
- **Déverrouiller** (cadenas ouvert) : après 10 échecs de connexion, un compte est **verrouillé** 15 minutes ; le bouton lève ce verrou tout de suite.

Toutes ces actions sont inscrites au **Journal**.

## Mot de passe oublié : réinitialiser
Bouton **clé** sur la ligne du compte, puis **Réinitialiser** : un **mot de passe temporaire** s'affiche une seule fois (bouton **Copier**). Les sessions de la personne sont fermées et le compte est déverrouillé. À sa connexion, elle doit **choisir un nouveau mot de passe** avant tout le reste. La mention **temporaire** reste à côté de son nom jusque-là.

Impossible sur votre propre compte (passez par **Compte**) et sur l'**administrateur local** (clé de récupération, commande `reset-admin` : voir [Serveur : secours et sauvegardes](admin-serveur.md)).

## Exporter les données d'un compte
Bouton **flèche vers le bas** : fichier JSON avec le profil, les préférences, les étiquettes, les tâches dont la personne est l'auteur (avec rappels), ses absences et ses demandes de support. Jamais de mot de passe ni de donnée d'une autre personne. L'export est inscrit au **Journal**.

## Supprimer un compte
Bouton **corbeille**. La fenêtre indique ce que la suppression emporte :
- ses **tâches personnelles** sont supprimées ;
- ses **tâches d'équipe** sont **confiées** à une personne de votre choix, active et ayant le droit **Modifier** dans **chacune** des équipes concernées (elle en devient l'auteur ; sinon, ajoutez d'abord quelqu'un ou donnez-lui ce droit). Les tâches confiées perdent les étiquettes personnelles de la personne supprimée ;
- ses étiquettes, rappels, absences et préférences disparaissent ; ses demandes de support restent, sans son nom.

**Exporter ses données d'abord** est proposé dans la fenêtre. Pour confirmer, saisissez son **identifiant**. Impossible sur votre propre compte, sur l'administrateur local et sur le dernier administrateur actif. Journalisé.

Pour seulement bloquer l'accès sans rien effacer, préférez **Désactiver**.

## Sous-administrateurs
Un **sous-administrateur** aide l'administrateur au quotidien. Bouton **bouclier** sur la ligne d'un compte (administrateur seulement) : **Nommer sous-administrateur**, ou **Retirer le rôle**. Effet immédiat, sans reconnexion ; journalisé.

| | Administrateur | Sous-administrateur |
|---|---|---|
| Créer, réinitialiser, désactiver, exporter, supprimer un compte **utilisateur** | ✓ | ✓ |
| Les mêmes actions sur un compte **administrateur ou sous-administrateur** | ✓ | grisé |
| Équipes : créer, supprimer, nommer les responsables | ✓ | ✓ |
| Lire le **Journal** | ✓ | ✓ |
| Nommer ou révoquer un sous-administrateur | ✓ | |
| Paramètres, inscription libre, mises à jour, réponses au support | ✓ | |

Le serveur applique ces règles : un bouton grisé dit pourquoi, et une requête forcée est refusée.

## Ce que vous ne voyez pas
En tant qu'administrateur ou sous-administrateur, vous gérez des **comptes**, pas du **contenu** : les tâches des personnes ne vous sont pas visibles.
