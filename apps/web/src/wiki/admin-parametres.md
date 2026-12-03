<!-- titre: Paramètres : jours fériés, fuseau | public: admin | ordre: 12 -->
# Paramètres : jours fériés et fuseau horaire

**Administration → Paramètres.** Ces réglages valent pour toute l'installation.

## Jours fériés
1. **Pays** :
   - **France** : 11 jours légaux ; Pâques, l'Ascension et la Pentecôte sont recalculées chaque année ;
   - **Aucun** : seulement les jours de l'entreprise.
2. **Alsace-Moselle** : ajoute le Vendredi saint et la Saint-Étienne.
3. **Décocher** les jours que l'entreprise travaille (souvent le lundi de Pentecôte).
4. **Jours de l'entreprise** : date et libellé (« Pont de l'Ascension », « Fermeture annuelle »), puis **Ajouter**.
5. **Enregistrer**. **Annuler les changements** revient à l'état enregistré.

Les jours fériés s'affichent dans l'agenda de tout le monde, avec une étiquette à points. Ils servent aussi aux **tâches récurrentes** « jours ouvrés » : un jour férié est sauté. Un changement ne vaut que pour les occurrences pas encore créées (elles le sont jusqu'à 90 jours à l'avance).

## Fuseau horaire
Choisir le fuseau du pays de l'installation (par défaut `Europe/Paris`), puis **Enregistrer**.

Les horaires sont conservés en temps universel : changer le fuseau décale l'affichage de toutes les tâches à heure fixe. À faire une seule fois, à l'installation.

## Certificat HTTPS
Il se change dans **Administration → Certificat** (administrateur seulement) : dépôt des fichiers PEM, aperçu, confirmation, installation avec retour arrière automatique. Voir [Serveur : secours et sauvegardes](admin-serveur.md), « Certificat HTTPS ».

## Inscription libre
Elle se règle dans **Utilisateurs** : voir [Gérer les comptes](admin-comptes.md). Elle est **fermée par défaut**, y compris après la mise à jour d'un serveur existant (sauf si un administrateur l'avait ouverte).
