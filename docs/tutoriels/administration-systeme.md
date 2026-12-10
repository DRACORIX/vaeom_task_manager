# Guide d'administration système

Ce guide s'adresse à la personne qui gère le serveur Ubuntu. Toutes les commandes se lancent **sur le serveur**, en SSH, avec un compte `sudo`. Depuis la v0.15.0, Vaeom est installé **nativement** (services systemd, sans Docker).

| Besoin | Section |
|---|---|
| Installer l'outil | 1. Installation |
| Récupérer les identifiants administrateur | 2. Premier accès |
| Mot de passe admin perdu, admin désactivé, double authentification perdue | 3.1 `reset-admin` |
| Mot de passe d'un utilisateur perdu, double authentification perdue | 3.2 `reset-mdp` |
| Confirmer un changement de certificat | 1. « Changer le certificat depuis l'interface » |
| Sauvegarder, restaurer | 5. Sauvegarde |
| Mettre à jour | 6. Mises à jour ; pas à pas : [mise-a-jour.md](mise-a-jour.md) |
| Renouveler ou changer le certificat HTTPS | 1. « Changer le certificat depuis l'interface » |
| Panne | 8. Dépannage |

La commande d'administration `vaeom` est installée dans `/usr/local/bin/vaeom` (`vaeom aide` liste les commandes). Elle se relance elle-même avec `sudo` si besoin, et exécute l'application sous le compte `vaeom` par `systemd-run`, avec le même bac à sable et la même configuration que le service (depuis la v0.21.0 ; le terminal de root n'est jamais transmis au compte `vaeom`, et ce qu'il affiche est débarrassé des caractères de contrôle).

---

## 1. Installation

> Installation sur une Ubuntu vierge en une commande (sans jeton ni clé), flux et ports, certificats, arborescence, désinstallation, passage depuis Docker : **[INSTALLATION.md](../INSTALLATION.md)**.

En résumé :
- Ubuntu Server 24.04 ou 26.04 (amd64 ou arm64), 2 Go de RAM au minimum (4 Go conseillés), 10 Go de disque.
- **443/TCP** joignable par les postes (seul port exposé), SSH pour l'administration.
- **Vérifiez `install.sh` avant de le lancer** (signature `install.sh.sig`, empreinte de la clé reçue hors GitHub) : [MISE-A-JOUR.md](../MISE-A-JOUR.md), « Vérifier install.sh ».
- `install.sh` installe Node.js 26 et Caddy (clés APT vérifiées par empreinte, mises à jour automatiques), crée les comptes `vaeom`, `vaeom-maj` et `vaeom-compil`, vérifie l'accès au dépôt public (HTTPS vers `github.com`, sans identifiant), vérifie la **signature** du tag, compile la version dans les unités isolées, démarre les services et affiche les identifiants.

### Services
| Service | Compte | Rôle | Écoute | Écrit dans |
|---|---|---|---|---|
| `vaeom.service` | `vaeom` | Application | `127.0.0.1:8080` | `/var/lib/vaeom`, et la seule zone d'attente du certificat `/var/lib/vaeom-certs/attente` (`/etc/caddy/certs`, `/var/lib/vaeom-certs/travail` et `/var/lib/vaeom-certs/demande-ad` lui sont inaccessibles) |
| `vaeom-maj.service` | `vaeom-maj` | Mises à jour (vérification de la signature, bascule, retour arrière) | socket `/run/vaeom-maj/updater.sock` et `127.0.0.1:8081` | `/opt/vaeom/releases`, `/opt/vaeom/repo`, `/var/lib/vaeom-maj`, `/var/lib/vaeom-compil/source` (jamais les données) |
| `vaeom-dependances.service`, `vaeom-compilation.service` | `vaeom-compil` | Compilation isolée d'une version (dépendances, puis compilation **sans réseau**), lancée par l'updater ou `install.sh` | aucune | `/var/lib/vaeom-compil` (vidé à chaque compilation) |
| `caddy.service` | `caddy` | HTTPS | `443/TCP` | son stockage (`/var/lib/caddy`) |
| `vaeom-certs.service` (+ `.path`, `.timer`) | root (durci) | Installe un certificat déposé depuis l'interface, crée et garde la clé d'une demande à l'AD, passe au certificat local, gère les autorités de l'entreprise, à la demande ; au démarrage de la machine, reprend un traitement interrompu (configuration d'avant restaurée) ; chaque jour, relevé et expiration d'une demande à l'AD (30 jours) | aucun (contrôle sur `127.0.0.1:443`) | `/etc/caddy/certs`, `/var/lib/vaeom-certs`, lignes `VAEOM_TLS*` de `/etc/vaeom/caddy/caddy.env` |

Les comptes n'ont aucun groupe commun : `vaeom-maj` et `vaeom-compil` n'accèdent pas à `/var/lib/vaeom`. Arborescence complète et droits : [INSTALLATION.md, section 9](../INSTALLATION.md).

### Relancer le script
Relancer `sudo bash install.sh` sur une installation existante **conserve** la configuration, le jeton et les données. C'est la procédure pour : changer d'adresse (`VAEOM_DOMAIN=…`), de certificat (`VAEOM_TLS=…`, `VAEOM_CERT=…`), d'autres adresses (`VAEOM_ALIASES=…`), et appliquer une évolution des fichiers d'installation (unités, Caddyfile, polkit, commande `vaeom`, composant root du certificat) indiquée dans les notes de version. **v0.18.0** l'exige une fois : installation du composant `vaeom-certs` et nouvelle version de `vaeom.service`. **v0.21.0** aussi : clés de signature, compilation isolée, `caddy.env` déplacé dans `/etc/vaeom/caddy/` (fait par le script).

### Certificat `internal`
Les navigateurs afficheront un avertissement tant que l'autorité racine de Caddy n'est pas installée sur les postes. Pour l'exporter :
```bash
sudo cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt ./vaeom-racine.crt
```
Déployez ensuite `vaeom-racine.crt` sur les postes, par exemple avec une GPO Windows (« Autorités de certification racines de confiance »). Sans rien déployer : certificat fourni ou signé par l'autorité de l'AD ([INSTALLATION.md](../INSTALLATION.md), sections 6 bis et 6 ter).

### Changer le certificat depuis l'interface
Un **administrateur** (pas un sous-administrateur) change le certificat sans SSH : *Administration → Certificat → Nouveau certificat*. Trois choix :
- **Local, généré automatiquement** : retour au certificat `internal` de Caddy (renouvelé seul ; installer l'autorité de Caddy sur les postes, section ci-dessus). Confirmation obligatoire ; si l'ancien mode était un certificat fourni, ses fichiers sont effacés après le passage.
- **Demander à l'AD de l'entreprise** : le serveur crée la clé et la demande, vous la faites signer par l'AD, vous déposez le fichier rendu. Pas à pas : [tutoriel « Certificat de l'AD »](certificat-ad-cs.md).
- **Importer un certificat existant** : fichiers PEM (certificat, clé, chaîne), détaillé ci-dessous.

**Prérequis, une fois** : le composant root `vaeom-certs` est installé par `install.sh`. Après la mise à jour qui l'apporte, relancer `sudo bash install.sh` ; sinon la page affiche « Composant d'installation absent ». Les choix « Local » et « Demander à l'AD » demandent en plus le composant de `DEPLOY_VERSION` 3 : relancer `sudo bash install.sh` une fois après la mise à jour qui les apporte (sinon ils restent grisés). Vérifier : `systemctl status vaeom-certs.path vaeom-certs.timer` (actifs).

**Importer un certificat existant**
1. **Déposer** les fichiers PEM (glisser-déposer ou *Choisir des fichiers…*) : certificat, clé privée **non chiffrée**, chaîne intermédiaire (ou une chaîne complète dans un seul fichier). Le rôle de chaque fichier est reconnu à son contenu. PFX / PKCS#12 : refusé, convertir d'abord en PEM (`openssl pkcs12 -in f.pfx -nokeys -out certificat.pem` puis `openssl pkcs12 -in f.pfx -nocerts -nodes -out cle.pem`).
2. **Aperçu** : sujet, noms couverts (SAN), émetteur, dates, empreinte SHA-256, chaîne, avertissements. Refus immédiat si la clé ne correspond pas, si le SAN ne couvre pas l'adresse officielle, s'il reste moins de 7 jours de validité, si l'algorithme est faible (RSA < 2048, SHA-1, MD5), si le certificat est une autorité ou n'est pas prévu pour un serveur (`serverAuth`). Avertissement sous 30 jours de validité, pour une autre adresse non couverte, ou une autorité inconnue du serveur (normal pour une autorité d'entreprise).
3. **Confirmer** si l'**émetteur change** (autre autorité que le certificat actuel) ou si l'installation passe du mode `internal` / Let's Encrypt au certificat fourni (il ne sera alors plus renouvelé automatiquement). Le bouton *Installer* s'active après un compte à rebours de 5 s.
4. **Changement d'émetteur : confirmation sur le serveur** (depuis la v0.21.0). Un certificat d'une autre autorité, un changement de mode ou le passage au certificat local sont vérifiés, puis attendent une confirmation en SSH ; la page affiche « En attente de confirmation sur le serveur » :
   ```bash
   sudo vaeom certificat-confirmer   # affiche avant / après (émetteur, empreinte SHA-256, dates), puis demande « oui »
   sudo vaeom certificat-annuler     # abandonne le changement (rien ne change)
   ```
   Sans confirmation sous 24 heures, le changement est abandonné. Le renouvellement par la même autorité ne demande rien. L'ancienne clé est gardée dans `/var/lib/vaeom-certs/sauvegardes/` (root, 5 gardées). Après trop de dépôts rapprochés (3 en 10 minutes côté application), `sudo vaeom certificat-relancer` remet le composant en route. Détails : [INSTALLATION.md](../INSTALLATION.md), section 6 quater.
5. **Suivi** : la page suit l'état en direct. Le composant root (déclenché par `vaeom-certs.path`) **revérifie tout**, installe les fichiers (`root:caddy` 0640), recharge Caddy, puis contrôle que `127.0.0.1:443` présente bien la nouvelle empreinte et que `/healthz` répond. Résultats possibles : *installé*, *refusé* (raison affichée, rien n'a changé), *retour arrière* (ancien certificat et ancienne configuration remis automatiquement), *échec critique* (même l'ancienne configuration ne repart pas : intervenir en console).

**Affichage selon le mode** : en mode local et Let's Encrypt, la page indique « Renouvelé automatiquement » et « Aucune action nécessaire », sans compte à rebours (le certificat local ne vit que 12 heures, c'est normal) ; elle donne la validité de l'**autorité racine de Caddy** (celle à installer sur les postes). Une alerte n'apparaît que si le certificat présenté est réellement expiré. En mode « certificat fourni », le compte à rebours passe en rouge sous 30 jours, toujours avec une icône et « Expire bientôt ».

Le rechargement de Caddy coupe les connexions temps réel quelques secondes ; les navigateurs se reconnectent seuls. Tout est tracé : journal d'audit (`certificat.depose`, `certificat.ad_depose`, `certificat.demande_ad`, `certificat.mode_local_demande`…, puis le résultat de root : `certificat.installe`, `.refuse`, `.retour_arriere`, `.echec_critique`, `.demande_creee`, `.demande_annulee`, `.autorite_ajoutee`…, avec empreinte et dates, jamais la clé) et `sudo vaeom journaux certs`.

**Secours** (échec critique, interface inaccessible) : relancer `sudo VAEOM_TLS=fichiers VAEOM_CERT=… VAEOM_KEY=… VAEOM_CA=… bash install.sh` (INSTALLATION.md, section 6 bis), ou revenir au certificat interne avec `sudo VAEOM_TLS=internal bash install.sh`. État lisible par root : `sudo cat /var/lib/vaeom-certs/etat.json`.

Sécurité ([ADR-008](../adr/008-certificats-administration.md), [ADR-010](../adr/010-demande-de-certificat-ad-cs.md)) : l'application n'a aucun droit sur le TLS ; elle dépose des fichiers à noms fixes dans `/var/lib/vaeom-certs/attente/`, effacés par root dès qu'il les a copiés. Pour une demande à l'AD, la clé est créée et gardée par root dans `/var/lib/vaeom-certs/demande-ad/` (root 0700, inaccessible à l'application) : elle ne passe jamais par l'application ni par le navigateur. Une demande non utilisée est effacée après 30 jours (relevé quotidien `vaeom-certs.timer`).

---

## 2. Premier accès
`install.sh` affiche à la fin trois éléments. Ils ne seront **plus jamais affichés** :

| Élément | Format |
|---|---|
| Identifiant | 20 lettres minuscules, sans `i`, `l`, `o` |
| Mot de passe | `XXXXX-XXXXX-XXXXX-XXXXX` |
| Clé de récupération | `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` |

1. **Rangez-les immédiatement** dans un gestionnaire de mots de passe (KeePass, Bitwarden…). Rangez la clé de récupération à part : c'est la clé de secours. Ne les envoyez jamais par e-mail ou messagerie.
2. Si l'affichage a été manqué : `sudo vaeom premier-acces`. Cette commande ne fonctionne qu'une fois ; le fichier temporaire est ensuite détruit.
3. Ouvrez `https://<domaine>`, connectez-vous, puis allez dans **Compte → Changer le mot de passe**.

Le serveur ne stocke que des **empreintes argon2id**. Personne, pas même l'administrateur système, ne peut relire un mot de passe ou la clé.

Détails : [`premier-acces.md`](premier-acces.md).

---

## 3. Mots de passe, connexions ralenties, double authentification

### Ralentissement automatique (depuis la v0.21.0)
Il n'y a plus de verrouillage de compte (un tiers pouvait s'en servir pour bloquer quelqu'un). Après **5 échecs en 15 minutes** depuis une même adresse (IPv4, ou bloc /48 en IPv6), chaque nouvel essai **depuis cette adresse** attend : 30 s, 1 min, et ainsi de suite jusqu'à 15 min. La personne qui se connecte depuis un autre appareil ou réseau n'est pas gênée. Au-delà de 50 échecs sur un même compte (attaque répartie), une adresse qui a déjà échoué n'a plus qu'un essai. Attendre suffit ; **Déverrouiller** (Administration → Utilisateurs, mention « ralenti ») lève le ralentissement. Chaque échec est journalisé, et les rafales aussi (`auth.rafale`). Les compteurs sont en mémoire : un redémarrage de l'application les remet à zéro.

### Double authentification
Facultative, chaque personne l'active dans *Mon compte* (application d'authentification et 10 codes de secours). Téléphone et codes de secours perdus : réinitialiser le mot de passe (interface, `reset-mdp`, ou `reset-admin` pour l'admin local) retire aussi la double authentification ; la personne la réactive ensuite.

### 3.1 Admin local : `reset-admin`
À utiliser si le mot de passe administrateur est perdu, si sa double authentification est perdue, ou si le compte a été désactivé (avant la v0.21.0, un autre administrateur pouvait le désactiver ; ce n'est plus possible).
```bash
sudo vaeom reset-admin
```
1. Collez la clé de récupération (rien ne s'affiche), puis appuyez sur Entrée. La casse, les tirets et les espaces sont ignorés.
   - La clé est lue au clavier, jamais en argument : elle n'apparaît donc ni dans l'historique du shell ni dans la liste des processus.
2. La commande affiche un **nouveau mot de passe** et une **nouvelle clé de récupération**. **L'ancienne clé ne fonctionne plus.**
3. Les sessions de l'admin sont fermées ; le compte est **réactivé** et sa **double authentification retirée**. Un ralentissement en cours (compteurs en mémoire de l'application) n'est pas levé par la console : il cesse seul en 15 minutes au plus.
4. Remplacez l'ancienne clé dans le gestionnaire de mots de passe.

Une clé fausse affiche « Clé invalide. Tentative journalisée. » et ne change rien.

### 3.2 Autres comptes : `reset-mdp`
À utiliser pour un utilisateur ou un sous-admin qui a oublié son mot de passe ou perdu sa double authentification.
```bash
sudo vaeom reset-mdp <identifiant>
```
- Résultat : un **mot de passe temporaire** s'affiche, ses sessions sont fermées et sa **double authentification retirée**.
- Transmettez le mot de passe par un canal sûr : en main propre ou par téléphone, **jamais par e-mail ou messagerie**. La personne doit le remplacer à sa prochaine connexion (écran imposé, depuis la v0.7.0).
- Refusé pour l'admin local, qui passe par `reset-admin` et sa clé.
- Un administrateur peut aussi créer un compte depuis l'interface (Administration → Utilisateurs), voir [`comptes-utilisateurs.md`](comptes-utilisateurs.md). Depuis la v0.7.0, un administrateur réinitialise aussi un mot de passe depuis l'interface (bouton clé) ; cette commande reste le recours si plus aucun administrateur ne peut se connecter.

### 3.3 Clé de récupération perdue **et** mot de passe admin perdu
Il n'y a aucune porte dérobée, par conception. Deux solutions :
- **Restaurer une sauvegarde** prise à une date où vous aviez encore le mot de passe (section 5.3). Les données saisies depuis seront perdues.
- **Repartir de zéro**, ce qui efface **toutes les données** :
  ```bash
  cd /
  sudo systemctl stop vaeom-maj vaeom
  sudo runuser -u vaeom -- find /var/lib/vaeom -mindepth 1 -delete
  sudo runuser -u vaeom -- mkdir -p -m 0700 /var/lib/vaeom/backups
  sudo systemctl start vaeom vaeom-maj
  sudo vaeom premier-acces        # nouveaux identifiants
  ```

---

## 4. Journal d'audit
- **Dans l'interface** : Admin → Audit (connexions, échecs, rafales d'échecs, réinitialisations, mises à jour).
- Les actions faites en console (`reset-admin`, `reset-mdp`) y apparaissent avec l'adresse `local` et le détail « console serveur ».
- Conservation : 365 jours (purge au démarrage du serveur).
- **Journal des requêtes** (Admin → Journal → onglet Requêtes) : chaque requête HTTP (route paramétrée, statut, durée, compte, IP, taille), plus les connexions, échecs, rafales et déconnexions. Base séparée `/var/lib/vaeom/journal.db` (WAL, 0640), écrite par lots d'au plus 500 lignes chaque seconde hors du traitement des requêtes. Rétention : `JOURNAL_RETENTION_DAYS` (90 jours par défaut, 1 à 365) **et** `JOURNAL_MAX_ROWS` lignes par table (2 000 000 par défaut, environ 250 Mo), purge complète par plages toutes les 10 minutes. Taille plafonnée : `JOURNAL_MAX_MB` (512 Mio par défaut, 16 à 65 536) ; une fois plein, les plus anciennes lignes sont purgées : le journal ne remplit jamais le disque. Si c'est le disque qui est plein (journal loin de son plafond), rien n'est supprimé : les entrées sont perdues et comptées (`journal.pertes`). Les réponses 429 (limite de débit) répétées d'une même adresse sont regroupées : la première est journalisée, les suivantes sont comptées (événement `journal.429_regroupees`, une ligne par adresse et par minute). Depuis la v0.21.0, les rejets anonymes (401, 404 sans session) sont regroupés de la même façon : une inondation ne chasse plus les traces anciennes. Échec de connexion : l'identifiant tenté n'est conservé que s'il désigne un compte existant, sinon « (inconnu) » (un identifiant inconnu peut être un mot de passe saisi dans le mauvais champ). Réglages facultatifs dans `/etc/vaeom/vaeom.env`, puis `sudo systemctl restart vaeom`. Un `journal.db` illisible ou d'une version plus récente est renommé `journal.db.<horodatage>.ecarte` et un journal neuf est créé : l'application démarre toujours.
- **Export du journal en CSV ou en JSON** (Admin → Journal, **administrateur** seulement ; le sous-administrateur consulte sans exporter) : choix du format à côté du bouton **Exporter** ; onglet Requêtes, l'export reprend les filtres affichés ; onglet Événements, **Exporter les événements (CSV ou JSON)** a ses propres filtres (période, compte, IP, type d'événement). Route `GET /api/admin/journal/export?source=requetes|evenements&format=csv|json&du=&au=&utilisateur=&ip=&methode=&statut=&route=&action=` (`format` : `csv` par défaut) (paramètres stricts : `methode`, `statut`, `route` réservés aux requêtes, `action` aux événements ; dates ISO avec fuseau, de l'an 2000 à demain ; `route` = texte simple commençant par `/`, comparé tel quel). Fichier `vaeom-journal-<source>-<AAAAMMJJ-HHMMSS>.csv` : UTF-8 avec BOM, séparateur `;`, fins de ligne CRLF, dates en UTC ; texte toujours entre guillemets ; cellules commençant par `=`, `+`, `-`, `@`, tabulation ou retour chariot, ou dont un segment après « , » ou « ; » commence par `=`, `+`, `-`, `@`, préfixées d'une apostrophe (pas de formule exécutée par le tableur, même s'il découpe sur la virgule). Pas de route `HEAD` (`exposeHeadRoute: false` : 404). Limites : **100 000 lignes** (413 avant tout envoi : resserrer les filtres), **120 s** (le fichier se termine alors par une ligne « Export interrompu »), **un export à la fois** par instance (429). Lecture en flux par pages de 1 000 lignes servies par les index, jamais tout le résultat en mémoire ; un client qui ne lit plus est coupé (le verrou de l'export est alors rendu). **JSON** (depuis la v0.18.0) : fichier `vaeom-journal-<source>-<AAAAMMJJ-HHMMSS>.json`, `application/json`, sans BOM ; tableau d'objets écrit en flux (mêmes pages, mêmes limites), chaque objet passé par `JSON.stringify` (fichier valide quelles que soient les valeurs) ; dates ISO 8601 en UTC ; pas de neutralisation de formules (aucun tableur en jeu). Champs des requêtes : `date`, `methode`, `route`, `statut`, `dureeMs`, `identifiant`, `nom`, `ip`, `taille` ; des événements : `date`, `evenement`, `identifiant`, `nom`, `identifiantSaisi`, `ip`, `detail` (`identifiant` et `nom` à `null` sans compte). Export interrompu à 120 s : dernier objet `{"interrompu": true, "message": "Export interrompu : …"}`, puis le tableau est refermé. Chaque export est journalisé (`journal.export` : source, nombre de lignes, format, filtres). `journal.db` est au **schéma 3** depuis la v0.17.0 (index `events(action, at)`, créé seul au premier démarrage).
- **Temps réel** (`GET /api/events`) : un seul flux par navigateur (les onglets se le partagent) ; au plus `EVENTS_MAX_PER_USER` connexions par personne (5 par défaut, refus 429 au-delà pour une autre session ; pour la même session, la plus ancienne connexion est remplacée) et `EVENTS_MAX_TOTAL` pour l'instance (2000 par défaut, 6000 au plus : chaque flux occupe un descripteur de fichier, sous `LimitNOFILE=8192` dans `vaeom.service` ; relever les deux ensemble). Le flux ne prolonge pas la session ; il est fermé à la déconnexion, à l'expiration, à une nouvelle connexion depuis le navigateur, à la désactivation ou la suppression du compte, pas par un ralentissement (échecs de connexion d'un tiers). Un changement de mot de passe ferme toutes les sessions de la personne (une nouvelle est ouverte pour l'appareil qui l'a changé). `systemctl reload caddy` ferme les flux au bout de 10 s (`grace_period`) ; les navigateurs se reconnectent seuls.
- **Temps réel, côté navigateur** (v0.19.1) : un onglet en arrière-plan note ce qu'il faudra relire et le relit à son retour (seulement ce qui est affiché) ; la cloche ne s'interroge plus qu'en filet, toutes les 5 minutes ; les rappels restent relus chaque minute. Le flux commence par la version du serveur : après une mise à jour, les pages ouvertes affichent « Nouvelle version installée ». Flux refusé (429, 503) ou trois échecs de suite : mention « Temps réel indisponible » sous le numéro de version, jusqu'à la reconnexion. Liste de ce qui se met à jour en direct : aide en ligne, page « Journal et export » (`apps/web/src/wiki/admin-journal.md`).
- **Limite de débit** (v0.19.1) : 300 requêtes par minute **par compte** quand la requête porte une session valide, sinon par adresse IP (IPv6 regroupée par /64). Des collègues derrière la même adresse (NAT, mandataire) ne se partagent donc plus le quota. Gardent une limite par adresse IP : connexion et changement de mot de passe, inscription, invitation de partage de calendrier, ouverture de ticket de support. Dépassement : réponse 429, regroupée dans le journal (`journal.429_regroupees`).
- Journaux techniques des services : `sudo vaeom journaux app`, `maj`, `caddy` ou `certs` (journald).

---

## 5. Sauvegarde et restauration

### 5.1 Ce qu'il faut sauvegarder
| Élément | Contenu |
|---|---|
| `/var/lib/vaeom` | La base `vaeom.db`, les sauvegardes automatiques avant migration (`backups/`), les photos de profil, le journal des requêtes `journal.db` (facultatif : il n'est jamais restauré avec la base) |
| `/etc/vaeom` | La configuration et le jeton de l'updater (secret) |
| `/etc/caddy/certs` | Le certificat fourni et sa clé privée, s'il y en a un |

Inutile de sauvegarder `/opt/vaeom` (versions recompilables) ni `/var/lib/vaeom-install` (miroir du dépôt, récupéré de nouveau).

### 5.2 Sauvegarder
L'application est arrêtée quelques secondes, ce qui garantit une copie cohérente :
```bash
sudo systemctl stop vaeom-maj vaeom
sudo tar czf /var/backups/vaeom-$(date +%F).tar.gz -C /var/lib/vaeom .
sudo systemctl start vaeom vaeom-maj
sudo tar czf /var/backups/vaeom-config-$(date +%F).tar.gz -C /etc vaeom
```
- Automatisation : placez ces lignes dans `/etc/cron.daily/vaeom-sauvegarde` (script `#!/bin/bash`, `chmod 700`).
- Copiez `/var/backups/vaeom-*` **hors du serveur**.
- La sauvegarde de `/etc/vaeom` contient des secrets : stockez-la chiffrée.

### 5.3 Restaurer
```bash
cd /
sudo systemctl stop vaeom-maj vaeom
sudo install -o vaeom -g vaeom -m 0600 /var/backups/vaeom-AAAA-MM-JJ.tar.gz /var/tmp/vaeom-restauration.tar.gz
sudo runuser -u vaeom -- find /var/lib/vaeom -mindepth 1 -delete
sudo runuser -u vaeom -- tar xzf /var/tmp/vaeom-restauration.tar.gz --no-same-owner -C /var/lib/vaeom
sudo runuser -u vaeom -- sh -c 'chmod -R g-w,o-rwx /var/lib/vaeom && mkdir -p /var/lib/vaeom/backups && chmod 0700 /var/lib/vaeom/backups'
sudo rm -f /var/tmp/vaeom-restauration.tar.gz
sudo systemctl start vaeom vaeom-maj
sudo vaeom statut
```
Les fichiers sont écrits par le compte `vaeom` lui-même (root ne les crée ni ne les modifie dans le dossier des données). La base restaurée peut provenir d'une version plus ancienne que l'application : les migrations s'appliquent seules au démarrage. Dans le cas inverse (base plus récente que l'application), l'application refuse de démarrer (code 3) pour éviter toute corruption.

### 5.4 Sauvegardes automatiques
Avant chaque migration de base, l'application copie la base dans `backups/pre-<date>-<version>.db` et note la migration dans `backups/last-migration.json`. En cas de mise à jour ratée, l'updater (qui n'a aucun accès aux données) dépose une demande de restauration (`/opt/vaeom/releases/restauration.json`) et relance la version précédente : **l'application restaure elle-même** cette sauvegarde au démarrage, après vérifications, et l'écrit au journal (« base restaurée », ou « restauration de la base non effectuée » avec la raison : `sudo vaeom journaux app`). Détails : [MISE-A-JOUR.md](../MISE-A-JOUR.md).

Depuis la v0.19.1 : toutes les migrations d'une mise à jour passent ou échouent ensemble (jamais de base à moitié migrée) ; la base est contrôlée (`PRAGMA quick_check`) avant la sauvegarde, et la sauvegarde après (base endommagée : l'application refuse de migrer et s'arrête en code 3, message « Base endommagée » dans `sudo vaeom journaux app`) ; des redémarrages en boucle rapprochés (moins de 10 minutes, base inchangée) réutilisent la même sauvegarde au lieu d'en refaire, et celle qu'indique `last-migration.json` n'est jamais supprimée (5 gardées). Remettre une sauvegarde `pre-*.db` à la main (mise à jour déjà validée, base endommagée) : [MISE-A-JOUR.md](../MISE-A-JOUR.md), « Restauration manuelle ».

---

## 6. Mises à jour
- **Manuelles** : dans l'interface, Mises à jour → Vérifier → Mettre à jour. En console : `sudo vaeom maj-verifier` (vérifier), `sudo vaeom maj-etat` (suivre).
- **Automatiques** si `AUTO_UPDATE=true` : au démarrage de l'updater, puis toutes les 6 heures. L'outil passe directement à la dernière version publiée (tag `vX.Y.Z`), sans étape intermédiaire, **72 heures au moins après la date signée du tag** (depuis la v0.21.0 ; le bouton, lui, est immédiat).
- **Vérification des versions** (depuis la v0.22.0) : seul un tag annoté de la branche `production`, jamais déplacé, est installé. Si une clé de signature est inscrite (`/etc/vaeom/signataires-autorises`, posé par `install.sh`), le tag doit aussi être signé par elle ; aucune clé n'est inscrite aujourd'hui.
- **Fonctionnement** : récupération du tag sur le dépôt public (HTTPS, sans identifiant), vérification de sa signature, compilation sur le serveur par le compte `vaeom-compil` (3 à 10 minutes, application en service pendant ce temps), bascule atomique, contrôle de santé.
- **Retour automatique** : si la nouvelle version ne répond pas sainement (ou redémarre en boucle), l'ancienne revient, et l'application remet elle-même la base d'avant la migration. Une migration en échec n'est jamais appliquée à moitié : la base reste telle qu'avant.
- **Après validation, pas de retour arrière** : revenir à la base d'avant une mise à jour se fait à la main depuis `/var/lib/vaeom/backups/pre-*.db` (procédure : [MISE-A-JOUR.md](../MISE-A-JOUR.md), « Restauration manuelle »).
- **Priorité basse** : la compilation (`vaeom-dependances.service`, `vaeom-compilation.service` : `Nice=10`) laisse la main à l'application.
- **Activer ou désactiver l'automatique** : modifier `AUTO_UPDATE=` dans `/etc/vaeom/maj.env`, puis `sudo systemctl restart vaeom-maj` (ou relancer `install.sh` avec `AUTO_UPDATE=true`).
- **L'updater se met à jour lui-même** (il fait partie de chaque version). Node.js et Caddy se mettent à jour automatiquement avec le système (`unattended-upgrades`, depuis la v0.21.0 ; l'application ou Caddy redémarre seul après) : [INSTALLATION.md](../INSTALLATION.md), section 10 bis.
- **Version imposée** (`VAEOM_REF=vX.Y.Z`) : relancer `sudo bash install.sh` ; `VAEOM_REF=publiee` revient au suivi des versions publiées.
- **Ce que l'updater ne fait pas** : unités systemd, Caddyfile, polkit, commande `vaeom` et composant root du certificat ne changent qu'en relançant `sudo bash install.sh` (les notes de version le disent en gras). C'est le cas de la **v0.18.0**, de la **v0.19.1** (priorité basse de la compilation, conservation des réglages) et de la **v0.19.2** (extraction des versions rétablie dans le service de mise à jour). Depuis la v0.19.1, la page *Mises à jour* l'indique d'elle-même (« Cette version demande aussi de relancer install.sh », mécanisme `deploy/DEPLOY_VERSION`) et la mise à jour automatique attend cette relance.

- **Pages déjà ouvertes** : après la mise à jour, elles affichent « Nouvelle version installée (X.Y.Z) : rechargez la page pour en profiter » (boutons **Recharger** et **Plus tard**) ; un onglet resté sur l'ancienne interface se recharge seul une fois, sinon il affiche « Cette page n'a pas pu s'afficher » avec un bouton **Recharger**.

Procédure pas à pas (sauvegarde, relance d'`install.sh`, vérifications, recette, échec) : [mise-a-jour.md](mise-a-jour.md). Fonctionnement détaillé : [`../MISE-A-JOUR.md`](../MISE-A-JOUR.md).

---

## 7. Exploitation courante
| Action | Commande |
|---|---|
| État des services, version, santé | `sudo vaeom statut` |
| Journaux | `sudo vaeom journaux app` (ou `maj`, `caddy`, `certs`) ; en direct : `sudo vaeom journaux app -f` ; `-n 500` (lignes) ; `--since -1h` ou `--since "2026-11-24 08:00"` |
| Version installée (et commit) | `sudo vaeom version` |
| Redémarrer l'application | `sudo systemctl restart vaeom` |
| Arrêter / démarrer | `sudo systemctl stop vaeom-maj vaeom` / `sudo systemctl start vaeom vaeom-maj` |
| Recharger HTTPS (certificat, alias) sans coupure | `sudo systemctl reload caddy` |
| Version en service, vue d'un poste | `curl -s https://<domaine>/api/version` (`-k` en mode `internal`) |
| Santé | `curl -s https://<domaine>/healthz` |
| Ports en écoute | `sudo ss -ltnup` : `:22`, `:443` (TCP), `127.0.0.1:8080`, `127.0.0.1:8081` (plus le socket `/run/vaeom-maj/updater.sock`) |
| Changement de certificat en attente | `sudo vaeom certificat-confirmer` ou `sudo vaeom certificat-annuler` |
| Changer le domaine | `sudo VAEOM_DOMAIN=vaeom.entreprise.fr bash install.sh` |
| Désinstaller (garder les données) | `sudo bash install.sh --desinstaller` |
| Désinstaller **et effacer les données** | `sudo VAEOM_PURGE=oui bash install.sh --desinstaller` |

### Fichiers de configuration (`/etc/vaeom`)
`caddy.env` est dans `/etc/vaeom/caddy/caddy.env` depuis la v0.21.0 (avant : `/etc/vaeom/caddy.env`, déplacé par `install.sh`).

| Fichier | Variable | Rôle | Défaut |
|---|---|---|---|
| `caddy.env` | `VAEOM_DOMAIN` | Domaine ou IP servi en HTTPS ; seule origine acceptée par l'application | aucune (obligatoire) |
| `caddy.env` | `VAEOM_TLS` | `internal`, e-mail Let's Encrypt, ou chemin du certificat fourni (`/etc/caddy/certs/fullchain.pem`) | `internal` |
| `caddy.env` | `VAEOM_TLS_KEY` | chemin de la clé du certificat fourni (`/etc/caddy/certs/key.pem`), vide sinon | vide |
| `caddy.env` | (`VAEOM_TLS`, `VAEOM_TLS_KEY`) | Récrites aussi par `vaeom-certs.service` quand un certificat déposé depuis l'interface fait passer l'instance au certificat fourni (valeurs fixes ci-dessus, ancienne ligne remise en cas de retour arrière) | aucun |
| `caddy.env` | `VAEOM_ALIASES` | Autres adresses redirigées vers `VAEOM_DOMAIN` | vide |
| `vaeom.env` | `PUBLIC_ORIGIN` | `https://<VAEOM_DOMAIN>` (suit le domaine) | aucun |
| `vaeom.env` | `LOG_LEVEL` | `error`, `warn`, `info`, `debug` | `info` |
| `vaeom.env` | `CERTS_DIR` | Dossier du certificat déposé depuis l'administration (état `etat.json` écrit par root, zone d'attente `attente/`) ; chemin absolu. À ne changer que pour un développement ou des tests : `vaeom.service` et `vaeom-certs.service` sont réglés sur la valeur par défaut | `/var/lib/vaeom-certs` |
| `maj.env` | `AUTO_UPDATE` | Mises à jour automatiques | `false` |
| `maj.env` | `CHECK_INTERVAL_HOURS` | Fréquence de vérification | `6` |
| `maj.env` | `KEEP_RELEASES` | Versions compilées gardées (1 à 50 ; respecté aussi par `install.sh`) | `3` |
| `maj.env` | `HEALTH_TIMEOUT_SEC` | Délai du contrôle de santé après bascule (10 à 3600 s) | `120` |
| `vaeom.env` | `SESSION_*`, `JOURNAL_*`, `EVENTS_*` | Réglages facultatifs (sessions, journal des requêtes, temps réel : voir plus haut), absents par défaut | aucun |
| `signataires-autorises` | aucun | Clés autorisées à signer les versions (posé par `install.sh`, root 0644, ne pas modifier) | aucun |
| `deploy-version` | aucun | Version des fichiers d'installation posés (écrit par `install.sh`, ne pas modifier) | aucun |
| `updater-token` | aucun | Secret partagé entre l'application et l'updater (généré, transmis par systemd) | aucun |

**Le domaine se change en relançant `install.sh`** (il figure dans `caddy.env` et `vaeom.env`). Après une autre modification : `sudo systemctl restart vaeom` (`vaeom.env`), `sudo systemctl restart vaeom-maj` (`maj.env`) ou `sudo systemctl reload caddy` (`caddy.env`).

**Réglages conservés par `install.sh`** (depuis la v0.19.1) : `install.sh` régénère `vaeom.env` et `maj.env` à chaque exécution, mais relit d'abord et réécrit à l'identique `LOG_LEVEL`, `SESSION_TTL_HOURS`, `SESSION_IDLE_MINUTES`, `JOURNAL_RETENTION_DAYS`, `JOURNAL_MAX_ROWS`, `JOURNAL_MAX_MB`, `EVENTS_MAX_PER_USER`, `EVENTS_MAX_TOTAL` (`vaeom.env`) et `CHECK_INTERVAL_HOURS`, `KEEP_RELEASES`, `HEALTH_TIMEOUT_SEC`, `AUTO_UPDATE` (`maj.env`). Valeur conservée seulement si elle ne contient que lettres, chiffres, `.`, `_`, `-` (32 caractères au plus) ; sinon la valeur par défaut revient. Toute autre ligne ajoutée à la main est perdue à la relance. Avant la v0.19.1, ces réglages étaient effacés : les vérifier après une relance d'une ancienne version.

---

## 8. Dépannage

Tableau complet : [INSTALLATION.md](../INSTALLATION.md), § 12 ; historique et diagnostics : [registre des incidents](../exploitation/INCIDENTS.md).

| Symptôme | Cause probable | Solution |
|---|---|---|
| « Origine refusée » à la connexion | L'adresse dans le navigateur n'est pas exactement `https://<VAEOM_DOMAIN>` (IP au lieu du nom, ou l'inverse) | Utiliser l'adresse officielle, ajouter l'autre en alias (`VAEOM_ALIASES`), ou relancer `install.sh` avec `VAEOM_DOMAIN=…` |
| Avertissement de certificat | Mode `internal` | Installer l'autorité racine sur les postes (section 1), ou certificat fourni |
| *Certificat* : « Local » et « Demander à l'AD » grisés | Composant root d'avant `DEPLOY_VERSION` 3 | `sudo bash install.sh`, puis recharger la page |
| *Certificat* : « Composant d'installation absent » | `install.sh` pas relancé depuis la mise à jour, ou développement | `sudo bash install.sh` ; vérifier `systemctl status vaeom-certs.path` |
| *Certificat* : demande « en attente de prise en charge » qui ne bouge pas, ou « Traitement interrompu » (plus de 10 minutes sans nouvelle : un nouveau dépôt est alors possible) | `vaeom-certs.path` arrêté, ou limite de démarrages atteinte (5 en 10 min) | `sudo vaeom journaux certs` ; `sudo vaeom certificat-relancer` |
| *Certificat* : « En attente de confirmation sur le serveur » | Changement d'émetteur ou de mode (v0.21.0) | `sudo vaeom certificat-confirmer` (ou `certificat-annuler`) |
| *Mises à jour* : « relancez sudo bash install.sh » ou signature refusée | Liste des clés autorisées absente (installation antérieure à la v0.21.0), ou tag non signé | Retélécharger et vérifier `install.sh`, puis `sudo bash install.sh` |
| Let's Encrypt échoue | Nom non public, DNS incorrect, ou 443/TCP fermé depuis Internet | `sudo vaeom journaux caddy` ; vérifier le DNS et le pare-feu |
| `install.sh` : « l'application ne démarre pas » | Voir les journaux | `sudo vaeom journaux app` |
| L'application s'arrête avec le code 3 | Base plus récente que l'application, ou base endommagée (journal « Base endommagée (PRAGMA quick_check : …) », depuis la v0.19.1) | Base plus récente : restaurer la bonne sauvegarde, ou installer la bonne version. Base endommagée : [MISE-A-JOUR.md](../MISE-A-JOUR.md), « Restauration manuelle » |
| Journal « Migration N (…) en échec » | Une migration de la nouvelle version a échoué | Aucune migration appliquée (une seule transaction) ; retour arrière automatique vers l'ancienne version, base intacte ; la version est mise de côté. Lire `sudo vaeom journaux app` et `sudo vaeom journaux maj` |
| *Mises à jour* : « Cette version demande aussi de relancer install.sh » | Fichiers d'installation plus anciens que la version en service ; mise à jour automatique suspendue | `sudo bash install.sh` (configuration, jeton, données et réglages facultatifs conservés) |
| « Cette page n'a pas pu s'afficher » ou page blanche après une mise à jour | Onglet resté sur l'ancienne interface | Bouton **Recharger** (ou F5) |
| « Temps réel indisponible » sous le numéro de version | Flux refusé (429, 503) ou trois échecs de suite | Nouvel essai automatique ; si la mention reste : `sudo vaeom journaux caddy`, réglages `EVENTS_*` (§ 4) |
| `vaeom.service` arrêté après plusieurs échecs | 30 démarrages en 5 minutes (limite de systemd) | Corriger la cause (journaux), puis `sudo systemctl reset-failed vaeom && sudo systemctl start vaeom` |
| Journal « restauration de la base non effectuée » après un retour arrière | Une vérification a échoué (sauvegarde absente, autre version, lien, propriétaire…) : la base n'est pas touchée | Lire la raison (`sudo vaeom journaux app`) ; si l'application s'arrête avec le code 3, restaurer à la main (section 5.3) ou la sauvegarde `backups/pre-*.db` voulue |
| « Identifiants initiaux déjà récupérés » | Affichage unique déjà consommé | `sudo vaeom reset-admin` avec la clé |
| Connexion ralentie (« ralenti » dans *Utilisateurs*) | 5 échecs en 15 min depuis une adresse | Attendre (15 min au plus), se connecter depuis un autre poste, ou **Déverrouiller** dans l'interface. Mot de passe oublié : `sudo vaeom reset-mdp <identifiant>` (`reset-admin` pour l'admin local) |
| La mise à jour ne se fait pas | Accès au dépôt (`github.com` en 443/TCP bloqué ou inspecté), compilation en échec, ou version en échec mise de côté | `sudo vaeom maj-etat`, `sudo vaeom journaux maj` ; relancer depuis l'interface |
| Disque plein | Versions, sauvegardes de migration, cache npm, journaux | `sudo du -sh /opt/vaeom/releases /var/lib/vaeom/backups /var/lib/vaeom-maj/npm-cache` ; supprimer les vieux `backups/pre-*.db` ; `sudo journalctl --vacuum-size=200M` |

Plus de cas (accès au dépôt, DNS, heure, mémoire) : [INSTALLATION.md, section 12](../INSTALLATION.md).

---

## 9. Référence des commandes console
| Commande | Effet | Journalisé |
|---|---|---|
| `vaeom premier-acces` | Affiche les identifiants initiaux, une seule fois | oui (création) |
| `vaeom reset-admin` | Admin local : nouveau mot de passe et nouvelle clé, avec la clé de récupération ; compte réactivé, double authentification retirée | oui (réussite et refus) |
| `vaeom reset-mdp <identifiant>` | Autre compte : mot de passe temporaire, sessions fermées, double authentification retirée | oui |
| `vaeom certificat-confirmer` / `certificat-annuler` | Applique ou abandonne un changement de certificat en attente (autre émetteur, autre mode) | oui (journal du composant) |
| `vaeom certificat-relancer` | Remet en route le composant du certificat après trop de demandes | aucun |
| `vaeom statut` | Version, état des 3 services et de la surveillance `vaeom-certs.path`, santé de l'application et de l'updater | aucun |
| `vaeom journaux [app\|maj\|caddy\|certs] [-f] [-n N] [--since QUAND]` | Journal (tous les services par défaut), 200 dernières lignes ou `N` ; `-f` pour suivre ; `--since` : date (`"2026-11-24 08:00"`), durée (`-1h`) ou `today`. Aucune autre option n'est acceptée (liste blanche) | aucun |
| `vaeom version` | Version installée, commit, dossier | aucun |
| `vaeom maj-verifier` / `vaeom maj-etat` | Demande une vérification à l'updater / affiche son état (phase, dernière version, historique) | journal de l'updater |

**En développement** (poste local) : `npm run premier-acces`, `npm run reset-admin`, `npm run reset-mdp -- <identifiant>`. Sous PowerShell : `npm.cmd`.
