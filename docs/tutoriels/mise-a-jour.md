# Tutoriel : mettre à jour un serveur

Ce tutoriel s'adresse à la personne qui gère le serveur Ubuntu. Les commandes se lancent **sur le serveur**, en SSH, avec un compte `sudo`. Le fonctionnement détaillé (updater, retour arrière, restauration de la base) est dans [MISE-A-JOUR.md](../MISE-A-JOUR.md).

## Les deux façons de mettre à jour
- **Le bouton** *Administration → Mises à jour → Vérifier maintenant → Mettre à jour vers X.Y.Z → Confirmer*, ou la mise à jour automatique (`AUTO_UPDATE=true`). Il installe le code de la nouvelle version, mais **pas** les fichiers d'installation du serveur (services systemd, règle polkit, Caddyfile, commande `vaeom`, composant du certificat, fichiers `/etc/vaeom/*.env`).
- **Relancer `sudo bash install.sh`**. Le script installe la dernière version publiée (même compilation, même contrôle de santé, même retour arrière que le bouton) **et** pose les fichiers d'installation. Configuration, jeton, données et réglages facultatifs sont conservés ; aucune question n'est posée.

Quand une version apporte de nouveaux fichiers d'installation, ses notes (`CHANGELOG.md`) le disent en gras. Depuis la v0.19.1, la page *Mises à jour* affiche aussi « **Cette version demande aussi de relancer install.sh** » avec la commande. Dans ce cas, la mise à jour automatique est suspendue jusqu'à la relance ; le bouton, lui, reste utilisable.

Une mise à jour en échec revient seule à la version précédente, avec la base d'avant (l'application la restaure elle-même). En revanche, **une fois la nouvelle version validée** (contrôle de santé réussi), il n'y a **plus de retour arrière automatique** : revenir à l'état d'avant demande une restauration manuelle, avec perte de ce qui a été saisi depuis.

**Depuis la v0.21.0**, chaque version est **signée** : l'updater et `install.sh` n'installent qu'un tag signé par la clé de publication de Vaeom, et la mise à jour automatique attend **72 heures** après la publication (le bouton reste immédiat).

---

## Mettre à jour un serveur vers la v0.21.0

La v0.21.0 corrige l'audit de sécurité du 2026-12-03 (versions signées, compilation isolée, double authentification facultative, inscription libre fermée…, voir `CHANGELOG.md`). Migration 24. Elle demande de **relancer `install.sh` une fois** (`DEPLOY_VERSION` 5) avec un script **vérifié** : c'est lui qui pose sur le serveur la clé de publication que l'updater utilisera ensuite.

1. **Sauvegarde** (section v0.19.1, étape 2).
2. *Administration → Mises à jour* → **Mettre à jour vers 0.21.0** (le bouton d'une v0.20.x l'installe ; l'automatique attend la relance). On peut aussi passer directement à l'étape 3 : `install.sh` met à jour et relance en une seule opération.
3. **Télécharger et vérifier `install.sh`**, puis le lancer. L'empreinte de la clé de publication vous est communiquée **hors GitHub** (document interne, courriel du responsable de publication) : c'est elle qu'on compare.
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
   ```
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh.sig
   ```
   ```bash
   curl -fsSL https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/signataires-autorises | grep -v '^#' > signataires-install
   ```
   ```bash
   ssh-keygen -lf <(awk '{print $3, $4}' signataires-install)
   ```
   Comparer l'empreinte affichée (`SHA256:…`) à celle reçue hors GitHub. Puis :
   ```bash
   ssh-keygen -Y verify -f signataires-install -I vaeom-publication -n vaeom-install -s install.sh.sig < install.sh
   ```
   Attendu : `Good "vaeom-install" signature for vaeom-publication with ED25519-SK key SHA256:…` (même empreinte). Sinon : **ne pas lancer le script**, prévenir le responsable de publication. Ensuite :
   ```bash
   sudo bash install.sh
   ```
4. **Vérifier** : `cat /etc/vaeom/deploy-version` affiche `5` ; `sudo vaeom statut` (services actifs, application « en bonne santé » en 0.21.0) ; `ls -l /etc/vaeom/signataires-autorises /etc/vaeom/caddy/caddy.env` (les deux existent ; `caddy.env` a été déplacé depuis `/etc/vaeom/`) ; *Administration → Mises à jour* sans avertissement.

À savoir après cette version :
- **Plus de retour vers une version non signée** (v0.20.2 et avant), même avec `VAEOM_REF` ; le retour arrière automatique d'une mise à jour ratée reste possible.
- **Inscription libre fermée**, sauf si un administrateur l'avait ouverte (*Utilisateurs*).
- Un **changement d'autorité du certificat** attend `sudo vaeom certificat-confirmer` sur le serveur ([administration système](administration-systeme.md), section 1).
- Ubuntu **24.04 ou 26.04 LTS** exigé ; Node.js et Caddy se mettent désormais à jour seuls ([INSTALLATION.md](../INSTALLATION.md), 10 bis).
- Si Caddy ne redémarre pas après la relance (durcissement incompatible avec la machine) : [INSTALLATION.md](../INSTALLATION.md), section 12.

## Mettre à jour un serveur vers la v0.20.2

Documentation seulement : bouton **Mettre à jour vers 0.20.2**, rien à relancer (`DEPLOY_VERSION` reste 4). Depuis une v0.20.0 ou plus ancienne, suivre d'abord la section v0.20.1 ci-dessous (relance d'`install.sh` retéléchargé).

## Mettre à jour un serveur vers la v0.20.1

Corrige l'installation d'un certificat de l'AD (Caddy bloqué sur le répondeur OCSP) et protège contre une ancienne copie d'`install.sh`. Depuis une v0.20.0 : sauvegarde, bouton **Mettre à jour vers 0.20.1**, puis, comme la page le demande, retélécharger et relancer `install.sh` :
```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
```
```bash
sudo bash install.sh
```
Vérifier : `cat /etc/vaeom/deploy-version` affiche `4`. Une demande à l'AD en attente et l'autorité enregistrée sont conservées : redéposer le certificat reçu.

## Mettre à jour un serveur vers la v0.20.0

La v0.20.0 apporte l'archivage revu (droit « Archiver, restaurer », migration 23) et le certificat HTTPS géré depuis l'interface (mode local, demande à l'AD, import). Depuis une v0.19.2 installée par `install.sh` :

1. **Sauvegarde** (étape 2 ci-dessous).
2. *Administration → Mises à jour* → **Mettre à jour vers 0.20.0** : le bouton fonctionne depuis la v0.19.2.
3. La page demande ensuite de **relancer `install.sh` une fois** (nouveau composant du certificat, minuterie `vaeom-certs.timer`) ; sans cette relance, l'application marche, mais « Local » et « Demander à l'AD » restent grisés. **Retéléchargez d'abord le script** : une ancienne copie ne pose pas tout ([incident du 2026-11-30](../exploitation/INCIDENTS.md)).
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
   ```
   ```bash
   sudo bash install.sh
   ```
4. **Vérifier** : `cat /etc/vaeom/deploy-version` affiche `3` (`4` à partir de la v0.20.1) ; `sudo vaeom statut` ; `systemctl list-timers vaeom-certs.timer` montre la prochaine exécution.

Pour la demande de certificat à l'AD, suivre ensuite le tutoriel [Certificat de l'AD](certificat-ad-cs.md). L'heure du serveur doit être synchronisée (`chronyc sources`), sinon le certificat signé peut être refusé comme « pas encore valide ».

## Mettre à jour un serveur vers la v0.19.2

La v0.19.2 corrige le service de mise à jour : avant elle, sur Ubuntu récent (noyau 7.0, systemd 259), le bouton et la mise à jour automatique échouaient tous avec « Échec avant remplacement : tar : code 2 (… Cannot open: Function not implemented) » (aucune donnée touchée). Elle demande donc de **relancer `install.sh` une fois** ; la procédure ci-dessous (écrite pour la v0.19.1) s'applique telle quelle, en lisant 0.19.2 à la place de 0.19.1. Depuis une v0.19.1 déjà installée par `install.sh`, il suffit des étapes 2 (sauvegarde), 3 (relance) et 4 (vérifications) ; `cat /etc/vaeom/deploy-version` doit alors afficher `2`.

**Essayer le bouton dès maintenant** (sur une v0.19.1, avant la relance) : lever l'option en cause par un fichier d'appoint, puis utiliser *Mises à jour* → *Mettre à jour vers 0.19.2* ; la page demandera ensuite la relance d'`install.sh`, après laquelle le fichier d'appoint se supprime :
```bash
sudo mkdir -p /etc/systemd/system/vaeom-maj.service.d
printf '[Service]\nRestrictSUIDSGID=no\n' | sudo tee /etc/systemd/system/vaeom-maj.service.d/tar.conf
sudo systemctl daemon-reload && sudo systemctl restart vaeom-maj
# après la relance d'install.sh :
sudo rm /etc/systemd/system/vaeom-maj.service.d/tar.conf && sudo systemctl daemon-reload
```
Une version mise de côté après un échec (`"failed"` dans `sudo vaeom maj-etat`) n'est plus retentée automatiquement : seulement par le bouton ou `install.sh`.

## Mettre à jour un serveur vers la v0.19.1

La v0.19.1 demande de **relancer `install.sh` une fois** : nouvelle version du service de mise à jour (compilation en priorité basse) et première écriture de `/etc/vaeom/deploy-version`. Elle n'a aucune migration propre ; depuis la v0.15.1, la mise à jour passe directement à la v0.19.1 (migrations 17 à 22, appliquées en une seule transaction).

Le plus simple est de **relancer directement `install.sh`** (étape 3) : il fait la mise à jour et la relance en une seule opération. Si la mise à jour a déjà été faite par le bouton ou automatiquement, l'étape 3 reste nécessaire.

### 1. Avant de commencer
1. Lire la section `v0.19.1` de `CHANGELOG.md`.
2. Prévenir les utilisateurs : l'application reste en service pendant la compilation (3 à 10 minutes) ; seul le redémarrage la coupe quelques secondes.
3. Noter l'état de départ :
   ```bash
   sudo vaeom statut        # services actifs, application « en bonne santé », updater « en service »
   sudo vaeom version       # version et commit en service
   sudo vaeom maj-etat      # phase « idle » ou « available », pas de mise à jour en cours
   df -h /var/lib           # au moins 2 Go libres (exigés pour la compilation)
   ```
4. Version imposée : si l'installation suit une version précise (`VAEOM_REF` dans `/etc/vaeom/installation.env`), `install.sh` y restera. Pour revenir aux versions publiées : `sudo VAEOM_REF=publiee bash install.sh` à l'étape 3.

### 2. Sauvegarder (conseillé)
L'application copie déjà la base avant chaque migration (`/var/lib/vaeom/backups/pre-*.db`). Une sauvegarde complète du serveur reste conseillée avant toute mise à jour. Il n'existe pas de commande `vaeom` dédiée ; voici la procédure du [guide d'administration](administration-systeme.md) (§ 5.2). Elle arrête l'application quelques secondes :
```bash
sudo systemctl stop vaeom-maj vaeom
sudo tar czf /var/backups/vaeom-$(date +%F).tar.gz -C /var/lib/vaeom .
sudo systemctl start vaeom vaeom-maj
sudo tar czf /var/backups/vaeom-config-$(date +%F).tar.gz -C /etc vaeom
```
Copier ensuite `/var/backups/vaeom-*` **hors du serveur** ; la sauvegarde de `/etc/vaeom` contient des secrets, la stocker chiffrée.

### 3. Relancer install.sh
```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
less install.sh          # relire le script avant de le lancer en root
sudo bash install.sh
```
- Le script annonce « Installation existante détectée : configuration, jeton et données conservés. », puis met le système à jour (`apt full-upgrade`), récupère la version, la compile et bascule. Pour ne pas mettre à jour le système cette fois : `sudo VAEOM_UPGRADE=false bash install.sh`.
- Les réglages facultatifs ajoutés à la main (`LOG_LEVEL`, `SESSION_*`, `JOURNAL_*`, `EVENTS_*`, `CHECK_INTERVAL_HOURS`, `KEEP_RELEASES`, `HEALTH_TIMEOUT_SEC`) sont relus et conservés depuis la v0.19.1. **Exception** : avant la v0.19.1, le script les effaçait. Si l'on relance le script d'une version plus ancienne, il faut les vérifier ensuite dans `/etc/vaeom/vaeom.env` et `/etc/vaeom/maj.env`.
- Le script refuse d'installer une version plus ancienne que celle en service (la base a pu être migrée).
- En cas d'échec du contrôle de santé, le script revient lui-même à la version précédente et l'application restaure sa base.

### 4. Vérifier
```bash
sudo vaeom statut        # vaeom, vaeom-maj, caddy actifs ; vaeom-certs.path actif ; application « en bonne santé » (version 0.19.1)
sudo vaeom version       # 0.19.1 et son commit
sudo vaeom maj-etat      # pas d'erreur ; l'historique montre le passage à 0.19.1 s'il s'est fait par l'updater
sudo cat /etc/vaeom/deploy-version   # un nombre (version des fichiers d'installation posés)
```
Dans l'application, avec un compte administrateur :
1. **Administration → Mises à jour** : version 0.19.1, **aucun** message « Cette version demande aussi de relancer install.sh ».
2. **Administration → Certificat** : la page s'affiche normalement, sans « Composant d'installation absent ».
3. Le numéro de version, en bas du menu, indique 0.19.1, sans la mention « Temps réel indisponible ».

Pour comparer au tag publié : `git rev-parse v0.19.1^{commit}` (sur un clone du dépôt) doit donner le commit affiché par `sudo vaeom version`.

### 5. Recette du temps réel (deux navigateurs)
Ouvrir Vaeom dans **deux navigateurs différents** (ou une fenêtre de navigation privée), avec deux comptes A et B membres d'une même équipe de test. Chaque changement fait chez A doit apparaître chez B **sans recharger la page**, en quelques secondes :

| Chez A | Ce que B doit voir |
|---|---|
| Créer, déplacer, terminer puis archiver une tâche dans le calendrier de l'équipe | La tâche dans l'agenda, la liste et le tableau de bord de B |
| Inviter B à voir son calendrier personnel (Partages), puis retirer le partage | L'invitation chez B, puis sa disparition (même avant acceptation) |
| Changer son nom ou sa photo (Mon compte) | Le nouveau nom ou la nouvelle photo dans l'équipe |
| Ouvrir un ticket de support (A) ; y répondre ou changer son statut (administrateur) | Le ticket et sa réponse chez l'autre partie |
| Administrateur : changer un jour férié (Paramètres) | L'agenda de B suit |
| Ouvrir la cloche et lire les notifications dans un onglet | La cloche des autres onglets du même compte suit |

Vérifier aussi :
- **Onglet en arrière-plan** : chez B, passer sur un autre onglet, faire un changement chez A, revenir : la donnée se met à jour au retour.
- **Compte désactivé** : avec un compte de test C ouvert dans un troisième navigateur, le désactiver depuis *Utilisateurs* : la page de C revient aussitôt à la connexion.
- **Bandeau de nouvelle version** : une page restée ouverte pendant la mise à jour affiche « Nouvelle version installée (0.19.1) : rechargez la page pour en profiter », avec **Recharger** et **Plus tard**. Rien n'est rechargé de force.

Si un changement n'apparaît pas, recharger la page (F5) : s'il apparaît alors, noter le cas (page, action, comptes) et le signaler.

### 6. En cas d'échec
1. **Lire les journaux** :
   ```bash
   sudo vaeom journaux maj      # mise à jour par le bouton ou automatique : compilation, bascule, santé, retour arrière
   sudo vaeom journaux app      # démarrage de l'application : migrations, « base restaurée », « Base endommagée »
   sudo vaeom maj-etat          # phase et historique (ok, rolled_back, error)
   ```
   Avec `install.sh`, les messages s'affichent dans le terminal.
2. **Retour arrière automatique** : si la nouvelle version ne répond pas sainement (ou redémarre en boucle), l'ancienne revient seule et l'application remet elle-même la base d'avant la migration (journal « base restaurée »). Une migration en échec n'est jamais appliquée à moitié : toutes les migrations passent dans une seule transaction, et la base reste au schéma de départ. La version en échec est mise de côté : elle ne sera plus retentée automatiquement, seulement à la main (bouton ou `sudo bash install.sh`), une fois la cause comprise.
3. **Échec avant bascule** (réseau, compilation, extraction « Cannot open: Function not implemented » corrigée en v0.19.2) : rien n'a été touché, la version en service continue. Voir [INSTALLATION.md](../INSTALLATION.md), section 12, pour l'accès au dépôt et à `registry.npmjs.org`.
4. **Application arrêtée en code 3** : la base est plus récente que l'application, ou endommagée (journal « Base endommagée (PRAGMA quick_check : …) »). L'application ne redémarre pas en boucle et ne modifie rien.
5. **Restauration manuelle** (problème découvert après validation, ou base endommagée) : remettre une sauvegarde `pre-*.db` de `/var/lib/vaeom/backups/`, en suivant pas à pas [MISE-A-JOUR.md](../MISE-A-JOUR.md), « Restauration manuelle depuis une sauvegarde ». Autre solution : remettre la sauvegarde complète de l'étape 2 ([guide d'administration](administration-systeme.md), § 5.3). Dans les deux cas, ce qui a été saisi depuis la sauvegarde est perdu.
6. **Page blanche ou « Cette page n'a pas pu s'afficher »** chez un utilisateur juste après la mise à jour : son onglet était resté sur l'ancienne interface. Le bouton **Recharger** (ou F5) suffit ; le plus souvent, l'onglet se recharge seul.
