# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Déployé par Docker, conçu pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

Sur une **Ubuntu Server vierge** (22.04, 24.04 ou 26.04), connecté en SSH avec un compte `sudo`, **un seul script fait tout** :
1. système à jour (`apt full-upgrade`), outils de base, heure synchronisée ;
2. pare-feu `ufw` : port SSH détecté et gardé ouvert, puis 80/tcp, 443/tcp, 443/udp ;
3. Docker Engine et compose (dépôt officiel Docker) ;
4. application : secrets, compilation, HTTPS, **identifiants administrateur affichés une seule fois**.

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
- Jeton GitHub (dépôt privé) : *fine-grained*, limité au dépôt `task_manager`, **Contents : Read-only**, 7 jours. Il n'est conservé nulle part.
- Questions : adresse (Entrée = IP proposée) et certificat (Entrée = `internal`, seul choix possible pour une IP ou un nom interne).
- Relancer les mêmes commandes met à jour (données et secrets conservés).
- Version publiée (images signées) : même chose depuis la branche `production`, sans `VAEOM_REF`.

**Hors de la machine** (pare-feu réseau, hyperviseur) : autoriser vers le serveur **443/tcp** et **80/tcp** (443/udp facultatif), **22/tcp** depuis les postes d'administration seulement ; en sortie, Internet en 443 (et 80 pour les dépôts Ubuntu), DNS et NTP.

**Guide complet** (jeton pas à pas, flux détaillés, vérification, désinstallation, dépannage, étapes manuelles) : [`docs/INSTALLATION.md`](docs/INSTALLATION.md). Premier accès : [`docs/tutoriels/premier-acces.md`](docs/tutoriels/premier-acces.md).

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
