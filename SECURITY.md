# Politique de sécurité

## Signaler une vulnérabilité
Ne pas ouvrir de ticket public. Utiliser **Security → Report a vulnerability** (signalement privé GitHub) sur le dépôt. Accusé de réception sous 72 h, correctif critique publié sous 7 jours.

## Versions prises en charge
| Version | Correctifs de sécurité |
|---|---|
| 0.19.2 (dernière publiée) | oui |
| 0.15.1 à 0.19.1 | non : mettre à jour vers la dernière version (passage direct, sans étape intermédiaire) |
| 0.15.0 (jamais déployée) et versions Docker ≤ 0.14.4 | non : passer à l'installation native ([INSTALLATION.md](docs/INSTALLATION.md), annexe) |

Seule la dernière version publiée reçoit des correctifs. Mise à jour par le bouton **Mises à jour** de l'application, ou automatiquement si `AUTO_UPDATE=true` (désactivée par défaut) ; certaines versions demandent aussi de relancer `sudo bash install.sh` (la page *Mises à jour* le signale). Procédure : [docs/tutoriels/mise-a-jour.md](docs/tutoriels/mise-a-jour.md) ; fonctionnement : [docs/MISE-A-JOUR.md](docs/MISE-A-JOUR.md).

## Provenance et vérification des versions
Depuis la v0.15.0, il n'y a plus d'images : chaque serveur compile lui-même les tags `vX.Y.Z` du dépôt ([ADR-006](docs/adr/006-installation-native.md)).
- **Accès au dépôt sans aucun secret** (v0.15.1, [ADR-007](docs/adr/007-miroir-public-https.md)) : les serveurs lisent le dépôt **public** miroir `DRACORIX/vaeom_task_manager` en HTTPS anonyme, dans un environnement git fermé (`GIT_ALLOW_PROTOCOL=https`, configurations système et globale ignorées, options sensibles forcées en ligne de commande : `credential.helper` vide, `http.sslVerify=true`, ni fsmonitor ni hooks ; aucune question). Aucun jeton ni aucune clé n'est stocké sur le serveur.
- **Miroir écrit par la CI seule** : job `miroir` de `release.yml` (commit du tag vérifié sur `production`, poussée jamais forcée, clé d'écriture dans le secret `MIROIR_CLE` exposée à ce seul step, clés d'hôte de GitHub épinglées) ; rulesets du miroir : `production` et tags `v*` modifiables par les clés de déploiement seulement, aucune autre branche.
- **Contrôles de cohérence** : le tag doit correspondre à la version de `package.json` (CI, `install.sh`, updater) ; versions avec suffixe refusées par `install.sh` ; tags jamais récupérés de force (un tag déplacé arrête l'installation) ; la version compilée doit annoncer exactement cette version au contrôle de santé, sinon retour arrière.
- **Séparation des privilèges** : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié (`install.sh` travaille sur son propre miroir du dépôt) ; le compte de mise à jour (`vaeom-maj`) n'a aucun accès aux données ; la base est restaurée par l'application elle-même après un retour arrière ([ADR-006](docs/adr/006-installation-native.md)).
- **Dépendances** : `npm ci --ignore-scripts` (aucun script d'installation de paquet exécuté) depuis un `package-lock.json` intègre ; SBOM CycloneDX, générée dans un job CI en lecture seule, jointe à chaque release GitHub.
- **Prévu dans une prochaine version** : tags signés, vérifiés par l'updater et `install.sh` avant toute compilation. D'ici là : un seul compte en écriture sur le dépôt privé, tags jamais récupérés de force (rulesets indisponibles en dépôt privé GitHub Free). Droits du dépôt : [docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md).

Vérifier à la main la version en service sur un serveur : `sudo vaeom version` (version, commit, dossier), à comparer au tag : `git rev-parse vX.Y.Z^{commit}`.

## Preuves de conformité
`docs/securite/OWASP-TOP10.md` (contrôle → test), `ASVS.md`, `MODELE-MENACES.md`, `EXCEPTIONS.md`.
