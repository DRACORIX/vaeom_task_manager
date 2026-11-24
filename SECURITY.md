# Politique de sécurité

## Signaler une vulnérabilité
Ne pas ouvrir de ticket public. Utiliser **Security → Report a vulnerability** (signalement privé GitHub) sur le dépôt. Accusé de réception sous 72 h, correctif critique publié sous 7 jours.

## Versions prises en charge
Seule la dernière version publiée reçoit des correctifs. Les installations se mettent à jour automatiquement (voir `docs/MISE-A-JOUR.md`).

## Provenance et vérification des versions
Depuis la v0.15.0, il n'y a plus d'images : chaque serveur compile lui-même les tags `vX.Y.Z` du dépôt ([ADR-006](docs/adr/006-installation-native.md)).
- **Accès au dépôt** par une clé de déploiement SSH propre au serveur, **en lecture seule**, générée par root dans `/etc/vaeom/deploy_key` (`root:vaeom-maj` 0640), révocable serveur par serveur (GitHub → Settings → Deploy keys). Aucun jeton GitHub n'est stocké sur le serveur.
- **Clés d'hôte de GitHub épinglées** (`/etc/vaeom/github_known_hosts`, root 0644, pour `[ssh.github.com]:443`, contrôlé contre les empreintes publiées par GitHub ; `ssh -F /dev/null`, `StrictHostKeyChecking=yes`, `UpdateHostKeys=no`, aucune configuration `~/.ssh`) : pas de confiance au premier contact.
- **Contrôles de cohérence** : le tag doit correspondre à la version de `package.json` (CI, `install.sh`, updater) ; versions avec suffixe refusées par `install.sh` ; tags jamais récupérés de force (un tag déplacé arrête l'installation) ; la version compilée doit annoncer exactement cette version au contrôle de santé, sinon retour arrière.
- **Séparation des privilèges** : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié (`install.sh` travaille sur son propre miroir du dépôt) ; le compte de mise à jour (`vaeom-maj`) n'a aucun accès aux données ; la base est restaurée par l'application elle-même après un retour arrière ([ADR-006](docs/adr/006-installation-native.md)).
- **Dépendances** : `npm ci --ignore-scripts` (aucun script d'installation de paquet exécuté) depuis un `package-lock.json` intègre ; SBOM CycloneDX, générée dans un job CI en lecture seule, jointe à chaque release GitHub.
- **Prévu en v0.15.1** : tags signés, vérifiés par l'updater et `install.sh` avant toute compilation. D'ici là : un seul compte en écriture sur le dépôt privé, tags jamais récupérés de force (rulesets indisponibles en dépôt privé GitHub Free). Droits du dépôt : [docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md).

Vérifier à la main la version en service sur un serveur : `sudo vaeom version` (version, commit, dossier), à comparer au tag : `git rev-parse vX.Y.Z^{commit}`.

## Preuves de conformité
`docs/securite/OWASP-TOP10.md` (contrôle → test), `ASVS.md`, `MODELE-MENACES.md`, `EXCEPTIONS.md`.
