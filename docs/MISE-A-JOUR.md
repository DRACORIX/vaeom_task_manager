# Mises à jour : fonctionnement et règles

Depuis la v0.15.0 (installation native, [ADR-006](adr/006-installation-native.md)), le serveur suit les **tags `vX.Y.Z`** du dépôt GitHub par git, compile la version sur place et bascule par lien symbolique. Il n'y a plus d'images ni de registre.

## Pour l'utilisateur
- **Manuel** : *Mises à jour* → *Vérifier maintenant* → *Mettre à jour vers X.Y.Z* → *Confirmer*. La compilation prend 3 à 10 minutes, pendant lesquelles l'application reste en service ; l'interruption se limite au redémarrage (quelques secondes).
- **Automatique** (`AUTO_UPDATE=true` dans `/etc/vaeom/maj.env`, question à l'installation, `false` par défaut) : au démarrage de l'updater puis toutes les 6 h (`CHECK_INTERVAL_HOURS`), il vérifie et installe la dernière version publiée. **Sauf** si cette version demande des fichiers d'installation plus récents que ceux posés par `install.sh` (section « Ce que l'updater ne change pas ») : elle est alors compilée mais pas appliquée, et la page *Mises à jour* l'indique ; le bouton reste possible.
- **Saut de versions** : 1.2 passe directement en 1.4, sans installer 1.3.
- **Sécurité** : si la nouvelle version ne répond pas sainement, l'ancienne revient seule, et l'application remet elle-même la base sauvegardée juste avant la migration. Une version en échec n'est plus retentée automatiquement ; seule une relance manuelle la retente.
- **Après validation, pas de retour arrière** : une fois le contrôle de santé passé, la mise à jour est définitive (historique « réussie ») ; l'updater ne revient plus en arrière, même si un problème apparaît plus tard. Revenir à l'état d'avant demande une restauration manuelle (section « Restauration manuelle »), avec perte de ce qui a été saisi depuis.
- **Onglet resté ouvert** pendant une mise à jour : le flux temps réel annonce la version du serveur à chaque connexion (`event: hello`) ; si elle diffère de celle de la page, un bandeau non bloquant s'affiche : « Nouvelle version installée (X.Y.Z) : rechargez la page pour en profiter », avec **Recharger** ou **Plus tard** (rien n'est rechargé de force). Si l'on navigue sans recharger, la première page chargée à la demande qui n'existe plus (fichier `/assets/…` disparu : vrai 404) recharge l'onglet de lui-même, une fois par minute au plus (jamais en boucle) ; sinon la page affiche « Cette page n'a pas pu s'afficher » avec un bouton **Recharger**.
- **Pas à pas** (sauvegarde, relance d'`install.sh`, vérifications, que faire en cas d'échec) : [tutoriels/mise-a-jour.md](tutoriels/mise-a-jour.md).
- **Console** : `sudo vaeom maj-verifier` (vérifier), `sudo vaeom maj-etat` (phase, dernière version connue, historique), `sudo vaeom journaux maj` (journal).
- **Version choisie** (`VAEOM_REF=vX.Y.Z` ; le miroir public ne porte que `production` et les tags) : pas de mise à jour automatique ; relancer `sudo bash install.sh`.

## Mécanique
```
updater (vaeom-maj, 127.0.0.1:8081 ; prêt dès l'écoute, la première vérification tourne en arrière-plan)
  vérifier ─► remote origin ramené sur REPO_URL si besoin (https://github.com/DRACORIX/vaeom_task_manager.git)
          ├─► git fetch --prune --prune-tags --tags origin   (HTTPS anonyme, environnement fermé : GIT_ALLOW_PROTOCOL=https,
          │                                                    GIT_CONFIG_NOSYSTEM=1, GIT_CONFIG_GLOBAL=/dev/null, GIT_TERMINAL_PROMPT=0,
          │                                                    GCM_INTERACTIVE=never ; -c credential.helper= -c http.sslVerify=true
          │                                                    -c core.fsmonitor= -c core.hooksPath=/dev/null ; tags jamais forcés)
          └─► tags vX.Y.Z ─► cible = plus haute version > version en service (releases/courante/VERSION)
  appliquer
   1. pulling     ─► sha = rev-parse vX.Y.Z^{commit} ─► git archive <sha> dans build/ (aucun fichier local du clone)
                  ─► package.json == X.Y.Z ? ─► npm ci --ignore-scripts (2e tentative après 30 s si coupure réseau) ─► npm run build
                  ─► releases/X.Y.Z-<sha7>/ assemblé à part puis renommé, lecture seule (réutilisé s'il est déjà complet) ;
                     y sont écrits VERSION, REVISION et DEPLOY_VERSION (copie de deploy/DEPLOY_VERSION, absent avant la 0.19.1)
   2. verifying   ─► VERSION et REVISION du dossier == cible
                  ─► automatique seulement : DEPLOY_VERSION de la cible > /etc/vaeom/deploy-version (absent = 0) ?
                     ─► arrêt ici, « available » : relancer install.sh (le bouton, lui, continue)
   3. applying    ─► précédent = cible de releases/courante ─► demande de restauration restée ? supprimée
                  ─► lien releases/courante remplacé atomiquement (lien temporaire .courante.tmp-<pid> + rename)
                  ─► systemctl reset-failed puis restart vaeom.service (autorisés par polkit)
   4. healthcheck ─► GET 127.0.0.1:8080/healthz avec le jeton : 200 et "version" == X.Y.Z, en 120 s au plus
                     (sortie immédiate si « systemctl is-failed vaeom.service », ou si l'application redémarre en boucle :
                     « systemctl show -p NRestarts,SubState » : NRestarts > 2, ou 2 et sous-état auto-restart)
   5. succès      ─► historique ; nettoyage : garder les 3 versions les plus récentes (ordre des numéros de version),
                     plus la courante et la précédente
                  ─► systemctl restart --no-block vaeom-maj.service : l'updater redémarre sur son nouveau code
      échec après bascule ─► stop vaeom ─► demande de restauration releases/restauration.json {"version":"X.Y.Z"}
                          ─► lien remis sur le précédent ─► reset-failed + start vaeom
                          ─► santé (version précédente, ou aucune version annoncée)
                          ─► demande supprimée ─► « rolled_back », version mise de côté (failed)
      échec avant bascule ─► « error », rien n'est touché
app au démarrage ─► RESTORE_REQUEST_FILE présent ? ─► restauration de la base par l'application (ci-dessous)
                ─► migrations en attente ? ─► PRAGMA quick_check de la base (endommagée : refus, code 3)
                                           ─► VACUUM INTO backups/pre-<ts>-<version>.db, PRAGMA quick_check de la copie
                                              (réutilisée telle quelle seulement si last-migration.json désigne une
                                              sauvegarde de CETTE version, au MÊME schéma de départ, prise il y a moins de
                                              10 min (horodatage du nom), d'empreinte de base identique (SHA-256 de toutes
                                              les lignes, champ fingerprint) et au bon schéma : redémarrages en boucle)
                                           ─► backups/last-migration.json ; élagage à 5 sauvegardes, jamais celle désignée
                                           ─► TOUTES les migrations en attente dans UNE transaction BEGIN IMMEDIATE :
                                              un échec annule tout, la base reste au schéma de départ
                ─► base plus récente que l'app ? ─► refus de démarrer (code 3), pas de corruption
```
- La version n'est annoncée par `/healthz` qu'avec le jeton partagé (`/etc/vaeom/updater-token`, transmis par `LoadCredential`) : rien de public.
- Une seule opération à la fois ; l'updater refuse une deuxième demande pendant une compilation. `install.sh` arrête l'updater pendant tout son travail.
- **L'updater ne touche jamais aux données** (`/var/lib/vaeom`) : il n'en a ni le droit d'accès (pas membre du groupe `vaeom`) ni la configuration. Il n'écrit que dans `/opt/vaeom/releases`, `/opt/vaeom/repo` et `/var/lib/vaeom-maj`.

### Restauration de la base après un retour arrière
C'est **l'application** (compte `vaeom`, propriétaire des données) qui restaure sa base, à son démarrage, avant de l'ouvrir (`apps/server/src/restore.ts`) :
1. L'updater (ou `install.sh`, par le compte `vaeom-maj`) dépose la demande `/opt/vaeom/releases/restauration.json` = `{"version":"X.Y.Z"}` (X.Y.Z = version **en échec**), en création exclusive, mode 0640, groupe `vaeom` (setgid du dossier). L'application en connaît le chemin par `RESTORE_REQUEST_FILE` dans `/etc/vaeom/vaeom.env` (variable absente en développement : fonction désactivée).
2. L'application démarrée (version précédente) vérifie tout, sans jamais suivre de lien : demande = fichier ordinaire de 4 Kio au plus, version `X.Y.Z` différente de la sienne ; `backups/last-migration.json` (fichier ordinaire, 4 Kio au plus) écrit par cette même version X.Y.Z ; nom de sauvegarde `pre-<n>-<…>.db` ; sauvegarde = fichier ordinaire appartenant au compte de l'application et vraie base SQLite ; base courante migrée par X.Y.Z : schéma compris entre `fromSchema` exclu et `toSchema` inclus de `last-migration.json` (depuis la 0.19.1 ; avant : égal à `toSchema`) ; au schéma de départ : déjà restaurée ou jamais migrée, rien à faire.
3. Copie de la sauvegarde vers `vaeom.db.restauration` (nouveau fichier, 0640), synchronisation, suppression de `-wal`/`-shm`, renommage sur `vaeom.db`, suppression de `last-migration.json` ; journal « base restaurée ». Idempotent.
4. Toute anomalie : journal d'avertissement « restauration de la base non effectuée » et démarrage normal ; si la base est trop récente, le contrôle de schéma arrête l'application (code 3).
5. L'application ne peut pas supprimer la demande (dossier non inscriptible pour elle) : l'updater ou `install.sh` la supprime une fois la santé confirmée. Si la version précédente ne redémarre pas, la demande reste en place et sera traitée au démarrage suivant.

### Migration en échec : tout ou rien
Depuis la 0.19.1, `migrate()` applique toutes les migrations en attente dans **une seule transaction** (ids relus dans la transaction, lignes `schema_migrations` insérées dans l'ordre : la migration 20 lit l'`applied_at` de la 15 du même lot). Clés étrangères : si une migration du lot reconstruit une table (`fkOff`), `PRAGMA foreign_keys=OFF` est posé avant `BEGIN` pour tout le lot ; avant `COMMIT`, aucune incohérence dans les tables reconstruites (`fkCheck`) et aucune nouvelle incohérence ailleurs (`PRAGMA foreign_key_check` comparé à l'avant) ; `foreign_keys=ON` remis ensuite.

Cas corrigé (audit) : avant, chaque migration avait sa transaction. Un échec au milieu laissait une base intermédiaire (ex. schéma 19), systemd relançait l'application en boucle, chaque démarrage refaisait une sauvegarde, l'élagage à 5 effaçait la seule sauvegarde au schéma de départ, et le retour arrière de l'ancienne version refusait la base (schéma inattendu) : service arrêté. Désormais la base reste au schéma de départ (l'ancienne version la rouvre telle quelle), la sauvegarde est réutilisée et jamais élaguée, et `restore.ts` accepte aussi une base intermédiaire. Les serveurs en 0.15.1 sont pilotés par l'updater et le `restore.ts` de la 0.15.1 : la correction est dans le serveur de la version cible, qui ne laisse plus de base intermédiaire.

### Restauration manuelle depuis une sauvegarde
À faire seulement si la base doit revenir à l'état d'avant une migration **après** validation (aucun retour arrière automatique à ce stade), ou si la base est endommagée (journal « Base endommagée (PRAGMA quick_check …) », service arrêté en code 3). Tout ce qui a été saisi depuis la sauvegarde est perdu. Les sauvegardes sont dans `/var/lib/vaeom/backups/` : `pre-<horodatage en ms>-<version>.db` = base **avant** les migrations de `<version>` ; `last-migration.json` indique la dernière (`fromSchema` = schéma de la sauvegarde).
```bash
sudo systemctl stop vaeom-maj vaeom                       # rien ne doit écrire pendant l'opération
sudo ls -l /var/lib/vaeom/backups/                         # choisir la sauvegarde
sudo cat /var/lib/vaeom/backups/last-migration.json
# Par le compte vaeom lui-même (root n'écrit jamais dans le dossier des données) :
# 1. garder la base actuelle (avec son -wal éventuel), au cas où ;
sudo runuser -u vaeom -- sh -c 'cd /var/lib/vaeom && mkdir -p -m 0700 avant-restauration && cp -p vaeom.db* avant-restauration/'
# 2. remettre la sauvegarde choisie (copie, 0640, renommage), sans -wal ni -shm de l'ancienne base.
sudo runuser -u vaeom -- sh -c 'cd /var/lib/vaeom && rm -f vaeom.db-wal vaeom.db-shm && cp backups/pre-<horodatage>-<version>.db vaeom.db.restauration && chmod 0640 vaeom.db.restauration && mv vaeom.db.restauration vaeom.db'
sudo systemctl reset-failed vaeom                          # sortie en code 3 éventuelle oubliée
sudo systemctl start vaeom vaeom-maj
sudo vaeom statut
```
- La version en service applique de nouveau ses migrations au démarrage, après une sauvegarde d'avant migration (nouvelle copie, ou réutilisation de la sauvegarde remise si la base lui est identique et qu'elle a moins de 10 minutes). Pour **rester** sur une version plus ancienne, il faut aussi remettre son dossier en service : `sudo -u vaeom-maj ln -sfn <X.Y.Z>-<sha7> /opt/vaeom/releases/.courante.tmp-manuel && sudo -u vaeom-maj mv -T /opt/vaeom/releases/.courante.tmp-manuel /opt/vaeom/releases/courante` (dossier présent dans `/opt/vaeom/releases/`), et mettre `AUTO_UPDATE=false` dans `/etc/vaeom/maj.env`. Une version plus ancienne refuse une base plus récente qu'elle (code 3) : restaurer d'abord la base.
- Base endommagée sans sauvegarde récente : partir de la dernière sauvegarde `pre-*.db` ou de la sauvegarde complète du serveur (`/var/backups/vaeom-*.tar.gz`, [guide d'administration](tutoriels/administration-systeme.md) §5).

### Tag déplacé
Un tag publié ne doit **jamais** être déplacé (recréé sur un autre commit) : publier une nouvelle version. Les tags ne sont jamais récupérés de force : un tag déplacé fait échouer `install.sh` (« Un tag déjà récupéré a été DÉPLACÉ ») et la vérification de l'updater. Si le déplacement est voulu et vérifié, supprimer le tag local sur le serveur, puis relancer :
```bash
sudo git -C /var/lib/vaeom-install/depot.git tag -d vX.Y.Z
sudo -u vaeom-maj git -C /opt/vaeom/repo tag -d vX.Y.Z
```

## Ce que l'updater ne change pas
Unités systemd, `Caddyfile`, règle polkit, commande `/usr/local/bin/vaeom`, fichiers `/etc/vaeom/*.env` et **composant root du certificat** (`/usr/local/libexec/vaeom-certs`, unités `vaeom-certs.service` et `vaeom-certs.path`, [ADR-008](adr/008-certificats-administration.md)) ne changent **qu'en relançant `install.sh`** (pris dans la version installée). C'est voulu : l'updater (`vaeom-maj`) n'écrit jamais de code exécuté par root.

Le bouton **Mettre à jour** (et la mise à jour automatique) ne déploie **pas** :
- les unités systemd (`vaeom.service`, `vaeom-maj.service`, `vaeom-certs.service`, `vaeom-certs.path`, drop-in `caddy.service.d/vaeom.conf`) ;
- la règle polkit `/etc/polkit-1/rules.d/50-vaeom-maj.rules` ;
- `/etc/caddy/Caddyfile` ;
- la commande `/usr/local/bin/vaeom` ;
- le composant root du certificat (`/usr/local/libexec/vaeom-certs/`) ;
- les fichiers `/etc/vaeom/*.env` (réglages facultatifs ajoutés à la main conservés par `install.sh` depuis la 0.19.1) ;
- `install.sh` lui-même, Node.js et Caddy (mis à jour par apt, avec le système).

**Version des fichiers d'installation (`deploy/DEPLOY_VERSION`, depuis la 0.19.1)** : un entier, incrémenté à chaque modification d'un fichier de `deploy/`. L'updater et `install.sh` le copient dans le dossier de chaque version (`releases/<X.Y.Z>-<sha7>/DEPLOY_VERSION`) ; `install.sh` écrit la valeur des fichiers qu'il vient de poser dans `/etc/vaeom/deploy-version` (root 0644). L'application compare les deux (variables `RELEASE_DEPLOY_VERSION_FILE`, défaut `DEPLOY_VERSION` à côté de `server.mjs`, et `INSTALLED_DEPLOY_VERSION_FILE`, défaut `/etc/vaeom/deploy-version` ; même nom côté updater pour le second ; lecture sans suivre de lien ; fichier absent = inconnu) et la route `GET /api/admin/update` renvoie `deploy: { release, installed, rerunInstall }` ; si `rerunInstall` (installé plus ancien, ou inconnu ; un dossier de version sans `DEPLOY_VERSION`, assemblé par l'updater d'une version antérieure à la 0.19.1, compte pour 1 dès que la version en service est une version publiée ≥ 0.19.1), la page *Mises à jour* affiche « Cette version demande aussi de relancer install.sh » avec la commande `sudo bash install.sh`. La mise à jour **automatique** d'une version qui demande plus que l'installé (absent = 0) est suspendue ; le bouton reste possible, avec cet avertissement ensuite. Les installations antérieures à la 0.19.1 n'ont pas `/etc/vaeom/deploy-version` : l'avertissement s'affiche jusqu'à la prochaine relance d'`install.sh`.

Une version qui les modifie le signale aussi en gras, en tête de ses notes de version (`CHANGELOG.md`).

**v0.18.0 : certificat depuis l'interface** : la mise à jour qui apporte *Administration → Certificat* exige de **relancer `sudo bash install.sh`** une fois : installation du composant root (programme, unités `vaeom-certs.service` et `.path`, zone `/var/lib/vaeom-certs`) et nouvelle version de `vaeom.service` (écriture dans la seule zone d'attente). Tant que ce n'est pas fait, l'application fonctionne normalement, mais la page indique « Composant d'installation absent » et rien ne peut être déposé. Une correction ultérieure du composant demande, elle aussi, de relancer `install.sh`. Vérifier ensuite : `sudo vaeom statut` (ligne `vaeom-certs.path` active).

## Règles pour les développeurs
1. **Migrations append-only** (`apps/server/src/migrations.ts`) : une migration publiée ne change plus jamais. Nouvelle évolution = nouvel `id`.
2. **Compatibilité ascendante des données** : une migration doit réussir depuis *n'importe quelle* version antérieure publiée. Tester sur une base de la plus ancienne version supportée.
3. **Pas de migration destructive en une étape** : renommer une colonne = ajouter, copier, puis supprimer dans une version ultérieure.
4. **Configuration** : une nouvelle variable d'environnement a toujours une valeur par défaut sûre (les serveurs existants ne modifient pas leurs fichiers `/etc/vaeom/*.env`).
5. **Compilation sur le serveur** : `npm ci --ignore-scripts` puis `npm run build` doivent réussir sur Ubuntu avec Node 26, sans script d'installation de paquet et sans module natif ; `package-lock.json` toujours cohérent (un lock désynchronisé fait échouer `npm ci`, donc la mise à jour, avant toute bascule).
6. **Fichiers de `deploy/`** : toute évolution (unité, Caddyfile, polkit, `install.sh`, commande `vaeom`, composant du certificat) passe par une nouvelle exécution d'`install.sh`, à indiquer dans les notes de version, **et incrémente `deploy/DEPLOY_VERSION`** : ajouter la nouvelle valeur et l'empreinte de `deploy/` dans `apps/updater/test/deploy-empreintes.json` (le test `deploy-version.test.ts` échoue tant que ce n'est pas fait et donne la ligne à ajouter ; une empreinte publiée ne change jamais).
7. **Migrations en une transaction** : une migration ne contient ni `BEGIN`/`COMMIT`, ni `PRAGMA foreign_keys`, ni `VACUUM` (elle s'exécute dans la transaction unique du lot) ; une reconstruction de table se déclare par `fkOff` et `fkCheck`.
8. **Durcissement de `vaeom-maj.service`** : l'updater exécute git, tar, npm, esbuild et Vite dans ce bac à sable ; une option systemd peut y refuser un appel système sur un serveur récent sans qu'aucun test ne le voie (incident v0.19.2, [registre des incidents](exploitation/INCIDENTS.md)). Toute option ajoutée s'essaie d'abord sur un serveur Ubuntu à jour avec `sudo systemd-run --wait --pipe -p User=vaeom-maj -p <option> …` autour d'une extraction et d'une compilation. `RestrictSUIDSGID`, `SystemCallFilter` et `MemoryDenyWriteExecute` sont bloqués par le test `apps/updater/test/durcissement-maj.test.ts`.
9. **Incident constaté** sur un serveur (recette ou exploitation) : une entrée dans [exploitation/INCIDENTS.md](exploitation/INCIDENTS.md) (symptôme exact, cause, correction, garde-fou) et une ligne dans le dépannage d'[INSTALLATION.md](INSTALLATION.md).
10. **`DEPLOY_VERSION` incrémenté** : mettre la même valeur dans `SCRIPT_DEPLOY_VERSION` en tête de `deploy/install.sh` (test `deploy-version.test.ts`). Une ancienne copie du script refuse alors la nouvelle version au lieu de poser une partie seulement des fichiers.

11. **Composant du certificat (`vaeom-certs.service`)** : il tourne **sans accès réseau** (`IPAddressDeny=any`, seule la boucle locale). Toute commande qu'il lance (`caddy validate`, openssl, systemctl) ne doit rien chercher sur le réseau : un paquet jeté attend jusqu'au délai, sans message (incident du 2026-12-01, OCSP). Une option du Caddyfile qui contacte l'extérieur au chargement d'un certificat (agrafage OCSP, récupération de chaîne) est désactivée. Tout changement de ce composant ou du Caddyfile s'essaie avec un **vrai certificat d'AD** (extensions AIA, CRL, OCSP), pas seulement avec ceux des tests.
12. **Messages d'échec** : un échec montré à l'utilisateur dit la vraie raison (délai dépassé, message exact de l'outil) et ce qu'il faut faire ; jamais un libellé générique qui cache la cause.
13. **Toujours retélécharger `install.sh`** avant de le relancer, dans la documentation comme dans les messages (commande `curl -fsSLO …` donnée en entier).

## Publier une version
1. `npm run verify` vert, CHANGELOG à jour.
   - **Recette serveur** si `deploy/` ou l'updater changent : sur un vrai serveur Ubuntu à jour, installé par `install.sh` à la version précédente, mettre à jour **par le bouton** (pas seulement par `install.sh`, qui tourne en root hors bac à sable), puis relancer `install.sh` (retéléchargé) si la page le demande et vérifier `sudo vaeom statut` et `cat /etc/vaeom/deploy-version`.
   - **Recette du certificat** si `deploy/certs/` ou le Caddyfile changent : installer un vrai certificat de l'AD depuis l'interface (dépôt, vérification, installation, *Dernière demande* « réussie »), puis revenir au certificat local.
2. `package.json` (et le paquet racine de `package-lock.json`) : `"version": "X.Y.Z"` → commit sur `developpement`, puis passage sur `production` à la version finale auditée.
3. Le développeur crée et pousse le tag `vX.Y.Z` (commandes et droits : [DEPOT-GITHUB.md](DEPOT-GITHUB.md)) (validation humaine) sur ce commit. `release.yml` : CI complète, puis un job **en lecture seule** (`contents: read`) contrôle tag = `package.json` et génère la SBOM CycloneDX (le seul job qui exécute npm) ; un job distinct, le seul à pouvoir écrire, télécharge la SBOM et publie la release GitHub (notes, `install.sh`, SBOM), sans npm ni cache ; enfin le job `miroir` vérifie que le commit du tag est sur `production` et pousse `production` et le tag sur le dépôt public `DRACORIX/vaeom_task_manager` (clé du secret `MIROIR_CLE`, jamais `--force`). Aucune image n'est produite.
4. Les serveurs voient le tag (sur le miroir public) à leur prochaine vérification. Un tag dont `package.json` annonce une autre version est refusé par l'updater et par `install.sh`. Un tag publié ne se déplace jamais (section « Tag déplacé »).

## Limites connues (backlog)
- Tags non signés : l'intégrité repose sur TLS vers `github.com` et sur les rulesets du miroir public (seule la CI y écrit, tags `v*` ni déplaçables ni supprimables) ([ADR-007](adr/007-miroir-public-https.md)). **Tags signés vérifiés par l'updater toujours prévus.** Tags jamais récupérés de force.
- La compilation télécharge les dépendances depuis `registry.npmjs.org` à chaque version (intégrité contrôlée par `package-lock.json`). Coupures réseau : npm réessaie chaque téléchargement (`.npmrc` : `fetch-retries=5`, attente de 20 s à 2 min), puis l'updater et `install.sh` refont `npm ci` une fois après 30 s ; au-delà, la mise à jour échoue **avant** toute bascule (version en service intacte) ; la version est alors mise de côté et n'est plus appliquée automatiquement : relance manuelle (bouton **Mettre à jour**, ou `sudo vaeom maj-verifier`). Pas de seconde tentative si le délai de 20 min est déjà épuisé.
