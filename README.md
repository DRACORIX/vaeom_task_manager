# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Installation **native** (systemd, sans Docker), conçue pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

Sur une **Ubuntu Server vierge** (24.04, 26.04 conseillée), connecté en SSH avec un compte `sudo`, **un seul script fait tout** :
1. système à jour (`apt full-upgrade`), outils de base, heure synchronisée ;
2. pare-feu `ufw` : port SSH détecté et gardé ouvert, puis **443/tcp seulement** ;
3. Node.js 26 (NodeSource) et Caddy (dépôt officiel) ;
4. comptes système `vaeom` et `vaeom-maj`, **clé de déploiement** en lecture seule pour accéder au dépôt ;
5. compilation sur le serveur, services systemd, HTTPS, **identifiants administrateur affichés une seule fois**.

```bash
# a. Seule, puis coller le jeton (rien ne s'affiche) et Entrée
read -rsp "Jeton GitHub : " GH_TOKEN; echo

# b. Puis ce bloc
URL=https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy/install.sh
printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh
unset GH_TOKEN
sudo bash install.sh
```
- Jeton GitHub (dépôt privé) : *fine-grained*, limité au dépôt `task_manager`, **Contents : Read-only**, 7 jours. Il ne sert **qu'à télécharger `install.sh`** : le script ne le demande pas, ne le stocke pas et n'en a plus besoin ensuite. Révoquez-le après l'installation.
- **Pause pendant l'installation** : le script affiche la clé publique du serveur. L'ajouter dans GitHub : dépôt → **Settings → Deploy keys → Add deploy key**, **lecture seule** (ne pas cocher *Allow write access*), puis appuyer sur Entrée. Le serveur accède ensuite seul au dépôt (SSH par `ssh.github.com:443`).
- Le script installe la **dernière version publiée** (tag `vX.Y.Z`). Version de test : `sudo VAEOM_REF=developpement bash install.sh`.
- Droits du dépôt et chaîne de publication (branches, tags, clés, jetons) : [docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md).
- Questions : adresse (Entrée = IP proposée), certificat (Entrée = `internal` ; `fichiers` pour un certificat fourni), autres adresses redirigées (IP, nom court).
- Garder `install.sh` : le relancer met à jour une version de test, change l'adresse ou le certificat (configuration, clé et données conservées) ; `--desinstaller` désinstalle.

**Hors de la machine** (pare-feu réseau, hyperviseur) : autoriser vers le serveur **443/tcp** seulement, et **22/tcp** depuis les postes d'administration ; en sortie : DNS, NTP (123/udp et 4460/tcp, 443/tcp vers `ntp-bootstrap.ubuntu.com`, ou contrôleurs de domaine), dépôts Ubuntu, `deb.nodesource.com`, `dl.cloudsmith.io`, `ssh.github.com:443`, `github.com`, `raw.githubusercontent.com`, `registry.npmjs.org`. Aucun port 80, aucun UDP entrant, aucun sous-réseau interne créé (application et updater sur `127.0.0.1`).

Administration en console : `sudo vaeom statut`, `sudo vaeom journaux [app|maj|caddy] [-f] [-n N] [--since QUAND]`, `sudo vaeom premier-acces`, `sudo vaeom reset-admin`, `sudo vaeom reset-mdp <identifiant>`.

**Guide complet** (jeton pas à pas, clé de déploiement, flux détaillés, certificats, vérification, arborescence, désinstallation, dépannage, passage depuis Docker) : [`docs/INSTALLATION.md`](docs/INSTALLATION.md). Premier accès : [`docs/tutoriels/premier-acces.md`](docs/tutoriels/premier-acces.md).

**Comptes** (inscription, création par l'admin, règles du mot de passe) : [`docs/tutoriels/comptes-utilisateurs.md`](docs/tutoriels/comptes-utilisateurs.md). **Aide en ligne (wiki utilisateurs et administrateurs)** : page **Aide** de l'application (touche `?`), sources dans [`apps/web/src/wiki/`](apps/web/src/wiki/accueil.md).

**Tableau de bord, étiquettes, rappels, absences, glisser-déposer, support** : décrits dans l'aide en ligne (wiki). Historique des versions : [`CHANGELOG.md`](CHANGELOG.md). **Équipes et droits** : [`docs/tutoriels/equipes-et-droits.md`](docs/tutoriels/equipes-et-droits.md). **Agenda, jours fériés, fuseau** : [`docs/tutoriels/agenda.md`](docs/tutoriels/agenda.md). Design : [`docs/design/REGLES.md`](docs/design/REGLES.md).

**Administration système** (installation détaillée, mots de passe perdus, comptes verrouillés, sauvegarde, restauration, dépannage) : [`docs/tutoriels/administration-systeme.md`](docs/tutoriels/administration-systeme.md).

## Mettre à jour
Le serveur suit les tags `vX.Y.Z` du dépôt : bouton **Mises à jour → Mettre à jour**, ou automatiquement toutes les 6 h si `AUTO_UPDATE=true` (directement vers la dernière version). La version est compilée sur le serveur, puis la bascule est atomique ; en cas d'échec du contrôle de santé, l'ancienne version revient automatiquement et l'application restaure elle-même sa base (le service de mise à jour n'a aucun accès aux données). Version de test : relancer `install.sh`. Détails : [`docs/MISE-A-JOUR.md`](docs/MISE-A-JOUR.md).

## Sauvegarder
`/var/lib/vaeom` (base SQLite, sauvegardes de migration, avatars) + `/etc/vaeom` (configuration, jeton, clé de déploiement).

## Sécurité
OWASP Top 10 2025 et ASVS 5.0 niveau 2, chaque contrôle étant prouvé par un test ou un job CI : [`docs/securite/OWASP-TOP10.md`](docs/securite/OWASP-TOP10.md). Services systemd durcis, comptes séparés (le service de mise à jour n'accède pas aux données ; root n'agit jamais à travers un chemin d'un compte non privilégié), droits polkit limités, un seul port exposé ; sources récupérées par clé de déploiement en lecture seule, clés d'hôte GitHub épinglées ; SBOM publiée à chaque version. Signalement : [`SECURITY.md`](SECURITY.md).

## Développer / tester en local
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

La page **Mises à jour** affiche une erreur en dev : l'updater n'est installé que sur le serveur (`vaeom-maj.service`).
Architecture et décisions : [`docs/adr/`](docs/adr/).
