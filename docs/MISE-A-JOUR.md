# Mises à jour : fonctionnement et règles

Depuis la v0.15.0 (installation native, [ADR-006](adr/006-installation-native.md)), le serveur suit les **tags `vX.Y.Z`** du dépôt GitHub par git, compile la version sur place et bascule par lien symbolique. Il n'y a plus d'images ni de registre.

## Pour l'utilisateur
- **Manuel** : *Mises à jour* → *Vérifier maintenant* → *Mettre à jour vers X.Y.Z* → *Confirmer*. La compilation prend 3 à 10 minutes, pendant lesquelles l'application reste en service ; l'interruption se limite au redémarrage (quelques secondes).
- **Automatique** (`AUTO_UPDATE=true` dans `/etc/vaeom/maj.env`, question à l'installation, `false` par défaut) : au démarrage de l'updater puis toutes les 6 h (`CHECK_INTERVAL_HOURS`), il vérifie et installe la dernière version publiée.
- **Saut de versions** : 1.2 passe directement en 1.4, sans installer 1.3.
- **Sécurité** : si la nouvelle version ne répond pas sainement, l'ancienne revient seule, et l'application remet elle-même la base sauvegardée juste avant la migration. Une version en échec n'est plus retentée automatiquement ; seule une relance manuelle la retente.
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
                  ─► releases/X.Y.Z-<sha7>/ assemblé à part puis renommé, lecture seule (réutilisé s'il est déjà complet)
   2. verifying   ─► VERSION et REVISION du dossier == cible
   3. applying    ─► précédent = cible de releases/courante ─► demande de restauration restée ? supprimée
                  ─► lien releases/courante remplacé atomiquement (lien temporaire .courante.tmp-<pid> + rename)
                  ─► systemctl reset-failed puis restart vaeom.service (autorisés par polkit)
   4. healthcheck ─► GET 127.0.0.1:8080/healthz avec le jeton : 200 et "version" == X.Y.Z, en 120 s au plus
                     (sortie immédiate si « systemctl is-failed vaeom.service »)
   5. succès      ─► historique ; nettoyage : garder les 3 versions les plus récentes (ordre des numéros de version),
                     plus la courante et la précédente
                  ─► systemctl restart --no-block vaeom-maj.service : l'updater redémarre sur son nouveau code
      échec après bascule ─► stop vaeom ─► demande de restauration releases/restauration.json {"version":"X.Y.Z"}
                          ─► lien remis sur le précédent ─► reset-failed + start vaeom
                          ─► santé (version précédente, ou aucune version annoncée)
                          ─► demande supprimée ─► « rolled_back », version mise de côté (failed)
      échec avant bascule ─► « error », rien n'est touché
app au démarrage ─► RESTORE_REQUEST_FILE présent ? ─► restauration de la base par l'application (ci-dessous)
                ─► migrations en attente ? ─► VACUUM INTO backups/pre-<ts>-<version>.db + backups/last-migration.json
                                           ─► migrations 1..N en transaction
                ─► base plus récente que l'app ? ─► refus de démarrer (code 3), pas de corruption
```
- La version n'est annoncée par `/healthz` qu'avec le jeton partagé (`/etc/vaeom/updater-token`, transmis par `LoadCredential`) : rien de public.
- Une seule opération à la fois ; l'updater refuse une deuxième demande pendant une compilation. `install.sh` arrête l'updater pendant tout son travail.
- **L'updater ne touche jamais aux données** (`/var/lib/vaeom`) : il n'en a ni le droit d'accès (pas membre du groupe `vaeom`) ni la configuration. Il n'écrit que dans `/opt/vaeom/releases`, `/opt/vaeom/repo` et `/var/lib/vaeom-maj`.

### Restauration de la base après un retour arrière
C'est **l'application** (compte `vaeom`, propriétaire des données) qui restaure sa base, à son démarrage, avant de l'ouvrir (`apps/server/src/restore.ts`) :
1. L'updater (ou `install.sh`, par le compte `vaeom-maj`) dépose la demande `/opt/vaeom/releases/restauration.json` = `{"version":"X.Y.Z"}` (X.Y.Z = version **en échec**), en création exclusive, mode 0640, groupe `vaeom` (setgid du dossier). L'application en connaît le chemin par `RESTORE_REQUEST_FILE` dans `/etc/vaeom/vaeom.env` (variable absente en développement : fonction désactivée).
2. L'application démarrée (version précédente) vérifie tout, sans jamais suivre de lien : demande = fichier ordinaire de 4 Kio au plus, version `X.Y.Z` différente de la sienne ; `backups/last-migration.json` (fichier ordinaire, 4 Kio au plus) écrit par cette même version X.Y.Z ; nom de sauvegarde `pre-<n>-<…>.db` ; sauvegarde = fichier ordinaire appartenant au compte de l'application et vraie base SQLite ; base courante au schéma atteint par la migration de X.Y.Z (sinon : déjà restaurée ou autre cas, rien à faire).
3. Copie de la sauvegarde vers `vaeom.db.restauration` (nouveau fichier, 0640), synchronisation, suppression de `-wal`/`-shm`, renommage sur `vaeom.db`, suppression de `last-migration.json` ; journal « base restaurée ». Idempotent.
4. Toute anomalie : journal d'avertissement « restauration de la base non effectuée » et démarrage normal ; si la base est trop récente, le contrôle de schéma arrête l'application (code 3).
5. L'application ne peut pas supprimer la demande (dossier non inscriptible pour elle) : l'updater ou `install.sh` la supprime une fois la santé confirmée. Si la version précédente ne redémarre pas, la demande reste en place et sera traitée au démarrage suivant.

### Tag déplacé
Un tag publié ne doit **jamais** être déplacé (recréé sur un autre commit) : publier une nouvelle version. Les tags ne sont jamais récupérés de force : un tag déplacé fait échouer `install.sh` (« Un tag déjà récupéré a été DÉPLACÉ ») et la vérification de l'updater. Si le déplacement est voulu et vérifié, supprimer le tag local sur le serveur, puis relancer :
```bash
sudo git -C /var/lib/vaeom-install/depot.git tag -d vX.Y.Z
sudo -u vaeom-maj git -C /opt/vaeom/repo tag -d vX.Y.Z
```

## Ce que l'updater ne change pas
Unités systemd, `Caddyfile`, règle polkit, commande `/usr/local/bin/vaeom`, fichiers `/etc/vaeom/*.env` et **composant root du certificat** (`/usr/local/libexec/vaeom-certs`, unités `vaeom-certs.service` et `vaeom-certs.path`, [ADR-008](adr/008-certificats-administration.md)) ne changent **qu'en relançant `install.sh`** (pris dans la version installée). C'est voulu : l'updater (`vaeom-maj`) n'écrit jamais de code exécuté par root.

Une version qui les modifie le signale en gras, en tête de ses notes de version (`CHANGELOG.md`). Node.js et Caddy sont mis à jour par apt, avec le système.

**v0.18.0 : certificat depuis l'interface** : la mise à jour qui apporte *Administration → Certificat* exige de **relancer `sudo bash install.sh`** une fois : installation du composant root (programme, unités `vaeom-certs.service` et `.path`, zone `/var/lib/vaeom-certs`) et nouvelle version de `vaeom.service` (écriture dans la seule zone d'attente). Tant que ce n'est pas fait, l'application fonctionne normalement, mais la page indique « Composant d'installation absent » et rien ne peut être déposé. Une correction ultérieure du composant demande, elle aussi, de relancer `install.sh`. Vérifier ensuite : `sudo vaeom statut` (ligne `vaeom-certs.path` active).

## Règles pour les développeurs
1. **Migrations append-only** (`apps/server/src/migrations.ts`) : une migration publiée ne change plus jamais. Nouvelle évolution = nouvel `id`.
2. **Compatibilité ascendante des données** : une migration doit réussir depuis *n'importe quelle* version antérieure publiée. Tester sur une base de la plus ancienne version supportée.
3. **Pas de migration destructive en une étape** : renommer une colonne = ajouter, copier, puis supprimer dans une version ultérieure.
4. **Configuration** : une nouvelle variable d'environnement a toujours une valeur par défaut sûre (les serveurs existants ne modifient pas leurs fichiers `/etc/vaeom/*.env`).
5. **Compilation sur le serveur** : `npm ci --ignore-scripts` puis `npm run build` doivent réussir sur Ubuntu avec Node 26, sans script d'installation de paquet et sans module natif ; `package-lock.json` toujours cohérent (un lock désynchronisé fait échouer `npm ci`, donc la mise à jour, avant toute bascule).
6. **Fichiers de `deploy/`** : toute évolution (unité, Caddyfile, polkit) passe par une nouvelle exécution d'`install.sh`, à indiquer dans les notes de version.

## Publier une version
1. `npm run verify` vert, CHANGELOG à jour.
2. `package.json` (et le paquet racine de `package-lock.json`) : `"version": "X.Y.Z"` → commit sur `developpement`, puis passage sur `production` à la version finale auditée.
3. Le développeur crée et pousse le tag `vX.Y.Z` (commandes et droits : [DEPOT-GITHUB.md](DEPOT-GITHUB.md)) (validation humaine) sur ce commit. `release.yml` : CI complète, puis un job **en lecture seule** (`contents: read`) contrôle tag = `package.json` et génère la SBOM CycloneDX (le seul job qui exécute npm) ; un job distinct, le seul à pouvoir écrire, télécharge la SBOM et publie la release GitHub (notes, `install.sh`, SBOM), sans npm ni cache ; enfin le job `miroir` vérifie que le commit du tag est sur `production` et pousse `production` et le tag sur le dépôt public `DRACORIX/vaeom_task_manager` (clé du secret `MIROIR_CLE`, jamais `--force`). Aucune image n'est produite.
4. Les serveurs voient le tag (sur le miroir public) à leur prochaine vérification. Un tag dont `package.json` annonce une autre version est refusé par l'updater et par `install.sh`. Un tag publié ne se déplace jamais (section « Tag déplacé »).

## Limites connues (backlog)
- Tags non signés : l'intégrité repose sur TLS vers `github.com` et sur les rulesets du miroir public (seule la CI y écrit, tags `v*` ni déplaçables ni supprimables) ([ADR-007](adr/007-miroir-public-https.md)). **Tags signés vérifiés par l'updater toujours prévus.** Tags jamais récupérés de force.
- La compilation télécharge les dépendances depuis `registry.npmjs.org` à chaque version (intégrité contrôlée par `package-lock.json`). Coupures réseau : npm réessaie chaque téléchargement (`.npmrc` : `fetch-retries=5`, attente de 20 s à 2 min), puis l'updater et `install.sh` refont `npm ci` une fois après 30 s ; au-delà, la mise à jour échoue **avant** toute bascule (version en service intacte) ; la version est alors mise de côté et n'est plus appliquée automatiquement : relance manuelle (bouton **Mettre à jour**, ou `sudo vaeom maj-verifier`). Pas de seconde tentative si le délai de 20 min est déjà épuisé.
