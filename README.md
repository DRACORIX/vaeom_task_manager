# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Déployé par Docker, conçu pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

Une commande sur une Ubuntu Server vierge : Docker est installé si besoin. **Guide pas à pas, flux et ports à ouvrir : [`docs/INSTALLATION.md`](docs/INSTALLATION.md).**

```bash
# Version de test compilée sur le serveur depuis la branche developpement (dépôt privé : jeton en lecture seule)
read -rsp "Jeton GitHub : " GH_TOKEN; echo; export GH_TOKEN; printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh | sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement bash; unset GH_TOKEN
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
