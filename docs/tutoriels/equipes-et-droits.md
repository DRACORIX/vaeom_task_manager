# Tutoriel : équipes et droits

Une **équipe** (un service, un groupe de projet…) regroupe des comptes et possède un **calendrier d'équipe** partagé. Ses droits disent ce que chacun peut faire sur ce calendrier.

> Les tâches **personnelles** restent privées dans tous les cas : ni l'administrateur ni le responsable ne les voient (ADR-004).

## Qui fait quoi
| Action | Administrateur | Responsable d'équipe | Membre avec « Gérer les membres » | Membre |
|---|---|---|---|---|
| Créer, renommer, supprimer une équipe | ✓ | | | |
| Nommer ou retirer un responsable | ✓ | | | |
| Ajouter ou retirer des membres | ✓ | ✓ | ✓ | |
| Régler les droits des membres | ✓ | ✓ | ✓ | |
| Utiliser le calendrier de l'équipe | si membre | ✓ (tous les droits) | selon ses droits | selon ses droits |

## Les droits
| Droit | Permet sur le calendrier de l'équipe |
|---|---|
| Voir le calendrier | Voir les tâches de l'équipe dans son agenda |
| Ajouter des tâches | Créer une tâche dans le calendrier de l'équipe |
| Modifier | Changer titre, notes, importance, « faite » |
| Replanifier | Changer la date et les horaires |
| Supprimer | Supprimer une tâche de l'équipe |
| Gérer les membres | Ajouter, retirer des membres et régler leurs droits |

- Cocher un droit coche aussi « Voir », qui est nécessaire à tous les autres.
- Un responsable a tous les droits, et ses cases sont verrouillées.
- **L'auteur** d'une tâche garde toujours tous les droits sur elle.

## 1. Créer une équipe (administrateur)
1. **Administration → Équipes → Nouvelle équipe**.
2. Saisir le nom (« Service juridique »), puis **Créer**.

## 2. Ajouter des membres
1. Sélectionner l'équipe dans la liste de gauche.
2. Dans « Ajouter quelqu'un », taper au moins 2 lettres du nom ou de l'identifiant.
3. Choisir le rôle (**Membre** ou **Responsable**, administrateur seulement), puis cliquer sur la personne.
   - Un nouveau membre reçoit par défaut **Voir** et **Ajouter des tâches**.

## 3. Régler les droits
Cocher ou décocher les cases sur la ligne du membre. L'enregistrement est immédiat et inscrit au journal (« equipe.droits »).

Exemples :
- **Assistant(e)** qui organise l'agenda du service : Voir, Ajouter, Replanifier.
- **Stagiaire** : Voir seulement.
- **Adjoint(e)** du responsable : tous les droits, dont Gérer les membres.

## 4. Responsables
- **Couronne** sur la ligne d'un membre : le nommer responsable, ou le repasser membre (administrateur seulement).
- Un responsable voit l'entrée **Mes équipes** dans le menu et gère ses équipes depuis là.

## 5. Retirer un membre, supprimer une équipe
- **Retirer** (icône sur la ligne) : la personne n'accède plus au calendrier de l'équipe. Ses propres tâches ne bougent pas.
- **Supprimer l'équipe** (administrateur), avec une confirmation : les tâches du calendrier d'équipe **reviennent à leurs auteurs**, en privé. Rien n'est effacé.

## Dans l'agenda
- Créer une tâche d'équipe : **Nouvelle tâche → Calendrier : Équipe X**. Le choix n'apparaît que si vous avez « Ajouter » dans cette équipe.
- Filtrer l'affichage : liste **Tous mes calendriers / Le mien / Équipe X** en haut de l'agenda.
- Repères visuels :
  - les tâches d'équipe ont un liseré gris et le nom de l'équipe ;
  - les tâches personnelles ont un liseré orange.

## Sécurité (pour l'administrateur système)
- Toutes les règles sont appliquées **par le serveur**. Une tâche d'une équipe dont on n'est pas membre répond « introuvable », sans révéler son existence.
- Tests : `apps/server/test/teams.test.ts`.
- Journal : création et suppression d'équipe, ajout et retrait de membre, changement de droits.
