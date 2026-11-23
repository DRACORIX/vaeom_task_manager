# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Déployé par Docker, conçu pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

### Pas à pas sur une Ubuntu Server vierge
```bash
# 1. Système à jour, heure synchronisée (indispensable aux certificats)
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y curl ca-certificates
timedatectl                       # « System clock synchronized: yes » attendu
sudo reboot                       # si une mise à jour du noyau l'a demandé, puis se reconnecter

# 2. Pare-feu de la machine : SSH d'abord (sinon on se coupe l'accès), puis HTTP, HTTPS et HTTP/3
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
sudo ufw status verbose

# 3. Docker (facultatif : le script l'installe s'il est absent)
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

# 4. Installation en une commande (voir ci-dessous)
```
Hors de la machine (pare-feu réseau, box, hyperviseur) : autoriser vers le serveur **443/tcp** et **80/tcp** (et 443/udp, facultatif), **22/tcp** depuis les postes d'administration seulement ; en sortie, le serveur doit joindre Internet en 443 (et 80 pour les dépôts Ubuntu), DNS et NTP. Liste détaillée des destinations : [`docs/INSTALLATION.md`](docs/INSTALLATION.md#2-flux-réseau-à-ouvrir).

### Une commande

Une commande sur une Ubuntu Server vierge : Docker est installé si besoin. **Guide pas à pas, flux et ports à ouvrir : [`docs/INSTALLATION.md`](docs/INSTALLATION.md).**

```bash
# Version de test compilée sur le serveur depuis la branche developpement (dépôt privé : jeton en lecture seule)
# a. Seule, puis coller le jeton (rien ne s'affiche) et Entrée
read -rsp "Jeton GitHub : " GH_TOKEN; echo

# b. Puis ce bloc
export GH_TOKEN
URL=https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh
printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh
sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement bash install.sh
unset GH_TOKEN; rm -f install.sh
```
- Version publiée (images signées) : même commande depuis la branche `production`, sans `VAEOM_REF`.
- Le script demande le domaine (ou l'IP), le mode de certificat et l'activation des mises à jour automatiques. Il génère les secrets (`/opt/vaeom/.env`, droits 600), démarre l'outil et affiche **une seule fois** les identifiants administrateur (identifiant, mot de passe, clé de récupération). Tutoriel : [`docs/tutoriels/premier-acces.md`](docs/tutoriels/premier-acces.md).

**Comptes** (inscription, création par l'admin, règles du mot de passe) : [`docs/tutoriels/comptes-utilisateurs.md`](docs/tutoriels/comptes-utilisateurs.md). **Aide en ligne (wiki utilisateurs et administrateurs)** : page **Aide** de l'application (touche `?`), sources dans [`apps/web/src/wiki/`](apps/web/src/wiki/accueil.md).

**Tableau de bord, étiquettes, rappels, absences, glisser-déposer, support** : décrits dans l'aide en ligne (wiki). Historique des versions : [`CHANGELOG.md`](CHANGELOG.md). **Équipes et droits** : [`docs/tutoriels/equipes-et-droits.md`](docs/tutoriels/equipes-et-droits.md). **Agenda, jours fériés, fuseau** : [`docs/tutoriels/agenda.md`](docs/tutoriels/agenda.md). Design : [`docs/design/REGLES.md`](docs/design/REGLES.md).

**Administration système** (installation détaillée, mots de passe perdus, comptes verrouillés, sauvegarde, restauration, dépannage) : [`docs/tutoriels/administration-systeme.md`](docs/tutoriels/administration-systeme.md).

## Mettre à jour
Rien à faire : l'outil vérifie au démarrage et toutes les 6 h, puis se met à jour vers la dernière version (sans passer par les versions intermédiaires). Le bouton **Mises à jour → Mettre à jour** est aussi disponible. En cas d'échec, l'ancienne version et la base sont restaurées automatiquement. Détails : [`docs/MISE-A-JOUR.md`](docs/MISE-A-JOUR.md).

## Sauvegarder
Volume Docker `vaeom_vaeom-data` (base SQLite et sauvegardes de migration) + `/opt/vaeom/.env`.

## Sécurité
OWASP Top 10 2025 et ASVS 5.0 niveau 2, chaque contrôle étant prouvé par un test ou un job CI : [`docs/securite/OWASP-TOP10.md`](docs/securite/OWASP-TOP10.md). Images signées (Sigstore), SBOM et provenance publiés à chaque version. Signalement : [`SECURITY.md`](SECURITY.md).

## Développer / tester en local (sans Docker)
Prérequis : Node 26 (`node -v`).
```bash
npm ci --ignore-scripts
npm run dev        # API :8080 + interface http://localhost:5173 (rechargement à chaud)
npm run verify     # lint (règles sécurité), types, tests, audit des dépendances
npm run build
```
1. Récupérer les identifiants admin (une seule fois) : `npm run premier-acces`.
2. Ouvrir http://localhost:5173 et se connecter.
3. Accès perdu : `npm run reset-admin` (demande la clé de récupération). Autre compte : `npm run reset-mdp -- <identifiant>`.
4. Base locale : `data/vaeom.db`. Pour repartir de zéro : arrêter, supprimer `data/`, relancer.

La page **Mises à jour** affiche une erreur en dev : l'updater n'existe qu'avec Docker.
Architecture et décisions : [`docs/adr/`](docs/adr/).
