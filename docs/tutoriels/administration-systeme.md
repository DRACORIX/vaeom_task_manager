# Guide d'administration système

Ce guide s'adresse à la personne qui gère le serveur Ubuntu. Toutes les commandes se lancent **sur le serveur**, depuis `/opt/vaeom`, avec `sudo`.

| Besoin | Section |
|---|---|
| Installer l'outil | 1. Installation |
| Récupérer les identifiants administrateur | 2. Premier accès |
| Mot de passe admin perdu, admin verrouillé | 3.1 `reset-admin` |
| Mot de passe d'un utilisateur perdu, utilisateur verrouillé | 3.2 `reset-mdp` |
| Sauvegarder, restaurer | 5. Sauvegarde |
| Mettre à jour | 6. Mises à jour |
| Panne | 8. Dépannage |

Raccourci utilisé dans ce guide :
```bash
cd /opt/vaeom
alias vaeom='sudo docker compose exec app /nodejs/bin/node /app/server.mjs'
```
Avec cet alias, `vaeom reset-admin` équivaut à la commande longue. Sans l'alias, remplacez `vaeom` par `sudo docker compose exec app /nodejs/bin/node /app/server.mjs`.

---

## 1. Installation

> Installation sur une Ubuntu vierge en une commande, flux et ports à ouvrir, mode « sources » pour tester une branche : **[INSTALLATION.md](../INSTALLATION.md)**. Cette section décrit le mode publié.

### Prérequis
- Ubuntu Server 22.04, 24.04 ou 26.04 (amd64 ou arm64), 1 vCPU, 1 Go de RAM, 5 Go de disque.
- Docker Engine avec le plugin compose : installé par le script s'il est absent (dépôt officiel Docker).
- Ports **80** et **443** joignables par les postes.
- Un nom de domaine qui pointe vers le serveur, ou à défaut son adresse IP.

### Lancer l'installation
```bash
curl -fsSL -H "Authorization: token <JETON>" -H "Accept: application/vnd.github.raw" \
  https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy/install.sh -o install.sh
sudo bash install.sh
```
`<JETON>` n'est nécessaire que tant que le dépôt est privé (jeton GitHub avec `repo` en lecture et `read:packages`).

Le script pose ces questions :

| Question | Réponse |
|---|---|
| Nom de domaine ou IP | `vaeom.entreprise.fr` ou `192.168.1.20` |
| Certificat | Une adresse e-mail pour un certificat Let's Encrypt (domaine accessible depuis Internet), sinon `internal` (réseau local, certificat interne) |
| Jeton GitHub / utilisateur | Vide si le dépôt est public |
| Mise à jour automatique | `true` (recommandé) |

Il effectue ensuite les opérations suivantes :
1. Création de `/opt/vaeom` (droits 700) et de `.env` (droits 600), qui contient les secrets générés.
2. Téléchargement de `docker-compose.yml` et de `Caddyfile`, puis démarrage de trois conteneurs : `vaeom-app` (l'application), `vaeom-updater` (les mises à jour) et `vaeom-caddy` (HTTPS).
3. Attente que l'application soit saine (3 minutes au plus), puis ouverture des ports dans `ufw` s'il est actif.
4. **Affichage des identifiants administrateur**, une seule fois. Voir la section 2.

### Installation sans questions (parc de serveurs)
```bash
sudo VAEOM_DOMAIN=vaeom.entreprise.fr VAEOM_TLS=admin@entreprise.fr AUTO_UPDATE=true bash install.sh --yes
```

### Relancer le script
Relancer `install.sh` sur une installation existante **conserve** `.env` et les données. C'est la procédure à suivre quand une version modifie `docker-compose.yml`, ce qu'indiquent les notes de version.

### Certificat `internal`
Les navigateurs afficheront un avertissement tant que l'autorité racine de Caddy n'est pas installée sur les postes. Pour l'exporter :
```bash
sudo docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./vaeom-racine.crt
```
Déployez ensuite `vaeom-racine.crt` sur les postes, par exemple avec une GPO Windows (« Autorités de certification racines de confiance »).

---

## 2. Premier accès
`install.sh` affiche à la fin trois éléments. Ils ne seront **plus jamais affichés** :

| Élément | Format |
|---|---|
| Identifiant | 20 lettres minuscules, sans `i`, `l`, `o` |
| Mot de passe | `XXXXX-XXXXX-XXXXX-XXXXX` |
| Clé de récupération | `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` |

1. **Rangez-les immédiatement** dans un gestionnaire de mots de passe (KeePass, Bitwarden…). Rangez la clé de récupération à part : c'est la clé de secours. Ne les envoyez jamais par e-mail ou messagerie.
2. Si l'affichage a été manqué : `vaeom premier-acces`. Cette commande ne fonctionne qu'une fois ; le fichier temporaire est ensuite détruit.
3. Ouvrez `https://<domaine>`, connectez-vous, puis allez dans **Compte → Changer le mot de passe**.

Le serveur ne stocke que des **empreintes argon2id**. Personne, pas même l'administrateur système, ne peut relire un mot de passe ou la clé.

Détails : [`premier-acces.md`](premier-acces.md).

---

## 3. Mots de passe et comptes verrouillés

### Verrouillage automatique
Au bout de **10 échecs de connexion**, le compte est verrouillé pendant **15 minutes** : attendre suffit. Chaque échec et chaque verrouillage est journalisé.

### 3.1 Admin local : `reset-admin`
À utiliser si le mot de passe administrateur est perdu, ou si le compte est verrouillé et qu'on ne peut pas attendre.
```bash
vaeom reset-admin
```
1. Collez la clé de récupération, puis appuyez sur Entrée. La casse, les tirets et les espaces sont ignorés.
   - La clé est lue au clavier, jamais en argument : elle n'apparaît donc ni dans l'historique du shell ni dans la liste des processus.
2. La commande affiche un **nouveau mot de passe** et une **nouvelle clé de récupération**. **L'ancienne clé ne fonctionne plus.**
3. Les sessions de l'admin sont fermées et le compte est déverrouillé.
4. Remplacez l'ancienne clé dans le gestionnaire de mots de passe.

Une clé fausse affiche « Clé invalide. Tentative journalisée. » et ne change rien.

### 3.2 Autres comptes : `reset-mdp`
À utiliser pour un utilisateur ou un sous-admin qui a oublié son mot de passe ou dont le compte est verrouillé.
```bash
vaeom reset-mdp <identifiant>
```
- Résultat : un **mot de passe temporaire** s'affiche, le compte est déverrouillé et ses sessions sont fermées.
- Transmettez le mot de passe par un canal sûr : en main propre ou par téléphone, **jamais par e-mail ou messagerie**. La personne doit le remplacer à sa prochaine connexion (écran imposé, depuis la v0.7.0).
- Refusé pour l'admin local, qui passe par `reset-admin` et sa clé.
- Un administrateur peut aussi créer un compte depuis l'interface (Administration → Utilisateurs), voir [`comptes-utilisateurs.md`](comptes-utilisateurs.md). Depuis la v0.7.0, un administrateur réinitialise aussi un mot de passe depuis l'interface (bouton clé) ; cette commande reste le recours si plus aucun administrateur ne peut se connecter.

### 3.3 Clé de récupération perdue **et** mot de passe admin perdu
Il n'y a aucune porte dérobée, par conception. Deux solutions :
- **Restaurer une sauvegarde** prise à une date où vous aviez encore le mot de passe (section 5.3). Les données saisies depuis seront perdues.
- **Repartir de zéro** : `sudo docker compose down -v` efface **toutes les données**, puis `sudo bash install.sh` recrée l'installation.

---

## 4. Journal d'audit
- **Dans l'interface** : Admin → Audit (connexions, échecs, verrouillages, réinitialisations, mises à jour).
- Les actions faites en console (`reset-admin`, `reset-mdp`) y apparaissent avec l'adresse `local` et le détail « console serveur ».
- Conservation : 365 jours (purge au démarrage du serveur).

---

## 5. Sauvegarde et restauration

### 5.1 Ce qu'il faut sauvegarder
| Élément | Contenu |
|---|---|
| Volume Docker `vaeom_vaeom-data` | La base `vaeom.db` et les sauvegardes automatiques avant migration (`backups/`) |
| `/opt/vaeom/.env` | Les secrets de l'installation (droits 600) |

### 5.2 Sauvegarder
L'application est arrêtée moins d'une minute, ce qui garantit une copie cohérente :
```bash
cd /opt/vaeom
sudo docker compose stop app
sudo docker run --rm -v vaeom_vaeom-data:/data:ro -v /var/backups:/out alpine \
  tar czf /out/vaeom-$(date +%F).tar.gz -C /data .
sudo docker compose start app
sudo cp .env /var/backups/vaeom-env-$(date +%F)
```
- Automatisation : placez ces lignes dans `/etc/cron.daily/vaeom-sauvegarde` (script `#!/bin/bash`, `chmod 700`).
- Copiez `/var/backups/vaeom-*` **hors du serveur**.
- Le fichier `.env` contient des secrets : stockez-le chiffré.

### 5.3 Restaurer
```bash
cd /opt/vaeom
sudo docker compose stop app
sudo docker run --rm -v vaeom_vaeom-data:/data -v /var/backups:/in:ro alpine \
  sh -c 'rm -rf /data/* && tar xzf /in/vaeom-AAAA-MM-JJ.tar.gz -C /data && chown -R 65532:65532 /data'
sudo docker compose start app
```
La base restaurée peut provenir d'une version plus ancienne que l'application : les migrations s'appliquent seules au démarrage. Dans le cas inverse (base plus récente que l'application), l'application refuse de démarrer (code 3) pour éviter toute corruption.

### 5.4 Sauvegardes automatiques
Avant chaque migration de base, l'application copie la base dans `backups/pre-<date>-<version>.db`. En cas de mise à jour ratée, l'updater la restaure seul.

---

## 6. Mises à jour
- **Automatiques** par défaut : au démarrage, puis toutes les 6 heures. L'outil passe directement à la dernière version, sans étape intermédiaire. Chaque image est vérifiée (signature Sigstore) avant d'être installée.
- **Manuelles** : dans l'interface, Mises à jour → Vérifier → Mettre à jour.
- **Retour automatique** : si la nouvelle version ne démarre pas sainement, l'ancienne revient avec sa base.
- **Désactiver** : `AUTO_UPDATE=false` dans `.env`, puis `sudo docker compose up -d`.
- **Mettre à jour l'updater et Caddy** : ils ne se mettent pas à jour seuls.
  ```bash
  cd /opt/vaeom && sudo docker compose pull updater caddy && sudo docker compose up -d
  ```
- **Vérifier une image à la main** :
  ```bash
  cosign verify ghcr.io/dracorix/task_manager:X.Y.Z \
    --certificate-identity-regexp '^https://github.com/DRACORIX/task_manager/\.github/workflows/release\.yml@refs/tags/v' \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com
  ```

Fonctionnement détaillé : [`../MISE-A-JOUR.md`](../MISE-A-JOUR.md).

---

## 7. Exploitation courante
| Action | Commande (dans `/opt/vaeom`) |
|---|---|
| État des conteneurs | `sudo docker compose ps` |
| Journaux en direct | `sudo docker compose logs -f app` (ou `updater`, `caddy`) |
| Redémarrer | `sudo docker compose restart` |
| Arrêter / démarrer | `sudo docker compose stop` / `sudo docker compose up -d` |
| Version en service | `curl -s https://<domaine>/api/version` (`-k` en mode `internal`) |
| Santé | `curl -s https://<domaine>/healthz`, ou `sudo docker compose ps` (colonne *healthy*) |
| Changer le domaine | Modifier `VAEOM_DOMAIN` dans `.env`, puis `sudo docker compose up -d` |
| Désinstaller (garder les données) | `sudo docker compose down` |
| Désinstaller **et effacer les données** | `sudo docker compose down -v && sudo rm -rf /opt/vaeom` |

### Variables de `.env`
| Variable | Rôle | Défaut |
|---|---|---|
| `VAEOM_DOMAIN` | Domaine ou IP servi en HTTPS ; seule origine acceptée par l'application | — (obligatoire) |
| `VAEOM_TLS` | E-mail Let's Encrypt, ou `internal` | `internal` |
| `UPDATER_TOKEN` | Secret partagé entre l'application et l'updater (généré) | — |
| `REGISTRY_USER` / `REGISTRY_TOKEN` | Accès au registre tant que le dépôt est privé | vide |
| `AUTO_UPDATE` | Mises à jour automatiques | `true` |
| `CHECK_INTERVAL_HOURS` | Fréquence de vérification | `6` |
| `LOG_LEVEL` | `error`, `warn`, `info`, `debug` | `info` |
| `DOCKER_GID` | Groupe du socket Docker (détecté) | — |

**Après toute modification de `.env`** : `sudo docker compose up -d`.

---

## 8. Dépannage
| Symptôme | Cause probable | Solution |
|---|---|---|
| « Origine refusée » à la connexion | L'adresse dans le navigateur n'est pas exactement `https://<VAEOM_DOMAIN>` (IP au lieu du nom, ou l'inverse) | Utiliser l'adresse de `VAEOM_DOMAIN`, ou corriger `.env`, puis `up -d` |
| Avertissement de certificat | Mode `internal` | Installer l'autorité racine sur les postes (section 1) |
| Let's Encrypt échoue | Port 80 fermé ou DNS incorrect | `sudo docker compose logs caddy` ; vérifier le DNS et le pare-feu |
| `install.sh` : « l'application ne démarre pas » | Voir les journaux | `sudo docker compose logs app` |
| L'application redémarre en boucle avec le code 3 | Base plus récente que l'application | Restaurer la bonne sauvegarde, ou mettre l'application à jour |
| « Identifiants initiaux déjà récupérés » | Affichage unique déjà consommé | `vaeom reset-admin` avec la clé |
| Compte verrouillé | 10 échecs | Attendre 15 minutes, ou `vaeom reset-mdp <identifiant>` (`reset-admin` pour l'admin local) |
| La mise à jour ne se fait pas | Signature invalide ou version en échec mise de côté | `sudo docker compose logs updater` ; relancer depuis l'interface |
| Disque plein | Journaux ou sauvegardes de migration | `sudo docker system df` ; supprimer les vieux `backups/pre-*.db` |

---

## 9. Référence des commandes console
| Commande | Effet | Journalisé |
|---|---|---|
| `vaeom premier-acces` | Affiche les identifiants initiaux, une seule fois | oui (création) |
| `vaeom reset-admin` | Admin local : nouveau mot de passe et nouvelle clé, avec la clé de récupération | oui (réussite et refus) |
| `vaeom reset-mdp <identifiant>` | Autre compte : mot de passe temporaire, déverrouillage, sessions fermées | oui |

**En développement** (poste local, sans Docker) : `npm run premier-acces`, `npm run reset-admin`, `npm run reset-mdp -- <identifiant>`. Sous PowerShell : `npm.cmd`.
