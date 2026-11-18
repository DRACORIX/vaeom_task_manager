# Vaeom Task Manager

Gestionnaire de tâches auto-hébergé, sécurisé et mis à jour automatiquement. Déployé par Docker, conçu pour des centaines d'installations indépendantes (Ubuntu Server en priorité).

## Installer (serveur Ubuntu)

Prérequis : [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) avec le plugin compose, ports 80 et 443 ouverts.

```bash
curl -fsSL -H "Authorization: token <JETON>" -H "Accept: application/vnd.github.raw" \
  https://raw.githubusercontent.com/DRACORIX/task_manager/main/deploy/install.sh -o install.sh
sudo bash install.sh
```
- Dépôt privé : `<JETON>` = jeton GitHub classique avec les droits `repo` (lecture) et `read:packages`. Une fois le dépôt public, il ne faut plus de jeton.
- Le script demande le domaine (ou l'IP), le mode de certificat et l'activation des mises à jour automatiques. Il génère les secrets (`/opt/vaeom/.env`, droits 600), démarre l'outil et affiche le **jeton d'installation** pour créer le compte administrateur sur `https://<domaine>`.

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
1. Ouvrir http://localhost:5173 → écran d'installation.
2. Jeton d'installation (dev uniquement) : `dev-setup-token-dev-setup-token-0000`. Choisir un identifiant et un mot de passe (≥ 12 caractères).
3. Base locale : `data/vaeom.db`. Pour repartir de zéro, supprimer `data/`.

La page **Mises à jour** affiche une erreur en dev : l'updater n'existe qu'avec Docker.
Architecture et décisions : [`docs/adr/`](docs/adr/). Instructions pour l'IA : [`CLAUDE.md`](CLAUDE.md).
