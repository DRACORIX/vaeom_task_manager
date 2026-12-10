# Politique de sécurité

## Signaler une vulnérabilité
Ne pas ouvrir de ticket public. Utiliser **Security → Report a vulnerability** (signalement privé GitHub) sur le dépôt. Accusé de réception sous 72 h, correctif critique publié sous 7 jours.

## Versions prises en charge
| Version | Correctifs de sécurité |
|---|---|
| 0.21.0 (première version signée) et suivantes | oui |
| 0.15.1 à 0.20.2 | non : mettre à jour vers la dernière version (passage direct, sans étape intermédiaire), puis relancer `sudo bash install.sh` retéléchargé et vérifié par sa signature. Versions non signées : plus installables, même pour un retour arrière |
| 0.15.0 (jamais déployée) et versions Docker ≤ 0.14.4 | non : passer à l'installation native ([INSTALLATION.md](docs/INSTALLATION.md), annexe) |

Seule la dernière version publiée reçoit des correctifs. Mise à jour par le bouton **Mises à jour** de l'application, ou automatiquement si `AUTO_UPDATE=true` (désactivée par défaut) ; certaines versions demandent aussi de relancer `sudo bash install.sh` (la page *Mises à jour* le signale). Procédure : [docs/tutoriels/mise-a-jour.md](docs/tutoriels/mise-a-jour.md) ; fonctionnement : [docs/MISE-A-JOUR.md](docs/MISE-A-JOUR.md).

## Provenance et vérification des versions
Depuis la v0.15.0, il n'y a plus d'images : chaque serveur compile lui-même les tags `vX.Y.Z` du dépôt ([ADR-006](docs/adr/006-installation-native.md)).
- **Accès au dépôt sans aucun secret** (v0.15.1, [ADR-007](docs/adr/007-miroir-public-https.md)) : les serveurs lisent le dépôt **public** miroir `DRACORIX/vaeom_task_manager` en HTTPS anonyme, dans un environnement git fermé (`GIT_ALLOW_PROTOCOL=https`, configurations système et globale ignorées, options sensibles forcées en ligne de commande : `credential.helper` vide, `http.sslVerify=true`, ni fsmonitor ni hooks ; aucune question). Aucun jeton ni aucune clé n'est stocké sur le serveur.
- **Tags** (v0.22.0, [ADR-012](docs/adr/012-signature-facultative.md)) : un tag `vX.Y.Z` n'est installé que s'il est annoté, sur `production` et jamais déplacé. La signature (clé SSH sur clé matérielle FIDO2 listée dans `deploy/signataires-autorises`) n'est exigée que si une clé y est inscrite : **aucune ne l'est aujourd'hui**. L'updater et `install.sh` le vérifient **avant toute extraction ou compilation**, contre la copie de root `/etc/vaeom/signataires-autorises` posée par `install.sh` ; échec = refus. `install.sh` est lui-même signé (`install.sh.sig`) : procédure de vérification dans [docs/MISE-A-JOUR.md](docs/MISE-A-JOUR.md), « Vérifier install.sh », empreinte à comparer à une valeur reçue hors GitHub.
- **Miroir écrit par la CI seule** : job `miroir` de `release.yml` (signature du tag vérifiée par le job `signature`, commit du tag vérifié sur `production`, poussée jamais forcée, jeton éphémère d'une GitHub App limitée au miroir) ; rulesets du miroir : `production` et tags `v*` modifiables par la CI seulement, aucune autre branche.
- **Contrôles de cohérence** : le tag doit correspondre à la version de `package.json` (CI, `install.sh`, updater) ; versions avec suffixe refusées par `install.sh` ; tags jamais récupérés de force (un tag déplacé arrête l'installation) ; la version compilée doit annoncer exactement cette version au contrôle de santé, sinon retour arrière.
- **Séparation des privilèges** : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié (`install.sh` travaille sur son propre miroir du dépôt) ; le compte de mise à jour (`vaeom-maj`) n'a aucun accès aux données ; la base est restaurée par l'application elle-même après un retour arrière ([ADR-006](docs/adr/006-installation-native.md)).
- **Dépendances** : `npm ci --ignore-scripts` (aucun script d'installation de paquet exécuté) depuis un `package-lock.json` intègre, sous un compte de compilation dédié sans droit sur les versions ni les données ; `npm run build` sans réseau (v0.21.0) ; SBOM CycloneDX, générée dans un job CI en lecture seule par un outil verrouillé, signée (Sigstore), jointe à chaque release du dépôt privé et du miroir.
- **Mise à jour automatique** : appliquée seulement 72 h après la date signée du tag (le bouton reste immédiat) ; un seul compte en écriture sur le dépôt privé, tags jamais récupérés de force. Droits du dépôt, clé de signature et GitHub App : [docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md).

Vérifier à la main la version en service sur un serveur : `sudo vaeom version` (version, commit, dossier), à comparer au tag : `git rev-parse vX.Y.Z^{commit}`.

## Preuves de conformité
`docs/securite/OWASP-TOP10.md` (contrôle → test), `ASVS.md`, `MODELE-MENACES.md`, `EXCEPTIONS.md`.
