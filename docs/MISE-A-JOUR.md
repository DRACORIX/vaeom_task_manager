# Mises à jour : fonctionnement et règles

Depuis la v0.15.0 (installation native, [ADR-006](adr/006-installation-native.md)), le serveur suit les **tags `vX.Y.Z`** du dépôt GitHub par git, compile la version sur place et bascule par lien symbolique. Il n'y a plus d'images ni de registre.

Depuis la version qui corrige l'audit du 2026-12-03 (constats S-01, S-04, S-21, S-41 à S-44, S-46, S-65, S-66), **seuls les tags signés** par une clé autorisée sont installés (section « Signature des versions »), la compilation tourne dans un compte isolé sans réseau, et la mise à jour automatique attend 72 h après la publication.

## Pour l'utilisateur
- **Manuel** : *Mises à jour* → *Vérifier maintenant* → *Mettre à jour vers X.Y.Z* → *Confirmer*. La compilation prend 3 à 10 minutes, pendant lesquelles l'application reste en service ; l'interruption se limite au redémarrage (quelques secondes).
- **Automatique** (`AUTO_UPDATE=true` dans `/etc/vaeom/maj.env`, question à l'installation, `false` par défaut) : au démarrage de l'updater puis toutes les 6 h (`CHECK_INTERVAL_HOURS`), il vérifie et installe la plus haute version **publiée depuis au moins 72 h** (`AUTO_UPDATE_DELAY_HOURS`, 72 au minimum ; date du tag signé, pas l'horloge d'un fichier modifiable) : une version piégée ou ratée a 72 h pour être retirée avant d'atteindre les serveurs en automatique. Une version plus récente reste proposée au **bouton, qui est immédiat** ; la page *Mises à jour* indique à partir de quand l'automatique l'appliquera. **Sauf** aussi si la version demande des fichiers d'installation plus récents que ceux posés par `install.sh` (section « Ce que l'updater ne change pas ») : elle est alors compilée mais pas appliquée, et la page *Mises à jour* l'indique ; le bouton reste possible.
- **Saut de versions** : 1.2 passe directement en 1.4, sans installer 1.3.
- **Sécurité** : si la nouvelle version ne répond pas sainement, l'ancienne revient seule, et l'application remet elle-même la base sauvegardée juste avant la migration. Une version en échec n'est plus retentée automatiquement ; seule une relance manuelle la retente.
- **Après validation, pas de retour arrière** : une fois le contrôle de santé passé, la mise à jour est définitive (historique « réussie ») ; l'updater ne revient plus en arrière, même si un problème apparaît plus tard. Revenir à l'état d'avant demande une restauration manuelle (section « Restauration manuelle »), avec perte de ce qui a été saisi depuis.
- **Onglet resté ouvert** pendant une mise à jour : le flux temps réel annonce la version du serveur à chaque connexion (`event: hello`) ; si elle diffère de celle de la page, un bandeau non bloquant s'affiche : « Nouvelle version installée (X.Y.Z) : rechargez la page pour en profiter », avec **Recharger** ou **Plus tard** (rien n'est rechargé de force). Si l'on navigue sans recharger, la première page chargée à la demande qui n'existe plus (fichier `/assets/…` disparu : vrai 404) recharge l'onglet de lui-même, une fois par minute au plus (jamais en boucle) ; sinon la page affiche « Cette page n'a pas pu s'afficher » avec un bouton **Recharger**.
- **Pas à pas** (sauvegarde, relance d'`install.sh`, vérifications, que faire en cas d'échec) : [tutoriels/mise-a-jour.md](tutoriels/mise-a-jour.md).
- **Console** : `sudo vaeom maj-verifier` (vérifier), `sudo vaeom maj-etat` (phase, dernière version connue, historique), `sudo vaeom journaux maj` (journal).
- **Version choisie** (`VAEOM_REF=vX.Y.Z` ; le miroir public ne porte que `production` et les tags) : pas de mise à jour automatique ; relancer `sudo bash install.sh`.

## Mécanique
```
updater (vaeom-maj ; socket /run/vaeom-maj/updater.sock et 127.0.0.1:8081 ; prêt dès l'écoute, première vérification en arrière-plan)
  vérifier ─► remote origin ramené sur REPO_URL si besoin (https://github.com/DRACORIX/vaeom_task_manager.git)
          ├─► git fetch --prune --prune-tags --tags origin +refs/heads/production:refs/remotes/origin/production
          │       (HTTPS anonyme, environnement fermé : GIT_ALLOW_PROTOCOL=https, GIT_CONFIG_NOSYSTEM=1,
          │        GIT_CONFIG_GLOBAL=/dev/null, GIT_TERMINAL_PROMPT=0, GCM_INTERACTIVE=never ; -c credential.helper=
          │        -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null -c transfer.fsckObjects=true
          │        -c protocol.allow=never -c protocol.https.allow=always ; tags jamais forcés)
          └─► tags vX.Y.Z > version en service, du plus haut au plus bas (20 au plus) : chacun VÉRIFIÉ (ci-dessous) ;
              un tag refusé est signalé et sauté ; cible du bouton = plus haute version vérifiée ;
              cible automatique = plus haute version vérifiée publiée depuis 72 h
  vérification d'un tag (S-01, S-42), AVANT toute extraction, refaite au moment d'appliquer :
      /etc/vaeom/signataires-autorises : fichier ordinaire de root, non modifiable par un autre compte
      (sinon : « relancez sudo bash install.sh ») ─► tag ANNOTÉ (un tag léger est refusé)
      ─► si le fichier contient au moins une clé (sinon signature non exigée, ADR-012) : git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=/etc/vaeom/signataires-autorises -c gpg.ssh.program=ssh-keygen
         -c gpg.minTrustLevel=fully verify-tag <objet du tag>
      ─► nom signé dans le tag == vX.Y.Z ; commit du tag == commit désigné ; commit ancêtre de origin/production
         (merge-base --is-ancestor) ─► objet du tag == celui mémorisé à sa première vérification (etat.json, « tags »)
  appliquer
   1. pulling     ─► vérification du tag (ci-dessus) ; automatique : publié depuis 72 h, sinon arrêt ici (« available »)
                  ─► package.json et deploy/DEPLOY_VERSION lus dans le commit par git (jamais dans l'arbre compilé) :
                     package.json == X.Y.Z ?
                  ─► git archive <sha> ─► /var/lib/vaeom-compil/source/source.tar (0644)
                  ─► systemctl start vaeom-dependances.service (compte vaeom-compil : extraction puis npm ci --ignore-scripts ;
                     2e tentative après 30 s si coupure réseau)
                  ─► systemctl start vaeom-compilation.service (compte vaeom-compil, SANS réseau : npm run build)
                     (cause d'un échec lue dans /var/lib/vaeom-compil/journal/*.log)
                  ─► releases/X.Y.Z-<sha7>/ assemblé à part depuis travail/arbre/apps/*/dist (tout lien symbolique ou fichier
                     spécial refusé, taille bornée) puis renommé, lecture seule (réutilisé s'il est déjà complet) ;
                     y sont écrits VERSION, REVISION et DEPLOY_VERSION (absent avant la 0.19.1)
   2. verifying   ─► VERSION et REVISION du dossier == cible
                  ─► automatique seulement : DEPLOY_VERSION de la cible > /etc/vaeom/deploy-version (absent = 0) ?
                     ─► arrêt ici, « available » : relancer install.sh (le bouton, lui, continue)
   3. applying    ─► précédent = cible de releases/courante ─► demande de restauration restée ? supprimée
                  ─► lien releases/courante remplacé atomiquement (lien temporaire .courante.tmp-<pid> + rename)
                  ─► systemctl reset-failed puis restart vaeom.service (autorisés par polkit)
   4. healthcheck ─► GET 127.0.0.1:8080/healthz avec le jeton de santé (HMAC-SHA256(jeton, "vaeom-healthz"), jamais le
                     jeton partagé) : 200 et "version" == X.Y.Z, en 120 s au plus
                     (sortie immédiate si « systemctl is-failed vaeom.service », ou si l'application redémarre en boucle :
                     « systemctl show -p NRestarts,SubState » : NRestarts > 2, ou 2 et sous-état auto-restart)
   5. succès      ─► historique ; nettoyage : garder les 3 versions les plus récentes (ordre des numéros de version),
                     plus la courante et la précédente
                  ─► systemctl restart --no-block vaeom-maj.service : l'updater redémarre sur son nouveau code
      échec après bascule ─► demande de restauration releases/restauration.json {"version":"X.Y.Z"} (ignorée par X.Y.Z
                             elle-même si elle redémarre entre-temps) ─► lien remis sur le précédent
                          ─► reset-failed + restart vaeom (polkit n'autorise plus l'arrêt de l'application)
                          ─► santé (version précédente, ou aucune version annoncée)
                          ─► demande supprimée ─► « rolled_back », version mise de côté (failed)
      échec avant bascule ─► « error », rien n'est touché
  reprise au démarrage (trace en-cours.json, mise à jour interrompue) : retour arrière automatique (avec demande de
      restauration de la base) SEULEMENT si la trace a moins de 15 min (S-44) ; au-delà, ou datée dans le futur : la base
      a pu recevoir des saisies, aucune restauration automatique, « error » et intervention manuelle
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
- **Jetons** (S-43) : l'application appelle l'updater par le socket `/run/vaeom-maj/updater.sock` (`UPDATER_URL=unix:/run/vaeom-maj/updater.sock` dans `vaeom.env`), dans un dossier qu'aucun autre compte ne peut créer : le jeton partagé (`/etc/vaeom/updater-token`, transmis par `LoadCredential`) ne part jamais vers un port qu'un compte local pourrait prendre pendant un redémarrage. Dans l'autre sens, l'updater et `install.sh` présentent à `/healthz` un jeton **dérivé** (HMAC-SHA256 du jeton partagé et de « vaeom-healthz ») : volé, il ne donne que la version annoncée. L'application accepte aussi le jeton partagé sur `/healthz` (updater d'une version antérieure, le temps de la mise à jour qui apporte ce changement). `UPDATER_URL` est limitée à `unix:/chemin` ou à la boucle locale en http ; la réponse de l'updater est bornée à 64 Kio (S-65).
- Une seule opération à la fois ; l'updater refuse une deuxième demande pendant une compilation. `install.sh` arrête l'updater pendant tout son travail.
- **L'updater ne touche jamais aux données** (`/var/lib/vaeom`) : il n'en a ni le droit d'accès (pas membre du groupe `vaeom`) ni la configuration. Il n'écrit que dans `/opt/vaeom/releases`, `/opt/vaeom/repo`, `/var/lib/vaeom-maj` (état écrit de façon atomique, S-66) et `/var/lib/vaeom-compil/source`. Ce n'est pas pour autant un compte anodin : il choisit le code exécuté par l'application et peut faire restaurer la base ; c'est pourquoi il ne compile plus lui-même et ne peut plus arrêter l'application.

### Compilation isolée (S-04)
- Compte **`vaeom-compil`** (sans connexion, membre de son seul groupe) : aucun droit sur `/opt/vaeom`, les données, `/etc/vaeom`, le jeton, systemd. `vaeom-maj` est membre du groupe `vaeom-compil` pour lire la sortie ; l'inverse est interdit (`install.sh` le vérifie).
- `/var/lib/vaeom-compil` (root 0755) : `source/` (vaeom-maj 0755, archive du tag), `travail/` (vaeom-compil 0750, arbre compilé), `cache/` (vaeom-compil 0700, cache npm), `journal/` (root:vaeom-maj 2750, sorties des unités).
- Deux unités `oneshot` (`deploy/systemd/`), lancées par l'updater (polkit : verbe `start` seulement) ou par `install.sh` : **`vaeom-dependances.service`** (extraction + `npm ci --ignore-scripts`, réseau sortant vers Internet seulement : réseaux privés, lien local et multidiffusion refusés) puis **`vaeom-compilation.service`** (`npm run build`, **`PrivateNetwork=yes`**, seule étape qui exécute du code des dépendances). Toutes deux : `ProtectSystem=strict`, écriture limitée à `travail/`, `cache/`, `journal/`, `SocketBindDeny=any`, filtre d'appels système (liste de refus). À la fin d'une unité `oneshot`, systemd arrête tous ses processus : rien ne reste en arrière-plan (`install.sh` fait en plus `pkill -u vaeom-compil`).
- La sortie est copiée par `vaeom-maj` en refusant tout lien symbolique ou fichier spécial (chemins vérifiés sans suivre de lien). Les versions restent la propriété de `vaeom-maj` (lecture seule, groupe `vaeom`) : `vaeom-compil` ne peut ni les lire ni les modifier. Elles ne sont pas remises à root : il faudrait un programme root qui traite la sortie d'une compilation, et `vaeom-maj` garderait de toute façon la main sur le lien `courante` (voir « Limites connues »).
- `vaeom-maj.service` lui-même : `SocketBindDeny=any` + `SocketBindAllow=tcp:8081` (impossible de prendre le port 8080 de l'application), `IPAddressDeny` des réseaux privés, du lien local et de la multidiffusion (GitHub n'a pas d'adresses fixes : pas de filtre par nom ; un résolveur DNS privé lu dans `/etc/resolv.conf` est autorisé par un drop-in `vaeom-dns.conf` posé par `install.sh`), `SystemCallFilter` en liste de refus (`@clock @cpu-emulation @debug @module @mount @obsolete @raw-io @reboot @swap`, `bpf`, `io_uring_*`, `keyctl`, `add_key`, `request_key`, `userfaultfd`, `kexec_*`), `ProcSubset=pid` (S-46).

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

### Tag déplacé ou recréé
Un tag publié ne doit **jamais** être déplacé ni recréé : publier une nouvelle version. Les tags ne sont jamais récupérés de force : un tag déplacé fait échouer `install.sh` (« Un tag déjà récupéré a été DÉPLACÉ ») et la vérification de l'updater. Un tag **supprimé puis recréé** passe la récupération, mais son objet diffère de celui mémorisé à sa première vérification (`/var/lib/vaeom-maj/etat.json`, champ `tags`, pour l'updater ; `/var/lib/vaeom-install/tags-verifies` pour `install.sh`) : il est refusé (S-42), l'updater le signale et propose la version vérifiée précédente. Il n'y a pas de procédure pour « accepter » un tag recréé sur un serveur qui l'a déjà vu : publier une nouvelle version.

## Ce que l'updater ne change pas
Unités systemd, `Caddyfile`, règle polkit, commande `/usr/local/bin/vaeom`, fichiers `/etc/vaeom/*.env` et **composant root du certificat** (`/usr/local/libexec/vaeom-certs`, unités `vaeom-certs.service` et `vaeom-certs.path`, [ADR-008](adr/008-certificats-administration.md)) ne changent **qu'en relançant `install.sh`** (pris dans la version installée). C'est voulu : l'updater (`vaeom-maj`) n'écrit jamais de code exécuté par root.

Le bouton **Mettre à jour** (et la mise à jour automatique) ne déploie **pas** :
- les unités systemd (`vaeom.service`, `vaeom-maj.service`, `vaeom-dependances.service`, `vaeom-compilation.service`, `vaeom-certs.service`, `vaeom-certs.path`, drop-in `caddy.service.d/vaeom.conf`, drop-ins `vaeom-dns.conf`) ;
- la liste des clés autorisées `/etc/vaeom/signataires-autorises` (copie de celle embarquée dans `install.sh`) ;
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
5. **Compilation sur le serveur** : `npm ci --ignore-scripts` puis `npm run build` doivent réussir sur Ubuntu avec Node 26, sans script d'installation de paquet et sans module natif ; `package-lock.json` toujours cohérent (un lock désynchronisé fait échouer `npm ci`, donc la mise à jour, avant toute bascule). `npm run build` tourne **sans réseau** (`vaeom-compilation.service`) : aucune étape de compilation ne doit télécharger quoi que ce soit ; la sortie (`apps/*/dist`) ne contient ni lien symbolique ni fichier spécial.
6. **Fichiers de `deploy/`** : toute évolution (unité, Caddyfile, polkit, `install.sh`, commande `vaeom`, composant du certificat) passe par une nouvelle exécution d'`install.sh`, à indiquer dans les notes de version, **et incrémente `deploy/DEPLOY_VERSION`** : ajouter la nouvelle valeur et l'empreinte de `deploy/` dans `apps/updater/test/deploy-empreintes.json` (le test `deploy-version.test.ts` échoue tant que ce n'est pas fait et donne la ligne à ajouter ; une empreinte publiée ne change jamais).
7. **Migrations en une transaction** : une migration ne contient ni `BEGIN`/`COMMIT`, ni `PRAGMA foreign_keys`, ni `VACUUM` (elle s'exécute dans la transaction unique du lot) ; une reconstruction de table se déclare par `fkOff` et `fkCheck`.
8. **Durcissement de `vaeom-maj.service` et des unités de compilation** : git et ssh-keygen tournent dans `vaeom-maj.service`, tar, npm, esbuild et Vite dans `vaeom-dependances.service` et `vaeom-compilation.service` ; une option systemd peut y refuser un appel système sur un serveur récent sans qu'aucun test ne le voie (incident v0.19.2, [registre des incidents](exploitation/INCIDENTS.md)). Toute option ajoutée s'essaie d'abord sur un serveur Ubuntu à jour, **par le bouton**. `RestrictSUIDSGID` et `MemoryDenyWriteExecute` restent interdits, `SystemCallFilter` n'est permis qu'en liste de refus (test `apps/updater/test/durcissement-maj.test.ts`).
9. **Incident constaté** sur un serveur (recette ou exploitation) : une entrée dans [exploitation/INCIDENTS.md](exploitation/INCIDENTS.md) (symptôme exact, cause, correction, garde-fou) et une ligne dans le dépannage d'[INSTALLATION.md](INSTALLATION.md).
10. **`DEPLOY_VERSION` incrémenté** : mettre la même valeur dans `SCRIPT_DEPLOY_VERSION` en tête de `deploy/install.sh` (test `deploy-version.test.ts`). Une ancienne copie du script refuse alors la nouvelle version au lieu de poser une partie seulement des fichiers.

11. **Composant du certificat (`vaeom-certs.service`)** : il tourne **sans accès réseau** (`IPAddressDeny=any`, seule la boucle locale). Toute commande qu'il lance (`caddy validate`, openssl, systemctl) ne doit rien chercher sur le réseau : un paquet jeté attend jusqu'au délai, sans message (incident du 2026-12-01, OCSP). Une option du Caddyfile qui contacte l'extérieur au chargement d'un certificat (agrafage OCSP, récupération de chaîne) est désactivée. Tout changement de ce composant ou du Caddyfile s'essaie avec un **vrai certificat d'AD** (extensions AIA, CRL, OCSP), pas seulement avec ceux des tests.
12. **Messages d'échec** : un échec montré à l'utilisateur dit la vraie raison (délai dépassé, message exact de l'outil) et ce qu'il faut faire ; jamais un libellé générique qui cache la cause.
13. **Toujours retélécharger `install.sh`** avant de le relancer, dans la documentation comme dans les messages (commande `curl -fsSLO …` donnée en entier).

## Signature des versions (S-01)
> **État au 2026-12-10 ([ADR-012](adr/012-signature-facultative.md))** : aucune clé n'est inscrite dans `deploy/signataires-autorises`, la signature des versions n'est donc **pas exigée** (tag annoté sur `production` suffit) et le miroir est écrit par la clé de déploiement `MIROIR_CLE`. Ce qui suit décrit le fonctionnement dès qu'une clé est inscrite.

Un tag `vX.Y.Z` n'est installé (par l'updater comme par `install.sh`) que s'il est **annoté, signé par une clé SSH autorisée, sur la branche `production`**, et vérifié **avant** toute extraction ou compilation. Échec = refus, jamais un avertissement. Compromettre GitHub (compte, jeton, secret du miroir, interception TLS) ne suffit plus : il faut aussi la clé matérielle.

**Clés autorisées** : `deploy/signataires-autorises` (format `allowed_signers` d'OpenSSH, `namespaces="git,vaeom-install"` : tags et signature d'`install.sh`, une ligne par clé, plusieurs lignes possibles pour la rotation). `install.sh` en embarque une copie exacte (fonction `signataires_embarques`, test `apps/updater/test/signataires.test.ts`) et la pose dans `/etc/vaeom/signataires-autorises` (root:root 0644). L'updater ne lit **que** cette copie, jamais celle du dépôt téléchargé. Fichier absent ou sans clé : l'updater refuse tout (« relancez sudo bash install.sh ») ; `install.sh` refuse de s'exécuter (copie de développement).

**Anciennes versions** : les tags antérieurs à la première version signée ne sont pas signés : ils deviennent **inapplicables**, par le bouton, en automatique, par `install.sh` (`VAEOM_REF=v0.20.2` refusé), y compris pour un retour à une version antérieure. Le retour arrière automatique de l'updater (vers le dossier déjà compilé de la version précédente) n'est pas concerné. Une installation de test d'une **branche** (`VAEOM_REF=<branche>`) exige un commit de tête signé par une clé autorisée (`git verify-commit`).

### Côté publication (poste du développeur)
1. Créer la clé sur la clé matérielle FIDO2 (une fois ; PIN et contact exigés à chaque signature) :
   ```bash
   ssh-keygen -t ed25519-sk -O resident -O verify-required -C "publication-vaeom" -f ~/.ssh/vaeom_publication_sk
   ```
2. Ajouter dans `deploy/signataires-autorises` la ligne `vaeom-publication namespaces="git,vaeom-install" <contenu de ~/.ssh/vaeom_publication_sk.pub sans le commentaire>`, **recopier le fichier à l'identique** dans la fonction `signataires_embarques` d'`install.sh` (le test le vérifie), incrémenter `deploy/DEPLOY_VERSION`. Communiquer l'empreinte (`ssh-keygen -lf ~/.ssh/vaeom_publication_sk.pub`) aux administrateurs **hors GitHub** (document interne, courriel) : c'est elle qu'ils comparent.
   **Première clé, avant la publication de la v0.21.0** : ne pas incrémenter `DEPLOY_VERSION` (il reste à 5, aucun serveur ne l'a encore reçu) ; recalculer seulement l'empreinte `"5"` de `apps/updater/test/deploy-empreintes.json` avec la valeur donnée par l'échec de `npx vitest run apps/updater/test/deploy-version.test.ts` (sans suivre sa consigne de passer à 6). Après la publication, la règle normale s'applique (incrément, nouvelle entrée).
3. Configuration git du dépôt de travail :
   ```bash
   git config gpg.format ssh
   git config user.signingkey ~/.ssh/vaeom_publication_sk.pub
   git config tag.gpgSign true
   ```
4. À chaque version : signer `install.sh` (signature détachée, espace de noms `vaeom-install`) et la committer sur `developpement` **avant** l'avance rapide de `production` ; puis, sur le commit de `production`, signer le tag et le vérifier **avant** de le pousser (commandes complètes : [DEPOT-GITHUB.md](DEPOT-GITHUB.md), sections 1 et 5) :
   ```bash
   ssh-keygen -Y sign -f ~/.ssh/vaeom_publication_sk -n vaeom-install deploy/install.sh     # produit deploy/install.sh.sig
   git add deploy/install.sh.sig && git commit -m "install.sh : signature X.Y.Z"     # sur developpement, puis avance de production
   git tag -s vX.Y.Z -m "Vaeom X.Y.Z" origin/production
   git -c gpg.ssh.allowedSignersFile=deploy/signataires-autorises -c gpg.minTrustLevel=fully verify-tag vX.Y.Z
   ```
   `deploy/install.sh.sig` est exclu de l'empreinte de `deploy/` (`deploy-version.test.ts`) : le re-signer n'oblige pas à relancer `install.sh`.
5. **Rotation** : ajouter la nouvelle clé (nouvelle ligne), publier une version signée par l'ANCIENNE, faire relancer `install.sh` partout (la page *Mises à jour* le demande : `DEPLOY_VERSION`), puis signer avec la nouvelle et retirer l'ancienne ligne dans une version suivante. **Clé perdue ou compromise** : retirer sa ligne, publier une version signée par une autre clé autorisée, faire relancer `install.sh` ; sans autre clé, chaque serveur doit recevoir un `install.sh` vérifié par un autre moyen. D'où l'intérêt de deux clés matérielles enregistrées (l'une au coffre).

### Côté administrateur : vérifier install.sh

Tant qu'aucune clé n'est inscrite (ADR-012), il n'y a pas de `install.sh.sig` : télécharger `install.sh` puis `sudo bash install.sh`. La procédure ci-dessous s'applique dès qu'une clé est inscrite.

`install.sh` est la racine de confiance du serveur (il pose la liste des clés lue ensuite par l'updater) : le vérifier **avant** de le lancer.
```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh.sig
# Clés de publication : lignes de deploy/signataires-autorises (espace de noms « vaeom-install » déjà autorisé)
grep -v '^#' <(curl -fsSL https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/signataires-autorises) > signataires-install
ssh-keygen -lf <(awk '{print $3, $4}' signataires-install)   # empreinte(s) : à comparer à celle reçue HORS GitHub
ssh-keygen -Y verify -f signataires-install -I vaeom-publication -n vaeom-install -s install.sh.sig < install.sh
# attendu : Good "vaeom-install" signature for vaeom-publication with ED25519-SK key SHA256:… (empreinte identique)
sudo bash install.sh
```
Ces fichiers venant de GitHub, seule la comparaison de l'empreinte avec une valeur obtenue **par un autre canal** protège contre un GitHub compromis. Signature invalide ou empreinte différente : ne pas lancer le script, prévenir le responsable de publication.

## Publier une version
1. `npm run verify` vert, CHANGELOG à jour.
   - **Recette serveur** si `deploy/` ou l'updater changent : sur un vrai serveur Ubuntu à jour, installé par `install.sh` à la version précédente, mettre à jour **par le bouton** (pas seulement par `install.sh`, qui tourne en root hors bac à sable), puis relancer `install.sh` (retéléchargé) si la page le demande et vérifier `sudo vaeom statut` et `cat /etc/vaeom/deploy-version`.
   - **Recette du certificat** si `deploy/certs/` ou le Caddyfile changent : installer un vrai certificat de l'AD depuis l'interface (dépôt, vérification, installation, *Dernière demande* « réussie »), puis revenir au certificat local.
2. `package.json` (et le paquet racine de `package-lock.json`) : `"version": "X.Y.Z"` → commit sur `developpement`, puis passage sur `production` à la version finale auditée.
3. Le développeur signe `install.sh` puis crée, **signe** (clé FIDO2), vérifie et pousse le tag annoté `vX.Y.Z` (section « Signature des versions » ; commandes et droits : [DEPOT-GITHUB.md](DEPOT-GITHUB.md)) (validation humaine) sur ce commit. `release.yml` : d'abord la vérification de la signature du tag et de `deploy/install.sh.sig` (tout le reste en dépend), puis la CI complète ; un job **en lecture seule** (`contents: read`) contrôle tag = `package.json` et génère la SBOM CycloneDX (le seul job qui exécute npm) ; la SBOM est signée (Sigstore) ; un job distinct, le seul à pouvoir écrire dans le dépôt privé, publie la release GitHub (notes, `install.sh` et sa signature, SBOM), sans npm ni cache ; enfin le job `miroir` vérifie que le commit du tag est sur `production` et pousse `production` et le tag sur le dépôt public `DRACORIX/vaeom_task_manager` (jeton éphémère de la GitHub App du miroir, jamais `--force`). Aucune image n'est produite.
4. Les serveurs voient le tag (sur le miroir public) à leur prochaine vérification : le bouton le propose aussitôt, l'automatique l'applique 72 h après la date du tag. Un tag non signé, léger, hors de `production`, dont le nom signé diffère, recréé, ou dont `package.json` annonce une autre version est refusé par l'updater et par `install.sh`. Un tag publié ne se déplace jamais (section « Tag déplacé ou recréé »).

## Limites connues (backlog)
- Signature : la confiance repose sur la clé matérielle de publication et sur l'`install.sh` vérifié par l'administrateur. Pas de liste de révocation d'une version publiée : le délai de 72 h de l'automatique laisse le temps de publier une version corrective (plus haute), que les serveurs en automatique prendront à sa place. Les dépendances npm restent vérifiées par `package-lock.json` seulement (pas de signature) ; leur code ne s'exécute que dans `vaeom-compilation.service`, sans réseau.
- Les versions compilées appartiennent à `vaeom-maj`, qui garde la main sur le lien `courante` et la demande de restauration : une compromission de `vaeom-maj` lui-même (faille de git ou de l'updater) reste grave. À terme : compiler en CI et livrer une archive signée (ADR-006), bascule faite par root.
- Un updater d'une version antérieure joint encore `/healthz` avec le jeton partagé pendant la mise à jour qui apporte le jeton de santé ; les suivantes n'envoient plus que le jeton dérivé.
- La compilation télécharge les dépendances depuis `registry.npmjs.org` à chaque version (intégrité contrôlée par `package-lock.json`). Coupures réseau : npm réessaie chaque téléchargement (`.npmrc` : `fetch-retries=5`, attente de 20 s à 2 min), puis l'updater et `install.sh` refont `npm ci` une fois après 30 s ; au-delà, la mise à jour échoue **avant** toute bascule (version en service intacte) ; la version est alors mise de côté et n'est plus appliquée automatiquement : relance manuelle (bouton **Mettre à jour**, ou `sudo vaeom maj-verifier`). Pas de seconde tentative si le délai de 20 min est déjà épuisé.
