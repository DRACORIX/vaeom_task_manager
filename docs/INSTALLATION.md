# Installation sur un serveur Ubuntu vierge

Ce guide va d'une Ubuntu Server fraîchement installée jusqu'à l'application ouverte dans un navigateur. Depuis la v0.15.0, l'installation est **native, sans Docker** : Node.js et Caddy installés par paquets, deux services systemd, un seul port exposé (443/TCP). L'installation tient en **une commande**, relançable à volonté.

| Élément | Rôle | Écoute |
|---|---|---|
| `caddy.service` (paquet officiel) | HTTPS, certificat, redirection des autres adresses | **443/TCP** (seul port ouvert aux utilisateurs) |
| `vaeom.service` (compte `vaeom`) | L'application | `127.0.0.1:8080` |
| `vaeom-maj.service` (compte `vaeom-maj`) | Les mises à jour (git, compilation, bascule, retour arrière) | `127.0.0.1:8081` |

Aucun sous-réseau interne n'est créé (plus de pont Docker en 172.x) : tout ce qui est interne écoute sur la boucle locale `127.0.0.1`. Ni port 80, ni HTTP/3 (443/UDP).

Le serveur suit les **tags `vX.Y.Z`** du dépôt GitHub, par une **clé de déploiement en lecture seule** propre au serveur, et compile chaque version lui-même. Tant qu'aucun tag `v0.15.0` n'existe, installez la branche `developpement` (`VAEOM_REF=developpement`, version de test).

---

## 1. Prérequis

| Élément | Minimum | Conseillé |
|---|---|---|
| Système | Ubuntu Server 24.04 (amd64 ou arm64), machine virtuelle ou physique (systemd ; pas un conteneur) | 26.04 LTS |
| Processeur | 1 vCPU | 2 vCPU (compilation plus rapide) |
| Mémoire | 2 Go | 4 Go |
| Disque | 10 Go, dont 2 Go libres sur `/var/lib` au lancement (compilation) | 20 Go |
| Réseau | Adresse IP fixe (ou réservation DHCP), ou nom DNS qui pointe vers le serveur | |
| Accès | Un compte avec `sudo`, en SSH | |

La compilation (Vite) demande environ 1,5 Go : si mémoire plus échange font moins de 3 Go, le script ajoute un fichier d'échange de 2 Go (`/swapfile`, permanent).

## 2. Flux réseau à ouvrir

Le script affiche aussi ce tableau au démarrage.

### Entrants (vers le serveur)

| Port | Protocole | Rôle |
|---|---|---|
| 443 | TCP | HTTPS : l'application. **Seul port ouvert aux utilisateurs** |
| 22 | TCP | SSH, administration. À restreindre aux postes d'administration |

Rien d'autre : ni 80/TCP, ni 443/UDP. L'application (8080) et l'updater (8081) n'écoutent que sur `127.0.0.1`.

### Sortants (serveur vers Internet)

En 443/TCP, sauf mention contraire.

| Destination | Rôle | Quand |
|---|---|---|
| DNS (53 UDP/TCP) | Résolution des noms | Toujours |
| `*.ntp.ubuntu.com` : 123/UDP **et 4460/TCP** (NTS), `ntp-bootstrap.ubuntu.com` : 443/TCP ; **ou** les contrôleurs de domaine (123/UDP) | Heure exacte, indispensable aux certificats. Ubuntu 25.10+ utilise chrony avec NTS, qui a besoin de 4460/TCP en plus. À défaut : serveurs internes (`VAEOM_NTP`, section 12) | Toujours |
| `*.archive.ubuntu.com`, `security.ubuntu.com` (80 et 443) ; `ports.ubuntu.com` sur ARM | Paquets et mises à jour du système | Toujours |
| `deb.nodesource.com` | Node.js 26 (paquet `nodejs`) | Installation, mises à jour système |
| `dl.cloudsmith.io` | Caddy (dépôt officiel) | Installation, mises à jour système |
| `ssh.github.com` (**SSH sur 443/TCP**) | Sources et mises à jour de Vaeom (clé de déploiement) | Installation, mises à jour |
| `github.com`, `raw.githubusercontent.com` | Téléchargement du script d'installation, ajout de la clé de déploiement (depuis le poste d'administration) | Installation |
| `registry.npmjs.org` | Dépendances npm, à chaque compilation | Installation, mises à jour |
| `acme-v02.api.letsencrypt.org` | Certificat public | Seulement avec un e-mail Let's Encrypt |

Un pare-feu qui inspecte le trafic 443 peut bloquer SSH vers `ssh.github.com:443` : l'autoriser explicitement.

## 3. Créer le jeton GitHub (téléchargement du script)

Tant que le dépôt est privé, il faut un jeton pour **télécharger `install.sh`, et rien d'autre**. Le script ne le demande pas, ne l'utilise pas et ne le conserve pas : l'accès aux sources passe ensuite par la clé de déploiement du serveur (section 5.2).

1. GitHub → photo de profil → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Remplir ainsi :
   - **Expiration** : 7 jours ;
   - **Repository access** : *Only select repositories* → `DRACORIX/task_manager` ;
   - **Permissions** → *Repository permissions* → **Contents : Read-only**, et rien d'autre.
3. Copier le jeton (il commence par `github_pat_`). Révoquez-le après l'installation.

## 4. Se connecter au serveur

```bash
ssh <utilisateur>@<ip-du-serveur>
tmux        # conseillé : si la connexion SSH tombe pendant l'installation, elle continue (reprendre avec « tmux attach »)
```
Si l'IP doit être fixe et ne l'est pas encore, configurez-la avant : elle figure dans l'adresse de l'application. Avec un nom (`vaeom.entreprise.fr`), créez d'abord l'**enregistrement DNS A** de ce nom vers l'IP du serveur.

## 5. Installer

### 5.1 La commande

```bash
# a. Seule, puis coller le jeton (rien ne s'affiche) et Entrée
read -rsp "Jeton GitHub : " GH_TOKEN; echo

# b. Puis ce bloc
URL=https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh
printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh
unset GH_TOKEN
sudo VAEOM_REF=developpement bash install.sh
```
- Lancez la ligne **a** seule : collée avec la suite, elle prendrait la ligne suivante pour le jeton.
- Le jeton ne passe que par un en-tête lu par curl sur son entrée : il n'apparaît ni dans l'historique ni dans `ps`. Il est effacé avant le lancement du script.
- Gardez `install.sh` : on le relance pour mettre à jour une version de test, changer d'adresse ou de certificat, ou désinstaller. Le script est entièrement lu avant d'être exécuté : un téléchargement interrompu n'exécute rien.
- `VAEOM_REF=developpement` : version de test, tant qu'aucun tag `v0.15.0` n'est publié. Ensuite : URL avec `production` au lieu de `developpement`, et `sudo bash install.sh` sans `VAEOM_REF` (dernier tag `vX.Y.Z`).

Questions posées (première installation seulement) :

| Question | Réponse |
|---|---|
| Nom de domaine ou adresse IP | Entrée pour garder l'IP proposée, ou `vaeom.entreprise.fr` |
| Certificat | `internal` (Entrée) pour une IP ou un nom interne ; `fichiers` pour un certificat fourni (section 6 bis) ; une adresse e-mail Let's Encrypt **seulement** pour un nom public joignable depuis Internet en 443/TCP |
| Autres adresses | Vide, ou par exemple `192.168.1.20 vaeom` (section 7) |
| Mise à jour automatique | `false` par défaut ; jamais proposée pour une version de test |
| Serveurs de temps internes | Seulement si l'heure n'est pas synchronisée : IP des contrôleurs de domaine, ou vide |

### 5.2 Pause : la clé de déploiement

À l'étape 6, le script (root) crée la clé SSH ed25519 du serveur dans `/etc/vaeom/deploy_key` (`root:vaeom-maj` 0640 : lisible par le service de mise à jour, modifiable par root seul) et affiche sa **clé publique** (`/etc/vaeom/deploy_key.pub`) :

```
Ajoutez cette clé publique dans GitHub : dépôt DRACORIX/task_manager > Settings > Deploy keys > Add deploy key
  Titre : vaeom-<nom-du-serveur>
  Clé   : ssh-ed25519 AAAA… vaeom-maj@<nom-du-serveur>
  NE PAS cocher « Allow write access » (lecture seule).
```
1. Sur un poste, ouvrir le dépôt dans GitHub → **Settings** → **Deploy keys** → **Add deploy key** (droits d'administration du dépôt requis).
2. Coller le titre et la clé ; **ne pas** cocher *Allow write access*.
3. Revenir au terminal et appuyer sur Entrée : le script teste l'accès (`git ls-remote`) et redemande tant qu'il échoue.

Une clé par serveur : un serveur compromis se révoque seul, sans toucher aux autres. Les clés d'hôte de GitHub sont **épinglées** dans le script et écrites dans `/etc/vaeom/github_known_hosts` (root 0644, pour `[ssh.github.com]:443`, contrôlé contre les empreintes publiées par GitHub) : aucune confiance au premier contact. Le script et l'updater utilisent la même commande SSH, qui ignore toute configuration `~/.ssh` :
```
ssh -F /dev/null -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no \
    -o UserKnownHostsFile=/etc/vaeom/github_known_hosts -i /etc/vaeom/deploy_key
```
Une installation antérieure dont la clé était dans `~vaeom-maj/.ssh` est reprise (la clé déjà enregistrée dans GitHub reste valable), puis ce dossier est supprimé.

### 5.3 Ce que fait le script

Chaque étape est affichée et numérotée :
1. **Vérifications et questions** : Ubuntu 24.04+, amd64/arm64, systemd, 2 Go libres ; refus si une installation Docker v0.14 est présente (annexe). Sur une installation existante, le service de mise à jour (`vaeom-maj`) est **arrêté dès maintenant**, avant toute opération git ou compilation, et relancé seulement à la fin : l'updater et le script ne travaillent jamais en même temps.
2. **Système** : `apt update` et `apt full-upgrade` (attente du verrou d'apt jusqu'à 10 min, configurations locales conservées, aucun service redémarré ; désactivable : `VAEOM_UPGRADE=false`) ; paquets `git`, `openssh-client`, `openssl`, `curl`, `ufw`, `polkitd`, `tar`, `util-linux` ; heure synchronisée (NTP, ou `VAEOM_NTP`).
3. **Pare-feu `ufw`** : le ou les ports SSH réellement utilisés (configuration de `sshd`, `ssh.socket`, session en cours) sont autorisés **avant** l'activation, puis 443/tcp. Rien d'autre. Les anciennes règles 80/tcp et 443/udp sont retirées. Sur un serveur qui n'est pas vierge : `VAEOM_FIREWALL=false`, et n'ouvrir que 443/tcp soi-même.
4. **Node.js 26** (dépôt NodeSource) et **Caddy** (dépôt officiel Cloudsmith), clés de signature dans `/etc/apt/keyrings`.
5. **Comptes système** `vaeom` (application) et `vaeom-maj` (mises à jour), sans shell, **sans groupe commun** (`vaeom-maj` n'est pas membre du groupe `vaeom` ; une ancienne installation où il l'était est corrigée) ; dossiers (section 9). Le lien `/opt/vaeom/current -> releases/courante` est posé une fois par root et ne change plus.
6. **Clé de déploiement** (section 5.2).
7. **Sources** : root récupère le dépôt dans **son propre miroir** (`/var/lib/vaeom-install/depot.git`, dépôt nu, root 0700), seule source de vérité du script : choix de la version (dernier tag `vX.Y.Z`, ou `VAEOM_REF`), fichiers d'installation (`deploy/` : unités, polkit, Caddyfile, commande `vaeom`) pris dans cette même version. Le tag doit correspondre à `package.json` ; une version avec suffixe (`X.Y.Z-rc…`) est refusée ; une version plus ancienne que celle installée est refusée (la base a pu être migrée). Les tags ne sont jamais forcés : un tag **déplacé** dans GitHub arrête le script ([MISE-A-JOUR.md](MISE-A-JOUR.md), « Tag déplacé »). Le dépôt de l'updater (`/opt/vaeom/repo`) est créé et mis à jour par `vaeom-maj` lui-même.
8. **Compilation sur le serveur**, sous le compte `vaeom-maj`, comme l'updater : l'archive du commit (`git archive`, depuis le miroir de root) lui est passée par un tube et extraite par `vaeom-maj` (root n'écrit rien dans ses dossiers), puis `npm ci --ignore-scripts`, `npm run build`, assemblage dans `/opt/vaeom/releases/<X.Y.Z>-<sha7>` en lecture seule (3 à 10 minutes ; une version déjà compilée est réutilisée). Les commandes lancées sous un autre compte le sont dans une nouvelle session sans terminal (`setsid`), avec un environnement vide.
9. **Configuration** : `/etc/vaeom/*.env`, jeton de l'updater (`openssl rand -hex 32`, créé une fois), certificat fourni éventuel, unités systemd, règle polkit, commande `/usr/local/bin/vaeom`, `/etc/caddy/Caddyfile` (celui du paquet est mis de côté une fois, et remis à la désinstallation).
10. **Démarrage et contrôle de santé** : bascule du lien `releases/courante` (par `vaeom-maj`), `reset-failed` puis démarrage de `vaeom.service`, attente de `/healthz` avec la bonne version (2 min). En cas d'échec sur une installation existante : même retour arrière que l'updater (arrêt, **demande de restauration** déposée pour l'application, bascule vers la version précédente, redémarrage ; l'application restaure elle-même la base si la version en échec l'avait migrée). Puis redémarrage de l'updater ; nettoyage : les 3 versions les plus récentes sont gardées, plus la courante et la précédente.
11. **HTTPS** : configuration Caddy validée, démarrage (ou rechargement sans coupure), test de `https://<adresse>/healthz`, alerte si quelque chose écoute sur 80/tcp ou 443/udp.

Puis affichage des **identifiants administrateur**, une seule fois (section 6), et invitation à redémarrer si le noyau a changé (`sudo reboot` : tout redémarre seul).

### 5.4 Sans questions (parc de serveurs)

```bash
sudo VAEOM_REF=developpement VAEOM_DOMAIN=192.168.1.20 VAEOM_TLS=internal bash install.sh --yes
```
Variables possibles : `VAEOM_DOMAIN`, `VAEOM_TLS` (`internal`, `fichiers` ou e-mail), `VAEOM_CERT`, `VAEOM_KEY`, `VAEOM_CA`, `VAEOM_ALIASES`, `VAEOM_NTP`, `AUTO_UPDATE` (`true`/`false`), `VAEOM_REF`, `VAEOM_REPO` (autre dépôt `propriétaire/dépôt`, mémorisé pour les relances), `VAEOM_UPGRADE`, `VAEOM_FIREWALL`. Sans terminal, la clé de déploiement doit déjà être ajoutée dans GitHub : sinon le script s'arrête en affichant la clé, et on relance après l'avoir ajoutée.

## 6. Premier accès

1. Ouvrez `https://<ip-ou-domaine>` depuis un poste.
2. Avec le certificat `internal`, le navigateur avertit : l'autorité est celle du serveur. Pour un test, acceptez l'avertissement. Pour un vrai déploiement, installez l'autorité sur les postes ([administration système, certificat `internal`](tutoriels/administration-systeme.md)), ou utilisez un certificat fourni (6 bis, 6 ter).
3. Connectez-vous avec les identifiants affichés en fin d'installation, puis suivez [Premier accès](tutoriels/premier-acces.md).

Affichage manqué (fonctionne une seule fois) :
```bash
sudo vaeom premier-acces
```
Déjà consommé : `sudo vaeom reset-admin` avec la clé de récupération.

## 6 bis. Certificat fourni (wildcard d'entreprise)

Un certificat acheté (par exemple `*.entreprise.fr`) évite tout avertissement dans les navigateurs, sans rien installer sur les postes.

**Prérequis**
- Un **nom** couvert par le certificat (par exemple `vaeom.entreprise.fr`), et non l'adresse IP.
- Un **enregistrement DNS A** de ce nom vers l'IP du serveur. Attention à un enregistrement « wildcard » DNS qui enverrait tous les noms ailleurs : il faut un enregistrement précis pour ce nom.
- Trois fichiers PEM : le certificat, la **clé privée non chiffrée** et la chaîne intermédiaire de l'autorité.

**À l'installation, ou sur une installation existante** (passage de `internal` à un certificat fourni) : relancer le script avec les fichiers.
```bash
sudo VAEOM_DOMAIN=vaeom.entreprise.fr VAEOM_TLS=fichiers \
  VAEOM_CERT=/chemin/certificat.crt VAEOM_KEY=/chemin/cle.key VAEOM_CA=/chemin/chaine.pem bash install.sh
```
Sinon, répondre `fichiers` à la question du certificat : le script demande les trois chemins.

Le script vérifie que la clé correspond au certificat, que le certificat couvre le nom (et signale les autres adresses non couvertes) et qu'il n'est pas expiré. Il copie ensuite certificat et chaîne dans `/etc/caddy/certs/fullchain.pem` et la clé dans `/etc/caddy/certs/key.pem` (dossier `root:caddy` 0750, fichiers `root:caddy` 0640). `/etc/vaeom/caddy.env` contient alors `VAEOM_TLS="/etc/caddy/certs/fullchain.pem /etc/caddy/certs/key.pem"`, et `PUBLIC_ORIGIN` de `/etc/vaeom/vaeom.env` suit le nouveau nom.

Vérification, sans attendre le DNS :
```bash
curl -sS --resolve vaeom.entreprise.fr:443:192.168.1.20 https://vaeom.entreprise.fr/healthz
```

**Renouvellement** (avant la date affichée à la fin de l'installation) : relancer le script avec `VAEOM_CERT`, `VAEOM_KEY` et `VAEOM_CA` des nouveaux fichiers. Ou à la main, sans coupure :
```bash
cat certificat.crt chaine.pem | sudo tee /etc/caddy/certs/fullchain.pem >/dev/null
sudo install -o root -g caddy -m 0640 cle.key /etc/caddy/certs/key.pem
sudo chown root:caddy /etc/caddy/certs/fullchain.pem && sudo chmod 0640 /etc/caddy/certs/fullchain.pem
sudo systemctl reload caddy
```

**Sécurité de la clé privée** : après l'installation, supprimez les copies de travail (dossier personnel, clé USB, partage), ou réduisez au moins leurs droits (`chmod -R go-rwx <dossier>`). Seule `/etc/caddy/certs/key.pem` est nécessaire.

## 6 ter. Certificat signé par l'autorité de l'AD (Windows)

Les postes du domaine font automatiquement confiance à l'autorité de l'AD (diffusée par GPO) : aucun avertissement, sans certificat acheté. Les appareils hors domaine, eux, avertiront.

1. **Demande générée sur le serveur.** La clé privée ne quitte jamais le serveur.
   ```bash
   sudo install -d -m 700 /root/certs-ad
   sudo openssl req -new -newkey rsa:3072 -nodes -sha256 \
     -keyout /root/certs-ad/key.pem -out /root/certs-ad/serveur.csr \
     -subj "/C=FR/O=Entreprise/CN=vaeom.entreprise.fr" \
     -addext "subjectAltName=DNS:vaeom.entreprise.fr,DNS:vaeom,IP:192.168.1.20" \
     -addext "keyUsage=critical,digitalSignature,keyEncipherment" -addext "extendedKeyUsage=serverAuth"
   sudo chmod 600 /root/certs-ad/key.pem
   sudo cat /root/certs-ad/serveur.csr      # à transmettre à l'autorité
   ```
2. **Signature par l'autorité de l'AD**, avec le modèle **Serveur Web**. Attention : le modèle proposé par défaut dans `/certsrv` est souvent « Utilisateur », qui produit un certificat inutilisable, au nom de la personne et sans usage serveur. À faire révoquer s'il a été émis par erreur. En ligne de commande, le modèle est imposé :
   ```
   certreq -submit -attrib "CertificateTemplate:WebServer" serveur.csr serveur.cer
   ```
   Vérifier sous Windows (double-clic, onglet **Détails**) :
   - **Objet** = le nom ;
   - **Autre nom de l'objet** = les noms et l'IP ;
   - **Utilisation avancée de la clé** = « Authentification du serveur ».
3. **Installation** : récupérer le certificat en Base 64, ou le `.p7b` qui contient aussi l'autorité, puis l'installer comme un certificat fourni (section 6 bis) avec `VAEOM_KEY=/root/certs-ad/key.pem`. Pour un `.p7b` :
   ```bash
   openssl pkcs7 -print_certs -in certnew.p7b | grep -v '^\(subject\|issuer\)=' | sed '/^$/d' > chaine.pem
   ```
   `chaine.pem` contient alors le certificat du serveur suivi de celui de l'autorité : le donner comme `VAEOM_CERT` (sans `VAEOM_CA`).
4. Une fois installé, supprimer `/root/certs-ad` (la clé est copiée dans `/etc/caddy/certs/key.pem`).

## 7. Autres adresses (IP, nom court)

L'application n'accepte qu'**une** origine : l'adresse officielle (`VAEOM_DOMAIN`). D'autres adresses peuvent répondre en HTTPS et **rediriger** vers elle, par exemple l'IP et le nom court : `VAEOM_ALIASES="192.168.1.20 vaeom"`. Possible avec un certificat `internal` ou fourni (pas avec Let's Encrypt). Avec un certificat fourni, il doit couvrir ces adresses (le certificat de l'AD de la section 6 ter le peut), sinon le navigateur avertit avant la redirection.

- À l'installation : question « Autres adresses », ou `VAEOM_ALIASES="…"`.
- Ensuite : relancer `sudo VAEOM_ALIASES="192.168.1.20 vaeom" bash install.sh`, ou modifier la ligne `VAEOM_ALIASES="…"` de `/etc/vaeom/caddy.env` puis `sudo systemctl reload caddy`.

Une connexion par IP sans nom reçoit le certificat de l'adresse officielle (`default_sni`).

## 8. Vérifier

```bash
sudo vaeom statut          # version, état des 3 services, santé de l'application et de l'updater
sudo vaeom journaux app    # journaux de l'application (maj : updater ; caddy : HTTPS ; -f pour suivre)
sudo ss -ltnup             # ports en écoute
sudo ufw status verbose    # SSH et 443/tcp seulement
```
`ss -ltnup` ne doit montrer, pour Vaeom, que `:22` (SSH), `:443` en TCP (Caddy) et `127.0.0.1:8080` / `127.0.0.1:8081` (node). Les écoutes locales du système (`127.0.0.53:53` de systemd-resolved, `127.0.0.1:323` de chrony) sont normales. Aucune ligne `:80`, aucune ligne UDP `:443`.

Depuis un poste : `https://<adresse>/healthz` répond `{"status":"ok"}`.

## 9. Arborescence sur le serveur

```
/opt/vaeom/                       root:root 0755 (personne d'autre ne peut y créer, renommer ni remplacer quoi que ce soit)
  current -> releases/courante    lien de root, posé une fois par install.sh, jamais modifié ensuite
  releases/                       vaeom-maj:vaeom 2750 (setgid : ce que vaeom-maj y crée appartient au groupe vaeom,
                                  lisible par l'application, par personne d'autre)
    <X.Y.Z>-<sha7>/               versions compilées, lecture seule (0555/0444) : server.mjs, healthcheck.mjs, updater.mjs,
                                  web/, VERSION, REVISION
    courante -> <X.Y.Z>-<sha7>    version en service : bascule atomique par vaeom-maj (lien temporaire puis renommage)
    restauration.json             présent seulement pendant un retour arrière : demande de restauration de la base (0640)
  repo/                           dépôt git de l'updater (vaeom-maj 0700), remote ssh://git@ssh.github.com:443/DRACORIX/task_manager.git
/var/lib/vaeom/                   DONNÉES (vaeom:vaeom 0750, aucun autre compte n'y écrit) : vaeom.db, avatars,
  backups/                        sauvegardes avant migration et last-migration.json (0700)
/var/lib/vaeom-maj/               updater (vaeom-maj 0700) : etat.json, build/, npm-cache/
/var/lib/vaeom-install/           root 0700 : depot.git (miroir nu de root, utilisé par install.sh seulement),
                                  Caddyfile.paquet (Caddyfile d'origine du paquet caddy)
/etc/vaeom/                       root:root 0755
  vaeom.env                       application (root:vaeom 0640), dont RESTORE_REQUEST_FILE=/opt/vaeom/releases/restauration.json
  maj.env                         updater (root:vaeom-maj 0640) : AUTO_UPDATE, CHECK_INTERVAL_HOURS, KEEP_RELEASES, DEPLOY_KEY…
  caddy.env                       Caddy (root:caddy 0640) : VAEOM_DOMAIN, VAEOM_ALIASES, VAEOM_TLS
  installation.env                choix d'installation relus par le script (root 0600) : VAEOM_REPO, VAEOM_REF
  updater-token                   jeton partagé (root 0600), transmis aux services par systemd LoadCredential
  deploy_key                      clé de déploiement ed25519, générée par root (root:vaeom-maj 0640)
  deploy_key.pub                  sa clé publique, à ajouter dans GitHub (0644)
  github_known_hosts              clés d'hôte de GitHub épinglées pour [ssh.github.com]:443 (root 0644)
/etc/caddy/Caddyfile              copie de deploy/Caddyfile
/etc/caddy/certs/                 certificat fourni : fullchain.pem, key.pem (root:caddy)
/etc/systemd/system/vaeom.service, vaeom-maj.service, caddy.service.d/vaeom.conf
/etc/polkit-1/rules.d/50-vaeom-maj.rules   vaeom-maj : start, stop, restart, reset-failed de vaeom.service ;
                                           restart de vaeom-maj.service ; rien d'autre
/usr/local/bin/vaeom              commande d'administration (vaeom aide)
```

Principe : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié (`/opt/vaeom/releases` et `/opt/vaeom/repo` : `vaeom-maj` ; `/var/lib/vaeom` : `vaeom`) ; le script y fait agir le compte propriétaire lui-même, et refuse tout lien symbolique à la place de ses propres chemins. `vaeom-maj` n'a aucun accès à `/var/lib/vaeom`.

À sauvegarder : `/var/lib/vaeom` et `/etc/vaeom` (voir [administration système](tutoriels/administration-systeme.md), section 5).

## 10. Mettre à jour

- **Version publiée** (tags `vX.Y.Z`) : l'updater s'en charge (page **Mises à jour** de l'application, ou automatique si `AUTO_UPDATE=true`). En console : `sudo vaeom maj-verifier`, `sudo vaeom maj-etat`. Fonctionnement : [MISE-A-JOUR.md](MISE-A-JOUR.md).
- **Version de test** (`VAEOM_REF=developpement`) : relancer `sudo bash install.sh` (la branche est mémorisée dans `/etc/vaeom/installation.env`). Le script récupère la branche, recompile et bascule ; configuration, jeton, clé et données sont conservés, la base est sauvegardée avant chaque migration.
- **Revenir aux versions publiées** après un test : `sudo VAEOM_REF=publiee bash install.sh`.
- Unités systemd, Caddyfile, règle polkit et commande `vaeom` ne changent qu'en **relançant `install.sh`** (ils sont pris dans la version installée). Les notes de version le signalent quand c'est nécessaire.

Retrouver `install.sh` sans jeton GitHub (via la clé de déploiement du serveur, sous le compte `vaeom-maj`, avec la même commande SSH que l'updater) :
```bash
SSH="ssh -F /dev/null -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o UserKnownHostsFile=/etc/vaeom/github_known_hosts -i /etc/vaeom/deploy_key"
sudo runuser -u vaeom-maj -- env GIT_SSH_COMMAND="$SSH" git -C /opt/vaeom/repo fetch --quiet --tags origin
sudo runuser -u vaeom-maj -- git -C /opt/vaeom/repo show origin/developpement:deploy/install.sh > install.sh
```
(pour une version publiée : `vX.Y.Z:deploy/install.sh` au lieu de `origin/developpement:…`). Relisez le fichier obtenu avant de le lancer en root.

## 11. Désinstaller

```bash
sudo bash install.sh --desinstaller                  # demande de taper DESINSTALLER
sudo VAEOM_PURGE=oui bash install.sh --desinstaller  # efface AUSSI les données, l'état de l'updater et les comptes
```
- Supprimés : services `vaeom` et `vaeom-maj`, `/opt/vaeom` (versions, dépôt), `/etc/vaeom` (configuration, jeton, **clé de déploiement**), `/var/lib/vaeom-install` (miroir de root), `/etc/caddy/certs`, règle polkit, `/usr/local/bin/vaeom`, complément systemd de Caddy, règle `ufw` 443/tcp. Le Caddyfile d'origine du paquet est remis en place (ou le nôtre simplement retiré). Caddy est arrêté et désactivé ; les paquets `nodejs` et `caddy` restent (`sudo apt purge caddy nodejs` si besoin).
- Conservés sans `VAEOM_PURGE=oui` : `/var/lib/vaeom` (données) et `/var/lib/vaeom-maj` (état de l'updater, cache npm).
- Ensuite : supprimer la clé « vaeom-<serveur> » dans GitHub (**Settings → Deploy keys**) et révoquer le jeton GitHub s'il ne l'est pas.

## 12. Dépannage

Journaux : `sudo vaeom journaux app` (application), `sudo vaeom journaux maj` (mises à jour), `sudo vaeom journaux caddy` (HTTPS) ; options possibles, et seulement celles-ci : `-f` (suivre en direct), `-n N` (nombre de lignes, 200 par défaut), `--since QUAND` (ex. `--since "2026-11-24 08:00"`, `--since -1h`, `--since today`).

| Symptôme | Cause probable | Action |
|---|---|---|
| `curl: (22) … 404` au téléchargement | Jeton absent, expiré ou sans *Contents : Read-only* | Recréer le jeton (section 3), relancer la ligne **a** seule |
| Le script affiche la clé publique et redemande | Clé de déploiement absente du dépôt, ou ajoutée sur un autre dépôt | Ajouter la clé (section 5.2), puis Entrée. La « Réponse de GitHub » affichée précise la cause (`Permission denied (publickey)` = clé non ajoutée) |
| Accès au dépôt : délai dépassé, `Connection timed out`, `kex_exchange_identification` | SSH vers `ssh.github.com:443` bloqué ou inspecté par le pare-feu | Autoriser `ssh.github.com` en 443/TCP **sans inspection TLS** |
| `clé d'hôte GitHub altérée` ou `Host key verification failed` | Clés d'hôte de GitHub changées, ou interception | Vérifier les empreintes publiées par GitHub ; utiliser un `install.sh` à jour |
| `aucune version publiée (tag vX.Y.Z)` | Pas encore de tag | Version de test : `VAEOM_REF=developpement` |
| `Un tag déjà récupéré a été DÉPLACÉ`, `would clobber existing tag` | Un tag publié a été recréé sur un autre commit dans GitHub | Ne jamais déplacer un tag : publier une nouvelle version. Si c'est voulu et vérifié : [MISE-A-JOUR.md](MISE-A-JOUR.md), « Tag déplacé » |
| `version « X.Y.Z-… » (package.json) refusée` | Version avec suffixe (pré-version) | Seules les versions `X.Y.Z` s'installent |
| `… est un lien symbolique : refusé (à examiner)` | Un lien a pris la place d'un fichier ou dossier de root (`/opt/vaeom`, `/etc/vaeom`, `/var/lib/vaeom-install`) | Ne pas forcer : examiner le serveur (compromission possible), supprimer le lien, relancer |
| `installation Docker (v0.14) détectée` | `/opt/vaeom/docker-compose.yml` présent | Migration : annexe |
| `espace disque insuffisant` | Moins de 2 Go libres sur `/var/lib` | Libérer de la place, agrandir le disque |
| Compilation arrêtée, `Killed`, ou `npm run build` en échec sans message | Mémoire insuffisante | Passer à 4 Go, vérifier `swapon --show` (fichier d'échange de 2 Go attendu) |
| `npm ci` : `ETIMEDOUT`, `ECONNRESET`, `EAI_AGAIN` | `registry.npmjs.org` injoignable, DNS | Ouvrir le flux (section 2), relancer : la compilation reprend de zéro, sans rien casser |
| `l'application ne démarre pas` | Voir le journal | `sudo vaeom journaux app` |
| L'application s'arrête avec le code 3 | Base plus récente que l'application (par exemple restauration après retour arrière non effectuée : voir le journal « restauration de la base non effectuée ») | Installer la bonne version, ou restaurer la sauvegarde correspondante ([administration système](tutoriels/administration-systeme.md), section 5.3) |
| HTTPS ne répond pas | Caddy, certificat, DNS | `sudo vaeom journaux caddy` ; `systemctl status caddy` |
| Le nom ne mène pas au serveur | Pas d'**enregistrement DNS A** pour ce nom précis (un wildcard DNS l'envoie ailleurs) | Créer l'enregistrement A ; tester avec `curl --resolve` (section 6 bis) ; `resolvectl query vaeom.entreprise.fr` |
| « Origine refusée » à la connexion | Adresse saisie différente de l'adresse officielle | Utiliser exactement l'adresse affichée en fin d'installation ; ajouter les autres en alias (section 7) ; pour la changer : `sudo VAEOM_DOMAIN=… bash install.sh` |
| Page inaccessible depuis un poste | Pare-feu (serveur ou réseau) | Ouvrir 443/TCP (section 2) ; `sudo ufw status` |
| Let's Encrypt échoue | E-mail donné pour un nom interne, ou 443/TCP fermé depuis Internet (défi TLS-ALPN, pas de port 80) | Passer en certificat interne : `sudo VAEOM_TLS=internal bash install.sh` |
| `timedatectl` : « NTPSynchronized=no » ; `chronyc sources` : « Reach 0 » | 123/UDP ou 4460/TCP (NTS) bloqués | Ouvrir ces flux, ou relancer avec `VAEOM_NTP="<ip-dc1> <ip-dc2>"` (le script écrit `/etc/chrony/sources.d/vaeom-interne.sources` et désactive les sources NTS d'Ubuntu, qui bloqueraient les sources internes). Vérifier : `chronyc sources` (une ligne « ^* ») |
| La page *Mises à jour* indique une erreur | Updater arrêté, accès au dépôt | `sudo vaeom statut`, `sudo vaeom journaux maj`, `sudo vaeom maj-etat` |

Pour aller plus loin (sauvegardes, mots de passe perdus, journal d'audit) : [Guide d'administration système](tutoriels/administration-systeme.md).

---

## Annexe : passer d'une installation Docker (v0.14) à l'installation native

Les données de la v0.14 sont dans le volume Docker `vaeom_vaeom-data`, la configuration dans `/opt/vaeom/.env`. Le script natif refuse de s'installer tant que `/opt/vaeom/docker-compose.yml` existe.

1. **Sauvegarder** :
   ```bash
   cd /opt/vaeom
   sudo docker compose stop app
   sudo docker run --rm -v vaeom_vaeom-data:/data:ro -v /var/backups:/out alpine tar czf /out/vaeom-docker.tar.gz -C /data .
   sudo cp .env /var/backups/vaeom-docker.env
   ```
2. **Retirer l'installation Docker**, puis Docker lui-même (ses réseaux 172.x disparaissent) :
   ```bash
   sudo docker compose down          # le volume reste, la sauvegarde ci-dessus aussi
   cd / && sudo mv /opt/vaeom /root/vaeom-docker-ancien
   sudo apt purge -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   sudo rm -rf /var/lib/docker /var/lib/containerd   # seulement après avoir vérifié la sauvegarde
   ```
3. **Installer** la version native (section 5), avec la même adresse et le même certificat (`VAEOM_TLS=fichiers` et les fichiers de l'ancien `/opt/vaeom/certs` le cas échéant).
4. **Restaurer les données** (les identifiants de l'ancienne installation reviennent ; ceux affichés par l'installation native ne servent plus) :
   ```bash
   cd /
   sudo systemctl stop vaeom-maj vaeom
   sudo chmod 0644 /var/backups/vaeom-docker.tar.gz      # lisible par le compte vaeom (le temps de la restauration)
   sudo runuser -u vaeom -- find /var/lib/vaeom -mindepth 1 -delete
   sudo runuser -u vaeom -- tar xzf /var/backups/vaeom-docker.tar.gz --no-same-owner --no-same-permissions -C /var/lib/vaeom
   sudo runuser -u vaeom -- sh -c 'chmod -R g-w,o-rwx /var/lib/vaeom && mkdir -p /var/lib/vaeom/backups && chmod 0700 /var/lib/vaeom/backups'
   sudo chmod 0600 /var/backups/vaeom-docker.tar.gz
   sudo systemctl start vaeom vaeom-maj
   sudo vaeom statut
   ```
   Les fichiers sont écrits par le compte `vaeom` lui-même (jamais par root dans ses dossiers). Les migrations de base s'appliquent au démarrage (sauvegarde automatique avant).
