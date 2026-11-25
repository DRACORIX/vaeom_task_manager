<!-- titre: Journal et mises à jour | public: admin | ordre: 13 -->
# Journal et mises à jour

## Journal
**Administration → Journal** : les 200 derniers événements de sécurité, conservés 365 jours. L'auteur est affiché par son **nom** (calculé par le serveur), avec son identifiant en dessous ; l'administrateur créé à l'installation, qui n'a pas de nom, s'affiche « Administrateur ».

| Événement | Exemple |
|---|---|
| Connexions | Connexion, Déconnexion, Échec de connexion, Compte verrouillé |
| Comptes | Inscription, Compte créé par un admin, Mot de passe changé |
| Équipes | Équipe créée, Membre ajouté à une équipe, Droits d'équipe modifiés, Équipe supprimée, « Gérer les étiquettes » ajouté par la mise à jour (v0.17.0, un par membre concerné) |
| Tâches | Liste de contrôle modifiée, élément coché ou décoché, tâche archivée à la main (`tache.liste_modifiee`, `tache.liste_cochee`, `tache.liste_decochee`, `tache.archivee`) : numéro de la tâche et de l'élément seulement, jamais le titre ni le texte |
| Journal | Export du journal (CSV), avec les filtres et le nombre de lignes |
| Paramètres | Paramètres modifiés, Jours fériés modifiés, Fuseau horaire modifié |
| Serveur | Administrateur créé, Accès admin réinitialisé, Réinitialisation refusée |

Un point rouge signale un événement à surveiller (échecs, verrouillages, tentatives refusées).

### Onglet Requêtes
Chaque requête reçue par le serveur : date, méthode et **route** (par exemple `/api/tasks/:id`, jamais l'adresse complète ni ses paramètres), statut, durée, compte (ou « anonyme ») et adresse IP. Aucun mot de passe, jeton, cookie ni contenu de formulaire n'y est inscrit.

- **Filtres** : période (du, au), compte (identifiant, ou `anonyme`), adresse IP, méthode, statut (`404`, ou une famille : `4xx`, `5xx`…), début de route (`/api/admin` par exemple). La route est un **texte simple** qui commence par `/`, comparé tel quel (majuscules comprises, comme les routes) : aucun caractère n'y a de sens spécial. **Filtrer** applique, **Effacer** remet tout.
- **Plus anciennes** charge la page suivante (100 lignes à la fois).
- Conservation : 90 jours, avec un plafond de lignes et de taille (512 Mio par défaut ; les plus anciennes partent d'abord) : le journal ne remplit jamais le disque. C'est une base à part (`journal.db`), sans effet sur la vitesse de l'application.
- Requêtes refusées pour excès de débit (statut 429) : la première d'une adresse est inscrite, les suivantes sont comptées et résumées une fois par minute (événement `journal.429_regroupees`).
- Accès : administrateurs et sous-administrateurs, comme l'onglet Événements.

Les connexions, échecs, verrouillages et déconnexions y sont aussi recopiés (identifiant tenté gardé seulement s'il désigne un compte existant, sinon « (inconnu) » : un identifiant inconnu peut être un mot de passe saisi dans le mauvais champ).

### Exporter en CSV (administrateur)
Réservé à l'**administrateur** (le sous-administrateur ne voit pas le bouton, et le serveur le refuse).
- **Requêtes** : **Exporter en CSV**, sous les filtres, exporte ce que les filtres sélectionnent (pas seulement la page affichée).
- **Événements** : **Exporter les événements en CSV** (encadré à déplier) a ses propres filtres : période, compte, adresse IP, **type d'événement** (une famille : « Connexions (toutes) », « Équipes (toutes) »…, ou un type précis). L'export lit le journal complet (`journal.db`, sur sa durée de conservation de 90 jours par défaut), au-delà des 200 derniers événements affichés.

Le fichier (`vaeom-journal-requetes-…csv` ou `vaeom-journal-evenements-…csv`) s'ouvre dans Excel : UTF-8, séparateur `;`, dates en UTC. Chaque texte est entre guillemets. Une cellule qui commencerait par `=`, `+`, `-` ou `@` (ou qui en contiendrait un juste après une virgule ou un point-virgule) est précédée d'une apostrophe, pour qu'un tableur ne l'exécute jamais comme une formule.

Limites :
- **100 000 lignes** au plus : au-delà, rien n'est envoyé et un message demande de resserrer les filtres (période, compte, route…) ;
- **2 minutes** au plus : un export plus long s'arrête sur une dernière ligne qui l'indique ;
- **un export à la fois** : si un autre est en cours, réessayez dans un instant.

Chaque export est inscrit au journal (« Export du journal (CSV) »), avec ses filtres et son nombre de lignes.

## Temps réel
La cloche, les invitations d'équipe et les tâches à décider se mettent à jour d'elles-mêmes, sans recharger la page, dès qu'une notification arrive. Le serveur envoie seulement un signal (« relire les notifications ») ; le navigateur relit ensuite ce que la personne a le droit de voir. Après une coupure, la connexion se rétablit seule (délai croissant, jusqu'à une minute). Les onglets d'un même navigateur partagent une seule connexion. Elle ne prolonge pas la session : sans activité, la session expire comme d'habitude et la page revient à la connexion.

## Mises à jour
**Administration → Mises à jour.**
- **Automatiques** si l'option a été choisie à l'installation : au démarrage du service de mise à jour, puis toutes les 6 heures. Vaeom passe directement à la dernière version publiée.
- **Vérifier maintenant**, puis **Mettre à jour vers X.Y.Z**, puis **Confirmer** : la nouvelle version est préparée sur le serveur (quelques minutes, Vaeom reste utilisable), puis l'interruption ne dure que quelques secondes.
- Chaque version est lue, sans aucun identifiant, sur le dépôt public officiel (que seule la chaîne de publication peut modifier), et doit répondre correctement avant d'être gardée.
- En cas d'échec, l'ancienne version revient seule, avec ses données.
