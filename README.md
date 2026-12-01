# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Installation **native** (systemd, sans Docker), conçue pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

Sur une **Ubuntu Server vierge** (24.04, 26.04 conseillée), connecté en SSH avec un compte `sudo`, **un seul script fait tout** :
1. système à jour (`apt full-upgrade`), outils de base, heure synchronisée ;
2. pare-feu `ufw` : port SSH détecté et gardé ouvert, puis **443/tcp seulement** ;
3. Node.js 26 (NodeSource) et Caddy (dépôt officiel) ;
4. comptes système `vaeom` et `vaeom-maj`, accès au dépôt public en **HTTPS, lecture seule, sans identifiant** ;
5. compilation sur le serveur, services systemd, HTTPS, **identifiants administrateur affichés une seule fois**.

```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
sudo bash install.sh
```
- **Aucun jeton, aucune clé** : le script et les sources viennent du dépôt **public** `DRACORIX/vaeom_task_manager` (miroir des versions publiées, alimenté par la CI seule), en HTTPS vers `github.com` (443/tcp). Aucune pause pendant l'installation.
- Le script installe la **dernière version publiée** (tag `vX.Y.Z`). Version précise : `sudo VAEOM_REF=vX.Y.Z bash install.sh`.
- Dépôts, droits et chaîne de publication : [docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md).
- Questions : adresse (Entrée = IP proposée), certificat (Entrée = `internal` ; `fichiers` pour un certificat fourni), autres adresses redirigées (IP, nom court).
- Garder `install.sh` : le relancer change l'adresse ou le certificat (configuration et données conservées) ; `--desinstaller` désinstalle. Le certificat se renouvelle aussi depuis l'interface (*Administration → Certificat*, [ADR-008](docs/adr/008-certificats-administration.md)).
- Les notes de version (`CHANGELOG.md`) disent en gras quand il faut **relancer `install.sh`** après une mise à jour (c'est le cas de la v0.18.0, de la v0.19.1, de la v0.19.2, de la v0.20.0 et de la v0.20.1 ; toujours avec le script retéléchargé). Depuis la v0.19.1, la page **Mises à jour** l'indique aussi (« Cette version demande aussi de relancer install.sh ») et la mise à jour automatique attend cette relance.

**Hors de la machine** (pare-feu réseau, hyperviseur) : autoriser vers le serveur **443/tcp** seulement, et **22/tcp** depuis les postes d'administration ; en sortie : DNS, NTP (123/udp et 4460/tcp, 443/tcp vers `ntp-bootstrap.ubuntu.com`, ou contrôleurs de domaine), dépôts Ubuntu, `deb.nodesource.com`, `dl.cloudsmith.io`, `github.com` et `raw.githubusercontent.com` (443/tcp, HTTPS), `registry.npmjs.org`. Aucun port 80, aucun UDP entrant, aucun sous-réseau interne créé (application et updater sur `127.0.0.1`).

Administration en console : `sudo vaeom statut`, `sudo vaeom version`, `sudo vaeom journaux [app|maj|caddy|certs] [-f] [-n N] [--since QUAND]`, `sudo vaeom maj-verifier`, `sudo vaeom maj-etat`, `sudo vaeom premier-acces`, `sudo vaeom reset-admin`, `sudo vaeom reset-mdp <identifiant>`.

**Guide complet** (flux détaillés, certificats, vérification, arborescence, désinstallation, dépannage, passage depuis Docker) : [`docs/INSTALLATION.md`](docs/INSTALLATION.md). Premier accès : [`docs/tutoriels/premier-acces.md`](docs/tutoriels/premier-acces.md).

**Comptes** (inscription, création par l'admin, règles du mot de passe) : [`docs/tutoriels/comptes-utilisateurs.md`](docs/tutoriels/comptes-utilisateurs.md). **Aide en ligne (wiki utilisateurs et administrateurs)** : page **Aide** de l'application (touche `?`), sources dans [`apps/web/src/wiki/`](apps/web/src/wiki/accueil.md).

**Tableau de bord, étiquettes, rappels, listes de contrôle, tâches récurrentes, archives, absences, glisser-déposer, support** : décrits dans l'aide en ligne (wiki). **Journal et export CSV ou JSON** (administrateur) : [`docs/tutoriels/administration-systeme.md`](docs/tutoriels/administration-systeme.md), § 4. Historique des versions : [`CHANGELOG.md`](CHANGELOG.md). **Équipes et droits** : [`docs/tutoriels/equipes-et-droits.md`](docs/tutoriels/equipes-et-droits.md). **Agenda, jours fériés, fuseau** : [`docs/tutoriels/agenda.md`](docs/tutoriels/agenda.md). Design : [`docs/design/REGLES.md`](docs/design/REGLES.md).

**Administration système** (installation détaillée, mots de passe perdus, comptes verrouillés, sauvegarde, restauration, dépannage) : [`docs/tutoriels/administration-systeme.md`](docs/tutoriels/administration-systeme.md).

## Mettre à jour
Le serveur suit les tags `vX.Y.Z` du dépôt : bouton **Mises à jour → Mettre à jour**, ou automatiquement toutes les 6 h si `AUTO_UPDATE=true` (directement vers la dernière version). La version est compilée sur le serveur, puis la bascule est atomique ; en cas d'échec du contrôle de santé, l'ancienne version revient automatiquement et l'application restaure elle-même sa base (le service de mise à jour n'a aucun accès aux données). Les migrations d'une mise à jour passent ou échouent ensemble (une seule transaction). Une fois la mise à jour validée, il n'y a plus de retour arrière automatique. Quand une version demande de relancer `sudo bash install.sh`, la page *Mises à jour* l'affiche et la mise à jour automatique attend. Pas à pas (sauvegarde, relance d'`install.sh`, vérifications, que faire en cas d'échec) : [`docs/tutoriels/mise-a-jour.md`](docs/tutoriels/mise-a-jour.md). Fonctionnement détaillé : [`docs/MISE-A-JOUR.md`](docs/MISE-A-JOUR.md).

## Sauvegarder
`/var/lib/vaeom` (base SQLite, sauvegardes de migration, avatars) + `/etc/vaeom` (configuration, jeton).

## Sécurité
OWASP Top 10 2025 et ASVS 5.0 niveau 2, chaque contrôle étant prouvé par un test ou un job CI : [`docs/securite/OWASP-TOP10.md`](docs/securite/OWASP-TOP10.md). Services systemd durcis, comptes séparés (le service de mise à jour n'accède pas aux données ; root n'agit jamais à travers un chemin d'un compte non privilégié ; le certificat déposé depuis l'interface passe par un composant root minimal qui revérifie tout), droits polkit limités, un seul port exposé ; sources lues en HTTPS anonyme sur un miroir public que seule la CI peut écrire (rulesets), aucun secret d'accès sur les serveurs ; SBOM publiée à chaque version. Signalement : [`SECURITY.md`](SECURITY.md).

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
Les pages http://localhost:5173/propositions/* (`apps/web/src/propositions/`) sont des maquettes interactives, à données fictives, pour valider un design avant de le développer : déclarées seulement en dev (`import.meta.env.DEV`), sans connexion ni appel à l'API, absentes du build de production.
Architecture et décisions : [`docs/adr/`](docs/adr/). Incidents d'installation et de mise à jour (diagnostic, cause, garde-fous) : [`docs/exploitation/INCIDENTS.md`](docs/exploitation/INCIDENTS.md).
