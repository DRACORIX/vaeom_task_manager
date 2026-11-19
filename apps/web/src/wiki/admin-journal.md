<!-- titre: Journal et mises à jour | public: admin | ordre: 13 -->
# Journal et mises à jour

## Journal
**Administration → Journal** : les 200 derniers événements de sécurité, conservés 365 jours.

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
- **Automatiques** par défaut : au démarrage, puis toutes les 6 heures. Vaeom passe directement à la dernière version.
- **Vérifier maintenant**, puis **Mettre à jour vers X.Y.Z**, puis **Confirmer** : environ une minute d'indisponibilité.
- Chaque version est **signée** et vérifiée avant installation.
- En cas d'échec, l'ancienne version revient seule, avec ses données.
