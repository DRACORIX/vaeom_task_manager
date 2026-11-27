# ADR-006 : installation native (systemd), mises à jour par git

## Statut
Acceptée (2026-11-24), v0.15.0. Remplace l'[ADR-002](002-mises-a-jour-updater.md). L'installation Docker (v0.14.x) est archivée sous le tag `archive-docker-v0.14.4`.
**Partie « clé de déploiement SSH » remplacée par l'[ADR-007](007-miroir-public-https.md) (v0.15.1)** : les serveurs lisent désormais un miroir public en HTTPS anonyme ; les mentions de clé ci-dessous décrivent la v0.15.0.

## Contexte
- **Conflits de sous-réseaux** : les ponts Docker (172.17.0.0/16 et réseaux compose en 172.x) chevauchent des plages du réseau local de l'entreprise ; des postes ou serveurs de ces plages deviennent injoignables depuis le serveur. Exigence : l'application ne crée **aucun** sous-réseau interne (10.x, 172.x).
- **Un seul port exposé** : 443/TCP. Pas de port 80, pas de HTTP/3 (UDP). SSH reste ouvert pour l'administration.
- Docker publiait ses ports en contournant `ufw`, et l'updater détenait le socket Docker (équivalent root sur l'hôte).
- Le dépôt est privé : le registre d'images exigeait un jeton stocké sur chaque serveur.
- Cible : Ubuntu Server 24.04+ (26.04 conseillée), des centaines d'installations administrées par des non-spécialistes.

## Décision
- **Paquets officiels** : Node.js 26 (NodeSource) et Caddy (dépôt Cloudsmith), mis à jour par apt avec le système.
- **Deux services systemd durcis, deux comptes système** : `vaeom.service` (compte `vaeom`, `127.0.0.1:8080`) et `vaeom-maj.service` (compte `vaeom-maj`, `127.0.0.1:8081`). `ProtectSystem=strict`, `NoNewPrivileges`, aucune capacité, `ReadWritePaths` limités, limites mémoire et tâches.
- **Caddy natif** seul sur le réseau : 443/TCP, HTTP/1.1 et HTTP/2, pas de redirection HTTP, défi Let's Encrypt TLS-ALPN uniquement, API d'administration sur socket Unix.
- **Jeton partagé** application ↔ updater dans `/etc/vaeom/updater-token` (root 0600), transmis par `LoadCredential` (jamais dans l'environnement ni dans un fichier lisible par un autre compte).
- **polkit** : `vaeom-maj` peut seulement démarrer, arrêter, redémarrer `vaeom.service` et effacer son état d'échec (`reset-failed`, sinon la limite de démarrages de systemd pourrait bloquer un retour arrière), et redémarrer `vaeom-maj.service`. Rien d'autre, sans mot de passe possible.
- **Séparation des comptes et des chemins** (revue de sécurité de la v0.15.0) : root ne lit ni n'écrit jamais à travers un chemin contrôlé par un compte non privilégié ; `vaeom-maj` n'a aucun accès aux données ; la base est restaurée par l'application elle-même.
  - `/opt/vaeom` appartient à root ; `/opt/vaeom/current -> releases/courante` est un lien de root posé une fois. `vaeom-maj` ne bascule que le lien `releases/courante`, dans `/opt/vaeom/releases` (`vaeom-maj:vaeom` 2750 : le setgid donne au groupe `vaeom` la lecture des versions, sans écriture).
  - `vaeom-maj` n'est **pas** membre du groupe `vaeom` ; ses `ReadWritePaths` sont `/opt/vaeom/releases`, `/opt/vaeom/repo` et `/var/lib/vaeom-maj`. `/var/lib/vaeom` est en `vaeom:vaeom` 0750 (sauvegardes 0700).
  - *(v0.15.0, remplacé par l'ADR-007)* Clé de déploiement générée par root dans `/etc/vaeom/deploy_key` (`root:vaeom-maj` 0640), clés d'hôte de GitHub dans `/etc/vaeom/github_known_hosts` (root 0644) ; même commande SSH pour l'updater et `install.sh` (`ssh -F /dev/null`, `IdentitiesOnly`, `BatchMode`, `StrictHostKeyChecking=yes`, `UpdateHostKeys=no`), passée par `GIT_SSH_COMMAND` aux seules commandes git.
  - `install.sh` travaille sur **son propre miroir nu** (`/var/lib/vaeom-install/depot.git`, root 0700) : choix de la version, fichiers `deploy/`, archive du commit passée par un tube à `vaeom-maj` pour la compilation. Il arrête l'updater pendant toute son exécution et lance les commandes des autres comptes dans une session sans terminal (`setsid`).
- **Mises à jour par git** : le serveur suit les tags `vX.Y.Z` du dépôt (v0.15.0 : par une clé de déploiement SSH en lecture seule ; depuis la v0.15.1 : miroir public en HTTPS anonyme, ADR-007). Il compile la version sur place (`git archive`, `npm ci --ignore-scripts`, `npm run build`), l'assemble en lecture seule dans `/opt/vaeom/releases/<X.Y.Z>-<sha7>`, bascule atomiquement le lien `releases/courante`, contrôle la santé (`/healthz` avec jeton, version exacte), et revient en arrière en cas d'échec. Il se redémarre lui-même après succès. Nettoyage : les 3 versions les plus récentes, plus la courante et la précédente.
- **Retour arrière et base** : l'updater dépose une demande `/opt/vaeom/releases/restauration.json` (`{"version":"X.Y.Z"}`, version en échec), rebascule et relance la version précédente ; l'application, au démarrage et avant d'ouvrir la base (`RESTORE_REQUEST_FILE`), vérifie la demande et la sauvegarde d'avant migration (sans suivre de lien, propriétaire, tailles, schéma) puis la remet en place ; l'updater retire la demande après le contrôle de santé.
- **Installation** : `deploy/install.sh` unique, idempotent et relançable ; commande d'administration `vaeom` (premier accès, réinitialisations, statut, journaux avec liste blanche d'options).
- **Publication** : le développeur pousse le tag ; la CI vérifie, génère la SBOM dans un job en lecture seule, puis un job distinct publie la release GitHub (notes, `install.sh`, SBOM) sans image.

## Conséquences
- **[+]** Aucun sous-réseau créé, un seul port exposé, `ufw` effectif ; plus de socket Docker : l'updater n'a plus d'équivalent root, seulement quelques actions systemd autorisées par polkit, et aucun accès aux données.
- **[+]** Aucune chaîne application → `vaeom-maj` → root : root n'agit jamais à travers un chemin d'un compte non privilégié, l'updater ne lit ni n'écrit la base.
- **[+]** L'updater fait partie de la version et se met à jour lui-même (limite de l'ADR-002 levée).
- **[+]** Plus de jeton de registre sur les serveurs (v0.15.0 : une clé de déploiement en lecture seule ; v0.15.1 : plus aucun secret, ADR-007).
- **[-]** Compilation sur chaque serveur : 2 Go de mémoire au minimum (fichier d'échange ajouté si besoin), 3 à 10 minutes par mise à jour, accès sortant à `registry.npmjs.org`. Risque de chaîne d'approvisionnement npm à chaque compilation, atténué par `npm ci --ignore-scripts` et un `package-lock.json` intègre.
- **[-]** Plus d'images signées (cosign) : l'intégrité repose sur l'accès au dépôt (v0.15.1 : TLS vers github.com et rulesets du miroir, ADR-007) et sur la protection des droits d'écriture du dépôt. Tags signés vérifiés par les serveurs prévus dans une prochaine version ; d'ici là, un seul compte en écriture sur le dépôt privé et rulesets sur le miroir public (ADR-007, [DEPOT-GITHUB.md](../DEPOT-GITHUB.md)).
- **[-]** Qui contrôle `vaeom-maj` peut toujours remplacer le code de l'application (il compile et bascule les versions), donc à terme agir comme elle : risque inhérent à un updater, limité par le durcissement systemd et polkit ; aucun chemin vers root.
- **[-]** Unités, Caddyfile et règle polkit ne changent qu'en relançant `install.sh`.
- **[!]** Migration manuelle des installations Docker v0.14 (sauvegarde du volume, désinstallation, installation native, restauration) : annexe de `docs/INSTALLATION.md`.

## Alternatives écartées
1. **Garder Docker** en fixant les plages (`default-address-pools`, `bip`) : possible mais à régler serveur par serveur selon le réseau local, ponts toujours créés, ports publiés hors `ufw`, socket Docker toujours nécessaire à l'updater. Écarté.
2. **Compiler en CI et livrer une archive** (release GitHub téléchargée par le serveur) : évite la compilation sur place, mais exige un jeton d'accès aux releases tant que le dépôt est privé, plus une chaîne de signature et de vérification de l'archive à construire. Écarté pour cette version ; à reconsidérer si la compilation sur place pose problème (mémoire, accès à npm).
3. **Mode hôte de l'ADR-002** (Docker + unité `.path` pour l'updater) : garde les inconvénients réseau de Docker. Écarté.

## Note (v0.19.1, 2026-11-27) : mise à jour plus sûre
Écarts d'un audit de la mise à jour, corrigés sans changer les décisions ci-dessus :
- **Migrations tout ou rien** : toutes les migrations en attente s'appliquent dans une seule transaction (`BEGIN IMMEDIATE`), clés étrangères suspendues pour tout le lot si une reconstruction de table l'exige, puis vérifiées avant validation. Un échec laisse la base au schéma de départ. Les serveurs en 0.15.1 sont pilotés par l'updater et le `restore.ts` de la 0.15.1, non modifiables : c'est le serveur de la version cible qui porte la correction.
- **Sauvegarde d'avant migration** : contrôlée (`PRAGMA quick_check`) avant et après la copie ; réutilisée pendant des redémarrages en boucle de la même version au même schéma, seulement si elle a moins de 10 minutes et si l'empreinte du contenu de la base (notée dans `last-migration.json`, champ ignoré par les anciens `restore.ts`) n'a pas changé ; jamais élaguée tant que `last-migration.json` la désigne. `restore.ts` restaure aussi une base intermédiaire (schéma entre `fromSchema` exclu et `toSchema`). Base endommagée : refus de migrer, code 3.
- **Contrôle de santé** : sortie anticipée si l'application redémarre en boucle (lecture seule de `NRestarts` et du sous-état, sans droit polkit supplémentaire).
- **Fichiers d'installation versionnés** (`deploy/DEPLOY_VERSION`) : l'application signale qu'il faut relancer `install.sh`, et la mise à jour automatique attend cette relance ; le principe « unités, polkit et Caddyfile ne changent qu'avec `install.sh` » est conservé (l'updater n'écrit toujours aucun code exécuté par root). `install.sh` conserve les réglages facultatifs de `vaeom.env` et `maj.env`.
- **Compilation en priorité basse** (`Nice=10`, `CPUWeight=20`, `IOWeight=20` dans `vaeom-maj.service`).
- **Pas de retour arrière après validation** (inchangé, désormais documenté avec la restauration manuelle dans `docs/MISE-A-JOUR.md`).
