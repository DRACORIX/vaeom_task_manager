# ADR-007 : sources récupérées en HTTPS anonyme depuis un miroir public

## Statut
Acceptée (2026-11-24), v0.15.1. Remplace la partie « clé de déploiement SSH » de l'[ADR-006](006-installation-native.md) ; le reste de l'ADR-006 s'applique.

Amendée le 2026-12-03 (audit de sécurité, S-01 à S-03) : écriture sur le miroir par une **GitHub App** à jeton éphémère au lieu de la clé de déploiement `MIROIR_CLE` ; tags **signés** (clé SSH sur clé FIDO2) vérifiés par la CI puis par chaque serveur ; SBOM signée et publiée aussi sur le miroir. Procédures : [DEPOT-GITHUB.md](../DEPOT-GITHUB.md).

## Contexte
- La v0.15.0 prévoyait que chaque serveur suive les tags du dépôt **privé** par SSH sur le port 443, avec une clé de déploiement en lecture seule propre au serveur (elle n'a été déployée sur aucun serveur).
- Sur certains réseaux, le pare-feu inspecte le 443 et **coupe SSH** (`kex_exchange_identification: Connection reset by peer`) : aucune installation ni mise à jour possible, et l'ouverture d'une exception SSH est rarement acceptée.
- HTTPS vers `github.com` est en revanche presque toujours autorisé. Un dépôt privé en HTTPS exigerait un jeton sur chaque serveur.
- Les serveurs n'ont besoin que de **lire** : jamais d'envoi.

## Décision
- **Deux dépôts** : `DRACORIX/task_manager` (privé, travail : `developpement`, `production`, tags) et **`DRACORIX/vaeom_task_manager` (public, miroir)** qui ne porte que `production` et les tags `vX.Y.Z`.
- **Le miroir n'est alimenté que par la CI** : job `miroir` de `release.yml`, après la release. Il vérifie que le commit du tag est sur `production` (garde-fou contre l'erreur, voir Conséquences), puis pousse `production` et le tag en une seule opération (`--atomic`, jamais `--force`) en HTTPS vers `github.com`, avec un **jeton éphémère** de la GitHub App du miroir (installée sur le seul miroir, `contents: write`, révoqué en fin de job ; secrets `MIROIR_APP_ID` et `MIROIR_APP_CLE` dans l'environnement `miroir`), et crée la release du miroir (`install.sh`, SBOM signée). Aucun npm ni cache ; seul le `release.yml` du commit tagué est exécuté (d'où un garde-fou, pas une barrière). Avant tout cela, le job `signature` refuse un tag léger, non signé ou signé par une clé absente de `deploy/signataires-autorises`.
  - *Jusqu'au 2026-12-03 : clé de déploiement SSH en écriture (secret `MIROIR_CLE`), clé permanente lisible par tout workflow du dépôt privé (constat S-03 de l'audit).*
- **Rulesets du miroir** (gratuits en dépôt public) : `production` (suppression, poussée non rapide, toute mise à jour interdites ; contournement : clés de déploiement seulement), tags `v*` (création, modification, suppression interdites ; même contournement ; contournement transféré des clés de déploiement à la GitHub App), création de toute autre branche interdite. Issues, wiki, projets, Actions désactivés.
- **Serveurs** : `install.sh` et l'updater récupèrent `https://github.com/DRACORIX/vaeom_task_manager.git` **sans aucun identifiant**, dans un environnement git fermé : `GIT_TERMINAL_PROMPT=0`, `GIT_ALLOW_PROTOCOL=https`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GCM_INTERACTIVE=never` (configurations système et globale ignorées), options sensibles forcées en ligne de commande (`-c credential.helper= -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null`). `REPO_URL` de l'updater validé strictement (`https://hôte/propriétaire/dépôt`). Tags jamais récupérés de force (inchangé).
- `install.sh` refuse une cible antérieure à 0.15.1.

## Conséquences
- **[+]** Plus aucun secret d'accès aux sources sur les serveurs : rien à générer, à ajouter dans GitHub ni à révoquer ; plus de pause pendant l'installation.
- **[+]** Un seul flux sortant pour les sources : `github.com` en 443/tcp HTTPS, compatible avec les pare-feu qui inspectent le 443.
- **[+]** Rulesets disponibles sur le miroir public : seule la CI peut écrire `production` et les tags ; un second jeu de règles sans contournement empêche la CI, l'App ou un secret volé de déplacer ou supprimer un tag publié ou de forcer `production`. Le propriétaire du compte peut toutefois modifier ou supprimer ces rulesets : contre une compromission du compte, la barrière est la signature des tags vérifiée par les serveurs.
- **[+]** `install.sh` se télécharge sans jeton (`raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`).
- **[-]** Le code publié est lisible par tous (versions publiées seulement ; le travail en cours reste privé). Aucun secret n'est dans le dépôt (gitleaks en CI).
- **[+]** Intégrité des sources = **signature du tag** (clé FIDO2 hors de GitHub) vérifiée par l'updater et `install.sh` avant toute compilation, en plus de TLS vers `github.com` et des rulesets du miroir. Une inspection TLS acceptée par le serveur ou un compte GitHub compromis ne suffit plus à faire installer une version.
- **[-]** Les contrôles « tag sur `production` » et « signature du tag » de la CI vivent dans le `release.yml` du commit tagué : ils évitent une erreur de manipulation mais **ne protègent pas** contre un compte développeur compromis. En offre GitHub gratuite, l'environnement `miroir` n'est pas disponible en dépôt privé : la clé privée de l'App est alors un secret du dépôt, lisible par tout workflow (elle ne donne qu'un jeton limité au contenu du miroir). Barrière réelle : tags signés vérifiés par les serveurs.
- **[-]** Compromission de la clé privée de l'App : écriture possible sur le miroir dans les limites des rulesets, mais aucun serveur n'installe un tag non signé. Nouvelle clé dans l'App, secret remplacé, ancienne clé supprimée ; en urgence, installation suspendue (DEPOT-GITHUB.md, section 4).
- **[-]** Une branche de test (`developpement`) n'est plus installable depuis le miroir : tests sur un tag publié, ou par `VAEOM_REPO` vers un autre dépôt public.

## Alternatives écartées
1. **Faire ouvrir SSH vers GitHub sur le port 443** sans inspection : dépend de chaque réseau client, souvent refusé.
2. **HTTPS sur le dépôt privé avec un jeton par serveur** : un secret par serveur, à durée limitée (jetons *fine-grained*), à renouveler sur des centaines d'installations.
3. **Rendre public le dépôt de travail** : publierait le travail en cours et les branches non auditées.
