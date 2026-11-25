<!-- titre: Journal et mises à jour | public: admin | ordre: 13 -->
# Journal et mises à jour

## Journal
**Administration → Journal** : les 200 derniers événements de sécurité, conservés 365 jours. L'auteur est affiché par son **nom** (calculé par le serveur), avec son identifiant en dessous ; l'administrateur créé à l'installation, qui n'a pas de nom, s'affiche « Administrateur ».

| Événement | Exemple |
|---|---|
| Connexions | Connexion, Déconnexion, Échec de connexion, Compte verrouillé |
| Comptes | Inscription, Compte créé par un admin, Mot de passe changé |
| Équipes | Équipe créée, Membre ajouté à une équipe, Droits d'équipe modifiés, Équipe supprimée |
| Paramètres | Paramètres modifiés, Jours fériés modifiés, Fuseau horaire modifié |
| Serveur | Administrateur créé, Accès admin réinitialisé, Réinitialisation refusée |

Un point rouge signale un événement à surveiller (échecs, verrouillages, tentatives refusées).

## Mises à jour
**Administration → Mises à jour.**
- **Automatiques** si l'option a été choisie à l'installation : au démarrage du service de mise à jour, puis toutes les 6 heures. Vaeom passe directement à la dernière version publiée.
- **Vérifier maintenant**, puis **Mettre à jour vers X.Y.Z**, puis **Confirmer** : la nouvelle version est préparée sur le serveur (quelques minutes, Vaeom reste utilisable), puis l'interruption ne dure que quelques secondes.
- Chaque version est lue, sans aucun identifiant, sur le dépôt public officiel (que seule la chaîne de publication peut modifier), et doit répondre correctement avant d'être gardée.
- En cas d'échec, l'ancienne version revient seule, avec ses données.
