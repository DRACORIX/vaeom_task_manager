<!-- titre: Journal et mises à jour | public: admin | ordre: 13 -->
# Journal et mises à jour

## Journal
**Administration → Journal** : les 200 derniers événements de sécurité, conservés 365 jours. L'auteur est affiché par son **nom** (calculé par le serveur), avec son identifiant en dessous ; l'administrateur créé à l'installation, qui n'a pas de nom, s'affiche « Administrateur ».

| Événement | Exemple |
|---|---|
| Connexions | Connexion, Déconnexion, Échec de connexion, Connexion avec un code de secours, **Rafale d'échecs de connexion sur un compte** (`auth.rafale` : 20, 50, 100… échecs en 15 minutes, avec le nombre d'adresses), Compte verrouillé (versions antérieures à la 0.21.0) |
| Comptes | Inscription, Adresse e-mail changée, Double authentification activée ou désactivée, Codes de secours renouvelés, Session fermée ou autres sessions fermées par la personne, Compte déverrouillé (ralentissement levé), Compte créé par un admin, Mot de passe changé, Mot de passe réinitialisé par un admin, Compte supprimé, Données d'un compte exportées, Export de ses données, Sous-administrateur nommé ou révoqué, Photo de profil changée ou retirée |
| Équipes | Équipe créée, Membre ajouté à une équipe, Droits d'équipe modifiés, Équipe supprimée, « Gérer les étiquettes » ajouté par la mise à jour (v0.17.0, un par membre concerné) |
| Partages | Partage de calendrier proposé, accepté, refusé, retiré ou quitté, Droits d'un partage modifiés, Motif d'absence partagé |
| Tâches | Tâche supprimée, tâche changée de calendrier, liste de contrôle modifiée, élément coché ou décoché, tâche archivée à la main, tâche récurrente créée, série modifiée (occurrences suivantes), occurrences suivantes supprimées, série arrêtée : numéros de la tâche, de l'élément ou de la série et nombres seulement, jamais le titre ni le texte |
| Certificat | Certificat déposé, en attente de confirmation sur le serveur, installé, refusé, retour arrière, échec critique : empreinte, sujet, émetteur, dates et confirmations, jamais la clé |
| Journal | Export du journal (format CSV ou JSON, filtres, nombre de lignes), Entrées du journal perdues, Rejets anonymes regroupés (401, 403, 404) |
| Paramètres | Paramètres modifiés, Jours fériés modifiés, Fuseau horaire modifié |
| Serveur | Administrateur créé, Accès admin réinitialisé, Réinitialisation refusée, Recherche de mise à jour, Mise à jour lancée |

Chaque action inscrite a un libellé lisible.

Un point rouge signale un événement à surveiller (échecs, rafales d'échecs, tentatives refusées). Une **rafale** sur un compte signale une attaque par devinette : les essais sont ralentis, la personne qui se connecte d'ailleurs n'est pas gênée ; envisagez la double authentification pour ce compte. Les tickets de support n'y figurent que par leur numéro et leur catégorie, jamais leur sujet.

### Onglet Requêtes
Chaque requête reçue par le serveur : date, méthode et **route** (par exemple `/api/tasks/:id`, jamais l'adresse complète ni ses paramètres), statut, durée, compte (ou « anonyme ») et adresse IP. Aucun mot de passe, jeton, cookie ni contenu de formulaire n'y est inscrit.

- **Filtres** : période (du, au), compte (identifiant, ou `anonyme`), adresse IP, méthode, statut (`404`, ou une famille : `4xx`, `5xx`…), début de route (`/api/admin` par exemple). La route est un **texte simple** qui commence par `/`, comparé tel quel (majuscules comprises, comme les routes) : aucun caractère n'y a de sens spécial. **Filtrer** applique, **Effacer** remet tout.
- **Plus anciennes** charge la page suivante (100 lignes à la fois).
- Conservation : 90 jours, avec un plafond de lignes et de taille (512 Mio par défaut ; les plus anciennes partent d'abord) : le journal ne remplit jamais le disque. C'est une base à part (`journal.db`), sans effet sur la vitesse de l'application.
- Requêtes refusées pour excès de débit (statut 429) : la première d'une adresse est inscrite, les suivantes sont comptées et résumées une fois par minute (événement `journal.429_regroupees`).
- **Rejets anonymes regroupés** (401, 403, 404 sans session) : même principe, pour qu'un robot qui frappe à toutes les portes ne remplisse pas le journal et n'en chasse pas les traces plus anciennes (événement « Rejets anonymes regroupés »).
- Accès : administrateurs et sous-administrateurs, comme l'onglet Événements.

Les connexions, échecs, rafales et déconnexions y sont aussi recopiés (identifiant tenté gardé seulement s'il désigne un compte existant, sinon « (inconnu) » : un identifiant inconnu peut être un mot de passe saisi dans le mauvais champ).

### Exporter en CSV ou en JSON (administrateur)
Réservé à l'**administrateur** (le sous-administrateur ne voit pas le bouton, et le serveur le refuse). Choisissez le format, **CSV** (tableur) ou **JSON** (outils et scripts), à côté du bouton **Exporter**.
- **Requêtes** : **Exporter**, sous les filtres, exporte ce que les filtres sélectionnent (pas seulement la page affichée).
- **Événements** : **Exporter les événements (CSV ou JSON)** (encadré à déplier) a ses propres filtres : période, compte, adresse IP, **type d'événement** (une famille : « Connexions (toutes) », « Équipes (toutes) », « Partages de calendrier (toutes) »…, ou un type précis). L'export lit le journal complet (`journal.db`, sur sa durée de conservation de 90 jours par défaut), au-delà des 200 derniers événements affichés.

**CSV** (`vaeom-journal-requetes-…csv` ou `vaeom-journal-evenements-…csv`) : s'ouvre dans Excel ; UTF-8, séparateur `;`, dates en UTC. Chaque texte est entre guillemets. Une cellule qui commencerait par `=`, `+`, `-` ou `@` (ou qui en contiendrait un juste après une virgule ou un point-virgule) est précédée d'une apostrophe, pour qu'un tableur ne l'exécute jamais comme une formule.

**JSON** (`…json`) : un tableau d'objets, dates ISO 8601 en UTC, valeurs absentes à `null`.

| Source | Champs de chaque objet |
|---|---|
| Requêtes | `date`, `methode`, `route`, `statut`, `dureeMs`, `identifiant`, `nom`, `ip`, `taille` |
| Événements | `date`, `evenement`, `identifiant`, `nom`, `identifiantSaisi`, `ip`, `detail` |

Limites :
- **100 000 lignes** au plus : au-delà, rien n'est envoyé et un message demande de resserrer les filtres (période, compte, route…) ;
- **2 minutes** au plus : un export plus long s'arrête sur une dernière ligne qui l'indique (en JSON, un dernier objet `{"interrompu": true, "message": "…"}` ; le fichier reste lisible) ;
- **un export à la fois** : si un autre est en cours, réessayez dans un instant.

Chaque export est inscrit au journal (« Export du journal »), avec son format, ses filtres et son nombre de lignes.

## Temps réel
La cloche, les invitations d'équipe, les tâches (listes, agenda, tableau de bord, archives, rappels, séries), les équipes (membres, droits, étiquettes, invitations en attente), les absences, les partages de calendrier, les jours fériés et le fuseau, les tickets de support le nom et la photo des collègues, les notifications lues (la cloche des autres onglets et appareils suit) et son propre compte (rôle, profil, photo, préférences, sur ses autres appareils) se mettent à jour d'eux-mêmes, sans recharger la page, dès qu'une autre personne change quelque chose. Le serveur envoie seulement un signal (« relire les tâches »), et seulement aux personnes qui voient (ou voyaient) l'objet ; le navigateur relit ensuite ce que la personne a le droit de voir. Une rafale de changements (plusieurs tâches déplacées d'un coup) ne provoque qu'une relecture. Après une coupure, la connexion se rétablit seule (délai croissant, jusqu'à une minute). Les onglets d'un même navigateur partagent une seule connexion. Elle ne prolonge pas la session : sans activité, la session expire comme d'habitude et la page revient à la connexion. Un compte désactivé ou déconnecté revient aussitôt à la page de connexion. Un onglet en arrière-plan ne relit rien : il se met à jour quand on y revient. Si le temps réel est indisponible (trop de connexions, serveur saturé, réseau coupé), la mention « Temps réel indisponible » apparaît sous le numéro de version ; la page reste utilisable et se reconnecte seule.

La limite de débit (300 requêtes par minute) est comptée par compte pour une personne connectée : des collègues derrière la même adresse réseau ne se gênent pas.

Après une mise à jour, les pages déjà ouvertes affichent en bas de l'écran « Nouvelle version installée » avec un bouton **Recharger** (ou **Plus tard**) : rien n'est rechargé de force, une saisie en cours n'est pas perdue.

## Mises à jour
**Administration → Mises à jour.**
- **Automatiques** si l'option a été choisie à l'installation : au démarrage du service de mise à jour, puis toutes les 6 heures. Vaeom passe directement à la dernière version publiée, **72 heures au moins après sa publication** (le temps de corriger une version défectueuse) ; le bouton, lui, l'installe tout de suite.
- **Vérifier maintenant**, puis **Mettre à jour vers X.Y.Z**, puis **Confirmer** : la nouvelle version est préparée sur le serveur (quelques minutes, Vaeom reste utilisable), puis l'interruption ne dure que quelques secondes.
- Chaque version est lue, sans aucun identifiant, sur le dépôt public officiel, puis **contrôlée** avant toute préparation : seule une version officielle (marquée sur la branche de production, jamais déplacée) est installée. Si une clé de publication est inscrite sur le serveur, la version doit aussi être signée par elle. Elle doit ensuite répondre correctement avant d'être gardée.
- En cas d'échec, l'ancienne version revient seule, avec ses données. Une mise à jour en échec n'est jamais appliquée à moitié : la base reste telle qu'avant.
- Une fois la nouvelle version **validée**, elle ne revient plus en arrière d'elle-même : revenir à l'état d'avant se fait à la main sur le serveur, avec perte de ce qui a été saisi depuis (voir [Serveur : secours et sauvegardes](admin-serveur.md)).
- Si la page affiche « **Cette version demande aussi de relancer install.sh** », la personne qui gère le serveur doit lancer `sudo bash install.sh` (c'est le cas de la v0.19.1 et de la v0.19.2). En attendant, Vaeom fonctionne, mais les mises à jour automatiques sont suspendues ; le bouton reste utilisable.
