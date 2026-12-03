<!-- titre: Mon compte | public: tous | ordre: 8 -->
# Mon compte

Cliquer sur votre nom en bas du menu.

## Profil
Modifier **prénom**, **nom** et **e-mail** (facultatif, il permet aussi de se connecter), puis **Enregistrer**. L'identifiant de connexion ne change pas. Changer d'**e-mail** demande votre **mot de passe actuel** (et un code si la double authentification est active) : l'e-mail sert à se connecter.

## Photo de profil
**Ajouter une photo** (PNG, JPEG ou WebP) : elle est recadrée en carré et réduite par votre navigateur, puis vérifiée par le serveur (vrai format, taille, dimensions). **Changer** ou **Retirer** à tout moment. Sans photo, une **pastille** affiche vos initiales sur **votre couleur**, unique dans l'application (deux personnes n'ont pas la même). Votre pastille apparaît en bas du menu et sur les tâches qui vous concernent, pour les autres personnes connectées.

## Affichage
Les réglages proposés par l'assistant de création de compte, modifiables ici à tout moment :
- **Votre journée habituelle** (début et fin) : repère du « temps prévu » et des heures de l'agenda ;
- **Jours non travaillés** : cases à cocher, samedi et dimanche par défaut (ex. vendredi et samedi). Au moins un jour reste travaillé ;
- **La semaine commence le** : lundi par défaut, ou un autre jour (ex. samedi) ; vaut pour les vues Semaine et Mois et pour le bilan du tableau de bord ;
- **Vue semaine** : semaine par semaine, ou aujourd'hui à la colonne de votre choix (1re, 2e, 3e…) ;
- **Jours ouvrables seulement** : l'agenda et le tableau de bord n'affichent que vos jours travaillés ;
- **Agenda : seulement mes heures habituelles** ;
- **Demander confirmation avant de déplacer une tâche** ;
- **Archiver mes tâches faites ou annulées** : immédiatement, après 1 heure, 1 jour, 1 semaine (par défaut) ou 1 mois. Voir [Les tâches](taches.md), « Archives ».

L'assistant proposé juste après l'inscription (journée type, affichage avec aperçu, récapitulatif) reprend la journée, les jours non travaillés, le premier jour de la semaine et l'affichage de l'agenda ; la vue semaine, la confirmation avant déplacement et l'archivage se règlent seulement ici.

Ils sont enregistrés dans votre compte, donc identiques sur tous vos postes.

## Thème
Quatre thèmes : **Sable** (clair, papier chaud, par défaut), **Océan** (clair, bleu), **Pastel** (clair, lavande) et **Marine sombre**. Cliquez sur un thème : il s’applique tout de suite et « Thème … enregistré » confirme que le serveur l’a gardé ; il vous suit sur tous vos appareils. Tous respectent les contrastes de lisibilité WCAG AA.

## Changer de mot de passe
1. Saisir le mot de passe **actuel**.
2. Saisir le **nouveau** mot de passe deux fois. Les règles se cochent en direct.
3. **Enregistrer**.

**Toutes vos autres sessions** (autre navigateur, autre poste) sont fermées ; celle en cours continue avec une nouvelle session (« Mot de passe changé, autres sessions fermées »).

Le nouveau mot de passe doit suivre les règles affichées. Sont aussi refusés : les mots de passe **trop courants** (une liste de plusieurs dizaines de milliers que les attaquants essaient en premier) et ceux qui contiennent votre identifiant, votre prénom, votre nom, votre adresse e-mail ou le nom de l'application. Une phrase de plusieurs mots est un bon choix.

## Double authentification
Facultative, conseillée (surtout pour les administrateurs). À la connexion, après le mot de passe, Vaeom demande un **code à 6 chiffres** donné par une application d'authentification de votre téléphone.
1. **Double authentification → Activer**, puis saisir votre mot de passe.
2. Dans l'application d'authentification, ajouter un compte en **scannant le QR code** (ou **Ouvrir dans l'application** sur le téléphone).
3. Saisir le code à 6 chiffres affiché, puis **Activer**.
4. Vaeom affiche **10 codes de secours** : notez-les et rangez-les à part (chacun ne sert qu'une fois, si le téléphone n'est pas là). **J'ai noté mes codes** termine.

**Nouveaux codes de secours** les remplace (les anciens ne marchent plus) ; **Désactiver** retire la double authentification. Les deux demandent votre mot de passe et un code. Téléphone et codes perdus : un administrateur réinitialise votre mot de passe, ce qui retire aussi la double authentification.

## Sessions actives
La liste montre où vous êtes connecté (navigateur, date), **cette session** en tête. **Fermer** déconnecte une autre session ; **Fermer toutes les autres sessions** les déconnecte toutes sauf celle-ci. Un appareil perdu ou un poste oublié se ferme ainsi à distance. Au-delà de 10 sessions, les plus anciennes sont fermées.

## Mot de passe oublié
Demandez à un administrateur. Il vous donnera un **mot de passe temporaire**. À la connexion, l'écran **Choisissez votre mot de passe** s'affiche : saisissez le temporaire, puis votre nouveau mot de passe (différent). Rien d'autre n'est accessible avant.

## Mes données
**Exporter mes données** télécharge un fichier JSON avec tout ce que Vaeom conserve sur vous : profil, préférences, étiquettes, tâches (avec rappels et listes de contrôle), absences, demandes de support.

## Sessions
- Vous êtes déconnecté automatiquement après **60 minutes sans activité**, et au plus tard **12 heures** après la connexion.
- Quand la session a expiré, la page revient d'elle-même à l'écran de **connexion** (adresse d'accueil `/`), avec un message ; une fois reconnecté, vous arrivez sur le **tableau de bord**.
- Il n'y a qu'une page de connexion, à l'adresse d'accueil : toute autre adresse ouverte sans être connecté (un favori, un lien) y ramène.
- Sur un poste partagé, cliquez sur **Déconnexion** en partant : elle efface aussi ce que le navigateur gardait pour Vaeom (le thème revient au thème par défaut jusqu'à la prochaine connexion).
- Après **5 échecs de connexion** en 15 minutes depuis un même poste, les essais suivants sont **ralentis** (« réessayez dans … »). Depuis un autre poste ou réseau, la connexion reste possible.
