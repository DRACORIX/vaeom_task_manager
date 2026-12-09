<!-- titre: Gérer les équipes et les droits | public: admin | ordre: 11 -->
# Gérer les équipes et les droits

**Équipe → Équipes** (administrateur et sous-administrateur) liste toutes les équipes. Un clic ouvre l'espace de l'équipe ; tout se gère dans son onglet **Membres** (bouton **Gérer** de la liste). Si vous n'êtes pas membre de l'équipe, seul cet onglet s'affiche : ses tâches ne vous sont pas visibles.

## Créer une équipe
Sur **Équipe → Équipes** : **Nouvelle équipe** → nom (« Service juridique ») → **Créer**. L'équipe s'ouvre aussitôt sur son onglet **Membres**, pour inviter ses premiers membres.

## Inviter des membres
1. Ouvrir l'équipe, onglet **Membres** (bouton **Gérer** dans **Équipe → Équipes**).
2. Taper 3 lettres au moins du prénom ou du nom, puis **Choisir** la personne (l'annuaire ne montre que les noms, jamais les identifiants de connexion).
3. Choisir son **rôle** (**Membre** ou **Responsable**, qui a tous les droits) et cocher ses **droits** (par défaut : **Voir**, **Ajouter des tâches** et **Modifier**).
4. Relire le **récapitulatif** (personne, rôle, droits), puis **Inviter**. Rien n'est envoyé avant ce bouton.

La personne reçoit l'invitation aussitôt (cloche, et en haut de son **tableau de bord**) et choisit **Accepter** ou **Refuser** : personne n'entre dans une équipe sans son accord. Elle reçoit alors les droits choisis. Les **invitations en attente** s'affichent sous la recherche, avec **Retirer** pour les annuler. Un compte désactivé ne peut pas être invité.

**Garde-fous de l'administration** (administrateur et sous-administrateur) :
- vous ne vous ajoutez pas et ne vous invitez pas vous-même dans une équipe, et vous ne vous donnez aucun droit : un responsable de l'équipe vous invite ;
- vous n'ajoutez, n'invitez ni ne donnez de droits à un compte que vous avez **créé** ou dont vous avez **réinitialisé** le mot de passe depuis **moins de 7 jours**, ni tant que la personne n'a pas remplacé le **mot de passe temporaire** que vous lui avez donné (vous le connaissez) : un responsable de l'équipe l'invite ;
- chaque ajout fait par l'administration (ajout direct ou invitation acceptée) est **signalé aux responsables** de l'équipe (cloche).

Ces règles empêchent l'administration de lire le contenu d'une équipe en s'y glissant, elle-même ou par un compte dont elle connaît le mot de passe.

## Régler les droits
Une ligne par membre, une case par droit. Cocher ou décocher ne change qu'un **brouillon** (ligne marquée « modifié ») ; **Enregistrer les droits** affiche, pour chaque personne, les droits ajoutés et retirés ; **Confirmer et envoyer** les enregistre, **Annuler** revient aux droits actuels. Chaque personne concernée reçoit une **notification** qui dit ce qui a changé (aucune si rien ne change).

| Droit | Sur le calendrier de l'équipe |
|---|---|
| Voir le calendrier | Voir les tâches de l'équipe |
| Ajouter des tâches | En créer |
| Modifier | Titre, notes, importance, « faite », étiquettes posées sur une tâche, liste de contrôle |
| Replanifier | Date et horaires |
| Supprimer, annuler (tâches des autres) | Supprimer ou annuler une tâche créée par un autre membre |
| Gérer les membres | Inviter, retirer, régler les droits des membres (pas des responsables) |
| Gérer les étiquettes | Créer, modifier, supprimer les étiquettes de l'équipe |
| Archiver, restaurer (tâches des autres) | Archiver une tâche créée par un autre membre, ou la sortir des archives |

Sur une tâche de l'équipe :

| Action | Sa tâche | Tâche d'un autre |
|---|---|---|
| Modifier | toujours | « Modifier » |
| Replanifier | toujours | « Replanifier » |
| Annuler, supprimer | avec « Ajouter des tâches » ou « Supprimer, annuler » | « Supprimer, annuler » |
| Archiver, restaurer | avec « Ajouter des tâches » ou « Archiver, restaurer » | « Archiver, restaurer » |

Une tâche archivée est en lecture seule jusqu'à sa restauration ; elle peut toutefois être supprimée. La personne qui a archivé une tâche (bouton **Archiver**, ou tâche marquée faite ou annulée et archivée aussitôt) peut toujours la restaurer, tant qu'elle voit le calendrier de l'équipe.

« Archiver, restaurer » était compris dans « Supprimer » avant d'en être séparé : la mise à jour l'a donné à chaque membre (et invitation en attente) qui avait « Supprimer ». Ajustez si besoin : par exemple « Archiver, restaurer » seul pour qui range le calendrier sans rien effacer.

Exemples :
- **Assistant(e)** : Voir, Ajouter, Modifier, Replanifier.
- **Stagiaire** : Voir.
- **Adjoint(e)** : tout, dont Supprimer, annuler, Archiver, restaurer et Gérer les membres.

## Responsables
- La **couronne** sur une ligne nomme un responsable ; l'icône de personne, sur la ligne d'un responsable, le repasse membre (il reçoit alors Voir, Ajouter des tâches et Modifier).
- Chaque fois, une **confirmation** affiche les droits avant et après : rien n'est envoyé avant **Nommer responsable** ou **Repasser membre**. La personne est prévenue.
- Les responsables (et les membres qui ont « Gérer les membres ») gèrent leurs équipes depuis l'onglet **Membres** de l'espace de l'équipe, sans pouvoir nommer d'autres responsables. Les autres membres y voient la liste des membres et de leurs droits, en lecture seule.

## Retirer, supprimer
- **Retirer un membre** : confirmation, bouton actif après **5 secondes**. Il perd l'accès au calendrier de l'équipe (pour revenir : nouvelle invitation). Ses tâches personnelles ne bougent pas.
- **Supprimer l'équipe** (bouton en bas à droite de l'onglet **Membres**) : un récapitulatif indique combien de membres perdent l'accès ; le bouton **Supprimer** ne s'active qu'après **5 secondes**. Les tâches du calendrier d'équipe **reviennent à leurs auteurs**. Rien n'est effacé. Vous revenez ensuite à la liste des équipes.

`Échap` ou **Annuler** abandonne toujours.

Chaque action est inscrite au **Journal**.
