# Installation sur un serveur Ubuntu vierge

Ce guide va d'une Ubuntu Server fraîchement installée jusqu'à l'application ouverte dans un navigateur. Depuis la v0.15.0, l'installation est **native, sans Docker** : Node.js et Caddy installés par paquets, deux services systemd, un seul port exposé (443/TCP). L'installation tient en **une commande**, relançable à volonté.

| Élément | Rôle | Écoute |
|---|---|---|
| `caddy.service` (paquet officiel) | HTTPS, certificat, redirection des autres adresses | **443/TCP** (seul port ouvert aux utilisateurs) |
| `vaeom.service` (compte `vaeom`) | L'application | `127.0.0.1:8080` |
| `vaeom-maj.service` (compte `vaeom-maj`) | Les mises à jour (git, vérification de la signature, bascule, retour arrière) ; joint par l'application sur son socket local `/run/vaeom-maj/updater.sock` | `127.0.0.1:8081` (anciennes configurations) et socket Unix |
| `vaeom-dependances.service`, `vaeom-compilation.service` (compte `vaeom-compil`) | Compilation isolée d'une version, lancée par l'updater ou `install.sh` : téléchargement des dépendances (`npm ci --ignore-scripts`, Internet seulement), puis `npm run build` **sans réseau** | aucune |

Aucun sous-réseau interne n'est créé (plus de pont Docker en 172.x) : tout ce qui est interne écoute sur la boucle locale `127.0.0.1`. Ni port 80, ni HTTP/3 (443/UDP).

Le serveur suit les **tags `vX.Y.Z`** du dépôt **public** `DRACORIX/vaeom_task_manager` (miroir des versions publiées, alimenté par la CI seule), en **HTTPS anonyme** vers `github.com` : ni jeton, ni clé sur le serveur ([ADR-007](adr/007-miroir-public-https.md)). Il compile chaque version lui-même. Par défaut, le script installe le **dernier tag publié** ; `VAEOM_REF=vX.Y.Z` une version précise.

---

## 1. Prérequis

| Élément | Minimum | Conseillé |
|---|---|---|
| Système | Ubuntu Server **24.04 LTS ou 26.04 LTS** seulement (amd64 ou arm64), machine virtuelle ou physique (systemd ; pas un conteneur). Les versions intermédiaires (25.10…) sont refusées : plus de correctifs de sécurité après 9 mois | 26.04 LTS |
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
| `github.com` (**HTTPS, 443/TCP**) | Sources et mises à jour de Vaeom : lecture seule, sans identifiant | Installation, mises à jour |
| `raw.githubusercontent.com` | Téléchargement du script d'installation | Installation |
| `registry.npmjs.org` | Dépendances npm, à chaque compilation | Installation, mises à jour |
| `acme-v02.api.letsencrypt.org` | Certificat public | Seulement avec un e-mail Let's Encrypt |

Une inspection TLS de `github.com` fait échouer git (`SSL certificate problem`) : exclure `github.com` de l'inspection. Aucun flux SSH sortant n'est nécessaire.

## 3. Accès au dépôt : rien à préparer

Le dépôt `DRACORIX/vaeom_task_manager` est public : **aucun jeton** pour télécharger `install.sh`, **aucune clé de déploiement** à ajouter dans GitHub. Seul prérequis : `github.com` et `raw.githubusercontent.com` joignables en HTTPS (section 2). Les serveurs ne font que lire ; seule la CI écrit sur ce dépôt ([DEPOT-GITHUB.md](DEPOT-GITHUB.md)).

## 4. Se connecter au serveur

```bash
ssh <utilisateur>@<ip-du-serveur>
tmux        # conseillé : si la connexion SSH tombe pendant l'installation, elle continue (reprendre avec « tmux attach »)
```
Collez les commandes **une ligne à la fois** : certains terminaux coupent les lignes longues ou insèrent des espaces insécables (erreurs du type `inconsistent indentation` dans un fichier YAML, commande incomplète).

Si l'IP doit être fixe et ne l'est pas encore, configurez-la avant : elle figure dans l'adresse de l'application. Avec un nom (`vaeom.entreprise.fr`), créez d'abord l'**enregistrement DNS A** de ce nom vers l'IP du serveur.

## 5. Installer

### 5.1 La commande

```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
sudo bash install.sh
```
- **Vérifiez la signature du script avant de le lancer** (depuis la v0.21.0) : `install.sh.sig` et la procédure sont dans [MISE-A-JOUR.md](MISE-A-JOUR.md), « Côté administrateur : vérifier install.sh ». L'empreinte de la clé de publication se compare à une valeur reçue **hors GitHub**. Le script, lui, n'installe qu'un tag signé par une clé autorisée.
- Gardez `install.sh` : on le relance pour changer d'adresse ou de certificat, ou désinstaller. Le script est entièrement lu avant d'être exécuté : un téléchargement interrompu n'exécute rien.
- Le script installe la **dernière version publiée** (tag `vX.Y.Z`). Version précise : `sudo VAEOM_REF=vX.Y.Z bash install.sh` (le miroir ne porte que `production` et les tags ; une branche de travail n'y est pas).

Questions posées (première installation seulement) :

| Question | Réponse |
|---|---|
| Nom de domaine ou adresse IP | Entrée pour garder l'IP proposée, ou `vaeom.entreprise.fr` |
| Certificat | `internal` (Entrée) pour une IP ou un nom interne ; `fichiers` pour un certificat fourni (section 6 bis) ; une adresse e-mail Let's Encrypt **seulement** pour un nom public joignable depuis Internet en 443/TCP |
| Autres adresses | Vide, ou par exemple `192.168.1.20 vaeom` (section 7) |
| Mise à jour automatique | `false` par défaut ; jamais proposée avec `VAEOM_REF` (version imposée) |
| Serveurs de temps internes | Seulement si l'heure n'est pas synchronisée : IP des contrôleurs de domaine, ou vide. Pour ne pas attendre la question : `sudo VAEOM_NTP="<ip-dc1> <ip-dc2>" bash install.sh` |

### 5.2 Accès au dépôt

À l'étape 6, le script teste l'accès (`git ls-remote --exit-code https://github.com/DRACORIX/vaeom_task_manager.git 'refs/tags/v*'`) dans un **environnement git fermé**, le même que l'updater : `GIT_TERMINAL_PROMPT=0`, `GIT_ALLOW_PROTOCOL=https`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GCM_INTERACTIVE=never` (configurations système et globale ignorées), et options sensibles forcées en ligne de commande sur chaque commande git : `-c credential.helper= -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null`. HTTPS seul, certificat TLS toujours vérifié, aucun identifiant, aucun hook, aucune question. Aucun tag `vX.Y.Z` : aucune version publiée. Root comme `vaeom-maj` lancent git avec un environnement vidé (`env -i`) : **proxy HTTP non pris en charge**, accès direct à `github.com:443` requis. En cas d'échec, il affiche la cause probable (pare-feu, inspection TLS) et s'arrête ; aucune pause.

### 5.3 Ce que fait le script

Chaque étape est affichée et numérotée :
1. **Vérifications et questions** : Ubuntu 24.04 LTS ou 26.04 LTS (toute autre version est refusée), amd64/arm64, systemd, 2 Go libres ; refus si une installation Docker v0.14 est présente (annexe). Sur une installation existante, le service de mise à jour (`vaeom-maj`) est **arrêté dès maintenant**, avant toute opération git ou compilation, et relancé seulement à la fin : l'updater et le script ne travaillent jamais en même temps.
2. **Système** : `apt update` et `apt full-upgrade` (attente du verrou d'apt jusqu'à 10 min, configurations locales conservées, aucun service redémarré ; désactivable : `VAEOM_UPGRADE=false`) ; paquets `git`, `openssl`, `curl`, `ufw`, `polkitd`, `tar`, `util-linux` ; heure synchronisée (NTP, ou `VAEOM_NTP`).
3. **Pare-feu `ufw`** : le ou les ports SSH réellement utilisés (configuration de `sshd`, `ssh.socket`, session en cours) sont autorisés **avant** l'activation, puis 443/tcp. Rien d'autre. Les anciennes règles 80/tcp et 443/udp sont retirées. Sur un serveur qui n'est pas vierge : `VAEOM_FIREWALL=false`, et n'ouvrir que 443/tcp soi-même.
4. **Node.js 26** (dépôt NodeSource) et **Caddy** (dépôt officiel Cloudsmith, mis à jour s'il est déjà installé), clés de signature dans `/etc/apt/keyrings`, **refusées si leur empreinte n'est pas celle attendue** (constantes `NODESOURCE_KEY_FPR` et `CADDY_KEY_FPR` du script). Préférences APT (`/etc/apt/preferences.d/vaeom-depots-tiers`) : seuls `nodejs` et `caddy` peuvent venir de ces deux dépôts (tout autre paquet : priorité -1). **Mises à jour automatiques** de Node.js et de Caddy (section 10 bis).
5. **Comptes système** `vaeom` (application) et `vaeom-maj` (mises à jour), sans shell, **sans groupe commun** (`vaeom-maj` n'est pas membre du groupe `vaeom` ; une ancienne installation où il l'était est corrigée) ; dossiers (section 9). Le lien `/opt/vaeom/current -> releases/courante` est posé une fois par root et ne change plus.
6. **Accès au dépôt** (section 5.2).
7. **Sources** : root récupère le dépôt dans **son propre miroir** (`/var/lib/vaeom-install/depot.git`, dépôt nu, root 0700), seule source de vérité du script : choix de la version (dernier tag `vX.Y.Z`, ou `VAEOM_REF`), fichiers d'installation (`deploy/` : unités, polkit, Caddyfile, commande `vaeom`) pris dans cette même version. Le tag doit correspondre à `package.json` ; une version avec suffixe (`X.Y.Z-rc…`) est refusée ; une version plus ancienne que celle installée est refusée (la base a pu être migrée). Les tags ne sont jamais forcés : un tag **déplacé** dans GitHub arrête le script ([MISE-A-JOUR.md](MISE-A-JOUR.md), « Tag déplacé »). Le dépôt de l'updater (`/opt/vaeom/repo`) est créé et mis à jour par `vaeom-maj` lui-même.
8. **Compilation isolée sur le serveur**, par les mêmes unités que l'updater, sous le compte `vaeom-compil` (aucun droit sur les versions en service, les données, le jeton ni la configuration) : l'archive du commit vérifié (`git archive`, depuis le miroir de root) est écrite par `vaeom-maj` dans `/var/lib/vaeom-compil/source/` (passée par un tube : root n'écrit rien dans ses dossiers) ; `vaeom-dependances.service` l'extrait et lance `npm ci --ignore-scripts` (Internet seulement, aucun script de dépendance) ; `vaeom-compilation.service` lance `npm run build` **sans réseau** ; `vaeom-maj` copie ensuite la sortie (liens symboliques et fichiers spéciaux refusés) et assemble la version dans `/opt/vaeom/releases/<X.Y.Z>-<sha7>` en lecture seule (3 à 10 minutes ; une version déjà compilée est réutilisée). Les commandes lancées sous un autre compte le sont dans une nouvelle session sans terminal (`setsid`), avec un environnement vide.
9. **Configuration** : `/etc/vaeom/*.env` (réglages facultatifs ajoutés à la main conservés : `LOG_LEVEL`, `SESSION_*`, `JOURNAL_*`, `EVENTS_*`, `CHECK_INTERVAL_HOURS`, `KEEP_RELEASES`, `HEALTH_TIMEOUT_SEC` ; guide d'administration §7), `/etc/vaeom/deploy-version` (version des fichiers d'installation posés, [MISE-A-JOUR.md](MISE-A-JOUR.md)), jeton de l'updater (`openssl rand -hex 32`, créé une fois), certificat fourni éventuel, unités systemd, règle polkit, commande `/usr/local/bin/vaeom`, composant root du certificat (`/usr/local/libexec/vaeom-certs`, unités `vaeom-certs.service` et `vaeom-certs.path`, [ADR-008](adr/008-certificats-administration.md)), `/etc/caddy/Caddyfile` (celui du paquet est mis de côté une fois, et remis à la désinstallation).
10. **Démarrage et contrôle de santé** : bascule du lien `releases/courante` (par `vaeom-maj`), `reset-failed` puis démarrage de `vaeom.service`, attente de `/healthz` avec la bonne version (2 min). En cas d'échec sur une installation existante : même retour arrière que l'updater (arrêt, **demande de restauration** déposée pour l'application, bascule vers la version précédente, redémarrage ; l'application restaure elle-même la base si la version en échec l'avait migrée). Puis redémarrage de l'updater ; nettoyage : les 3 versions les plus récentes sont gardées, plus la courante et la précédente.
11. **HTTPS** : configuration Caddy validée, démarrage (ou rechargement sans coupure), test de `https://<adresse>/healthz`, alerte si quelque chose écoute sur 80/tcp ou 443/udp. Puis activation de `vaeom-certs.path` et de `vaeom-certs.service` (lancé aussi au démarrage de la machine : reprise d'un traitement interrompu), et premier passage, qui relève le certificat en place (affiché dans *Administration → Certificat*).

Puis affichage des **identifiants administrateur** (identifiant, mot de passe, clé de récupération), **une seule fois** : notez-les aussitôt dans un gestionnaire de mots de passe (section 6), et invitation à redémarrer si le noyau a changé (`sudo reboot` : tout redémarre seul).

### 5.4 Sans questions (parc de serveurs)

```bash
sudo VAEOM_DOMAIN=192.168.1.20 VAEOM_TLS=internal bash install.sh --yes
```
Variables possibles : `VAEOM_DOMAIN`, `VAEOM_TLS` (`internal`, `fichiers` ou e-mail), `VAEOM_CERT`, `VAEOM_KEY`, `VAEOM_CA`, `VAEOM_ALIASES`, `VAEOM_NTP`, `AUTO_UPDATE` (`true`/`false`), `VAEOM_REF`, `VAEOM_REPO` (autre dépôt GitHub public `propriétaire/dépôt`, mémorisé pour les relances), `VAEOM_UPGRADE`, `VAEOM_FIREWALL`. Rien à préparer dans GitHub : l'installation se fait sans aucune intervention.

## 6. Premier accès

1. Ouvrez `https://<ip-ou-domaine>` depuis un poste.
2. Avec le certificat `internal`, le navigateur avertit : l'autorité est celle du serveur. Pour un test, acceptez l'avertissement. Pour un vrai déploiement, installez l'autorité sur les postes ([administration système, certificat `internal`](tutoriels/administration-systeme.md)), ou utilisez un certificat fourni (6 bis, 6 ter).
3. Connectez-vous avec les identifiants affichés en fin d'installation, puis suivez [Premier accès](tutoriels/premier-acces.md).

Affichage manqué (fonctionne une seule fois) :
```bash
sudo vaeom premier-acces
```
Déjà consommé : `sudo vaeom reset-admin` avec la clé de récupération. Identifiants **et** clé perdus sur une installation encore vide : repartir de zéro ([administration système, 3.3](tutoriels/administration-systeme.md)), ou désinstaller avec `VAEOM_PURGE=oui` (section 11) et réinstaller. Aucune porte dérobée, par conception.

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

Le script vérifie que la clé correspond au certificat, que le certificat couvre le nom (et signale les autres adresses non couvertes) et qu'il n'est pas expiré. Il copie ensuite certificat et chaîne dans `/etc/caddy/certs/fullchain.pem` et la clé dans `/etc/caddy/certs/key.pem` (dossier `root:caddy` 0750, fichiers `root:caddy` 0640). `/etc/vaeom/caddy/caddy.env` contient alors `VAEOM_TLS="/etc/caddy/certs/fullchain.pem"` et `VAEOM_TLS_KEY="/etc/caddy/certs/key.pem"` (deux variables : Caddy lit chaque `{$VAR}` comme un seul argument), et `PUBLIC_ORIGIN` de `/etc/vaeom/vaeom.env` suit le nouveau nom.

Vérification, sans attendre le DNS :
```bash
curl -sS --resolve vaeom.entreprise.fr:443:192.168.1.20 https://vaeom.entreprise.fr/healthz
```

**Renouvellement** (avant la date affichée à la fin de l'installation) : le plus simple est **depuis l'interface**, *Administration → Certificat → Nouveau certificat* (administrateur seulement) : « Importer un certificat existant » (glisser le certificat, la clé et la chaîne, vérifier l'aperçu, installer), « Demander à l'AD de l'entreprise » (section 6 ter) ou « Local, généré automatiquement » (retour au certificat `internal`). Le composant root `vaeom-certs` (installé par ce script, [ADR-008](adr/008-certificats-administration.md)) revérifie tout, recharge Caddy, contrôle le certificat présenté et remet l'ancien en service en cas d'échec ; il permet aussi de passer de `internal` ou Let's Encrypt à un certificat fourni (avec confirmation). **Changement d'émetteur** (autre autorité, autre mode, ou passage au certificat local, qui retire la clé de l'entreprise) : le serveur vérifie tout mais **n'applique rien** avant la commande `sudo vaeom certificat-confirmer` sur le serveur (section 6 quater). Voir [administration système](tutoriels/administration-systeme.md), « Changer le certificat depuis l'interface ».

En console : relancer le script avec `VAEOM_CERT`, `VAEOM_KEY` et `VAEOM_CA` des nouveaux fichiers. Ou à la main, sans coupure :
```bash
cat certificat.crt chaine.pem | sudo tee /etc/caddy/certs/fullchain.pem >/dev/null
sudo install -o root -g caddy -m 0640 cle.key /etc/caddy/certs/key.pem
sudo chown root:caddy /etc/caddy/certs/fullchain.pem && sudo chmod 0640 /etc/caddy/certs/fullchain.pem
sudo systemctl reload caddy
```

**Sécurité de la clé privée** : après l'installation, supprimez les copies de travail (dossier personnel, clé USB, partage), ou réduisez au moins leurs droits (`chmod -R go-rwx <dossier>`). Seule `/etc/caddy/certs/key.pem` est nécessaire.

## 6 ter. Certificat signé par l'autorité de l'AD (Windows)

Les postes du domaine font automatiquement confiance à l'autorité de l'AD (diffusée par GPO) : aucun avertissement, sans certificat acheté. Les appareils hors domaine, eux, avertiront.

**Prérequis** : une adresse officielle qui est un **nom** (par exemple `taches.exemple.local`, pas une adresse IP), avec un enregistrement DNS A vers le serveur. Une IP peut être ajoutée en plus dans les noms couverts.

### Depuis l'interface (conseillé)

*Administration → Certificat → Nouveau certificat → « Demander à l'AD de l'entreprise »*. Pas à pas pour un débutant : [tutoriel « Certificat de l'AD »](tutoriels/certificat-ad-cs.md). En bref :
1. **Créer la demande** : les noms sont repris de l'installation (modifiables, vérifiés par le serveur). Le serveur crée la clé et la garde dans une zone que l'application ne peut pas lire.
2. **Transmettre** le fichier `demande-<nom>.csr` à l'AD : page `/certsrv` (modèle **Serveur Web**, « Codé en Base 64 », « Télécharger la chaîne de certificats »), commande `certreq`, ou administrateur de l'AD. La clé ne s'envoie jamais.
3. **Déposer** le fichier rendu (`certnew.p7b` conseillé, ou `certnew.cer`, en Base 64 ou binaire) : il est reconnu au contenu.
4. **Vérifier et installer** : une boîte de dialogue résume le certificat (noms, émetteur, dates, empreinte, correspondance avec la demande, chaîne). Le composant root revérifie tout, installe, contrôle, et remet l'ancien certificat en cas d'échec.

Une demande non utilisée expire après 30 jours (clé effacée). Elle s'annule depuis la même page. Fonction apportée par la version qui porte `DEPLOY_VERSION` 3 : **relancer une fois `sudo bash install.sh`** après la mise à jour (sinon le choix est grisé). Décisions et sécurité : [ADR-010](adr/010-demande-de-certificat-ad-cs.md).

### En console (secours)

1. **Demande générée sur le serveur.** La clé privée ne quitte jamais le serveur.
   ```bash
   sudo install -d -m 700 /root/certs-ad
   sudo openssl req -new -newkey rsa:3072 -nodes -sha256 \
     -keyout /root/certs-ad/key.pem -out /root/certs-ad/serveur.csr \
     -subj "/CN=taches.exemple.local" \
     -addext "subjectAltName=DNS:taches.exemple.local,DNS:taches,IP:192.168.1.20" \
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

## 6 quater. Changement d'émetteur : confirmation sur le serveur

Un compte administrateur volé ne doit pas suffire à remplacer le certificat du serveur par un certificat dont l'attaquant garde la clé (les utilisateurs ont pris l'habitude d'accepter un avertissement : l'interception deviendrait possible). Depuis la v0.21.0 :

- **Renouvellement par le même émetteur** (même autorité de l'AD, même mode) : rien ne change, l'installation se fait depuis l'interface. « Même émetteur » est **prouvé par la signature**, pas par le nom : le nouveau certificat doit être signé par une autorité présente dans la chaîne **en service** (`/etc/caddy/certs/fullchain.pem`). Une autorité fabriquée sous le même nom, ou une chaîne en service qui ne contient pas l'autorité (certificat installé seul), fait passer par la confirmation ci-dessous (le résumé le signale : « même NOM d'émetteur, mais… »).
- **Changement d'émetteur** (autre autorité, passage d'un mode à un autre, y compris le premier certificat de l'AD sur un serveur en certificat local) et **passage au certificat local** (la clé de l'entreprise est retirée de Caddy) : le composant root vérifie tout, puis met l'opération **en attente**. L'interface affiche « En attente de confirmation sur le serveur ». Le journal reçoit une **alerte** (priorité « warning » : `journalctl -u vaeom-certs -p warning`).
- Sur le serveur, en SSH :

```bash
sudo vaeom certificat-confirmer   # affiche AVANT / APRÈS (mode, émetteur, empreinte SHA-256, dates), puis demande « oui »
sudo vaeom certificat-annuler     # abandonne le changement (rien ne change)
```

- Comparer l'empreinte affichée avec celle du certificat attendu (fournie par l'administrateur de l'AD, ou visible dans l'aperçu de l'interface).
- Sans confirmation, l'opération est abandonnée au bout de **24 heures**. Une nouvelle demande depuis l'interface remplace l'opération en attente.
- La configuration en place doit être celle affichée : si le certificat a changé entre-temps, la confirmation est refusée (rien ne change).
- Seul ce qui a été affiché peut être appliqué : la confirmation porte l'empreinte du résumé lu. Si une autre demande a remplacé l'opération pendant la lecture (même sous le même identifiant), la confirmation est refusée (« l'opération en attente a changé pendant la confirmation »).
- **Ancienne clé** : à chaque remplacement ou retrait, l'ancien certificat et sa clé sont gardés dans `/var/lib/vaeom-certs/sauvegardes/<instant>/` (`root` 0600, les 5 plus récents). Les récupérer : `sudo ls /var/lib/vaeom-certs/sauvegardes`. À effacer à la main une fois devenus inutiles (`sudo shred -u …/key.pem`).

## 7. Autres adresses (IP, nom court)

L'application n'accepte qu'**une** origine : l'adresse officielle (`VAEOM_DOMAIN`). D'autres adresses peuvent répondre en HTTPS et **rediriger** vers elle, par exemple l'IP et le nom court : `VAEOM_ALIASES="192.168.1.20 vaeom"`. Possible avec un certificat `internal` ou fourni (pas avec Let's Encrypt). Avec un certificat fourni, il doit couvrir ces adresses (le certificat de l'AD de la section 6 ter le peut), sinon le navigateur avertit avant la redirection.

- À l'installation : question « Autres adresses », ou `VAEOM_ALIASES="…"`.
- Ensuite : relancer `sudo VAEOM_ALIASES="192.168.1.20 vaeom" bash install.sh`, ou modifier la ligne `VAEOM_ALIASES="…"` de `/etc/vaeom/caddy/caddy.env` puis `sudo systemctl reload caddy`.

Une connexion par IP sans nom reçoit le certificat de l'adresse officielle (`default_sni`).

## 8. Vérifier

```bash
sudo vaeom statut          # version, état des 3 services et de vaeom-certs.path, santé de l'application et de l'updater
sudo vaeom journaux app    # journaux de l'application (maj : updater ; caddy : HTTPS ; certs : certificat ; -f pour suivre)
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
                                  web/, VERSION, REVISION, DEPLOY_VERSION (fichiers d'installation attendus)
    courante -> <X.Y.Z>-<sha7>    version en service : bascule atomique par vaeom-maj (lien temporaire puis renommage)
    restauration.json             présent seulement pendant un retour arrière : demande de restauration de la base (0640)
  repo/                           dépôt git de l'updater (vaeom-maj 0700), remote https://github.com/DRACORIX/vaeom_task_manager.git
/var/lib/vaeom/                   DONNÉES (vaeom:vaeom 0750, aucun autre compte n'y écrit) : vaeom.db, avatars,
                                  journal.db (journal des requêtes, 0640, base séparée, rétention 90 jours),
  backups/                        sauvegardes avant migration et last-migration.json (0700)
/var/lib/vaeom-maj/               updater (vaeom-maj 0700) : etat.json (build/ et npm-cache/ des versions antérieures : supprimés)
/var/lib/vaeom-compil/            compilation isolée (root 0755) : source/ (vaeom-maj, archive du tag vérifié), travail/
                                  (vaeom-compil 0750, arbre compilé), cache/ (vaeom-compil 0700, cache npm), journal/
                                  (root:vaeom-maj 2750, sorties des deux unités)
/var/lib/vaeom-install/           root 0700 : depot.git (miroir nu de root, utilisé par install.sh seulement),
                                  Caddyfile.paquet (Caddyfile d'origine du paquet caddy)
/etc/vaeom/                       root:root 0755
  vaeom.env                       application (root:vaeom 0640), dont RESTORE_REQUEST_FILE=/opt/vaeom/releases/restauration.json
  maj.env                         updater (root:vaeom-maj 0640) : AUTO_UPDATE, CHECK_INTERVAL_HOURS, KEEP_RELEASES, REPO_URL…
                                  (vaeom.env et maj.env réécrits par install.sh, réglages facultatifs conservés)
  deploy-version                  version des fichiers d'installation posés (root 0644), écrit par install.sh
  caddy/                          root:root 0755, seul dossier de /etc/vaeom où le composant de certificat écrit
    caddy.env                     Caddy (root:caddy 0640) : VAEOM_DOMAIN, VAEOM_ALIASES, VAEOM_TLS, VAEOM_TLS_KEY
                                  (directement dans /etc/vaeom jusqu'à la v0.20.2 : déplacé par install.sh)
  installation.env                choix d'installation relus par le script (root 0600) : VAEOM_REPO, VAEOM_REF
  updater-token                   jeton partagé (root 0600), transmis aux services par systemd LoadCredential
/etc/caddy/Caddyfile              copie de deploy/Caddyfile
/etc/caddy/certs/                 root:caddy 0750 ; certificat fourni : fullchain.pem, key.pem (root:caddy 0640) ;
  precedent/                      root 0700 : sauvegarde le temps d'une installation depuis l'interface (vidée après succès)
/var/lib/vaeom-certs/             root:vaeom 0750 : certificat depuis l'administration (ADR-008, ADR-010)
  etat.json                       résultat et résumé public du certificat en place (root:vaeom 0640), lu par l'application
  attente/                        vaeom 0700 : fullchain.pem, key.pem, demande.json déposés par l'application, effacés par root
  travail/                        root 0700 : copie privée le temps de l'analyse
  demande-ad/                     root 0700 (créé par install.sh, illisible par vaeom) : clé de la demande à l'AD en attente
  demande-ad.csr                  demande à l'AD publiée (root:vaeom 0640, pas secrète)
  autorites.pem                   autorités de l'entreprise enregistrées (root:vaeom 0640, certificats publics)
  confirmation/                   root 0700 : changement d'émetteur en attente de « sudo vaeom certificat-confirmer »
                                  (résumé avant / après, fichiers validés ; effacé après 24 h sans confirmation)
  sauvegardes/<instant>/          root 0700 : anciennes clés remplacées ou retirées (fullchain.pem, key.pem en 0600),
                                  les 5 plus récentes gardées
/usr/local/libexec/vaeom-certs/   composant root (vaeom-certs.mjs, verif.mjs ; root:root), copié par install.sh seulement
/etc/apt/preferences.d/vaeom-depots-tiers   nodejs et caddy seulement depuis NodeSource et Cloudsmith (S-19)
/etc/apt/apt.conf.d/52vaeom-mises-a-jour    mises à jour automatiques de Node.js et de Caddy (section 10 bis)
/usr/local/libexec/vaeom-apres-apt          redémarre vaeom ou caddy après remplacement de leur programme
/etc/systemd/system/vaeom.service, vaeom-maj.service, caddy.service.d/vaeom.conf,
                  vaeom-certs.service (oneshot root durci), vaeom-certs.path (surveille attente/demande.json)
                  et vaeom-certs.timer (relevé quotidien, expiration d'une demande à l'AD après 30 jours)
/etc/polkit-1/rules.d/50-vaeom-maj.rules   vaeom-maj : start, stop, restart, reset-failed de vaeom.service ;
                                           restart de vaeom-maj.service ; rien d'autre
/usr/local/bin/vaeom              commande d'administration (vaeom aide)
```

**Bacs à sable systemd** (à vérifier sur le serveur avec `systemd-analyze security <unité>`) :

- `vaeom.service` : réseau limité à la boucle locale (`IPAddressDeny=any`, `IPAddressAllow=localhost`), écoute sur 8080 seulement (`SocketBindAllow=tcp:8080` ; changer `PORT` demande de changer aussi cette ligne), IPv4 et sockets Unix seulement. Après une exécution de code, l'application ne peut ni joindre Internet, ni le réseau interne, ni prendre un autre port local.
- Commandes console (`vaeom premier-acces`, `reset-admin`, `reset-mdp`) : lancées par `systemd-run` sous le compte `vaeom`, avec le même bac à sable que le service et le jeton remis par systemd (`LoadCredential`). Le shell de root ne lit plus `vaeom.env`.
- `vaeom-certs.service` (root) : ni D-Bus ni socket privé de systemd (`InaccessiblePaths`), Caddy rechargé par son socket d'administration (`caddy reload`), écriture limitée à `/etc/caddy/certs`, `/var/lib/vaeom-certs` et `/etc/vaeom/caddy` ; le jeton de l'updater lui est invisible.
- Caddy (`/etc/systemd/system/caddy.service.d/vaeom.conf`) : système en lecture seule sauf `/var/lib/caddy`, `NoNewPrivileges`, seule capacité `CAP_NET_BIND_SERVICE` (celle du paquet pour HTTP/3, `CAP_NET_ADMIN`, est retirée), filtre d'appels système `@system-service`, données de Vaeom inaccessibles. Délais de réception dans le Caddyfile : en-têtes en 10 s, corps bloqué plus de 30 s coupé, connexion inactive fermée après 2 min ; aucun délai d'envoi (flux temps réel).
- Sorties des comptes non privilégiés relayées vers le terminal de root (`install.sh`, `vaeom`) : caractères de contrôle retirés (aucune séquence d'échappement).

**Recommandations pour la machine** (hors du script, à décider par l'exploitant) : limiter SSH aux adresses d'administration (`sudo ufw delete allow <port>/tcp` puis `sudo ufw allow from <réseau d'admin> to any port <port> proto tcp`, après avoir vérifié qu'une session reste ouverte) ; chiffrer l'échange (`/swapfile` créé par le script pour la compilation : il peut contenir des secrets en clair) ou le retirer après l'installation (`sudo swapoff /swapfile && sudo rm /swapfile` et la ligne de `/etc/fstab`), si la mémoire le permet.

Principe : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié (`/opt/vaeom/releases` et `/opt/vaeom/repo` : `vaeom-maj` ; `/var/lib/vaeom` : `vaeom`) ; le script y fait agir le compte propriétaire lui-même, et refuse tout lien symbolique à la place de ses propres chemins. `vaeom-maj` n'a aucun accès à `/var/lib/vaeom`.

À sauvegarder : `/var/lib/vaeom` et `/etc/vaeom` (voir [administration système](tutoriels/administration-systeme.md), section 5).

## 10. Mettre à jour

- **Version publiée** (tags `vX.Y.Z`) : l'updater s'en charge (page **Mises à jour** de l'application, ou automatique si `AUTO_UPDATE=true`). En console : `sudo vaeom maj-verifier`, `sudo vaeom maj-etat`. Pas à pas (sauvegarde, relance d'`install.sh`, vérifications, échec) : [tutoriels/mise-a-jour.md](tutoriels/mise-a-jour.md). Fonctionnement : [MISE-A-JOUR.md](MISE-A-JOUR.md).
- **Relancer `sudo bash install.sh`** suffit aussi à mettre à jour : le script installe la dernière version publiée (ou la version mémorisée par `VAEOM_REF`), pose les fichiers d'installation et écrit `/etc/vaeom/deploy-version`. Il refuse une version plus ancienne que celle en service (la base a pu être migrée).
- **Version choisie** (`VAEOM_REF=…`) : relancer `sudo bash install.sh` (le choix est mémorisé dans `/etc/vaeom/installation.env`). Le script récupère la référence, recompile et bascule ; configuration, jeton et données sont conservés, la base est sauvegardée avant chaque migration.
- **Revenir aux versions publiées** après un test : `sudo VAEOM_REF=publiee bash install.sh`.
- Unités systemd, Caddyfile, règle polkit, commande `vaeom` et **composant root du certificat** (`/usr/local/libexec/vaeom-certs`) ne changent qu'en **relançant `install.sh`** (ils sont pris dans la version installée). Les notes de version le signalent quand c'est nécessaire et, depuis la v0.19.1, la page **Mises à jour** aussi (« Cette version demande aussi de relancer install.sh ») ; la mise à jour automatique attend alors cette relance.
- **Changement du certificat depuis l'interface** (*Administration → Certificat*) : après la mise à jour vers la **v0.18.0**, qui apporte cette fonction, **relancer une fois `sudo bash install.sh`** pour installer le composant root et ses unités. Sans cela, la page affiche « Composant d'installation absent ».
- **Demande à l'AD et passage au certificat local depuis l'interface** : relancer une fois `sudo bash install.sh` après la mise à jour qui les apporte (`DEPLOY_VERSION` 3). Sans cela, ces deux choix restent grisés (« relancez sudo bash install.sh ») ; l'import d'un certificat reste possible.

### 10 bis. Node.js et Caddy : mises à jour automatiques

Ubuntu applique seul ses correctifs de sécurité (`unattended-upgrades`), mais d'origine **seulement ceux de ses propres dépôts**. `install.sh` ajoute les deux dépôts tiers dans `/etc/apt/apt.conf.d/52vaeom-mises-a-jour` :

```
Unattended-Upgrade::Origins-Pattern {
        "site=deb.nodesource.com";                               // le champ Origin de NodeSource vaut « . nodistro »
        "origin=cloudsmith/caddy/stable,site=dl.cloudsmith.io";
};
```

- Seuls `nodejs` (dans la même version majeure, 26) et `caddy` peuvent venir de ces dépôts (`/etc/apt/preferences.d/vaeom-depots-tiers`).
- Après chaque passage d'APT (manuel ou automatique), `/usr/local/libexec/vaeom-apres-apt` redémarre `vaeom.service` si `/usr/bin/node` a été remplacé depuis son démarrage, et `caddy.service` si `/usr/bin/caddy` l'a été (coupure de quelques secondes ; journal : `journalctl -t vaeom-apres-apt`). `vaeom-maj` (écoute sur 127.0.0.1 seulement) prend le nouveau Node.js à son prochain redémarrage.
- Le même fichier active `APT::Periodic::Unattended-Upgrade "1"` (déjà le réglage d'Ubuntu Server par défaut).
- Vérifier : `sudo unattended-upgrade --dry-run --debug 2>&1 | grep -iE "nodesource|cloudsmith|allowed origins"` ; `apt-cache policy nodejs caddy` (priorité 600 sur le dépôt tiers).
- À défaut (dépôts tiers bloqués par le pare-feu, par exemple) : `sudo apt update && sudo apt install --only-upgrade nodejs caddy` chaque mois.

Retrouver `install.sh` : `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh` (aucun jeton). Relisez le fichier obtenu avant de le lancer en root.

## 11. Désinstaller

```bash
sudo bash install.sh --desinstaller                  # demande de taper DESINSTALLER
sudo VAEOM_PURGE=oui bash install.sh --desinstaller  # efface AUSSI les données, l'état de l'updater et les comptes
```
- Supprimés : services `vaeom` et `vaeom-maj`, composant du certificat (`vaeom-certs.service`, `vaeom-certs.path`, `vaeom-certs.timer`, `/usr/local/libexec/vaeom-certs`, `/var/lib/vaeom-certs` avec `demande-ad/`, `demande-ad.csr` et `autorites.pem`, zone d'attente vidée d'abord par le compte `vaeom`), `/opt/vaeom` (versions, dépôt), `/etc/vaeom` (configuration, jeton), `/var/lib/vaeom-install` (miroir de root), `/etc/caddy/certs`, règle polkit, `/usr/local/bin/vaeom`, complément systemd de Caddy, règle `ufw` 443/tcp. Le Caddyfile d'origine du paquet est remis en place (ou le nôtre simplement retiré). `/var/lib/vaeom-certs` comprend aussi `confirmation/` et `sauvegardes/` (anciennes clés). Caddy est arrêté et désactivé ; les paquets `nodejs` et `caddy` restent (`sudo apt purge caddy nodejs` si besoin), mais leurs **dépôts APT, leurs clés, les préférences APT et les mises à jour automatiques ajoutées** (`52vaeom-mises-a-jour`, `vaeom-apres-apt`) sont retirés : le serveur ne fait plus confiance à NodeSource ni à Cloudsmith.
- Conservés sans `VAEOM_PURGE=oui` : `/var/lib/vaeom` (données) et `/var/lib/vaeom-maj` (état de l'updater). `/var/lib/vaeom-compil` (compilation) est toujours supprimé.

## 12. Dépannage

Journaux : `sudo vaeom journaux app` (application), `sudo vaeom journaux maj` (mises à jour), `sudo vaeom journaux caddy` (HTTPS), `sudo vaeom journaux certs` (certificat déposé depuis l'administration) ; options possibles, et seulement celles-ci : `-f` (suivre en direct), `-n N` (nombre de lignes, 200 par défaut), `--since QUAND` (ex. `--since "2026-11-24 08:00"`, `--since -1h`, `--since today`).

| Symptôme | Cause probable | Action |
|---|---|---|
| `curl: (22) … 404` au téléchargement | Adresse mal recopiée | Reprendre la commande de la section 5.1 |
| `Le dépôt … est inaccessible`, `accès au dépôt … impossible` | Pare-feu qui bloque (proxy HTTP non pris en charge) `github.com` en 443/TCP ; inspection TLS (`SSL certificate problem`) ; `VAEOM_REPO` erroné ou privé (`could not read Username`) | Tester depuis le serveur : `git ls-remote https://github.com/DRACORIX/vaeom_task_manager.git` ; s'il échoue, faire autoriser `github.com` en 443/TCP (HTTPS) sans inspection TLS. Aucune clé ni aucun jeton n'est en cause |
| `npm error … ETIMEDOUT`, `ECONNRESET`, `network read` à l'étape Compilation | Coupure réseau vers `registry.npmjs.org` (pare-feu, lien instable) | npm réessaie chaque téléchargement (5 fois), puis le script refait `npm ci` une fois après 30 s. Si l'erreur persiste : relancer la même commande (reprise à l'étape 8, cache conservé) ; si elle revient toujours, faire autoriser `registry.npmjs.org` en 443/TCP sans inspection TLS. Détail : `sudo tail -n 30 /var/lib/vaeom-compil/journal/dependances.log` |
| Identifiants administrateur non notés | Affichage unique en fin d'installation | Section 6 |
| `version … antérieure à 0.15.1` | Cible 0.15.0 ou plus ancienne | Installer une version ≥ 0.15.1 |
| `aucune version publiée (tag vX.Y.Z)`, `joignable mais vide` | Miroir encore vide | Attendre la première publication par la CI |
| `Un tag déjà récupéré a été DÉPLACÉ`, `would clobber existing tag` | Un tag publié a été recréé sur un autre commit dans GitHub | Ne jamais déplacer un tag : publier une nouvelle version. Si c'est voulu et vérifié : [MISE-A-JOUR.md](MISE-A-JOUR.md), « Tag déplacé » |
| `version « X.Y.Z-… » (package.json) refusée` | Version avec suffixe (pré-version) | Seules les versions `X.Y.Z` s'installent |
| `… est un lien symbolique : refusé (à examiner)` | Un lien a pris la place d'un fichier ou dossier de root (`/opt/vaeom`, `/etc/vaeom`, `/var/lib/vaeom-install`) | Ne pas forcer : examiner le serveur (compromission possible), supprimer le lien, relancer |
| `installation Docker (v0.14) détectée` | `/opt/vaeom/docker-compose.yml` présent | Migration : annexe |
| `espace disque insuffisant` | Moins de 2 Go libres sur `/var/lib` | Libérer de la place, agrandir le disque |
| Compilation arrêtée, `Killed`, ou `npm run build` en échec sans message | Mémoire insuffisante | Passer à 4 Go, vérifier `swapon --show` (fichier d'échange de 2 Go attendu) |
| `npm ci` : `ETIMEDOUT`, `ECONNRESET`, `EAI_AGAIN` | `registry.npmjs.org` injoignable, DNS | Ouvrir le flux (section 2), relancer : la compilation reprend de zéro, sans rien casser |
| `l'application ne démarre pas` | Voir le journal | `sudo vaeom journaux app` |
| L'application s'arrête avec le code 3 | Base plus récente que l'application (par exemple restauration après retour arrière non effectuée : voir le journal « restauration de la base non effectuée »), ou, depuis la v0.19.1, base endommagée (journal « Base endommagée (PRAGMA quick_check : …) : migrations refusées, aucune modification ») | Base plus récente : installer la bonne version, ou restaurer la sauvegarde correspondante ([administration système](tutoriels/administration-systeme.md), section 5.3). Base endommagée : restaurer une sauvegarde ([MISE-A-JOUR.md](MISE-A-JOUR.md), « Restauration manuelle ») |
| Après `sudo bash install.sh` : `deploy-version` à jour mais `vaeom-certs.timer` absent (`systemctl list-timers vaeom-certs.timer` vide), ou « install.sh ancien » | Ancienne copie d'`install.sh` (dossier personnel) : elle exécute ses propres étapes, pas celles de la nouvelle version | `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh` puis `sudo bash install.sh`. Toujours retélécharger le script avant de le relancer ([incident du 2026-11-30](exploitation/INCIDENTS.md)) |
| Mise à jour : « Échec avant remplacement : tar : code 2 (… Cannot open: Function not implemented …) » | `vaeom-maj.service` d'avant la v0.19.2 avec `RestrictSUIDSGID=yes` : son filtre fait échouer `tar` à l'extraction de la version (Ubuntu récent, noyau 7.0, systemd 259, GNU tar 1.35 ; cause confirmée par strace : `openat2` refusé (ENOSYS)) | Aucune donnée touchée (échec avant toute bascule). Relancer `sudo bash install.sh` (installe la dernière version et le service corrigé). Pour utiliser le bouton sans attendre : `sudo mkdir -p /etc/systemd/system/vaeom-maj.service.d` puis `printf '[Service]\nRestrictSUIDSGID=no\n' \| sudo tee /etc/systemd/system/vaeom-maj.service.d/tar.conf` puis `sudo systemctl daemon-reload && sudo systemctl restart vaeom-maj` (fichier à supprimer après la relance d'install.sh) |
| Journal « Migration N (…) en échec » | Une migration de la nouvelle version a échoué | Rien n'est appliqué (une seule transaction pour toutes les migrations) : la base reste au schéma de départ ; l'updater voit les redémarrages en boucle et remet aussitôt l'ancienne version, qui rouvre la base telle quelle. La version est mise de côté (pas de nouvel essai automatique) : signaler le message avant de relancer à la main |
| La page *Mises à jour* affiche « Cette version demande aussi de relancer install.sh » | Version en service plus récente que les fichiers d'installation posés (`/etc/vaeom/deploy-version` absent ou plus ancien) ; la mise à jour automatique est suspendue | `sudo bash install.sh` (configuration, jeton, données et réglages facultatifs conservés), puis recharger la page |
| Page blanche ou « Cette page n'a pas pu s'afficher » juste après une mise à jour | Onglet resté sur l'ancienne interface | Bouton **Recharger** (ou F5) ; l'onglet se recharge aussi seul une fois |
| HTTPS ne répond pas | Caddy, certificat, DNS | `sudo vaeom journaux caddy` ; `systemctl status caddy` |
| Caddy ne démarre plus après la relance d'`install.sh` (v0.21.0 et plus), journal « status=218/CAPABILITIES », « 226/NAMESPACE » ou « Permission denied » sur un chemin | Durcissement de Caddy (`caddy.service.d/vaeom.conf`) incompatible avec cette machine | `sudo systemctl edit caddy` pour lever la ligne en cause (par exemple `ProtectSystem=full`), `sudo systemctl restart caddy`, puis signaler le message exact. Contrôle : `systemd-analyze security caddy` |
| `install.sh` : « configuration Caddy invalide », message `unrecognized … read_body_idle` | Caddy antérieur à 2.11.8 (dépôt Cloudsmith bloqué ?) | `sudo apt update && sudo apt install --only-upgrade caddy`, puis relancer `install.sh` |
| `install.sh` : « clé APT de … : empreinte inattendue » | L'éditeur (NodeSource ou Caddy) a changé de clé, ou le téléchargement a été détourné | Ne rien forcer. Vérifier la nouvelle clé auprès de l'éditeur (site officiel et `keyserver.ubuntu.com`), puis mettre à jour `NODESOURCE_KEY_FPR` / `CADDY_KEY_FPR` dans le script (ou attendre la version corrigée) |
| `install.sh` : « Ubuntu X non prise en charge : 24.04 LTS ou 26.04 LTS seulement » | Version intermédiaire (25.10…) ou trop ancienne | Installer Ubuntu Server 24.04 LTS ou 26.04 LTS (`sudo do-release-upgrade` depuis 25.10 vers 26.04) |
| `sudo vaeom premier-acces` (ou `reset-admin`, `reset-mdp`) : « Failed to start transient service » ou erreur de propriété | `systemd-run` refuse une propriété du bac à sable sur cette version de systemd | Noter le message exact et le signaler ; journal : `journalctl -n 30 -u 'vaeom-console-*'` |
| L'application ne joint plus l'updater (page *Mises à jour* en erreur) après la relance d'`install.sh` | `PORT` ou `UPDATER_URL` modifiés à la main (filtrage réseau de `vaeom.service` : boucle locale, port 8080) | Remettre les valeurs d'`install.sh`, ou ajuster `SocketBindAllow=` par `sudo systemctl edit vaeom` |
| Node.js ou Caddy pas à jour (`apt list --upgradable`) | Dépôt tiers bloqué, ou `unattended-upgrades` désactivé | Section 10 bis : `sudo unattended-upgrade --dry-run --debug` |
| *Certificat* : « En attente de confirmation sur le serveur » | Changement d'émetteur ou passage au certificat local : rien n'est appliqué sans confirmation (section 6 quater) | `sudo vaeom certificat-confirmer` (ou `certificat-annuler`) |
| `sudo vaeom certificat-confirmer` : « la configuration en place a changé depuis la demande » | Le certificat en service a changé entre la demande et la confirmation | Rien n'a changé : redéposer la demande depuis l'interface, puis confirmer |
| *Certificat* : « La demande n'est pas prise en charge », « Traitement interrompu », ou `systemctl status vaeom-certs.path` en échec (« trigger-limit-hit », « start-limit-hit ») | Trop de demandes en peu de temps : systemd a arrêté le composant (5 lancements en 10 minutes au plus ; l'application n'en dépose pas plus de 3 en 10 minutes) | `sudo vaeom certificat-relancer` (équivaut à `sudo systemctl reset-failed vaeom-certs.service vaeom-certs.path && sudo systemctl restart vaeom-certs.path`), puis `vaeom journaux certs` pour comprendre qui a déposé ces demandes (journal d'audit de l'application) |
| Interface : « Trop de demandes de certificat en peu de temps » | Plafond de l'application (3 demandes en 10 minutes pour tout le serveur), noté au journal d'audit (`certificat.plafond`) | Attendre quelques minutes |
| *Administration → Certificat* : « Composant d'installation absent » | `install.sh` pas relancé depuis la mise à jour en v0.18.0 | `sudo bash install.sh` ; vérifier `systemctl status vaeom-certs.path` |
| *Certificat* : « Local » et « Demander à l'AD » grisés, « relancez sudo bash install.sh » | Composant root d'avant `DEPLOY_VERSION` 3 | `sudo bash install.sh`, puis recharger la page |
| Demande à l'AD : « dossier de la demande à l'AD absent ou mal réglé » | `/var/lib/vaeom-certs/demande-ad` manquant ou mal réglé (il doit être `root:root` 0700) | `sudo bash install.sh` (le recrée avant de redémarrer l'application) |
| Demande à l'AD : « L'adresse officielle est une adresse IP », « l'adresse officielle est une adresse IP : la demande à l'AD exige un nom » | Installation faite avec une IP comme adresse officielle ; l'AD signe un nom | Enregistrement DNS A pour le nom, puis `sudo VAEOM_DOMAIN=<nom> VAEOM_ALIASES="<ip>" bash install.sh` (l'IP reste utilisable) ; recharger la page ([tutoriel](tutoriels/certificat-ad-cs.md), « Avant de commencer ») |
| Fichier de l'AD refusé : « chaîne incomplète : il manque l'autorité « … » » | Certificat seul (`.cer`) sans l'autorité nommée dans le message | Enregistrer cette autorité une fois dans **Autorité de l'entreprise** (`/certsrv` : *Download a CA certificate* / *Télécharger un certificat d'autorité*, Base 64), puis redéposer le `.cer` ; ou déposer la **chaîne** (`.p7b`) ([tutoriel](tutoriels/certificat-ad-cs.md)) |
| *Autorité de l'entreprise* : « … est le certificat d'un serveur, pas celui de l'autorité » | Le certificat signé (`certnew.cer`) a été déposé à la place de l'autorité | Le déposer à l'étape 3 de l'assistant ; l'autorité se prend sur `/certsrv` (ligne ci-dessus) |
| Fichier de l'AD refusé : « mauvais modèle (Utilisateur) » | Demande signée avec le modèle « Utilisateur » | Redemander avec le modèle **Serveur Web** ; faire révoquer le certificat émis par erreur |
| Fichier de l'AD refusé : « ne correspond pas à la demande en attente » | Certificat d'une autre demande (ancienne, annulée, expirée, ou faite sur un poste) | Faire signer la demande en attente (`demande-<nom>.csr`) ; sinon annuler et recommencer |
| Demande à l'AD disparue | Expirée après 30 jours (clé effacée par le serveur ; journal « demande à l'AD expirée ») | Créer une nouvelle demande |
| Retour à une version plus ancienne avec une demande à l'AD en attente | L'ancien composant ignore `demande-ad/` : la clé y reste | `sudo rm -rf /var/lib/vaeom-certs/demande-ad/* /var/lib/vaeom-certs/demande-ad.csr`, puis relancer `install.sh` de la version voulue |
| Certificat déposé : *Dernière demande* « Échec : … retour arrière », « Caddy n'a pas répondu en 30 s pendant la vérification de sa configuration », ou en v0.20.0 « configuration Caddy refusée par « caddy validate » » sans détail | Caddyfile d'avant la v0.20.1 : Caddy cherche à joindre le répondeur OCSP annoncé par un certificat de l'AD, alors que la vérification tourne sans accès réseau | Mettre à jour en 0.20.1 ou plus, retélécharger et relancer `install.sh` (`curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh` puis `sudo bash install.sh`). Vérifier : `grep ocsp_stapling /etc/caddy/Caddyfile` affiche `ocsp_stapling off`. Redéposer le certificat : la demande et l'autorité sont conservées ([incident du 2026-12-01](exploitation/INCIDENTS.md)) |
| Certificat déposé : « configuration Caddy refusée par « caddy validate » : <message> » | Caddy refuse vraiment la configuration (le message est le sien) | Lire le message ; détail complet : `sudo vaeom journaux certs -n 40`. L'ancien certificat reste en service |
| Après l'installation du certificat de l'AD, un poste du domaine avertit encore | Antivirus ou proxy qui inspecte le HTTPS du poste (le navigateur voit alors un certificat re-signé par l'antivirus), ou poste hors domaine | Regarder l'**émetteur** du certificat dans le navigateur (cadenas) : si ce n'est pas l'autorité de l'AD, exclure l'adresse de l'inspection HTTPS de l'antivirus ; poste hors domaine : installer l'autorité (**Télécharger pour les postes (.crt)**) |
| Certificat déposé : « échec critique » | Même l'ancienne configuration ne repart pas | `sudo vaeom journaux certs` ; réinstaller en console (section 6 bis) ou `sudo VAEOM_TLS=internal bash install.sh` |
| Le nom ne mène pas au serveur | Pas d'**enregistrement DNS A** pour ce nom précis (un wildcard DNS l'envoie ailleurs) | Créer l'enregistrement A ; tester avec `curl --resolve` (section 6 bis) ; `resolvectl query vaeom.entreprise.fr` |
| « Origine refusée » à la connexion | Adresse saisie différente de l'adresse officielle | Utiliser exactement l'adresse affichée en fin d'installation ; ajouter les autres en alias (section 7) ; pour la changer : `sudo VAEOM_DOMAIN=… bash install.sh` |
| Page inaccessible depuis un poste | Pare-feu (serveur ou réseau) | Ouvrir 443/TCP (section 2) ; `sudo ufw status` |
| Let's Encrypt échoue | E-mail donné pour un nom interne, ou 443/TCP fermé depuis Internet (défi TLS-ALPN, pas de port 80) | Passer en certificat interne : `sudo VAEOM_TLS=internal bash install.sh` |
| `timedatectl` : « NTPSynchronized=no » ; `chronyc sources` : « Reach 0 » | 123/UDP ou 4460/TCP (NTS) bloqués | Ouvrir ces flux, ou relancer avec `VAEOM_NTP="<ip-dc1> <ip-dc2>"` (le script écrit `/etc/chrony/sources.d/vaeom-interne.sources` et désactive les sources NTS d'Ubuntu, qui bloqueraient les sources internes). Vérifier : `chronyc sources` (une ligne « ^* ») |
| La page *Mises à jour* indique une erreur | Updater arrêté, accès au dépôt | `sudo vaeom statut`, `sudo vaeom journaux maj`, `sudo vaeom maj-etat` |
| « Temps réel indisponible » sous le numéro de version | Flux temps réel refusé (429 : trop de connexions pour la personne ou limite de débit ; 503 : instance saturée) ou trois échecs de suite (réseau, mandataire qui coupe les connexions longues) | Rien à faire en général : nouvel essai automatique, la mention disparaît à la reconnexion. Si elle reste : `sudo vaeom journaux caddy`, réglages `EVENTS_MAX_PER_USER` / `EVENTS_MAX_TOTAL` ([administration système](tutoriels/administration-systeme.md), § 4) |

Historique des incidents rencontrés sur de vrais serveurs (diagnostic, cause, garde-fous) : [registre des incidents](exploitation/INCIDENTS.md). Un message absent de ce tableau s'y cherche aussi.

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
