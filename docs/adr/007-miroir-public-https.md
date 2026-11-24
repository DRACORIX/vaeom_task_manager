# ADR-007 : sources récupérées en HTTPS anonyme depuis un miroir public

## Statut
Acceptée (2026-11-24), v0.15.1. Remplace la partie « clé de déploiement SSH » de l'[ADR-006](006-installation-native.md) ; le reste de l'ADR-006 s'applique.

## Contexte
- La v0.15.0 prévoyait que chaque serveur suive les tags du dépôt **privé** par SSH sur le port 443, avec une clé de déploiement en lecture seule propre au serveur (elle n'a été déployée sur aucun serveur).
- Sur certains réseaux, le pare-feu inspecte le 443 et **coupe SSH** (`kex_exchange_identification: Connection reset by peer`) : aucune installation ni mise à jour possible, et l'ouverture d'une exception SSH est rarement acceptée.
- HTTPS vers `github.com` est en revanche presque toujours autorisé. Un dépôt privé en HTTPS exigerait un jeton sur chaque serveur.
- Les serveurs n'ont besoin que de **lire** : jamais d'envoi.

## Décision
- **Deux dépôts** : `DRACORIX/task_manager` (privé, travail : `developpement`, `production`, tags) et **`DRACORIX/vaeom_task_manager` (public, miroir)** qui ne porte que `production` et les tags `vX.Y.Z`.
- **Le miroir n'est alimenté que par la CI** : job `miroir` de `release.yml`, après la release. Il vérifie que le commit du tag est sur `production` (garde-fou contre l'erreur, voir Conséquences), puis pousse `production` et le tag en une seule opération (`--atomic`, jamais `--force`) par SSH vers `github.com`, avec une clé de déploiement **en écriture** du miroir (secret `MIROIR_CLE`, exposé à ce seul step) et les clés d'hôte de GitHub épinglées. Aucun npm ni cache ; seul le `release.yml` du commit tagué est exécuté (d'où un garde-fou, pas une barrière).
- **Rulesets du miroir** (gratuits en dépôt public) : `production` (suppression, poussée non rapide, toute mise à jour interdites ; contournement : clés de déploiement seulement), tags `v*` (création, modification, suppression interdites ; même contournement), création de toute autre branche interdite. Issues, wiki, projets, Actions désactivés.
- **Serveurs** : `install.sh` et l'updater récupèrent `https://github.com/DRACORIX/vaeom_task_manager.git` **sans aucun identifiant**, dans un environnement git fermé : `GIT_TERMINAL_PROMPT=0`, `GIT_ALLOW_PROTOCOL=https`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GCM_INTERACTIVE=never` (configurations système et globale ignorées), options sensibles forcées en ligne de commande (`-c credential.helper= -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null`). `REPO_URL` de l'updater validé strictement (`https://hôte/propriétaire/dépôt`). Tags jamais récupérés de force (inchangé).
- `install.sh` refuse une cible antérieure à 0.15.1.

## Conséquences
- **[+]** Plus aucun secret d'accès aux sources sur les serveurs : rien à générer, à ajouter dans GitHub ni à révoquer ; plus de pause pendant l'installation.
- **[+]** Un seul flux sortant pour les sources : `github.com` en 443/tcp HTTPS, compatible avec les pare-feu qui inspectent le 443.
- **[+]** Rulesets disponibles sur le miroir public : seule la CI peut écrire `production` et les tags ; un second jeu de règles sans contournement empêche quiconque, CI comprise, de déplacer ou supprimer un tag publié ou de forcer `production`.
- **[+]** `install.sh` se télécharge sans jeton (`raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`).
- **[-]** Le code publié est lisible par tous (versions publiées seulement ; le travail en cours reste privé). Aucun secret n'est dans le dépôt (gitleaks en CI).
- **[-]** Intégrité des sources = TLS vers `github.com` (autorités du système) + rulesets du miroir + secret `MIROIR_CLE`. Une inspection TLS acceptée par le serveur (autorité d'entreprise installée) pourrait modifier le flux : tags signés vérifiés par l'updater et `install.sh` toujours prévus (voir [EXCEPTIONS](../securite/EXCEPTIONS.md)).
- **[-]** Le contrôle « tag sur `production` » vit dans le `release.yml` du commit tagué : il évite une erreur de manipulation mais **ne protège pas** contre un compte développeur compromis, qui pousserait un tag dont le `release.yml` saute ce contrôle ; `MIROIR_CLE` est lisible par tout workflow du dépôt privé et les environnements protégés ne sont pas disponibles en dépôt privé GitHub Free. Barrière réelle : compte unique avec double authentification sur le dépôt privé, puis tags signés vérifiés par les serveurs (prochaine version).
- **[-]** Compromission du secret `MIROIR_CLE` : écriture possible sur le miroir dans les limites des rulesets (contournement autorisé aux clés de déploiement). À révoquer et remplacer aussitôt (Settings → Deploy keys du miroir, secret Actions du dépôt privé).
- **[-]** Une branche de test (`developpement`) n'est plus installable depuis le miroir : tests sur un tag publié, ou par `VAEOM_REPO` vers un autre dépôt public.

## Alternatives écartées
1. **Faire ouvrir SSH vers GitHub sur le port 443** sans inspection : dépend de chaque réseau client, souvent refusé.
2. **HTTPS sur le dépôt privé avec un jeton par serveur** : un secret par serveur, à durée limitée (jetons *fine-grained*), à renouveler sur des centaines d'installations.
3. **Rendre public le dépôt de travail** : publierait le travail en cours et les branches non auditées.
