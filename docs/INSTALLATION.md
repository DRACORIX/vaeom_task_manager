# Installation sur un serveur Ubuntu vierge

Ce guide va d'une Ubuntu Server fraîchement installée jusqu'à l'application ouverte dans un navigateur. L'installation tient en **une commande** : le script installe Docker si besoin, prépare les secrets, démarre l'application en HTTPS et affiche les identifiants administrateur.

Il existe deux modes :

| Mode | Usage | Source |
|---|---|---|
| **Sources** | Tester une branche, par exemple `developpement`, avant la publication | Le code est compilé **sur le serveur** depuis le dépôt GitHub |
| **Publié** | Production | Images signées téléchargées depuis `ghcr.io`, mises à jour automatiques |

> Tant qu'aucune version n'est publiée sur `ghcr.io`, seul le mode **Sources** fonctionne.
>
> Le mode **Sources** est réservé aux tests : les images de base sont prises par étiquette et rien n'est signé. En production, utilisez le mode **Publié**, avec des images signées et vérifiées à chaque mise à jour. Le mode est fixé à la première installation : pour en changer, désinstallez (section 9) puis réinstallez.

---

## 1. Prérequis

| Élément | Minimum | Conseillé |
|---|---|---|
| Système | Ubuntu Server 22.04, 24.04 ou 26.04 (amd64 ou arm64) | 24.04 LTS ou 26.04 LTS |
| Processeur | 1 vCPU | 2 vCPU (compilation plus rapide) |
| Mémoire | 1 Go (mode publié), 2 Go (mode sources) | 4 Go |
| Disque | 10 Go | 20 Go |
| Réseau | Adresse IP fixe, ou nom DNS qui pointe vers le serveur | |
| Accès | Un compte avec `sudo`, en SSH | |

En mode sources, si la mémoire plus l'échange font moins de 3 Go, le script ajoute un fichier d'échange de 2 Go (`/swapfile`, permanent) pour la compilation.

## 2. Flux réseau à ouvrir

Le script affiche aussi ce tableau au démarrage.

### Entrants (postes des utilisateurs vers le serveur)

| Port | Protocole | Rôle | Obligatoire |
|---|---|---|---|
| 443 | TCP | HTTPS : l'application | Oui |
| 80 | TCP | Redirection vers HTTPS ; validation Let's Encrypt si certificat public | Oui |
| 443 | UDP | HTTP/3 (plus rapide) | Non |
| 22 | TCP | SSH, administration. À restreindre aux postes d'administration | Pour l'admin |

### Sortants (serveur vers Internet)

En 443/TCP, sauf mention contraire (dépôts Ubuntu : 80 et 443).

| Destination | Rôle | Quand |
|---|---|---|
| DNS (53 UDP/TCP) | Résolution des noms | Toujours |
| `*.ntp.ubuntu.com`, `ntp-bootstrap.ubuntu.com` : 123/UDP **et 4460/TCP** (NTS) | Heure exacte, indispensable aux certificats. Ubuntu 25.10 et suivantes utilisent chrony avec NTS (heure authentifiée), qui a besoin du port 4460/TCP en plus. À défaut : serveur NTP interne (section 10) | Toujours |
| `download.docker.com`, `*.archive.ubuntu.com`, `security.ubuntu.com` (80/443) ; `ports.ubuntu.com` sur ARM | Installation de Docker et des mises à jour système | Installation |
| `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`, `*.r2.cloudflarestorage.com` | Image Caddy (HTTPS) ; images de base en mode sources | Installation, mises à jour |
| `github.com`, `api.github.com`, `codeload.github.com`, `raw.githubusercontent.com` | Script d'installation et sources | Installation |
| `ghcr.io`, `pkg-containers.githubusercontent.com` | Images Vaeom | Mode publié |
| `tuf-repo-cdn.sigstore.dev`, `rekor.sigstore.dev` | Vérification de la signature des mises à jour | Mode publié |
| `acme-v02.api.letsencrypt.org` | Certificat public | Avec un e-mail Let's Encrypt |
| `gcr.io`, `storage.googleapis.com`, `dl-cdn.alpinelinux.org`, `registry.npmjs.org`, `proxy.golang.org`, `sum.golang.org` | Compilation sur le serveur | Mode sources |

Les conteneurs communiquent sur un réseau Docker interne : aucun port n'est à ouvrir entre eux. L'API (8080) et le service de mise à jour (8081) ne sont **pas** exposés hors du serveur.

## 3. Créer le jeton GitHub (dépôt privé)

Tant que le dépôt est privé, le serveur a besoin d'un jeton en **lecture seule**.

1. GitHub → photo de profil → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Remplir ainsi :
   - **Expiration** : 7 jours, le temps du test ;
   - **Repository access** : *Only select repositories* → `DRACORIX/task_manager` ;
   - **Permissions** → *Repository permissions* → **Contents : Read-only**, et rien d'autre.
3. Copier le jeton. Il commence par `github_pat_`.

En mode sources, le jeton n'est **pas** conservé sur le serveur : il ne sert qu'au téléchargement. Révoquez-le après le test.

## 4. Se connecter au serveur

```bash
ssh <utilisateur>@<ip-du-serveur>
tmux        # conseillé : si la connexion SSH tombe pendant l'installation, elle continue (reprendre avec « tmux attach »)
```
Rien d'autre à préparer : le script s'occupe du système, du pare-feu et de Docker. Si l'IP doit être fixe et ne l'est pas encore, configurez-la avant : elle figure dans l'adresse de l'application.

## 5. Installer : une commande

### Mode sources (test de la branche `developpement`)

```bash
# a. Seule, puis coller le jeton (rien ne s'affiche) et Entrée
read -rsp "Jeton GitHub : " GH_TOKEN; echo

# b. Puis ce bloc
export GH_TOKEN
URL=https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh
printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh
sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement bash install.sh
unset GH_TOKEN; rm -f install.sh
```
- Sans la ligne **a**, le script demande lui-même le jeton (sans l'afficher) ; il faut tout de même un jeton pour télécharger le script tant que le dépôt est privé.
- Lancez la ligne **a** seule : collée avec la suite, elle prendrait la ligne suivante pour le jeton.
- `read -rsp` demande le jeton sans l'afficher ni l'écrire dans l'historique. Il passe ensuite par l'environnement (`--preserve-env`) et par un en-tête que curl lit sur son entrée : il n'apparaît jamais dans la liste des processus (`ps`). Le script est entièrement lu avant d'être exécuté : un téléchargement interrompu n'exécute rien.
- Le script pose deux questions :

| Question | Réponse |
|---|---|
| Nom de domaine ou adresse IP du serveur | Entrée pour garder l'IP proposée, ou `vaeom.entreprise.fr` |
| Certificat | `fichiers` pour un certificat fourni (ex. wildcard d'entreprise, section 6 bis) ; `internal` (Entrée) pour une adresse IP ou un nom interne ; une adresse e-mail Let's Encrypt **seulement** pour un nom de domaine public joignable depuis Internet (le script refuse un e-mail avec une IP) |

Il effectue ensuite, en affichant chaque étape :
1. **Système** : `apt update` et `apt full-upgrade` (attend jusqu'à 10 min qu'une mise à jour automatique libère apt ; configurations locales conservées ; aucun service redémarré ; désactivable : `VAEOM_UPGRADE=false`), installation de `curl`, `ca-certificates` et `ufw`, activation de la synchronisation de l'heure.
2. **Pare-feu** : autorise le ou les ports SSH réellement utilisés (configuration de `sshd`, socket systemd, session en cours) **avant** d'activer `ufw`, puis 80/tcp, 443/tcp et 443/udp. `ufw` refuse ensuite toute autre entrée : sur un serveur **qui n'est pas vierge** (autres services), lancer avec `VAEOM_FIREWALL=false` et ouvrir les ports soi-même.
3. **Docker** : Docker Engine et compose depuis le dépôt officiel, s'ils sont absents.
4. **Application** : `/opt/vaeom` (droits 700) et `.env` (droits 600) avec des secrets aléatoires ; téléchargement de la branche et compilation des deux images (5 à 15 minutes la première fois) ; démarrage de `vaeom-app`, `vaeom-updater` et `vaeom-caddy` (HTTPS) ; attente que l'application soit saine.
5. **Affichage des identifiants administrateur**, une seule fois : notez-les dans un gestionnaire de mots de passe (pas dans un chat ni un ticket), et changez le mot de passe à la première connexion.
6. Si une mise à jour du noyau le demande : invitation à redémarrer (`sudo reboot`) ; l'application redémarre toute seule.

### Mode publié (production, après publication d'une version)

```bash
curl -fsSL https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy/install.sh | sudo bash
```
Tant que le dépôt est privé, utilisez la même forme que le mode sources, avec un jeton classique qui a `repo` en lecture et `read:packages`, sans `VAEOM_REF`.

### Sans questions (parc de serveurs)

```bash
... | sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement VAEOM_DOMAIN=192.168.1.20 VAEOM_TLS=internal bash -s -- --yes
```

## 6. Premier accès

1. Ouvrez `https://<ip-ou-domaine>` depuis un poste.
2. Avec le certificat `internal`, le navigateur avertit. C'est normal : l'autorité de certification est celle du serveur. Pour un test, acceptez l'avertissement. Pour un vrai déploiement, installez l'autorité sur les postes (voir [administration système, certificat `internal`](tutoriels/administration-systeme.md)).
3. Connectez-vous avec les identifiants affichés, puis suivez [Premier accès](tutoriels/premier-acces.md).

Identifiants perdus avant la première connexion :
```bash
cd /opt/vaeom && sudo docker compose exec app /nodejs/bin/node /app/server.mjs reset-admin
```

## 6 bis. Certificat fourni (wildcard d'entreprise)

Un certificat acheté (par exemple `*.entreprise.fr` chez Gandi) évite tout avertissement dans les navigateurs, sans rien installer sur les postes.

**Prérequis**
- Un **nom** couvert par le certificat (par exemple `vaeom.entreprise.fr`), et non l'adresse IP.
- Un **enregistrement DNS interne** de ce nom vers l'IP du serveur. Attention à un éventuel enregistrement « wildcard » DNS qui enverrait tous les noms ailleurs : il faut un enregistrement précis pour ce nom.
- Trois fichiers PEM : le certificat, la **clé privée non chiffrée** et la chaîne intermédiaire de l'autorité (par exemple `GandiCert.pem`).

**À l'installation**, sans questions :
```bash
sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement VAEOM_DOMAIN=vaeom.entreprise.fr VAEOM_TLS=fichiers \
  VAEOM_CERT=/chemin/certificat.crt VAEOM_KEY=/chemin/cle.key VAEOM_CA=/chemin/chaine.pem bash install.sh
```
Sinon, répondre `fichiers` à la question du certificat : le script demande les trois chemins.

Le script vérifie que la clé correspond au certificat, que le certificat couvre le nom et qu'il n'est pas expiré. Il copie ensuite les fichiers dans `/opt/vaeom/certs` (`fullchain.pem`, `key.pem`, droits 600, root). `.env` contient alors `VAEOM_TLS="/certs/fullchain.pem /certs/key.pem"`.

**Sur une installation existante** (passage de `internal` à un certificat fourni) :
```bash
cd /opt/vaeom
sudo cp -p .env .env.sauvegarde
sudo install -d -m 700 certs
cat certificat.crt chaine.pem | sudo tee certs/fullchain.pem >/dev/null
sudo install -m 600 cle.key certs/key.pem
sudo chmod 600 certs/fullchain.pem
sudo sed -i 's|^VAEOM_DOMAIN=.*|VAEOM_DOMAIN=vaeom.entreprise.fr|' .env
sudo sed -i 's|^VAEOM_TLS=.*|VAEOM_TLS="/certs/fullchain.pem /certs/key.pem"|' .env
sudo docker compose up -d
```
Vérification, sans attendre le DNS :
```bash
curl -sS --resolve vaeom.entreprise.fr:443:<ip> https://vaeom.entreprise.fr/healthz
```

**Renouvellement** (avant la date affichée à la fin de l'installation) : relancer l'installation avec `VAEOM_CERT`, `VAEOM_KEY` et `VAEOM_CA` qui pointent vers les nouveaux fichiers. On peut aussi remplacer `certs/fullchain.pem` et `certs/key.pem`, puis lancer `sudo docker compose restart caddy`.

**Sécurité de la clé privée** : après l'installation, supprimez les copies de travail (dossier personnel, clé USB, partage), ou réduisez au moins leurs droits (`chmod -R go-rwx <dossier>`). Seule `/opt/vaeom/certs/key.pem` (600, root) est nécessaire.

## 6 ter. Certificat signé par l'autorité de l'AD (Windows)

Les postes du domaine font automatiquement confiance à l'autorité de l'AD (diffusée par GPO) : aucun avertissement, sans certificat acheté. Les appareils hors domaine, eux, avertiront.

1. **Demande générée sur le serveur.** La clé privée ne quitte jamais le serveur.
   ```bash
   sudo install -d -m 700 /opt/vaeom/certs-ad
   sudo openssl req -new -newkey rsa:3072 -nodes -sha256 \
     -keyout /opt/vaeom/certs-ad/key.pem -out /opt/vaeom/certs-ad/serveur.csr \
     -subj "/C=FR/O=Entreprise/CN=vaeom.entreprise.fr" \
     -addext "subjectAltName=DNS:vaeom.entreprise.fr,DNS:vaeom,IP:192.168.1.20" \
     -addext "keyUsage=critical,digitalSignature,keyEncipherment" -addext "extendedKeyUsage=serverAuth"
   sudo chmod 600 /opt/vaeom/certs-ad/key.pem
   ```
2. **Signature par l'autorité de l'AD**, avec le modèle **Serveur Web**. Attention : le modèle proposé par défaut dans `/certsrv` est souvent « Utilisateur », qui produit un certificat inutilisable, au nom de la personne et sans usage serveur. À faire révoquer s'il a été émis par erreur. En ligne de commande, le modèle est imposé :
   ```
   certreq -submit -attrib "CertificateTemplate:WebServer" serveur.csr serveur.cer
   ```
   Vérifier sous Windows (double-clic, onglet **Détails**) :
   - **Objet** = le nom ;
   - **Autre nom de l'objet** = les noms et l'IP ;
   - **Utilisation avancée de la clé** = « Authentification du serveur ».
3. **Installation** : récupérer le certificat en Base 64, ou le `.p7b` qui contient aussi l'autorité, puis l'installer comme un certificat fourni (section 6 bis) avec `/opt/vaeom/certs-ad/key.pem` comme clé. Pour un `.p7b` :
   ```bash
   openssl pkcs7 -print_certs -in certnew.p7b | grep -v '^\(subject\|issuer\)=' | sed '/^$/d' > chaine.pem
   ```
   `chaine.pem` contient alors le certificat du serveur suivi de celui de l'autorité. Il s'utilise directement comme `certs/fullchain.pem`.

**Autres adresses (IP, nom court)** : le certificat de l'AD peut couvrir l'IP et le nom court. Avec `VAEOM_ALIASES="192.168.1.20 vaeom"` dans `.env`, puis `sudo docker compose up -d`, ces adresses répondent en HTTPS et **redirigent** vers l'adresse officielle. L'application n'accepte qu'une seule origine. Le script pose la question à l'installation, en certificat interne ou fourni.

## 7. Vérifier

```bash
cd /opt/vaeom
sudo docker compose ps                    # 3 conteneurs, vaeom-app « healthy »
sudo docker compose logs --tail 50 app    # journaux de l'application
curl -sk https://localhost/healthz        # {"status":"ok"}
```

## 8. Mettre à jour la version de test

Relancez **la même commande** qu'à l'installation (section 5). Le script retélécharge la branche et recompile. `.env` et les données sont conservés, et la base est sauvegardée avant chaque migration.

En mode sources, la page *Mises à jour* de l'administration affiche « Vérification impossible » : c'est normal, car la version compilée sur place n'est pas suivie sur `ghcr.io`.

## 9. Désinstaller (fin de test)

```bash
cd /opt/vaeom && sudo docker compose down -v   # -v supprime aussi les DONNÉES
sudo rm -rf /opt/vaeom
```
Pensez ensuite à révoquer le jeton GitHub.

## 10. Dépannage

| Symptôme | Cause probable | Action |
|---|---|---|
| `branche introuvable ou dépôt privé sans jeton valide` | Jeton expiré ou sans *Contents : Read-only* sur le dépôt | Recréer le jeton (section 3) |
| `curl: (22) ... 404` dès la commande | Jeton absent ou mauvais dans `Authorization` | Retaper le jeton |
| Compilation arrêtée, `Killed` | Mémoire insuffisante | Passer à 4 Go, ou vérifier `swapon --show` |
| `l'application ne démarre pas` | Voir le journal | `cd /opt/vaeom && sudo docker compose logs app` |
| Page inaccessible depuis un poste | Pare-feu (serveur ou réseau) | Ouvrir 443/tcp et 80/tcp (section 2), `sudo ufw status` |
| « Origine refusée » à la connexion | Adresse saisie différente de celle de l'installation | Utiliser exactement l'adresse indiquée à la fin du script ; pour la changer, modifier `VAEOM_DOMAIN` dans `/opt/vaeom/.env` puis `sudo docker compose up -d` |
| `timedatectl` : « NTPSynchronized=no » ; `chronyc sources` : « Reach 0 » | 123/UDP ou 4460/TCP (NTS) bloqués vers Internet | Ouvrir ces flux, ou utiliser le serveur NTP interne (contrôleur de domaine) : `echo "server <ip-ntp-interne> iburst" \| sudo tee /etc/chrony/sources.d/interne.sources && sudo chronyc reload sources`, puis `chronyc sources` (une ligne « ^* »). Si les sources internes restent en « ^- » : les sources Ubuntu (NTS, prioritaires) injoignables les bloquent ; les désactiver : `sudo mv /etc/chrony/sources.d/ubuntu-ntp-pools.sources{,.desactive} && sudo chronyc reload sources` |
| Let's Encrypt échoue, page HTTPS inaccessible | E-mail Let's Encrypt donné pour une IP ou un nom interne, ou port 80 fermé depuis Internet | Passer en certificat interne : `cd /opt/vaeom && sudo sed -i 's/^VAEOM_TLS=.*/VAEOM_TLS=internal/' .env && sudo docker compose up -d` |

Pour aller plus loin (sauvegardes, mots de passe perdus, journal d'audit) : [Guide d'administration système](tutoriels/administration-systeme.md).

---

## Annexe : les étapes 1 à 3 du script, à la main

Pour comprendre ou vérifier ce que fait le script, ou préparer le serveur soi-même (le script détecte alors ce qui est déjà fait).

Mettez le système à jour et vérifiez l'heure :
```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y curl ca-certificates
timedatectl            # « System clock synchronized: yes » attendu
```
Si `/var/run/reboot-required` existe (nouveau noyau), redémarrez avec `sudo reboot`, puis reconnectez-vous.

Pare-feu de la machine (conseillé). Ouvrez **d'abord** SSH, pour ne pas vous couper l'accès :
```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
sudo ufw status verbose   # vérifier : 22, 80, 443 « ALLOW »
```
Pour limiter SSH à un réseau d'administration : `sudo ufw delete allow OpenSSH && sudo ufw allow from 192.168.1.0/24 to any port 22 proto tcp` (adapter le réseau).

À noter : Docker publie ses ports en passant **avant** les règles `ufw`. Le filtrage des ports 80 et 443 se fait donc surtout au pare-feu réseau, en amont du serveur.

Docker (facultatif : le script l'installe lui-même s'il est absent ; à faire à la main pour vérifier chaque étape) :
```bash
# Dépôt officiel Docker (clé de signature + source apt)
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
# Lignes courtes : une longue ligne coupée au copier-coller casse la commande
CODENAME=$(. /etc/os-release && echo "$VERSION_CODENAME")
curl -fsI https://download.docker.com/linux/ubuntu/dists/$CODENAME/Release >/dev/null || CODENAME=noble
ARCH=$(dpkg --print-architecture)
REPO=https://download.docker.com/linux/ubuntu
echo "deb [arch=$ARCH signed-by=/etc/apt/keyrings/docker.asc] $REPO $CODENAME stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
# Docker Engine, Compose et Buildx
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
# Vérifications
sudo docker version
sudo docker compose version
sudo docker run --rm hello-world
```
`hello-world` doit afficher « Hello from Docker! ». Si Docker ne publie pas encore pour la version d'Ubuntu, la 2e ligne bascule sur le dépôt de la 24.04 (`noble`). Ubuntu 26.04 (`resolute`) est publiée par Docker (vérifié le 2026-11-23).
