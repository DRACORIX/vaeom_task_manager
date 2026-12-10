# Dépôts GitHub : droits et chaîne de publication

Deux dépôts ([ADR-007](adr/007-miroir-public-https.md)) :

| Dépôt | Visibilité | Contenu | Écrit par |
|---|---|---|---|
| `DRACORIX/task_manager` | Privé | Travail : `developpement`, `production`, tags `vX.Y.Z`, CI | Le développeur |
| `DRACORIX/vaeom_task_manager` | **Public**, miroir | `production`, tags `vX.Y.Z` et releases seulement | **La CI seule** (job `miroir`, GitHub App) |

Les serveurs lisent le miroir public en **HTTPS anonyme** : ni jeton, ni clé de déploiement. Ils n'installent qu'un tag **signé par une clé autorisée** (section 5) : une compromission de GitHub ne suffit plus à leur faire exécuter du code.

## 1. Chaîne de publication

```
developpement ─CI─▶ production ─▶ tag signé vX.Y.Z ─▶ release.yml : signature ▶ verify ▶ sbom ▶ sbom-signature ▶ github-release ▶ miroir ─▶ serveurs
  (privé)         avance rapide   (clé FIDO2,                    (dépôt privé)                                          GitHub App,     git en HTTPS,
                  version auditée  validation humaine)                                                                  jeton éphémère  tag vérifié
```

1. **`developpement`** : branche de travail. Chaque envoi lance `ci.yml` (tests, lint, types, audit npm, gitleaks, CodeQL, Semgrep, shellcheck, format des clés de signature, application native démarrée sur 127.0.0.1, ZAP).
2. **`production`** (branche par défaut) : avance **uniquement en avance rapide** depuis `developpement`, à une version finale **auditée** dont la CI est verte.
3. **Recette locale** : le responsable teste la version sur son poste (`npm run dev`, ou le serveur compilé) comme un utilisateur indépendant. **Aucun tag tant qu'elle n'est pas validée** : `production` peut avancer sans rien publier, seul le tag déclenche la publication sur le dépôt public.
4. **Tag `vX.Y.Z` annoté** (signé si une clé est inscrite, section 5) sur le commit de `production`, après validation de la recette (validation humaine). `release.yml` :
   - `signature` : **en premier**. Tag léger, ou nom inscrit différent = arrêt. Si `deploy/signataires-autorises` contient une clé : tag non signé ou signé par une clé absente, `deploy/install.sh.sig` absente ou ne correspondant plus = arrêt. Sans clé : signature non exigée ([ADR-012](adr/012-signature-facultative.md)) ;
   - `verify` : CI complète rejouée sur le commit tagué ;
   - `sbom` (lecture seule) : tag = `package.json`, SBOM CycloneDX générée par un outil verrouillé (`.github/sbom/package-lock.json`) ;
   - `sbom-signature` : SBOM signée par Sigstore (identité du workflow, sans clé à garder), sans checkout ni npm ;
   - `github-release` : release du dépôt privé (notes, `install.sh`, SBOM et sa signature).
5. **Job `miroir`** : vérifie que le commit du tag est sur `production` (garde-fou contre l'erreur, voir section 3), puis pousse `production` et le tag vers `DRACORIX/vaeom_task_manager` en SSH avec la clé de déploiement `MIROIR_CLE` (clés d'hôte de GitHub épinglées, effacée en fin de job), en une seule opération (`--atomic`, jamais `--force` ni refspec `+`). Sans npm, sans cache. La SBOM signée reste dans la release du dépôt privé.
6. **Serveurs** : `install.sh` et l'updater récupèrent `https://github.com/DRACORIX/vaeom_task_manager.git` (environnement git fermé, aucun identifiant), **vérifient le tag** (annoté, sur `production`, jamais déplacé ; signature exigée si leur fichier de clés, posé par `install.sh` et propriété de root, en contient une), puis compilent, basculent, contrôlent la santé, reviennent en arrière si besoin. Détails : [MISE-A-JOUR.md](MISE-A-JOUR.md).

Commandes du développeur, dans Git Bash (après `npm run verify` vert et CHANGELOG à jour ; configuration de la signature : section 5) :
```bash
git push origin developpement              # attendre la CI verte
git push origin developpement:production   # avance rapide uniquement (refusée sinon)
git fetch origin                           # puis vérifier : origin/production = le commit voulu
git tag -s vX.Y.Z -m "vX.Y.Z" origin/production   # tag annoté SIGNÉ (code PIN + contact sur la clé FIDO2)
git verify-tag vX.Y.Z                      # doit afficher « Good "git" signature »
git push origin vX.Y.Z                     # déclenche la release, puis le miroir
```
- **Ordre impératif** : le tag se pose **après** l'avance de `production`. Posé avant, il viserait l'ancien commit : ne pas le pousser, le supprimer en local (`git tag -d vX.Y.Z`) et recommencer. Contrôle : `git rev-parse --short vX.Y.Z^{commit}` = `git rev-parse --short origin/production`.
- Durée de la release : 10 à 12 min (la CI complète est rejouée sur le commit tagué ; le job `miroir` passe en dernier). Le dépôt public reste vide ou à la version précédente jusque-là : c'est normal, rien ne peut y être poussé à la main (rulesets).
- Dépôt public neuf et vide : **ignorer** le bloc « …or create a new repository » proposé par GitHub (`git init`, branche `main`) ; le premier passage du job `miroir` y crée `production` (branche par défaut) et le tag.

Téléchargement de l'installateur, sans jeton (et de sa signature, voir section 6) :
```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh.sig
```

## 2. Droits

| Qui / quoi | Droit | Où |
|---|---|---|
| Développeur (`DRACORIX`) | Seul compte en écriture sur le dépôt privé (propriétaire, aucun collaborateur), double authentification. Sur le poste : jeton `gh` **à portée fine** (dépôt privé seul, sans Administration, section 7) | Dépôt privé |
| Clé de signature des versions | **Aucune pour l'instant** (ADR-012). Si elle est créée : clé SSH **sur clé matérielle FIDO2** (code PIN et contact exigés), hors de GitHub ; sa partie publique dans `deploy/signataires-autorises` | Poste du développeur, clé physique |
| CI (job `miroir`) | **Seule à écrire sur le miroir** : clé de déploiement du miroir (écriture), partie privée dans le secret `MIROIR_CLE` du dépôt privé | Miroir : Settings → Deploy keys ; privé : Settings → Secrets |
| CI (job `sbom-signature`) | Jeton OIDC (`id-token: write`) pour la signature Sigstore de la SBOM, sans checkout ni npm | aucun secret |
| Serveurs Vaeom | Lecture anonyme du miroir en HTTPS ; **aucun secret** ; fichier de clés autorisées propriété de root | aucun |
| Workflows GitHub Actions | `GITHUB_TOKEN` en **lecture seule** par défaut ; seul `github-release` a `contents: write` ; `miroir` n'a que `contents: read` (checkout du dépôt privé) | Settings → Actions → General |
| Actions tierces | Épinglées par **SHA complet**, vérifié contre le tag amont (exigé par le réglage du dépôt) ; outils lancés hors action épinglés par empreinte (section 8) | Settings → Actions → General |

Aucun jeton GitHub ni aucune clé n'est stocké sur les serveurs. Aucune alerte GitHub (Dependabot, Code scanning) n'est activée : les contrôles tournent dans la CI.

## 3. Protection des branches et des tags

**Miroir public `DRACORIX/vaeom_task_manager`** (rulesets) :
- branche `production` : suppression, poussée non rapide et toute mise à jour interdites ; contournement : la GitHub App du miroir seulement ;
- tags `v*` : création, modification et suppression interdites ; contournement : la GitHub App du miroir seulement ;
- création de toute autre branche interdite ;
- issues, wiki, projets, Actions, alertes Dependabot et signalement privé désactivés.

Seule la CI publie donc sur le miroir. Un second jeu de règles, **sans aucun contournement** (pas même la GitHub App), interdit la suppression et la poussée forcée de `production`, ainsi que la modification et la suppression des tags `v*` : ni la CI, ni un jeton de l'App, ni une clé volée ne peuvent déplacer ou supprimer un tag publié. **Limite** : le miroir appartient à un compte personnel, et son propriétaire peut modifier ou supprimer ces rulesets, puis déplacer un tag. Les rulesets protègent contre une erreur et contre un secret de CI volé, **pas contre une compromission du compte `DRACORIX`** : la barrière contre ce cas est la signature des tags, faite hors de GitHub (clé FIDO2) et vérifiée par chaque serveur avant toute compilation.

**Dépôt privé** : rulesets indisponibles en offre GitHub Free. **La barrière réelle est le compte** (un seul compte en écriture, double authentification) **puis la signature des tags** vérifiée par les serveurs. `production` avance en avance rapide seulement (jamais `--force`). Le refus d'un tag hors de `production` par le job `miroir`, comme la vérification de signature faite par la CI, est un **garde-fou contre l'erreur de manipulation**, pas une protection : ces contrôles vivent dans le `release.yml` et le `deploy/signataires-autorises` du commit tagué, qu'un compte compromis pourrait modifier.

**Serveurs** : l'updater et `install.sh` vérifient la signature du tag avec **leur** fichier de clés (posé par `install.sh`, root) avant toute compilation ; ils ne récupèrent **jamais un tag de force** (un tag déplacé arrête la vérification) ; tag = `package.json` contrôlé ; versions avec suffixe refusées ; contrôle de santé et retour arrière automatique.

## 4. Réglages appliqués

- Dépôt privé : branche par défaut `production` ; `GITHUB_TOKEN` en lecture seule, approbation de demandes de fusion interdite, épinglage SHA exigé ; projets et wiki désactivés ; tag `archive-docker-v0.14.4` (dernière version Docker, ignoré par l'updater) ; environnement `miroir` (section 6).
- Miroir : branche par défaut `production` (créée par le premier passage du job `miroir`) ; rulesets ci-dessus.
- Compromission supposée de la clé privée de l'App : App → Private keys → **Generate a private key**, remplacer `MIROIR_APP_CLE`, puis **Delete** l'ancienne clé. En urgence : suspendre l'installation de l'App sur le miroir (Settings → Applications → Configure → Suspend) ; plus rien ne peut écrire sur le miroir jusqu'à sa reprise.
- Compromission supposée de la clé de signature : retirer sa ligne de `deploy/signataires-autorises` et publier une version signée par la clé de secours ; sur chaque serveur, `sudo bash install.sh` (retéléchargé) met à jour le fichier de root.

## 5. Versions signées (clé SSH sur clé FIDO2)

> **État au 2026-12-10 ([ADR-012](adr/012-signature-facultative.md))** : aucune clé n'est inscrite dans `deploy/signataires-autorises`, la signature des versions n'est donc **pas exigée** (tag annoté sur `production` suffit) et le miroir est écrit par la clé de déploiement `MIROIR_CLE`. Ce qui suit décrit le fonctionnement dès qu'une clé est inscrite.

Une version n'est installée par un serveur que si son tag est **annoté et signé** par une clé de `deploy/signataires-autorises` (format `allowed_signers` d'OpenSSH). La CI refuse un tag sur lequel ce fichier est vide, et n'admet que des clés FIDO2 (`sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com`).

**Créer la clé** (une fois, puis une seconde sur une autre clé physique, gardée à part, pour la rotation et le secours). Sous Windows, utiliser l'OpenSSH de Windows (version 8.9 ou plus, `ssh -V`), qui sait dialoguer avec une clé FIDO2 :
```bash
/c/Windows/System32/OpenSSH/ssh-keygen.exe -t ed25519-sk -O resident -O verify-required \
  -O application=ssh:vaeom-signature -C "vaeom-signature-AAAA-MM" -f ~/.ssh/vaeom_signature_sk
```
- `resident` : la clé vit dans la clé physique (récupérable sur un autre poste par `ssh-keygen -K`) ; `verify-required` : chaque signature demande le **code PIN** en plus du contact.
- Choisir un code PIN de la clé FIDO2 s'il n'existe pas (outil du fabricant). Le fichier `~/.ssh/vaeom_signature_sk` n'est qu'une poignée : sans la clé physique et son code, il ne signe rien.

**Déclarer la clé publique** dans `deploy/signataires-autorises` (une ligne par clé, commentaires `#` admis), puis la publier dans une version (commit sur `developpement`, CI verte) :
```
vaeom-publication namespaces="git,vaeom-install" sk-ssh-ed25519@openssh.com AAAA...  vaeom-signature-AAAA-MM
```
Contrôle local du fichier : `bash .github/scripts/signataires.sh --exiger deploy/signataires-autorises`.

Recopier le fichier à l'identique dans la fonction `signataires_embarques` d'`install.sh` (test `signataires.test.ts`). **Première clé, tant que la v0.21.0 n'est pas publiée** : ajouter la clé change l'empreinte de `deploy/`, mais `DEPLOY_VERSION` reste à **5** (aucun serveur n'a encore reçu la 5). Recalculer seulement l'empreinte `"5"` de `apps/updater/test/deploy-empreintes.json` : `npx vitest run apps/updater/test/deploy-version.test.ts` échoue et donne la valeur (ignorer sa consigne de passer à 6). Une fois la v0.21.0 publiée, toute nouvelle clé suit la règle normale (incrément de `DEPLOY_VERSION`, nouvelle entrée).

**Configurer git** (dans le dépôt de travail) :
```bash
git config gpg.format ssh
git config gpg.ssh.program "C:/Windows/System32/OpenSSH/ssh-keygen.exe"   # Windows : OpenSSH qui gère la FIDO2
git config user.signingkey ~/.ssh/vaeom_signature_sk                   # la poignée (pas le .pub : pas d'agent requis)
git config tag.gpgSign true                                            # tout tag annoté est signé
git config gpg.ssh.allowedSignersFile deploy/signataires-autorises     # pour git verify-tag sur le poste
```

**Signer une version** : `git tag -s vX.Y.Z -m "vX.Y.Z" origin/production`, puis `git verify-tag vX.Y.Z` (section 1).

**Signature détachée d'`install.sh`** : à refaire à chaque modification d'`install.sh`, **avant** l'avance de `production`, et à committer avec lui (la CI refuse une signature qui ne correspond plus) :
```bash
/c/Windows/System32/OpenSSH/ssh-keygen.exe -Y sign -f ~/.ssh/vaeom_signature_sk -n vaeom-install deploy/install.sh
# produit deploy/install.sh.sig
git add deploy/install.sh deploy/install.sh.sig
```
Le namespace `vaeom-install` sépare cette signature de celle des tags (`git`) : une signature de fichier ne peut pas passer pour une signature de tag, ni l'inverse.

**Rotation** : ajouter la nouvelle clé au fichier dans une version signée par l'ancienne ; signer les versions suivantes avec la nouvelle ; retirer l'ancienne dans une version ultérieure. Les serveurs reçoivent le nouveau fichier par `sudo bash install.sh`.

## 6. GitHub App du miroir (à faire par le responsable, dans cet ordre)

> **Non utilisée au 2026-12-10** ([ADR-012](adr/012-signature-facultative.md)) : le job `miroir` écrit avec `MIROIR_CLE`. Procédure gardée pour un retour à l'App.

L'App remplace la clé de déploiement `MIROIR_CLE` : plus de clé d'écriture permanente utilisable de partout, mais un jeton valable une heure au plus, limité au miroir et au droit d'écrire son contenu, révoqué en fin de job.

1. **Créer l'App** : avatar → Settings → Developer settings → GitHub Apps → **New GitHub App**.
   - Nom : `vaeom-miroir-publication` (unique sur GitHub ; adapter si pris). Homepage URL : `https://github.com/DRACORIX/vaeom_task_manager`.
   - Webhook : décocher **Active**.
   - Repository permissions : **Contents : Read and write**. Rien d'autre (Metadata : Read-only est ajouté d'office). Aucune permission d'organisation ni de compte.
   - Where can this GitHub App be installed? **Only on this account**. → Create GitHub App.
2. **Identifiants** : sur la page de l'App, noter le **Client ID** (`Iv23...`). En bas, **Generate a private key** : un fichier `.pem` est téléchargé.
3. **Installer l'App** : Install App → DRACORIX → **Only select repositories** → `vaeom_task_manager` **seul**. Ne jamais l'installer sur le dépôt privé.
4. **Environnement `miroir`** du dépôt privé `DRACORIX/task_manager` : Settings → Environments → New environment → `miroir`.
   - Deployment branches and tags : **Selected branches and tags** → Add rule → type **Tag**, motif `v*` ; aucune branche. Seul un workflow lancé par un tag `v*` reçoit alors les secrets.
   - Required reviewers : cocher et ajouter `DRACORIX` si l'écran le propose (chaque publication attend alors un clic « Approve » dans l'onglet Actions). **Prevent self-review** : laisser décoché (compte unique).
   - Environment secrets : `MIROIR_APP_ID` = le Client ID ; `MIROIR_APP_CLE` = **tout** le contenu du `.pem` (lignes `-----BEGIN` et `-----END` comprises). Puis supprimer le `.pem` du poste.
   - **Selon l'offre GitHub** : en dépôt privé, les environnements (secrets propres, filtre sur les tags) exigent GitHub Pro, Team ou Enterprise, et les relecteurs obligatoires GitHub Enterprise. En offre gratuite, l'écran Environments n'est pas proposé : mettre alors les deux secrets dans Settings → Secrets and variables → Actions (secrets du dépôt). Le workflow fonctionne pareil, mais tout workflow du dépôt privé peut lire la clé de l'App : le gain reste un jeton limité au contenu du miroir, plus de clé SSH réutilisable de partout ; la barrière contre un compte compromis reste la signature des tags (section 5).
5. **Rulesets du miroir** (`DRACORIX/vaeom_task_manager` → Settings → Rules → Rulesets) : dans le jeu de règles **avec** contournement (branche `production` et tags `v*`), Bypass list → Add bypass → **Apps** → `vaeom-miroir-publication` (Always allow). Garder « Deploy keys » pour l'instant. Ne rien changer au jeu de règles sans contournement.
6. **Première publication** avec l'App (prochain tag signé) : vérifier que le job `miroir` est vert, que `production` et le tag sont sur le miroir et que la release du miroir porte `install.sh`, la SBOM et `*.sigstore.json`.
7. **Ensuite seulement, retirer l'ancien accès** :
   - miroir → Settings → Deploy keys → supprimer la clé de la CI ;
   - miroir → rulesets → retirer **Deploy keys** de la Bypass list (il ne reste que l'App) ;
   - dépôt privé → Settings → Secrets and variables → Actions → supprimer `MIROIR_CLE`.

## 7. Jeton `gh` du poste de développement (portée fine)

Le jeton OAuth de portée `repo` donne accès en écriture à **tous** les dépôts du compte, miroir compris, et à leurs réglages. Le remplacer par un jeton limité au dépôt privé :

1. avatar → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token :
   - Token name : `poste-dev-task_manager` ; Expiration : 90 jours (rappel à noter) ; Resource owner : `DRACORIX` ;
   - Repository access : **Only select repositories** → `DRACORIX/task_manager` seul (**pas** le miroir) ;
   - Repository permissions : **Contents : Read and write** ; **Workflows : Read and write** (nécessaire pour pousser `.github/workflows`) ; **Actions : Read-only** (suivre la CI : `gh run watch`) ; Metadata : Read-only (d'office). **Aucune autre**, en particulier ni Administration, ni Secrets, ni Environments.
   - Generate token, copier le jeton (`github_pat_...`).
2. Dans Git Bash : `gh auth logout -h github.com`, puis `gh auth login -h github.com --git-protocol https`, choisir **Paste an authentication token** et coller le jeton (jamais sur la ligne de commande). Puis `gh auth setup-git`.
3. Révoquer l'ancien jeton : avatar → Settings → Applications → **Authorized OAuth Apps** → GitHub CLI → **Revoke**.
4. Contrôles : `gh auth status` montre un jeton `github_pat_` ; `git fetch origin` fonctionne ; `gh api repos/DRACORIX/vaeom_task_manager/keys` doit être **refusé** (403 ou 404 : aucun droit d'administration sur le miroir).

Les réglages GitHub (rulesets, App, environnements) se font ensuite dans le navigateur, avec la double authentification, et non plus avec un jeton stocké sur le poste.

## 8. Dépendances et outils de la CI

- **Délai de 14 jours** (`.npmrc` : `min-release-age=14`) : il s'applique quand npm **résout** des versions (`npm install`, `npm update`). `npm ci` (CI, serveurs) installe le verrou tel quel, avec les empreintes `integrity`, sans le relire : le délai se contrôle donc **quand `package-lock.json` change**, sur le poste, avec ce `.npmrc`. Toute modification du verrou se relit dans le diff (versions et dates : `npm view <paquet> time --json`).
- **Exception au délai** (correctif de sécurité urgent) : `min-release-age-exclude[]=<paquet>` dans `.npmrc` (exemption nommée, pas de levée globale), version fixée exactement par `overrides` dans `package.json`, entrée dans [securite/EXCEPTIONS.md](securite/EXCEPTIONS.md) avec sa date de retrait. En cours : `cross-spawn` 7.1.2 (publié le 2026-11-29, avis GHSA-ghv9-86vm-4v8m, GHSA-w3gc-668g-rf8f, GHSA-m6qr-m48x-3xhh), exemption à retirer le 2026-12-14.
- **Outil SBOM** : `@cyclonedx/cyclonedx-npm` verrouillé dans `.github/sbom/` (son propre `package-lock.json`, dépendances facultatives exclues), jamais installé sur les serveurs. Mise à jour : `cd .github/sbom && npm install --save-exact @cyclonedx/cyclonedx-npm@<version>`.
- **Outils lancés hors action, épinglés par empreinte** (relevés le 2026-12-03, à relever de nouveau à chaque montée de version) :
  - Semgrep : `semgrep/semgrep:1.186.0@sha256:6e1b...` (index multi-architecture : `curl -fsSI` sur `registry-1.docker.io/v2/semgrep/semgrep/manifests/<version>` avec un jeton anonyme, en-tête `docker-content-digest`) ;
  - ZAP : `ghcr.io/zaproxy/zaproxy:2.17.0@sha256:9624...` (même méthode sur `ghcr.io`) ;
  - gitleaks : binaire officiel 8.30.1, contrôlé par `sha256sum` contre l'empreinte de `gitleaks_8.30.1_checksums.txt`, sans action ni cache partagé ; analyse de **tout** l'historique ;
  - cosign : installé par `sigstore/cosign-installer` (épinglé par SHA), qui vérifie le binaire par une empreinte inscrite dans l'action.
  - Limite : les règles Semgrep (`p/owasp-top-ten`, etc.) sont téléchargées à chaque analyse et ne sont pas figées.
- **Actions** : SHA vérifié contre le tag amont avant tout ajout ou montée de version, en lecture seule : `gh api repos/<propriétaire>/<dépôt>/git/ref/tags/<tag>` (sous Git Bash, sans `/` initial). Si l'objet est de type `tag` (tag annoté), suivre `object.url` jusqu'au commit.
- **Expressions `${{ }}`** : jamais dans un bloc `run` (injection dans le shell) ; les valeurs passent par `env:`.

## 9. Scan dynamique (ZAP)

- La règle 10049 (mise en cache) n'est plus ignorée en bloc : `.github/scripts/zap-verdict.mjs` fait échouer la CI si une **page** (hors `/assets/` haché et fichiers statiques) est déclarée stockable et cachable, et signale le reste sans échec. Toute autre alerte non ignorée fait échouer, comme avant. Tests : `node --test .github/scripts/`.
- **Pas de scan authentifié** : le scan de base de ZAP est passif et son robot ne lance pas JavaScript ; sur une application d'une seule page, il voit les mêmes adresses (`/`, `/assets/`) avec ou sans session. Un scan authentifié utile demande le robot « Ajax » (navigateur qui clique partout, actions destructrices comprises) ou un scan d'API à partir d'une description OpenAPI, qui n'existe pas encore. Les droits de chaque route sont couverts par les tests (`access.test.ts`).
- **Pas de scan derrière Caddy** : le job `natif` ne l'installe pas (un composant de plus à télécharger et épingler) ; les en-têtes de Caddy se contrôlent sur un serveur installé.

## 10. Vérifier une version (administrateur, auditeur)

- **Tag** : `git clone https://github.com/DRACORIX/vaeom_task_manager.git && cd vaeom_task_manager`, puis `git -c gpg.ssh.allowedSignersFile=<fichier de clés de confiance> verify-tag vX.Y.Z`. Le fichier de confiance doit venir d'une source **distincte du miroir** (empreinte de la clé communiquée par le responsable), sinon un miroir compromis fournirait à la fois la version et la clé.
- **`install.sh`** : `ssh-keygen -Y verify -f <fichier de clés de confiance> -I vaeom-publication -n vaeom-install -s install.sh.sig < install.sh`.
- **SBOM** (fichiers de la release) :
  ```bash
  cosign verify-blob --bundle sbom-vaeom-X.Y.Z.cdx.json.sigstore.json \
    --certificate-identity "https://github.com/DRACORIX/task_manager/.github/workflows/release.yml@refs/tags/vX.Y.Z" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com sbom-vaeom-X.Y.Z.cdx.json
  ```
