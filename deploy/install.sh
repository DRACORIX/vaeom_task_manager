#!/usr/bin/env bash
# Installation de Vaeom Task Manager sur Ubuntu Server (26.04 conseillée, 24.04 possible), SANS Docker : un seul script fait tout.
#    1. vérifications et questions          7. sources : version demandée (dernier tag vX.Y.Z par défaut)
#    2. système à jour, heure exacte (NTP)   8. compilation sur le serveur (comme l'updater)
#    3. pare-feu ufw : SSH + 443/tcp         9. configuration, jeton, services systemd, polkit, certificat
#    4. Node.js 26 (NodeSource) et Caddy     10. démarrage et contrôle de santé (retour arrière si échec)
#    5. comptes système et dossiers          11. HTTPS (Caddy, 443/TCP uniquement)
#    6. accès au dépôt public (HTTPS, lecture seule, sans identifiant)
#
# Téléchargement du script, sans jeton (dépôt public) : voir docs/INSTALLATION.md
#   curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
#   sudo bash install.sh                               version publiée : dernier tag vX.Y.Z
#   sudo VAEOM_REF=v0.15.1 bash install.sh             version précise (tag vX.Y.Z du dépôt)
# Les sources viennent du dépôt public miroir (github.com, 443/tcp, HTTPS) : aucun identifiant, aucune clé sur le serveur.
#
# Sans questions : VAEOM_DOMAIN=… VAEOM_TLS=… devant bash et « --yes » après.
#   VAEOM_TLS : internal (adresse IP ou réseau local) | fichiers (certificat fourni) | e-mail Let's Encrypt (domaine public)
#   Certificat fourni (ex. wildcard d'entreprise, autorité de l'AD) : VAEOM_TLS=fichiers VAEOM_CERT=… VAEOM_KEY=… [VAEOM_CA=…]
#     (certificat, clé privée non chiffrée, chaîne intermédiaire ; PEM) : vérifiés puis copiés dans /etc/caddy/certs.
#   VAEOM_ALIASES="IP nom-court" : autres adresses redirigées vers l'adresse officielle (certificat interne ou fourni).
#   Renouvellement ensuite possible depuis l'interface (Administration → Certificat) : composant root vaeom-certs
#   (ADR-008), installé et mis à jour UNIQUEMENT par ce script.
#   VAEOM_NTP="ip-dc1 ip-dc2" : serveurs de temps internes (ex. contrôleurs de domaine) si l'heure n'est pas synchronisée.
#   AUTO_UPDATE=true|false : mise à jour automatique (versions publiées seulement).
#   VAEOM_REF=publiee : revenir aux versions publiées après une installation de test.
#   VAEOM_REPO=propriétaire/dépôt : autre dépôt GitHub public (retenu pour les relances ; défaut DRACORIX/vaeom_task_manager).
# Étapes facultatives : VAEOM_UPGRADE=false (pas d'apt full-upgrade), VAEOM_FIREWALL=false (ufw non touché).
#
# Relancer la même commande met à jour ou répare (jeton, configuration, données conservés).
# Changer d'adresse ou de certificat : relancer avec les nouvelles variables (ex. VAEOM_DOMAIN=…, VAEOM_CERT=…).
# Un tag publié n'est jamais déplacé : s'il l'a été dans GitHub, le script s'arrête (voir docs/MISE-A-JOUR.md).
# Seuls les tags annotés de la branche production sont installés. Signature facultative tant qu'aucune clé n'est inscrite
# dans deploy/signataires-autorises (recopiée plus bas) ; une clé inscrite la rend obligatoire (docs/MISE-A-JOUR.md).
# Désinstaller : sudo bash install.sh --desinstaller   (données conservées, sauf VAEOM_PURGE=oui)
#
# Tout est dans main(), appelée à la dernière ligne : un téléchargement interrompu n'exécute rien.
set -Eeuo pipefail
umask 077
# Chemin absolu de ce script, pris avant « cd / » (comparé à celui de la version installée ; vide avec curl | bash).
SCRIPT_PATH=$(readlink -f -- "${BASH_SOURCE[0]:-}" 2>/dev/null || true)
cd /
# Aucun jeton ne doit être transmis aux programmes lancés ensuite (l'accès aux sources est anonyme).
unset GH_TOKEN REGISTRY_TOKEN GITHUB_TOKEN 2>/dev/null || true

# --- Constantes ---------------------------------------------------------------------------------------------------
# Règle de sécurité : root ne lit, n'écrit, ne modifie ni ne supprime JAMAIS à travers un chemin qu'un compte non
# privilégié contrôle (/opt/vaeom/releases et /opt/vaeom/repo : vaeom-maj ; /var/lib/vaeom : vaeom).
# Ces opérations passent par as_maj / as_vaeom (le compte propriétaire agit lui-même) ; root garde ses propres chemins
# (/opt/vaeom, /etc/vaeom, /var/lib/vaeom-install) et refuse tout lien symbolique à leur place.
REPO_SET=0; [[ -n "${VAEOM_REPO+x}" ]] && REPO_SET=1
REPO="${VAEOM_REPO:-DRACORIX/vaeom_task_manager}"
REMOTE=""
OPT=/opt/vaeom
REPO_DIR=$OPT/repo
RELEASES_DIR=$OPT/releases
CURRENT_LINK=$OPT/current
COURANTE=$RELEASES_DIR/courante
REQ_FILE=$RELEASES_DIR/restauration.json
DATA_DIR=/var/lib/vaeom
MAJ_HOME=/var/lib/vaeom-maj
# Ancien dossier de compilation de vaeom-maj (jusqu'à la v0.20.x) : supprimé (compilation isolée, S-04).
BUILD_DIR=$MAJ_HOME/build
# Compilation isolée (S-04) : compte vaeom-compil, unités vaeom-dependances et vaeom-compilation (deploy/systemd).
#   source/ vaeom-maj 0755 (archive du tag vérifié) ; travail/ vaeom-compil 0750 (lisible par vaeom-maj, membre du
#   groupe vaeom-compil) ; cache/ vaeom-compil 0700 (npm) ; journal/ root:vaeom-maj 2750 (sorties des unités).
COMPIL_HOME=/var/lib/vaeom-compil
COMPIL_UNITS=(vaeom-dependances.service vaeom-compilation.service)
INSTALL_STATE=/var/lib/vaeom-install
# Certificat déposé depuis l'administration (ADR-008) : état et zone privée de root, zone d'attente de vaeom ;
# programme du composant root (copié depuis le miroir de root, jamais exécuté depuis /opt/vaeom).
CERTS_STATE=/var/lib/vaeom-certs
CERTS_LIB=/usr/local/libexec/vaeom-certs
MIRROR=$INSTALL_STATE/depot.git
CADDY_ORIG=$INSTALL_STATE/Caddyfile.paquet
ETC=/etc/vaeom
VAEOM_ENV=$ETC/vaeom.env
MAJ_ENV=$ETC/maj.env
# Variables du Caddyfile : dossier dédié (S-17), seul endroit de /etc/vaeom où le composant de certificat écrit.
CADDY_ENV_DIR=$ETC/caddy
CADDY_ENV=$CADDY_ENV_DIR/caddy.env
# Emplacement jusqu'à la v0.20.2 : relu une fois (migration), puis supprimé.
CADDY_ENV_OLD=$ETC/caddy.env
INSTALL_ENV=$ETC/installation.env
TOKEN_FILE=$ETC/updater-token
# Clés autorisées à signer les tags (S-01), copie de la liste embarquée dans ce script ; lue par l'updater.
SIGNERS_FILE=$ETC/signataires-autorises
# Nombre de clés inscrites (write_signers) : 0 = signature non exigée.
SIGNER_KEYS=0
# Tags déjà vérifiés par ce script sur ce serveur (S-42) : « vX.Y.Z <objet du tag> » ; un tag recréé est refusé.
SEEN_TAGS=$INSTALL_STATE/tags-verifies
# Version des fichiers d'installation que CE script sait poser (= deploy/DEPLOY_VERSION de sa version ; test
# deploy-version.test.ts). Un install.sh plus ancien que la version à installer refuse (incident 2026-11-30).
SCRIPT_DEPLOY_VERSION=5
# Version des fichiers d'installation posés (deploy/DEPLOY_VERSION), lue par l'application et l'updater.
INSTALLED_DEPLOY_VERSION_FILE=$ETC/deploy-version
CERT_DIR=/etc/caddy/certs
# Mode « fichiers » : certificat et clé dans deux variables du Caddyfile (VAEOM_TLS, VAEOM_TLS_KEY). Caddy 2.11 lit
# {$VAR} comme UN SEUL argument : « tls {$VAEOM_TLS} » avec les deux chemins dans une variable est refusé.
CERT_FILE="$CERT_DIR/fullchain.pem"
KEY_FILE="$CERT_DIR/key.pem"
# Ancien format de caddy.env (v0.15.x : les deux chemins dans VAEOM_TLS), reconnu à la relance.
CERT_FILES="$CERT_FILE $KEY_FILE"
APP_URL=http://127.0.0.1:8080
UPDATER_URL=http://127.0.0.1:8081
# Socket local de l'updater (S-43) : utilisé par l'application (UPDATER_URL=unix:… dans vaeom.env) et par ce script.
UPDATER_SOCKET=/run/vaeom-maj/updater.sock
NODE_MAJOR=26
# Empreintes des clés de signature des dépôts APT tiers (S-19), vérifiées AVANT d'installer la clé téléchargée.
# Relevées le 2026-12-03 par deux canaux : la clé servie en HTTPS par le dépôt (deb.nodesource.com/gpgkey,
# dl.cloudsmith.io/public/caddy/stable/gpg.key) et keyserver.ubuntu.com ; les fichiers InRelease des deux dépôts
# sont bien signés par elles (sous-clé 2F5C3BE9886ACD2913299EFBABA1F9B8875A6661 pour Caddy). Une rotation de clé par
# l'éditeur fait échouer l'installation : vérifier la nouvelle empreinte, puis mettre à jour ces constantes.
NODESOURCE_KEY_FPR=6F71F525282841EEDAF851B42F59B5F99B1BE0B4
CADDY_KEY_FPR=65760C51EDEA2017CEA2CA15155B6D79CA56EA34
KEEP_RELEASES=3
SYS_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
RELEASE_RE='^[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{7}$'
# Environnement fermé de TOUTES les commandes git (install.sh ET updater, apps/updater/src/git.ts) : HTTPS seul,
# aucune question, configurations système et globale ignorées (proxy, url.insteadOf, assistants), aucun identifiant ;
# options sensibles forcées en ligne de commande sur chaque commande : aucun assistant d'identifiants, certificat TLS
# toujours vérifié, ni fsmonitor ni hooks, objets reçus contrôlés (fsck), seul le protocole https (S-41). Lecture seule :
# rien n'est jamais poussé.
GIT_ENV=(GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GCM_INTERACTIVE=never)
GIT_NOCRED=(git -c credential.helper= -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null -c transfer.fsckObjects=true -c protocol.allow=never -c protocol.https.allow=always)
# Git de root : environnement vidé (env -i) comme pour vaeom-maj : ni GIT_SSL_NO_VERIFY, ni GIT_CONFIG_*, ni GIT_ASKPASS,
# ni ~/.netrc (HOME inexistant) hérités. Proxy HTTP non pris en charge (accès direct à github.com:443 requis).
GIT=(env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/nonexistent LANG=C.UTF-8 "${GIT_ENV[@]}" "${GIT_NOCRED[@]}")

YES=0
ASK=1
STEP="démarrage"
STEP_NO=0
NSTEPS=11
POLICY_RC_CREATED=0
MAJ_STOPPED=0
CHILD=""
DEPLOY_SRC=""
VERSION=""
SHA=""
RELEASE_NAME=""
PREVIOUS=""
CLI_REF_SET=0; [[ -n "${VAEOM_REF+x}" ]] && CLI_REF_SET=1
VAEOM_REF="${VAEOM_REF:-}"

# --- Outils -------------------------------------------------------------------------------------------------------
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
warn() { printf 'Attention : %s\n' "$*" >&2; }
die() { printf '\nERREUR : %s\n' "$*" >&2; exit 1; }
# Sorties d'un compte non privilégié (npm, git, updater) relayées vers le terminal de root (S-45) : caractères de
# contrôle C0 (sauf tabulation et fin de ligne) et DEL retirés, C1 (en UTF-8) remplacés par « ? » (retirés, ils se
# recolleraient : \xc2\xc2\x9b\x9b donnerait \xc2\x9b) ; aucune séquence d'échappement (presse-papiers OSC 52, titre,
# effacement, faux messages) n'atteint le terminal. Ligne par ligne (sed -u). Même filtre : deploy/vaeom.
filtre() { LC_ALL=C sed -u -e 's/[\x01-\x08\x0b-\x1f\x7f]//g' -e 's/\xc2[\x80-\x9f]/?/g'; }
step() { STEP_NO=$((STEP_NO + 1)); STEP="$STEP_NO/$NSTEPS $1"; say "$STEP"; }

on_error() {
  local rc=$1 line=$2 cmd=$3
  # Erreur dans un sous-shell : le shell principal la signalera une seule fois.
  (( BASH_SUBSHELL == 0 )) || exit "$rc"
  printf '\nERREUR à l%sétape « %s » (ligne %s, code %s) :\n  %s\n' "'" "$STEP" "$line" "$rc" "$cmd" >&2
  printf 'Corriger la cause puis relancer la même commande : le script reprend là où il faut, sans rien perdre.\n' >&2
  exit "$rc"
}
# Ctrl+C : les commandes lancées sous un autre compte sont dans leur propre session (sans terminal) ; on les arrête.
on_signal() {
  trap - INT TERM HUP
  if [[ -n "$CHILD" ]]; then kill -TERM -- "-$CHILD" 2>/dev/null || kill -TERM "$CHILD" 2>/dev/null || true; fi
  die "interrompu à l'étape « $STEP » : relancer la même commande pour reprendre."
}
cleanup() {
  local rc=$?
  if (( POLICY_RC_CREATED )); then rm -f /usr/sbin/policy-rc.d; fi
  if [[ -n "$DEPLOY_SRC" && -d "$DEPLOY_SRC" ]]; then rm -rf "$DEPLOY_SRC"; fi
  if (( rc != 0 && MAJ_STOPPED )); then
    printf 'Le service de mise à jour (vaeom-maj) reste arrêté jusqu%sà la fin d%sune installation réussie.\n' "'" "'" >&2
  fi
}
trap 'on_error $? $LINENO "$BASH_COMMAND"' ERR
trap on_signal INT TERM HUP
trap cleanup EXIT

# Questions lues sur le terminal : fonctionne aussi quand le script arrive par « curl … | bash ».
TTY=0; { : </dev/tty; } 2>/dev/null && TTY=1
interactive() { [[ $YES -eq 0 && $TTY -eq 1 ]]; }
# ask VAR "question" défaut : posée seulement à la première installation, si la variable est vide.
ask() {
  local v="${!1:-}"
  if [[ -z "$v" && $ASK -eq 1 ]] && interactive; then read -r -p "$2 " v </dev/tty; fi
  printf -v "$1" '%s' "${v:-$3}"
}
# Liste blanche : les valeurs finissent dans des fichiers d'environnement et dans le Caddyfile.
check() { [[ "${!1}" =~ $2 ]] || die "$1 invalide : $3"; }
# Valeur d'une ligne CLE=valeur (guillemets doubles retirés), sans exécuter le fichier.
env_get() {
  [[ -f "$1" ]] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1 | sed 's/^"\(.*\)"$/\1/'
}
# Réglages facultatifs ajoutés à la main dans vaeom.env et maj.env : relus et réécrits à l'identique quand install.sh
# régénère ces fichiers (sinon ils seraient perdus). Valeur conservée seulement si elle est sûre dans un fichier
# d'environnement (lettres, chiffres, . _ -) ; l'application et l'updater valident ensuite les bornes au démarrage.
VAEOM_OPTIONAL=(SESSION_TTL_HOURS SESSION_IDLE_MINUTES JOURNAL_RETENTION_DAYS JOURNAL_MAX_ROWS JOURNAL_MAX_MB EVENTS_MAX_PER_USER EVENTS_MAX_TOTAL)
safe_setting() { [[ "$1" =~ ^[A-Za-z0-9._-]{1,32}$ ]]; }
# keep_setting FICHIER CLE DÉFAUT : valeur actuelle si elle est sûre, sinon le défaut.
keep_setting() {
  local v; v=$(env_get "$1" "$2")
  if safe_setting "$v"; then printf '%s' "$v"; else printf '%s' "$3"; fi
}
# optional_settings FICHIER CLE… : une ligne CLE=valeur par réglage présent (valeur sûre), dans l'ordre donné.
optional_settings() {
  local f=$1 k v; shift
  for k in "$@"; do
    v=$(env_get "$f" "$k")
    if safe_setting "$v"; then printf '%s=%s\n' "$k" "$v"; fi
  done
  return 0
}
# Chemin de root : jamais un lien symbolique, dossier parent appartenant à root (personne d'autre ne peut l'échanger).
root_path() {
  [[ ! -L "$1" ]] || die "$1 est un lien symbolique : refusé (à examiner)"
  [[ "$(stat -c %u "$(dirname "$1")")" == 0 ]] || die "le dossier de $1 n'appartient pas à root : refusé (à examiner)"
}
# Écriture atomique d'un fichier de root (contenu sur l'entrée standard) : propriétaire, groupe, droits.
put_file() {
  local owner=$1 group=$2 mode=$3 dest=$4 tmp
  root_path "$dest"
  tmp=$(mktemp "$dest.XXXXXX")
  cat >"$tmp"
  chown "$owner:$group" "$tmp"
  chmod "$mode" "$tmp"
  mv -f "$tmp" "$dest"
}
# Dossier de root (ou dont root fixe le propriétaire) : créé, ou corrigé s'il existe ; jamais un lien.
# Setgid seulement si le mode le demande (2xxx), retiré sinon (chmod numérique ne le retire pas d'un dossier).
ensure_dir() {
  local p=$1 owner=$2 group=$3 mode=$4
  root_path "$p"
  if [[ -e "$p" && ! -d "$p" ]]; then die "$p existe et n'est pas un dossier : à examiner"; fi
  if [[ -d "$p" ]]; then
    chown "$owner:$group" "$p"; chmod "$mode" "$p"
    if [[ ${#mode} -eq 4 && "$mode" == 2* ]]; then chmod g+s "$p"; else chmod g-s "$p"; fi
  else
    install -d -o "$owner" -g "$group" -m "$mode" "$p"
  fi
}

# Commande lancée sous un compte non privilégié : environnement propre, masque 0027, nouvelle session SANS terminal
# de contrôle (setsid). Le terminal de root n'est jamais transmis : entrée fermée (ou tube), sorties via un tube (cat).
run_as() {
  local user=$1 dir=$2 home; shift 2
  case "$user" in
    vaeom) home=$DATA_DIR ;;
    vaeom-maj) home=$MAJ_HOME ;;
    vaeom-compil) home=$COMPIL_HOME/travail ;;
    *) die "compte inattendu : $user" ;;
  esac
  # shellcheck disable=SC2016 # $1 et $@ sont développés par /bin/sh, pas ici.
  setsid -w runuser -u "$user" -- env -i HOME="$home" USER="$user" LOGNAME="$user" PATH="$SYS_PATH" LANG=C.UTF-8 TZ=UTC \
    npm_config_cache="$MAJ_HOME/npm-cache" npm_config_update_notifier=false "${GIT_ENV[@]}" \
    /bin/sh -c 'umask 0027 && cd "$1" && shift && exec "$@"' "$user" "$dir" "$@"
}
# Entrée standard fermée ; lancé en arrière-plan puis attendu, pour que Ctrl+C reste possible (wait est interruptible).
run_bg() {
  local rc=0
  run_as "$@" </dev/null > >(filtre) 2>&1 &
  CHILD=$!
  wait "$CHILD" || rc=$?
  CHILD=""
  return "$rc"
}
as_maj() { run_bg vaeom-maj / "$@"; }
as_maj_in() { run_bg vaeom-maj "$@"; }
as_vaeom() { run_bg vaeom "$DATA_DIR" "$@"; }
# Variante qui reçoit des données par un tube (archive git, contenu de fichier) ; jamais le terminal.
as_maj_pipe() {
  [[ ! -t 0 ]] || die "interne : as_maj_pipe attend un tube"
  run_as vaeom-maj / "$@" > >(filtre) 2>&1
}
# Suppression par vaeom-maj lui-même (versions en lecture seule : droits d'écriture rendus avant).
maj_remove() {
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'if [ -L "$1" ]; then rm -f "$1"; elif [ -e "$1" ]; then chmod -R u+w "$1" 2>/dev/null; rm -rf "$1"; fi' sh "$1"
}
# git de root (environnement fermé), uniquement sur SON miroir (/var/lib/vaeom-install/depot.git) ou pour un test d'accès.
mirror_git() { "${GIT[@]}" -C "$MIRROR" "$@"; }
# Versions : X.Y.Z uniquement (les versions avec suffixe sont refusées).
ver_lt() {
  [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n 1)" == "$1" ]]
}
# Nom de la version en service (lien releases/courante, lu par vaeom-maj), vide si aucune.
current_name() {
  local t
  t=$(as_maj readlink "$COURANTE" 2>/dev/null || true)
  t=${t##*/}
  if [[ "$t" =~ $RELEASE_RE ]]; then printf '%s' "$t"; fi
}
# Contenu de VERSION d'une version (lu par vaeom-maj), vide s'il est absent ou invalide.
release_version() {
  local v
  v=$(as_maj head -c 64 "$RELEASES_DIR/$1/VERSION" 2>/dev/null || true)
  v=${v%%$'\n'*}
  if [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then printf '%s' "$v"; fi
}
APT=(apt-get -qq -o DPkg::Lock::Timeout=600)

flows() {
  cat <<'EOF'
Flux réseau
  ENTRANTS (postes des utilisateurs -> ce serveur)
    443/tcp   HTTPS : l'application (seul port ouvert pour les utilisateurs ; ni 80/tcp, ni 443/udp)
    22/tcp    SSH : administration (restreindre aux postes d'admin)
  SORTANTS (ce serveur -> Internet), 443/tcp sauf mention
    DNS 53/udp+tcp ; heure exacte (indispensable aux certificats) : NTP 123/udp,
      + NTS 4460/tcp vers *.ntp.ubuntu.com et 443/tcp vers ntp-bootstrap.ubuntu.com (Ubuntu 25.10 et suivantes),
      ou un serveur NTP interne (VAEOM_NTP)
    80+443/tcp : *.archive.ubuntu.com, security.ubuntu.com (ports.ubuntu.com sur ARM)
    deb.nodesource.com : Node.js 26 ; dl.cloudsmith.io : Caddy
    github.com (443/tcp, HTTPS) : sources et mises à jour, lecture seule sans identifiant
    raw.githubusercontent.com : téléchargement de ce script
    registry.npmjs.org : dépendances, à chaque compilation (installation et mises à jour)
    acme-v02.api.letsencrypt.org : certificat public (seulement avec un e-mail Let's Encrypt)
  INTERNE : application 127.0.0.1:8080, updater 127.0.0.1:8081 (boucle locale uniquement, aucun sous-réseau créé)
EOF
}

# --- 1. Vérifications et configuration ----------------------------------------------------------------------------
preflight() {
  [[ $EUID -eq 0 ]] || die "lancer avec sudo"
  [[ -d /run/systemd/system ]] || die "systemd requis (machine virtuelle ou serveur ; pas un conteneur)"
  local id ver
  id=$(sed -n 's/^ID=//p' /etc/os-release | tr -d '"'); ver=$(sed -n 's/^VERSION_ID=//p' /etc/os-release | tr -d '"')
  # Versions LTS seulement (T-02) : une version intermédiaire (25.10…) n'a plus de correctifs de sécurité après 9 mois.
  [[ "$id" == ubuntu ]] || die "système non pris en charge ($id) : Ubuntu Server 24.04 LTS ou 26.04 LTS"
  case "$ver" in
    24.04|26.04) ;;
    *) die "Ubuntu $ver non prise en charge : 24.04 LTS ou 26.04 LTS seulement (versions maintenues ; 26.04 conseillée)" ;;
  esac
  case "$(dpkg --print-architecture)" in
    amd64|arm64) ;;
    *) die "architecture $(dpkg --print-architecture) non prise en charge par Node.js (NodeSource) : amd64 ou arm64" ;;
  esac
  # Ancienne installation Docker (v0.14) : ses données sont dans un volume Docker, pas dans /var/lib/vaeom.
  if [[ -f $OPT/docker-compose.yml || -f $OPT/.env ]]; then
    die "installation Docker (v0.14) détectée dans $OPT : la sauvegarder puis la désinstaller avant l'installation native (voir docs/INSTALLATION.md)"
  fi
  local avail
  avail=$(df --output=avail -BM /var/lib 2>/dev/null | tail -n 1 | tr -dc '0-9')
  [[ -z "$avail" || "$avail" -ge 2048 ]] || die "espace disque insuffisant sur /var/lib : ${avail} Mo libres, 2 Go nécessaires (compilation)"
}

# Paramètres : questions à la première installation, relus ensuite dans /etc/vaeom (les variables données gagnent).
collect_config() {
  local saved_tls saved_repo saved_keep cenv=$CADDY_ENV
  # Installation antérieure à la v0.21.0 : caddy.env directement dans /etc/vaeom (déplacé par write_config).
  [[ -f "$cenv" || ! -f "$CADDY_ENV_OLD" ]] || cenv=$CADDY_ENV_OLD
  if [[ -f "$cenv" ]]; then
    ASK=0
    echo "Installation existante détectée : configuration, jeton et données conservés."
    [[ -n "${VAEOM_DOMAIN+x}" ]] || VAEOM_DOMAIN=$(env_get "$cenv" VAEOM_DOMAIN)
    [[ -n "${VAEOM_ALIASES+x}" ]] || VAEOM_ALIASES=$(env_get "$cenv" VAEOM_ALIASES)
    if [[ -z "${VAEOM_TLS+x}" ]]; then
      saved_tls=$(env_get "$cenv" VAEOM_TLS)
      if [[ "$saved_tls" == "$CERT_FILES" || "$saved_tls" == "$CERT_FILE" ]]; then VAEOM_TLS=fichiers; else VAEOM_TLS=$saved_tls; fi
    fi
    [[ -n "${AUTO_UPDATE+x}" ]] || AUTO_UPDATE=$(env_get "$MAJ_ENV" AUTO_UPDATE)
    # Nombre de versions gardées réglé à la main : respecté aussi par le nettoyage d'install.sh (1 à 50).
    saved_keep=$(env_get "$MAJ_ENV" KEEP_RELEASES)
    if [[ "$saved_keep" =~ ^[1-9][0-9]?$ ]] && (( saved_keep <= 50 )); then KEEP_RELEASES=$saved_keep; fi
    (( CLI_REF_SET )) || VAEOM_REF=$(env_get "$INSTALL_ENV" VAEOM_REF)
    if (( ! REPO_SET )); then
      saved_repo=$(env_get "$INSTALL_ENV" VAEOM_REPO)
      [[ -z "$saved_repo" ]] || REPO=$saved_repo
    fi
  fi
  [[ "$VAEOM_REF" == publiee ]] && VAEOM_REF=""
  check VAEOM_REF '^([A-Za-z0-9._][A-Za-z0-9._/-]*)?$' "nom de branche ou de tag"
  [[ "$VAEOM_REF" != *..* ]] || die "VAEOM_REF invalide : « .. » interdit"
  check REPO '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' "propriétaire/dépôt"
  # Segments « . » et « .. » refusés, comme dans l'updater (assertRepoUrl).
  [[ "/$REPO/" != */./* && "/$REPO/" != */../* ]] || die "VAEOM_REPO invalide : segment « . » ou « .. » interdit"
  REMOTE="https://github.com/${REPO}.git"

  local guess; guess=$(hostname -I 2>/dev/null | awk '{print $1}')
  ask VAEOM_DOMAIN "Nom de domaine ou adresse IP du serveur [${guess}] :" "$guess"
  VAEOM_DOMAIN="${VAEOM_DOMAIN,,}"; VAEOM_DOMAIN="${VAEOM_DOMAIN%.}"
  check VAEOM_DOMAIN '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$' "nom de domaine ou adresse IP"
  ask VAEOM_TLS "Certificat : 'internal' (adresse IP ou réseau local), 'fichiers' (certificat fourni, ex. wildcard, autorité de l'AD) ou e-mail Let's Encrypt (domaine public) [internal] :" "internal"
  check VAEOM_TLS '^(internal|fichiers|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})$' "'internal', 'fichiers' ou une adresse e-mail"
  if [[ "$VAEOM_TLS" == fichiers && "$VAEOM_DOMAIN" =~ ^[0-9.]+$ ]]; then
    die "un certificat fourni s'utilise avec un nom (ex. vaeom.exemple.fr), pas une adresse IP"
  fi
  if [[ "$VAEOM_TLS" != internal && "$VAEOM_TLS" != fichiers ]] && [[ "$VAEOM_DOMAIN" =~ ^[0-9.]+$ || "$VAEOM_DOMAIN" != *.* || "$VAEOM_DOMAIN" =~ \.(local|localdomain|localhost|lan|internal|intra|intranet|corp|home|home\.arpa|test|invalid|example)$ ]]; then
    die "Let's Encrypt exige un nom de domaine public joignable depuis Internet sur 443/tcp ; pour une adresse IP ou un nom interne, répondre 'internal'"
  fi
  # Autres adresses qui redirigent vers l'adresse officielle (IP, nom court) : certificat interne ou fourni seulement.
  if [[ "$VAEOM_TLS" == internal || "$VAEOM_TLS" == fichiers ]]; then
    ask VAEOM_ALIASES "Autres adresses menant à l'application, séparées par des espaces (ex. IP, nom court ; vide = aucune) :" ""
    VAEOM_ALIASES=$(printf '%s' "${VAEOM_ALIASES,,}" | tr -s ' ' | sed 's/^ //; s/ $//')
    check VAEOM_ALIASES '^[a-z0-9. -]*$' "noms ou adresses IP séparés par des espaces"
    [[ " $VAEOM_ALIASES " != *" $VAEOM_DOMAIN "* ]] || die "VAEOM_ALIASES ne doit pas contenir l'adresse officielle"
  else
    VAEOM_ALIASES=""
  fi
  if [[ -n "$VAEOM_REF" ]]; then
    # Version de test : jamais de mise à jour automatique.
    AUTO_UPDATE=false
  else
    ask AUTO_UPDATE "Mise à jour automatique vers les nouvelles versions publiées (contrôle toutes les 6 h) ? [false] :" "false"
    check AUTO_UPDATE '^(true|false)$' "true ou false"
  fi
  if [[ "$VAEOM_TLS" == fichiers ]]; then
    verify_certs
  elif [[ -n "${VAEOM_CERT:-}${VAEOM_KEY:-}${VAEOM_CA:-}" ]]; then
    die "VAEOM_CERT, VAEOM_KEY ou VAEOM_CA donnés sans VAEOM_TLS=fichiers : ajouter VAEOM_TLS=fichiers"
  fi
  echo "Adresse : https://${VAEOM_DOMAIN}${VAEOM_ALIASES:+ (et ${VAEOM_ALIASES})} ; certificat : ${VAEOM_TLS} ; version : ${VAEOM_REF:-dernière publiée} ; dépôt : ${REPO}."
}

# Certificat fourni : clé correspondante, nom couvert, non expiré. Copié plus tard (install_certs), après Caddy.
CERT_SRC=""; KEY_SRC=""; CA_SRC=""
verify_certs() {
  command -v openssl >/dev/null || "${APT[@]}" install -y openssl >/dev/null
  CERT_SRC="${VAEOM_CERT:-}"; KEY_SRC="${VAEOM_KEY:-}"; CA_SRC="${VAEOM_CA:-}"
  # Un nouveau certificat se donne en entier : sinon la clé (ou la chaîne) seule serait ignorée sans le dire.
  if [[ -z "$CERT_SRC" && -n "$KEY_SRC$CA_SRC" ]]; then
    die "VAEOM_KEY ou VAEOM_CA donné sans VAEOM_CERT : donner le certificat, sa clé (et sa chaîne) ensemble"
  fi
  if [[ -z "$CERT_SRC" && -s "$CERT_DIR/fullchain.pem" && -s "$CERT_DIR/key.pem" ]]; then
    CERT_SRC="$CERT_DIR/fullchain.pem"; KEY_SRC="$CERT_DIR/key.pem"
  fi
  local ASK=1
  ask CERT_SRC "Fichier du certificat (PEM) :" ""
  ask KEY_SRC "Fichier de la clé privée (PEM, non chiffrée) :" ""
  [[ "$CERT_SRC" == "$CERT_DIR/fullchain.pem" ]] || ask CA_SRC "Fichier de la chaîne intermédiaire (PEM, vide si déjà incluse) :" ""
  [[ -f "$CERT_SRC" && -f "$KEY_SRC" ]] || die "certificat ou clé introuvable (VAEOM_CERT, VAEOM_KEY)"
  [[ -z "$CA_SRC" || -f "$CA_SRC" ]] || die "chaîne intermédiaire introuvable : $CA_SRC"
  [[ "$(openssl x509 -in "$CERT_SRC" -noout -pubkey 2>/dev/null)" == "$(openssl pkey -in "$KEY_SRC" -pubout -passin pass: 2>/dev/null)" ]] \
    || die "la clé privée ne correspond pas au certificat (ou clé chiffrée)"
  openssl x509 -in "$CERT_SRC" -noout -checkhost "$VAEOM_DOMAIN" 2>/dev/null | grep -q "does match" \
    || die "le certificat ne couvre pas $VAEOM_DOMAIN"
  openssl x509 -in "$CERT_SRC" -noout -checkend 0 >/dev/null || die "certificat expiré : relancer avec VAEOM_CERT, VAEOM_KEY (et VAEOM_CA) du nouveau certificat"
  openssl x509 -in "$CERT_SRC" -noout -checkend $((30 * 86400)) >/dev/null || warn "le certificat expire dans moins de 30 jours."
  local a out
  for a in $VAEOM_ALIASES; do
    if [[ "$a" =~ ^[0-9.]+$ ]]; then out=$(openssl x509 -in "$CERT_SRC" -noout -checkip "$a" 2>/dev/null || true)
    else out=$(openssl x509 -in "$CERT_SRC" -noout -checkhost "$a" 2>/dev/null || true); fi
    [[ "$out" == *"does match"* ]] || warn "le certificat ne couvre pas l'autre adresse « $a » : le navigateur avertira avant la redirection."
  done
}

# Concurrence : l'updater ne doit ni compiler, ni basculer, ni nettoyer pendant que ce script travaille.
# Arrêté AVANT toute opération git ou compilation, relancé seulement à la fin (start_app).
stop_updater() {
  if systemctl cat vaeom-maj.service >/dev/null 2>&1; then
    # Opération en cours (vérification, compilation, bascule, contrôle de santé) : attendre qu'elle se termine (10 min max).
    if systemctl -q is-active vaeom-maj.service && [[ -r "$TOKEN_FILE" ]]; then
      local _ phase url=$UPDATER_URL via=()
      # Socket local de l'updater s'il existe (S-43 : personne d'autre ne peut le prendre) ; sinon updater d'une version antérieure (port 8081).
      # Unité actuelle (RuntimeDirectory) sans socket : updater en plein redémarrage, le port 8081 pourrait être pris par
      # un autre compte ; le jeton n'y est jamais envoyé (aucune attente possible, rien n'est en cours).
      if [[ -S "$UPDATER_SOCKET" ]]; then via=(--unix-socket "$UPDATER_SOCKET"); url=http://localhost
      elif grep -qx 'RuntimeDirectory=vaeom-maj' /etc/systemd/system/vaeom-maj.service 2>/dev/null; then url=""; fi
      for _ in $(seq 1 300); do
        [[ -n "$url" ]] || break
        phase=$(printf 'Authorization: Bearer %s\n' "$(<"$TOKEN_FILE")" \
          | curl -fsS --max-time 3 --max-filesize 65536 "${via[@]}" -H @- "$url/status" 2>/dev/null | grep -o '"phase":"[a-z_]*"' | cut -d'"' -f4 || true)
        case "$phase" in
          checking|pulling|verifying|applying|healthcheck) (( _ == 1 )) && echo "Mise à jour en cours ($phase) : attente de sa fin…"; sleep 2 ;;
          *) break ;;
        esac
      done
    fi
    systemctl stop vaeom-maj.service 2>/dev/null || true
    MAJ_STOPPED=1
    echo "Service de mise à jour arrêté pendant l'installation (relancé à la fin)."
  fi
}

# --- 2. Système ---------------------------------------------------------------------------------------------------
prepare_system() {
  # Non interactif, configurations locales conservées (dpkg et ucf), aucun service redémarré automatiquement.
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l UCF_FORCE_CONFFOLD=1
  "${APT[@]}" update
  if [[ "${VAEOM_UPGRADE:-true}" == true ]]; then
    echo "Mise à jour des paquets (apt full-upgrade), le verrou d'apt est attendu jusqu'à 10 min…"
    "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold full-upgrade >/dev/null
  fi
  "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold \
    install ca-certificates curl gnupg git openssh-client openssl ufw polkitd tar util-linux unattended-upgrades >/dev/null
  configure_ntp
}

# Heure exacte (certificats, jetons) : sources Ubuntu par défaut, ou serveurs internes (contrôleurs de domaine).
configure_ntp() {
  timedatectl set-ntp true 2>/dev/null || true
  if [[ -z "${VAEOM_NTP:-}" && "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" != yes ]]; then
    echo "Horloge pas encore synchronisée."
    local ASK=1
    ask VAEOM_NTP "Serveurs de temps internes (ex. contrôleurs de domaine), séparés par des espaces (vide = sources Ubuntu) :" ""
  fi
  if [[ -n "${VAEOM_NTP:-}" ]]; then
    check VAEOM_NTP '^[A-Za-z0-9.: -]+$' "noms ou adresses IP séparés par des espaces"
    local s
    if [[ -d /etc/chrony ]]; then
      install -d -m 0755 /etc/chrony/sources.d
      for s in $VAEOM_NTP; do echo "server $s iburst"; done | put_file root root 0644 /etc/chrony/sources.d/vaeom-interne.sources
      # Sources Ubuntu (NTS, prioritaires) injoignables : elles bloqueraient les sources internes.
      if [[ -f /etc/chrony/sources.d/ubuntu-ntp-pools.sources ]]; then
        mv /etc/chrony/sources.d/ubuntu-ntp-pools.sources /etc/chrony/sources.d/ubuntu-ntp-pools.sources.desactive
      fi
      chronyc reload sources >/dev/null 2>&1 || systemctl restart chrony 2>/dev/null || true
    else
      install -d -m 0755 /etc/systemd/timesyncd.conf.d
      printf '[Time]\nNTP=%s\n' "$VAEOM_NTP" | put_file root root 0644 /etc/systemd/timesyncd.conf.d/vaeom.conf
      systemctl restart systemd-timesyncd 2>/dev/null || true
    fi
    echo "Serveurs de temps internes : $VAEOM_NTP"
  fi
  local _
  for _ in $(seq 1 15); do
    [[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" == yes ]] && { echo "Heure synchronisée."; return 0; }
    sleep 2
  done
  warn "horloge pas encore synchronisée. Ubuntu 25.10+ (chrony, NTS) : ouvrir 123/udp, 4460/tcp vers *.ntp.ubuntu.com et
  443/tcp vers ntp-bootstrap.ubuntu.com, ou relancer avec VAEOM_NTP=\"<serveurs internes>\" (voir docs/INSTALLATION.md, « Heure »).
  Vérifier : chronyc sources"
}

# --- 3. Pare-feu : le port SSH en service est autorisé AVANT l'activation, pour ne jamais couper la session ---------
prepare_firewall() {
  if [[ "${VAEOM_FIREWALL:-true}" != true ]]; then echo "Pare-feu non modifié (VAEOM_FIREWALL=false) : n'ouvrir que 443/tcp (et SSH)."; return 0; fi
  local ports p
  # Ports SSH, toutes sources réunies (aucune ne doit pouvoir arrêter le script) :
  # configuration de sshd (port, ListenAddress), socket systemd ssh.socket, écoute, sessions SSH établies.
  ports=$( {
    sshd -T 2>/dev/null | awk '$1=="port"{print $2} $1=="listenaddress"{n=split($2,a,":"); print a[n]}' || true
    systemctl cat ssh.socket 2>/dev/null | awk -F= '/^ListenStream=/{n=split($2,a,":"); print a[n]}' || true
    ss -Htlnp 2>/dev/null | awk '/sshd|ssh.socket/ {n=split($4,a,":"); print a[n]}' || true
    ss -Htnp state established 2>/dev/null | awk '/sshd/ {n=split($3,a,":"); print a[n]}' || true
  } | grep -E '^[0-9]{1,5}$' | sort -un || true)
  [[ -n "$ports" ]] || ports=22
  for p in $ports; do ufw allow "$p/tcp" comment "SSH" >/dev/null; done
  ufw allow 443/tcp comment "Vaeom HTTPS" >/dev/null
  # Anciennes règles (version Docker) : plus de port 80, plus de HTTP/3.
  ufw delete allow 80/tcp >/dev/null 2>&1 || true
  ufw delete allow 443/udp >/dev/null 2>&1 || true
  if ! LC_ALL=C ufw status | grep -q "Status: active"; then
    ufw --force enable >/dev/null || { warn "ufw indisponible ici, pare-feu non activé."; return 0; }
  fi
  echo "Ouverts : SSH ($(echo "$ports" | tr '\n' ',' | sed 's/,$//')/tcp) et 443/tcp. Rien d'autre."
}

# --- 4. Node.js 26 (NodeSource) et Caddy (dépôt officiel Cloudsmith) ----------------------------------------------
# Clé de signature d'un dépôt APT tiers (S-19) : téléchargée en HTTPS, puis refusée si le fichier ne contient pas
# exactement UNE clé principale, d'empreinte attendue (constantes NODESOURCE_KEY_FPR, CADDY_KEY_FPR), avant toute
# installation. Trousseau temporaire : celui de root n'est ni lu ni modifié.
fetch_key() {
  local url=$1 dest=$2 fpr=$3 tmp found
  tmp=$(mktemp -d)
  curl -fsSL --proto '=https' --tlsv1.2 --max-filesize 65536 "$url" -o "$tmp/key"
  found=$(gpg --batch --quiet --homedir "$tmp" --show-keys --with-colons "$tmp/key" 2>/dev/null \
    | awk -F: '$1 == "pub" { p = 1; next } p && $1 == "fpr" { print $10; p = 0 }' || true)
  if [[ "$found" != "$fpr" ]]; then
    rm -rf "$tmp"
    die "clé APT de $url : empreinte inattendue ($(printf '%s' "$found" | tr -cd '0-9A-F\n' | tr '\n' ' ' | cut -c1-200)), $fpr attendue. Installation arrêtée : vérifier auprès de l'éditeur (rotation de clé ?) avant de modifier install.sh"
  fi
  gpg --batch --yes --quiet --homedir "$tmp" --dearmor -o "$tmp/key.gpg" "$tmp/key"
  install -m 0644 -o root -g root "$tmp/key.gpg" "$dest"
  rm -rf "$tmp"
}
setup_packages() {
  local arch; arch=$(dpkg --print-architecture)
  install -d -m 0755 /etc/apt/keyrings
  # NodeSource (méthode « nodistro » de nodesource/distributions, scripts/deb/setup_26.x) ; clé dans /etc/apt/keyrings.
  fetch_key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key /etc/apt/keyrings/nodesource.gpg "$NODESOURCE_KEY_FPR"
  rm -f /etc/apt/sources.list.d/nodesource.list
  put_file root root 0644 /etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_${NODE_MAJOR}.x
Suites: nodistro
Components: main
Architectures: ${arch}
Signed-By: /etc/apt/keyrings/nodesource.gpg
EOF
  # Caddy : dépôt officiel (caddyserver.com/docs/install, Cloudsmith caddy/stable).
  fetch_key https://dl.cloudsmith.io/public/caddy/stable/gpg.key /etc/apt/keyrings/caddy-stable-archive-keyring.gpg "$CADDY_KEY_FPR"
  rm -f /etc/apt/sources.list.d/caddy-stable.list
  put_file root root 0644 /etc/apt/sources.list.d/caddy-stable.sources <<'EOF'
Types: deb
URIs: https://dl.cloudsmith.io/public/caddy/stable/deb/debian
Suites: any-version
Components: main
Signed-By: /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
EOF
  # Préférences APT (S-19) : nodejs vient de NodeSource (même si Ubuntu en propose un autre), caddy de Cloudsmith, et
  # AUCUN autre paquet ne peut venir de ces deux dépôts (priorité -1 : jamais installé, jamais mis à jour). Un paquet
  # « sudo » ou « openssl » de version supérieure servi par l'un d'eux serait ignoré. Les entrées nommées priment sur « * ».
  rm -f /etc/apt/preferences.d/nodejs
  put_file root root 0644 /etc/apt/preferences.d/vaeom-depots-tiers <<'EOF'
Explanation: Vaeom Task Manager (deploy/install.sh) : nodejs depuis NodeSource uniquement
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600

Explanation: Vaeom Task Manager : caddy depuis le dépôt officiel Cloudsmith
Package: caddy
Pin: origin dl.cloudsmith.io
Pin-Priority: 600

Explanation: Vaeom Task Manager : aucun autre paquet depuis NodeSource
Package: *
Pin: origin deb.nodesource.com
Pin-Priority: -1

Explanation: Vaeom Task Manager : aucun autre paquet depuis Cloudsmith
Package: *
Pin: origin dl.cloudsmith.io
Pin-Priority: -1
EOF
  "${APT[@]}" update
  "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold install nodejs >/dev/null
  if ! dpkg-query -W -f='${Status}' caddy 2>/dev/null | grep -q "install ok installed"; then
    # Le paquet démarre Caddy avec sa configuration d'exemple (port 80) : démarrage bloqué le temps de l'installation.
    if [[ ! -e /usr/sbin/policy-rc.d ]]; then
      printf '#!/bin/sh\nexit 101\n' >/usr/sbin/policy-rc.d; chmod 0755 /usr/sbin/policy-rc.d; POLICY_RC_CREATED=1
    fi
    "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold install caddy >/dev/null
    if (( POLICY_RC_CREATED )); then rm -f /usr/sbin/policy-rc.d; POLICY_RC_CREATED=0; fi
  else
    # Déjà installé : mis à jour (correctifs de sécurité ; le Caddyfile demande Caddy 2.11.8 ou plus récent).
    "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold install --only-upgrade caddy >/dev/null
  fi
  [[ -x /usr/bin/node ]] || die "Node.js absent après installation (/usr/bin/node)"
  local major; major=$(/usr/bin/node -p 'process.versions.node.split(".")[0]')
  (( major >= NODE_MAJOR )) || die "Node.js $major installé, $NODE_MAJOR requis (vérifier /etc/apt/preferences.d et apt policy nodejs)"
  getent group caddy >/dev/null || die "groupe caddy absent : paquet caddy mal installé"
  setup_auto_updates
  echo "$(/usr/bin/node --version | sed 's/^v/Node.js /'), npm $(/usr/bin/npm --version), $(caddy version | awk '{print "Caddy " $1}')"
}
# Mises à jour automatiques de Node.js et de Caddy (T-01, S-22) : unattended-upgrades n'applique d'origine que les
# dépôts d'Ubuntu. Les deux dépôts tiers sont ajoutés (désignés par leur adresse : le champ Origin de NodeSource est
# « . nodistro », sans valeur distinctive ; Cloudsmith : « cloudsmith/caddy/stable »). Seuls nodejs et caddy peuvent en
# venir (préférences ci-dessus). Après chaque passage d'APT, vaeom-apres-apt redémarre vaeom.service si /usr/bin/node a
# été remplacé depuis son démarrage, et caddy.service si /usr/bin/caddy l'a été (le paquet caddy le fait déjà en
# général) : un correctif de sécurité ne reste pas inactif jusqu'au prochain redémarrage de la machine.
APT_AUTO_CONF=/etc/apt/apt.conf.d/52vaeom-mises-a-jour
APT_HOOK=/usr/local/libexec/vaeom-apres-apt
setup_auto_updates() {
  [[ -d /usr/local/libexec ]] || install -d -m 0755 -o root -g root /usr/local/libexec
  put_file root root 0755 "$APT_HOOK" <<'EOF'
#!/bin/sh
# Vaeom Task Manager (posé par deploy/install.sh) : lancé par APT après chaque passage de dpkg (DPkg::Post-Invoke,
# /etc/apt/apt.conf.d/52vaeom-mises-a-jour), y compris par unattended-upgrades. Redémarre un service si son programme
# a été remplacé depuis son démarrage (date de changement de l'inode, posée par dpkg). Jamais bloquant pour APT.
PATH=/usr/sbin:/usr/bin:/sbin:/bin
relance() {
  systemctl -q is-active "$1" 2>/dev/null || return 0
  depuis=$(systemctl show --timestamp=unix -P ActiveEnterTimestamp "$1" 2>/dev/null | tr -cd '0-9')
  change=$(stat -L -c %Z "$2" 2>/dev/null | tr -cd '0-9')
  [ -n "$depuis" ] && [ -n "$change" ] || return 0
  [ "$change" -gt "$depuis" ] || return 0
  logger -t vaeom-apres-apt "$2 mis à jour : redémarrage de $1"
  systemctl try-restart "$1" || logger -p user.warning -t vaeom-apres-apt "redémarrage de $1 impossible : redémarrer la machine"
}
relance vaeom.service /usr/bin/node
relance caddy.service /usr/bin/caddy
exit 0
EOF
  put_file root root 0644 "$APT_AUTO_CONF" <<EOF
// Vaeom Task Manager (deploy/install.sh) : Node.js (NodeSource) et Caddy (Cloudsmith) mis à jour automatiquement,
// comme les correctifs de sécurité d'Ubuntu. Seuls les paquets nodejs et caddy peuvent venir de ces dépôts
// (/etc/apt/preferences.d/vaeom-depots-tiers). Retiré par « install.sh --desinstaller ».
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern {
        "site=deb.nodesource.com";
        "origin=cloudsmith/caddy/stable,site=dl.cloudsmith.io";
};
DPkg::Post-Invoke { "if [ -x ${APT_HOOK} ]; then ${APT_HOOK} || true; fi"; };
EOF
}

# --- 5. Comptes système et dossiers ---------------------------------------------------------------------------------
# Arborescence :
#   /opt/vaeom root:root 0755 ; current -> releases/courante (lien de root, posé une fois)
#   /opt/vaeom/releases vaeom-maj:vaeom 2750 (versions, lien « courante », demande restauration.json)
#   /opt/vaeom/repo vaeom-maj 0700 (dépôt de l'updater) ; /var/lib/vaeom-install root 0700 (miroir de ce script)
#   /var/lib/vaeom vaeom:vaeom 0750, backups/ 0700 ; /var/lib/vaeom-maj vaeom-maj 0700
#   /var/lib/vaeom-certs root:vaeom 0750 (etat.json root:vaeom 0640), attente/ vaeom 0700, travail/ root 0700,
#     demande-ad/ root 0700 (clé de la demande à l'AD, ADR-010 ; créé ICI, avant le démarrage de vaeom.service)
#   /etc/caddy/certs root:caddy 0750 (toujours créé : le mode « fichiers » peut être choisi depuis l'interface)
ensure_users() {
  getent group vaeom >/dev/null || groupadd --system vaeom
  id -u vaeom >/dev/null 2>&1 || useradd --system --gid vaeom --home-dir "$DATA_DIR" --no-create-home \
    --shell /usr/sbin/nologin --comment "Vaeom Task Manager" vaeom
  getent group vaeom-maj >/dev/null || groupadd --system vaeom-maj
  id -u vaeom-maj >/dev/null 2>&1 || useradd --system --gid vaeom-maj --home-dir "$MAJ_HOME" --no-create-home \
    --shell /usr/sbin/nologin --comment "Vaeom Task Manager, mises a jour" vaeom-maj
  # Compte de compilation (S-04) : exécute le code des dépendances npm, sans aucun droit sur les versions en service.
  getent group vaeom-compil >/dev/null || groupadd --system vaeom-compil
  id -u vaeom-compil >/dev/null 2>&1 || useradd --system --gid vaeom-compil --home-dir "$COMPIL_HOME/travail" --no-create-home \
    --shell /usr/sbin/nologin --comment "Vaeom Task Manager, compilation" vaeom-compil
  # vaeom-maj lit la sortie de la compilation (groupe vaeom-compil) ; l'inverse est interdit.
  id -nG vaeom-maj | tr ' ' '\n' | grep -qx vaeom-compil || usermod -aG vaeom-compil vaeom-maj
  # vaeom-maj n'est jamais membre du groupe vaeom : il ne lit pas les données. Ce n'est PAS un compte anodin pour autant :
  # il choisit le code exécuté par l'application (versions, lien « courante ») et peut faire restaurer la base par
  # l'application (demande restauration.json) ; d'où la vérification des signatures et la compilation hors de ce compte.
  ! id -nG vaeom-maj | tr ' ' '\n' | grep -qx vaeom || die "vaeom-maj est membre du groupe vaeom : à examiner"
  local g
  for g in $(id -nG vaeom-compil); do
    [[ "$g" == vaeom-compil ]] || die "vaeom-compil est membre du groupe $g : à examiner (il ne doit appartenir qu'à son groupe)"
  done
}
ensure_layout() {
  # /opt/vaeom à root EN PREMIER : ensuite vaeom-maj ne peut plus y créer, renommer ni remplacer quoi que ce soit.
  ensure_dir "$OPT" root root 0755
  # Setgid : ce que vaeom-maj y crée (versions, demande de restauration) appartient au groupe vaeom, lisible par l'application.
  ensure_dir "$RELEASES_DIR" vaeom-maj vaeom 2750
  ensure_dir "$REPO_DIR" vaeom-maj vaeom-maj 0700
  ensure_dir "$INSTALL_STATE" root root 0700
  ensure_dir "$ETC" root root 0755
  ensure_dir "$MAJ_HOME" vaeom-maj vaeom-maj 0700
  # Restes de la compilation sous vaeom-maj (jusqu'à la v0.20.x), supprimés par vaeom-maj lui-même.
  maj_remove "$BUILD_DIR"; maj_remove "$MAJ_HOME/npm-cache"
  ensure_dir "$COMPIL_HOME" root root 0755
  ensure_dir "$COMPIL_HOME/source" vaeom-maj vaeom-maj 0755
  ensure_dir "$COMPIL_HOME/travail" vaeom-compil vaeom-compil 0750
  ensure_dir "$COMPIL_HOME/cache" vaeom-compil vaeom-compil 0700
  # Sorties des unités, écrites par systemd (root) : setgid, lisibles par vaeom-maj (cause d'un échec).
  ensure_dir "$COMPIL_HOME/journal" root vaeom-maj 2750
  ensure_dir "$DATA_DIR" vaeom vaeom 0750
  # Dossier parent à root : vaeom ne peut ni renommer ni remplacer sa zone d'attente (attente/), seulement y déposer.
  ensure_dir "$CERTS_STATE" root vaeom 0750
  ensure_dir "$CERTS_STATE/attente" vaeom vaeom 0700
  ensure_dir "$CERTS_STATE/travail" root root 0700
  # Avant tout (re)démarrage de vaeom.service : son InaccessiblePaths « -…/demande-ad » serait ignoré si le dossier
  # n'existait pas encore. Le composant root ne le crée jamais lui-même.
  ensure_dir "$CERTS_STATE/demande-ad" root root 0700
  # Changement d'émetteur en attente de « vaeom certificat-confirmer » et anciennes clés (S-20) : root seul ; créés
  # avant vaeom.service pour que ses InaccessiblePaths s'appliquent.
  ensure_dir "$CERTS_STATE/confirmation" root root 0700
  ensure_dir "$CERTS_STATE/sauvegardes" root root 0700
  ensure_dir "$CERT_DIR" root caddy 0750
  # Contenu de /var/lib/vaeom : créé par vaeom lui-même.
  as_vaeom /bin/sh -c 'mkdir -p backups && chmod 0700 backups'
  ensure_current_link
  echo "Comptes vaeom (application) et vaeom-maj (mises à jour) et dossiers prêts."
}
# /opt/vaeom/current : lien de root vers releases/courante, jamais modifié ensuite (la bascule se fait sur « courante »).
ensure_current_link() {
  if [[ -L "$CURRENT_LINK" ]]; then
    if [[ "$(readlink "$CURRENT_LINK")" == releases/courante && "$(stat -c %u "$CURRENT_LINK")" == 0 ]]; then return 0; fi
  elif [[ -e "$CURRENT_LINK" ]]; then
    die "$CURRENT_LINK existe et n'est pas un lien symbolique : à examiner"
  fi
  rm -f "$OPT/.current.tmp"
  ln -s releases/courante "$OPT/.current.tmp"
  mv -T "$OPT/.current.tmp" "$CURRENT_LINK"
}

# --- 6. Accès au dépôt : HTTPS, lecture seule, sans identifiant -------------------------------------------------------
# Test sur les tags de version (ce que le serveur installe) : code 2 = aucun tag vX.Y.Z, dépôt vide.
check_access() {
  local out rc=0
  out=$(timeout 60 "${GIT[@]}" ls-remote --exit-code --tags "$REMOTE" 'refs/tags/v*' 2>&1) || rc=$?
  if (( rc == 0 )); then
    echo "Accès au dépôt ${REPO} : OK (github.com:443, HTTPS, lecture seule, sans identifiant)."
    return 0
  fi
  (( rc != 2 )) || die "dépôt ${REPO} joignable mais sans tag vX.Y.Z : aucune version publiée pour l'instant"
  cat >&2 <<EOF

Le dépôt ${REMOTE} est inaccessible depuis ce serveur :
  $(printf '%s' "$out" | tail -n 2 | tr '\n' ' ' | tr -cd '[:print:]' | cut -c1-300)
Causes habituelles :
  - pare-feu qui bloque ce serveur -> github.com, 443/tcp (délai dépassé, connexion refusée ou coupée) ;
    un proxy HTTP n'est pas pris en charge : l'accès direct est requis ;
  - inspection TLS (« SSL certificate problem », « server certificate verification failed ») : exclure github.com ;
  - nom de dépôt erroné ou dépôt privé (« could not read Username », « not found ») : VAEOM_REPO.
Faire autoriser : ce serveur -> github.com, 443/tcp (HTTPS), sans inspection TLS. Aucune clé ni aucun jeton n'est nécessaire.
Test depuis ce serveur : git ls-remote ${REMOTE}
EOF
  die "accès au dépôt ${REPO} impossible : relancer la même commande une fois le réseau corrigé"
}

# --- 7. Sources -----------------------------------------------------------------------------------------------------
# Miroir NU de root : seule source de vérité de ce script (choix de la version, fichiers deploy/, archive à compiler).
# Le dépôt de l'updater (/opt/vaeom/repo, à vaeom-maj) n'est jamais lu par root.
tag_moved_help() {
  cat >&2 <<EOF
Un tag déjà récupéré a été DÉPLACÉ ou RECRÉÉ dans GitHub (même nom, autre contenu). Un tag publié ne doit jamais l'être :
publier plutôt une nouvelle version. Les serveurs qui l'ont déjà vu le refuseront de toute façon (S-42).
Si c'est voulu et vérifié (tag jamais installé nulle part), supprimer le tag local et sa trace puis relancer :
  sudo git -C ${MIRROR} tag -d <tag>
  sudo sed -i '/^<tag> /d' ${SEEN_TAGS}
  sudo -u vaeom-maj git -C ${REPO_DIR} tag -d <tag>
EOF
}

# --- Vérification des sources (S-01, S-42) ---------------------------------------------------------------------------
# Clés autorisées à signer les tags : copie EXACTE de deploy/signataires-autorises (test signataires.test.ts), embarquée
# ici parce que ce script est la racine de confiance du serveur : l'administrateur le vérifie AVANT de le lancer
# (docs/MISE-A-JOUR.md, « Vérifier install.sh »). Elle est posée dans ${SIGNERS_FILE} (root:root 0644), seule copie lue
# par l'updater ; celle du dépôt téléchargé n'est jamais utilisée pour vérifier.
signataires_embarques() {
  cat <<'SIGNATAIRES'
# Vaeom Task Manager : clés autorisées à signer les tags de version vX.Y.Z (S-01, docs/MISE-A-JOUR.md, « Signature des versions »).
# Format allowed_signers d'OpenSSH (man ssh-keygen, section ALLOWED SIGNERS), une clé par ligne :
#   <principal> namespaces="git,vaeom-install" <type de clé> <clé publique en base64> [commentaire]
# Exemple (clé matérielle FIDO2) :
#   vaeom-publication namespaces="git,vaeom-install" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAA... cle-fido2-1
# Rotation : ajouter la nouvelle clé (nouvelle ligne), publier une version signée par l'ancienne, faire relancer install.sh,
# puis retirer l'ancienne ligne dans une version suivante.
# Ce fichier est recopié À L'IDENTIQUE dans deploy/install.sh (fonction signataires_embarques ; test signataires.test.ts),
# qui le pose dans /etc/vaeom/signataires-autorises (root:root 0644). L'updater ne lit QUE cette copie.
# AUCUNE CLÉ pour l'instant : signature des versions non exigée. Inscrire une clé la rend obligatoire partout.
# CLÉ À AJOUTER ICI (une ligne, sans « # » devant) :
SIGNATAIRES
}
write_signers() {
  local n
  # Toute ligne non vide hors commentaire compte (même règle que l'updater et release.yml) : une ligne mal formée rend
  # la signature obligatoire (et fait échouer verify-tag) au lieu de la désactiver.
  n=$(signataires_embarques | grep -cE '^[[:space:]]*[^#[:space:]]' || true)
  # Aucune clé inscrite : signature des versions facultative (tags annotés, branche production) ; une clé inscrite la rend obligatoire.
  SIGNER_KEYS=$n
  (( n > 0 )) || echo "Aucune clé de signature inscrite : les versions sont installées sans vérification de signature."
  signataires_embarques | put_file root root 0644 "$SIGNERS_FILE"
  # git vérifie les signatures SSH avec ssh-keygen (paquet openssh-client), pour ce script comme pour l'updater.
  command -v ssh-keygen >/dev/null || die "ssh-keygen introuvable : sudo apt install openssh-client, puis relancer"
}
# git du miroir avec vérification SSH : clés de ${SIGNERS_FILE}, ssh-keygen du système, clé inconnue refusée.
signed_git() {
  mirror_git -c gpg.format=ssh -c "gpg.ssh.allowedSignersFile=$SIGNERS_FILE" -c gpg.ssh.program=ssh-keygen -c gpg.openpgp.program=false -c gpg.x509.program=false -c gpg.minTrustLevel=fully "$@"
}
# Vérifie la source choisie AVANT toute lecture de son contenu (package.json, deploy/, archive à compiler) :
#   tag : annoté, signé par une clé autorisée, nom signé identique, commit = $SHA, commit sur la branche production,
#         objet identique à celui déjà vérifié sur ce serveur ($SEEN_TAGS) ;
#   branche (installation de test) : commit lui-même signé par une clé autorisée.
# Tout échec arrête le script (jamais un simple avertissement) ; la version en service n'a pas changé.
verify_source() {
  local ref=$1 name obj head seen out
  if [[ "$ref" == refs/tags/* ]]; then
    name=${ref#refs/tags/}
    obj=$(mirror_git rev-parse -q --verify "$ref" || true)
    [[ "$obj" =~ ^[0-9a-f]{40}$ ]] || die "tag $name introuvable"
    [[ "$(mirror_git cat-file -t "$obj")" == tag ]] \
      || die "tag $name léger : refusé (seuls les tags annotés sont publiés)"
    if (( SIGNER_KEYS > 0 )) && ! out=$(signed_git verify-tag "$obj" 2>&1); then
      printf '%s\n' "$out" | tail -n 3 | filtre >&2
      die "signature du tag $name absente, invalide ou d'une clé non autorisée : refusé (version précise : VAEOM_REF=vX.Y.Z d'une version signée)"
    fi
    head=$(mirror_git cat-file tag "$obj" | sed -n '1,/^$/p')
    grep -qx "tag $name" <<<"$head" || die "le tag $name porte un autre nom signé : refusé"
    grep -qx "object $SHA" <<<"$head" || die "commit du tag $name incohérent : refusé"
    mirror_git merge-base --is-ancestor "$SHA" refs/heads/production \
      || die "le commit du tag $name n'est pas sur la branche production : refusé"
    root_path "$SEEN_TAGS"
    seen=$(awk -v t="$name" '$1 == t { print $2; exit }' "$SEEN_TAGS" 2>/dev/null || true)
    if [[ -n "$seen" && "$seen" != "$obj" ]]; then
      tag_moved_help
      die "tag $name recréé ou déplacé depuis sa première vérification sur ce serveur : refusé"
    fi
    if [[ -z "$seen" ]]; then (umask 077; printf '%s %s\n' "$name" "$obj" >>"$SEEN_TAGS"); fi
    if (( SIGNER_KEYS > 0 )); then echo "Signature du tag $name vérifiée (clé autorisée, branche production)."; else echo "Tag $name vérifié (annoté, branche production ; signature non exigée)."; fi
  else
    (( SIGNER_KEYS > 0 )) || die "installation d'une branche (${ref#refs/heads/}) refusée : aucune clé de signature inscrite, seuls les tags vX.Y.Z publiés sont installables"
    if ! out=$(signed_git verify-commit "$SHA" 2>&1); then
      printf '%s\n' "$out" | tail -n 3 | filtre >&2
      die "branche ${ref#refs/heads/} : commit ${SHA:0:7} non signé par une clé autorisée : refusé"
    fi
    echo "Signature du commit ${SHA:0:7} (branche ${ref#refs/heads/}) vérifiée."
  fi
}
sync_mirror() {
  root_path "$MIRROR"
  if [[ ! -f "$MIRROR/HEAD" ]]; then
    rm -rf "$MIRROR"
    "${GIT[@]}" init -q --bare "$MIRROR"
  fi
  # Remote toujours ramené sur REMOTE (VAEOM_REPO a pu changer) ; refspecs réécrites.
  mirror_git config remote.origin.url "$REMOTE"
  mirror_git config --unset-all remote.origin.fetch || true
  # Branches forcées (une branche de test peut être réécrite) ; tags JAMAIS forcés (un tag déplacé arrête tout).
  mirror_git config --add remote.origin.fetch '+refs/heads/*:refs/heads/*'
  mirror_git config --add remote.origin.fetch 'refs/tags/*:refs/tags/*'
  mirror_git config transfer.fsckObjects true
  local out
  if ! out=$(timeout 600 "${GIT[@]}" -C "$MIRROR" fetch --quiet --prune --no-tags origin 2>&1); then
    printf '%s\n' "$out" | tail -n 5 >&2
    if [[ "$out" == *"would clobber existing tag"* || "$out" == *"rejected"* ]]; then tag_moved_help; fi
    die "récupération des sources impossible (dépôt ${REPO})"
  fi
}
resolve_target() {
  local ref want="" tag
  if [[ -z "$VAEOM_REF" ]]; then
    tag=$(mirror_git tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
    [[ -n "$tag" ]] || die "aucune version publiée (tag vX.Y.Z) dans ${REPO} ; version précise : VAEOM_REF=vX.Y.Z"
    ref="refs/tags/$tag"; want=${tag#v}
  elif mirror_git rev-parse -q --verify "refs/tags/${VAEOM_REF}^{commit}" >/dev/null; then
    ref="refs/tags/$VAEOM_REF"
    [[ "$VAEOM_REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] && want=${VAEOM_REF#v}
  elif mirror_git rev-parse -q --verify "refs/heads/${VAEOM_REF}^{commit}" >/dev/null; then
    ref="refs/heads/$VAEOM_REF"
  else
    die "branche ou tag « $VAEOM_REF » introuvable dans ${REPO}"
  fi
  SHA=$(mirror_git rev-parse --verify "${ref}^{commit}")
  [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "commit inattendu : $SHA"
  # Signature vérifiée AVANT de lire quoi que ce soit de cette version (S-01).
  write_signers
  verify_source "$ref"
  mirror_git cat-file -e "${SHA}:deploy/systemd/vaeom.service" 2>/dev/null \
    || die "la version choisie (${ref#refs/*/}) est antérieure à l'installation native (0.15.1 au minimum) : non prise en charge par ce script"
  VERSION=$(mirror_git show "${SHA}:package.json" | /usr/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s).version??"")))')
  [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "version « $VERSION » (package.json) refusée : X.Y.Z attendu, sans suffixe"
  [[ -z "$want" || "$VERSION" == "$want" ]] || die "le tag v$want contient la version $VERSION (package.json) : tag incohérent"
  # Versions antérieures à 0.15.1 (0.15.0 : accès aux sources par SSH) : non installables par ce script.
  if ver_lt "$VERSION" 0.15.1; then
    die "version $VERSION antérieure à 0.15.1 : non prise en charge par ce script"
  fi
  RELEASE_NAME="$VERSION-${SHA:0:7}"
  local cur_name cur=""
  cur_name=$(current_name)
  [[ -z "$cur_name" ]] || cur=$(release_version "$cur_name")
  if [[ -n "$cur" ]] && ver_lt "$VERSION" "$cur"; then
    die "version $VERSION plus ancienne que la version installée ($cur) : la base a pu être migrée, retour arrière refusé"
  fi
  echo "Version ${VERSION} (${ref#refs/*/}, commit ${SHA:0:7})${cur:+ ; installée actuellement : $cur}."
  # Fichiers d'installation (Caddyfile, unités, polkit, commande vaeom) pris dans cette même version, depuis le miroir.
  DEPLOY_SRC=$(mktemp -d /tmp/vaeom-deploy.XXXXXX)
  mirror_git archive --format=tar "$SHA" deploy | tar -x -C "$DEPLOY_SRC" --no-same-owner --no-same-permissions
  check_script_age
}
# Script plus ancien que la version installée (copie gardée dans le dossier personnel) : il poserait une partie
# seulement des fichiers d'installation tout en notant la nouvelle version. Refus avant toute modification.
check_script_age() {
  local dv="" src="$DEPLOY_SRC/deploy/install.sh"
  if [[ -f "$DEPLOY_SRC/deploy/DEPLOY_VERSION" && ! -L "$DEPLOY_SRC/deploy/DEPLOY_VERSION" ]]; then dv=$(head -c 32 "$DEPLOY_SRC/deploy/DEPLOY_VERSION"); dv=${dv%%$'\n'*}; fi
  if [[ "$dv" =~ ^[0-9]{1,6}$ ]] && (( 10#$dv > SCRIPT_DEPLOY_VERSION )); then
    echo "Ce install.sh est trop ancien pour la version $VERSION. Téléchargez le nouveau, puis relancez :" >&2
    echo "  curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh" >&2
    die "install.sh ancien (fichiers d'installation : script $SCRIPT_DEPLOY_VERSION, version $VERSION $dv) : arrêt avant la compilation, la version en service n'a pas changé ; vaeom-maj reste arrêté jusqu'à la relance"
  fi
  if [[ -f "$src" && ! -L "$src" && -n "$SCRIPT_PATH" && -f "$SCRIPT_PATH" ]] && ! cmp -s "$src" "$SCRIPT_PATH"; then
    warn "ce install.sh diffère de celui de la version $VERSION ; conseillé : curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh"
  fi
}
# Dépôt de l'updater : créé et mis à jour par vaeom-maj lui-même, dans l'environnement git fermé (comme l'updater).
sync_updater_repo() {
  local out
  if ! as_maj test -d "$REPO_DIR/.git"; then
    # shellcheck disable=SC2016
    as_maj /bin/sh -c 'find "$1" -mindepth 1 -maxdepth 1 -exec rm -rf {} +' sh "$REPO_DIR"
    as_maj timeout 600 "${GIT_NOCRED[@]}" clone --quiet --no-checkout "$REMOTE" "$REPO_DIR"
  else
    # Remote ramené sur REMOTE (VAEOM_REPO a pu changer).
    if [[ "$(as_maj "${GIT_NOCRED[@]}" -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)" != "$REMOTE" ]]; then
      as_maj "${GIT_NOCRED[@]}" -C "$REPO_DIR" remote set-url origin "$REMOTE" \
        || as_maj "${GIT_NOCRED[@]}" -C "$REPO_DIR" remote add origin "$REMOTE"
    fi
    if ! out=$(as_maj timeout 600 "${GIT_NOCRED[@]}" -C "$REPO_DIR" fetch --quiet --prune --prune-tags --tags origin 2>&1); then
      printf '%s\n' "$out" | tail -n 5 >&2
      if [[ "$out" == *"would clobber existing tag"* || "$out" == *"rejected"* ]]; then tag_moved_help; fi
      die "mise à jour du dépôt de l'updater impossible ($REPO_DIR)"
    fi
  fi
  as_maj chmod 0700 "$REPO_DIR"
}

# --- 8. Compilation isolée (S-04) : mêmes unités que l'updater, compte vaeom-compil ------------------------------------
# Compilation sur le serveur : 3 Go de mémoire conseillés ; sinon fichier d'échange de 2 Go (permanent).
ensure_memory() {
  local mem swap
  mem=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo); swap=$(awk '/SwapTotal/{print int($2/1024)}' /proc/meminfo)
  if (( mem + swap < 3000 )) && [[ ! -e /swapfile ]]; then
    echo "Mémoire ${mem} Mo : ajout d'un fichier d'échange de 2 Go pour la compilation…"
    if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
    else
      rm -f /swapfile; warn "fichier d'échange impossible, la compilation peut manquer de mémoire."
    fi
  fi
}
# Version complète et conforme (contrôlée par vaeom-maj, propriétaire des fichiers).
release_complete() {
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'r=$1
    for f in server.mjs healthcheck.mjs updater.mjs web/index.html VERSION REVISION; do [ -f "$r/$f" ] || exit 1; done
    [ "$(cat "$r/VERSION")" = "$2" ] && [ "$(cat "$r/REVISION")" = "$3" ]' sh "$1" "$VERSION" "$SHA" 2>/dev/null
}
# Unités de compilation isolée (S-04), prises dans la version vérifiée : posées AVANT la compilation (étape 8).
install_build_units() {
  local u
  for u in "${COMPIL_UNITS[@]}"; do deploy_file "systemd/$u" "/etc/systemd/system/$u" 0644; done
  write_dns_dropins
  systemctl daemon-reload
}
# Résolveur DNS sur un réseau privé (resolv.conf sans systemd-resolved) : les unités qui joignent Internet refusent les
# réseaux privés (IPAddressDeny) ; l'adresse de ce résolveur, et elle seule, leur est permise (drop-in vaeom-dns.conf).
write_dns_dropins() {
  local ns allow="" u d
  while read -r ns; do
    [[ "$ns" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ || "$ns" =~ ^[0-9a-fA-F:]{2,39}$ ]] || continue
    [[ "$ns" == 127.* || "$ns" == ::1 ]] && continue
    allow+=" $ns"
  done < <(awk '$1 == "nameserver" { print $2 }' /etc/resolv.conf 2>/dev/null || true)
  for u in vaeom-maj.service vaeom-dependances.service; do
    d=/etc/systemd/system/$u.d
    if [[ -n "$allow" ]]; then
      [[ -d "$d" ]] || install -d -m 0755 -o root -g root "$d"
      printf '# Vaeom : résolveur DNS de /etc/resolv.conf (install.sh, write_dns_dropins).\n[Service]\nIPAddressAllow=%s\n' "${allow# }" \
        | put_file root root 0644 "$d/vaeom-dns.conf"
    else
      rm -f "$d/vaeom-dns.conf"
    fi
  done
}
# Unité oneshot de compilation lancée par root (bloquante) ; en cas d'échec, fin de son journal (filtré).
run_build_unit() {
  local rc=0
  systemctl reset-failed "$1" 2>/dev/null || true
  systemctl start "$1" || rc=$?
  if (( rc )); then tail -n 30 "$COMPIL_HOME/journal/$2" 2>/dev/null | filtre >&2 || true; fi
  return "$rc"
}
build_release() {
  local rel="$RELEASES_DIR/$RELEASE_NAME" tmp="$RELEASES_DIR/.$RELEASE_NAME.tmp" b="$COMPIL_HOME/travail/arbre" src="$COMPIL_HOME/source/source.tar" f d
  if release_complete "$rel"; then echo "Version ${RELEASE_NAME} déjà compilée : réutilisée."; return 0; fi
  [[ "$(current_name)" != "$RELEASE_NAME" ]] \
    || die "la version en service ($rel) est incomplète : à examiner (vaeom statut)"
  ensure_memory
  install_build_units
  echo "Compilation de ${RELEASE_NAME} : 3 à 10 minutes (compte vaeom-compil, sans réseau pendant la compilation)…"
  maj_remove "$tmp"; maj_remove "$rel"
  # Archive du commit VÉRIFIÉ, fournie par le miroir de root à travers un tube, écrite par vaeom-maj (lisible par
  # vaeom-compil) : root n'écrit rien chez un autre compte. Extraite par l'unité vaeom-dependances.service.
  # shellcheck disable=SC2016
  mirror_git archive --format=tar "$SHA" | as_maj_pipe /bin/sh -c 'umask 022 && cat >"$1.tmp" && mv -f "$1.tmp" "$1"' sh "$src"
  echo "Dépendances (npm ci, sans script)…"
  # Coupure réseau passagère (ETIMEDOUT, ECONNRESET) : une seconde tentative après 30 s, comme l'updater.
  if ! run_build_unit vaeom-dependances.service dependances.log; then
    echo "npm ci a échoué (souvent une coupure réseau vers registry.npmjs.org) : nouvelle tentative dans 30 s…"
    sleep 30 & wait $!
    run_build_unit vaeom-dependances.service dependances.log \
      || die "dépendances (npm ci) en échec : version en service inchangée (journal : $COMPIL_HOME/journal/dependances.log)"
  fi
  echo "Compilation (npm run build : web, serveur, updater ; sans réseau)…"
  run_build_unit vaeom-compilation.service compilation.log \
    || die "compilation en échec : version en service inchangée (journal : $COMPIL_HOME/journal/compilation.log)"
  # Unités terminées : systemd a arrêté tous leurs processus ; aucun autre processus de ce compte n'a de raison d'exister.
  pkill -KILL -u vaeom-compil 2>/dev/null || true
  as_maj rm -f "$src"
  # Sortie du compte de compilation = contenu non fiable : chemins sans lien symbolique, aucun lien ni fichier
  # spécial dedans ; copie ensuite par vaeom-maj (lecture par le groupe vaeom-compil), comme l'updater.
  for d in apps/server/dist apps/updater/dist apps/web/dist; do
    [[ "$(as_maj realpath -e "$b/$d" 2>/dev/null || true)" == "$b/$d" ]] || die "compilation : $d absent ou lien symbolique : refusé"
    [[ -z "$(as_maj find "$b/$d" ! -type f ! -type d -print -quit 2>/dev/null || echo erreur)" ]] \
      || die "compilation : lien symbolique ou fichier spécial dans $d : refusé"
  done
  for f in apps/server/dist/server.mjs apps/server/dist/healthcheck.mjs apps/updater/dist/updater.mjs apps/web/dist/index.html; do
    as_maj test -f "$b/$f" || die "compilation incomplète : $f absent"
  done
  # Assemblage dans un dossier temporaire puis renommage : jamais de version à moitié écrite.
  as_maj mkdir -p "$tmp/web"
  as_maj cp "$b/apps/server/dist/server.mjs" "$b/apps/server/dist/healthcheck.mjs" "$b/apps/updater/dist/updater.mjs" "$tmp/"
  for f in apps/server/dist/server.mjs.LEGAL.txt apps/updater/dist/updater.mjs.LEGAL.txt; do
    if as_maj test -f "$b/$f"; then as_maj cp "$b/$f" "$tmp/"; fi
  done
  as_maj cp -R "$b/apps/web/dist/." "$tmp/web/"
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'printf "%s\n" "$2" >"$1/VERSION" && printf "%s\n" "$3" >"$1/REVISION"' sh "$tmp" "$VERSION" "$SHA"
  # Version des fichiers d'installation attendue par cette version, lue dans le commit vérifié (miroir de root),
  # jamais dans l'arbre compilé ; comme l'updater.
  local dv=""
  if [[ -f "$DEPLOY_SRC/deploy/DEPLOY_VERSION" && ! -L "$DEPLOY_SRC/deploy/DEPLOY_VERSION" ]]; then dv=$(head -c 32 "$DEPLOY_SRC/deploy/DEPLOY_VERSION"); dv=${dv%%$'\n'*}; fi
  if [[ "$dv" =~ ^[0-9]{1,6}$ ]]; then
    # shellcheck disable=SC2016
    as_maj /bin/sh -c 'printf "%s\n" "$2" >"$1/DEPLOY_VERSION"' sh "$tmp" "$dv"
  fi
  # Lecture seule pour tous (dossiers 0555, fichiers 0444), comme l'updater ; /opt/vaeom/releases reste en 2750.
  as_maj chmod -R a=rX "$tmp"
  as_maj mv -T "$tmp" "$rel"
  release_complete "$rel" || die "dossier de version incomplet : $rel"
  echo "Version compilée : $rel"
}
# Anciennes versions : garder les KEEP_RELEASES plus hautes (tri par numéro de version, comme l'updater),
# plus la version en service et la précédente. Le lien « courante » et la demande de restauration sont ignorés.
prune_releases() {
  local cur name n=0 entries=()
  cur=$(current_name)
  mapfile -t entries < <(as_maj find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' 2>/dev/null || true)
  for name in "${entries[@]}"; do
    # Restes d'un assemblage interrompu (l'updater est arrêté : aucun n'est en cours).
    if [[ "$name" == .*.tmp ]]; then maj_remove "$RELEASES_DIR/$name"; fi
  done
  # Liens temporaires de bascule restés (bascule interrompue).
  as_maj find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type l -name '.courante.tmp-*' -delete 2>/dev/null || true
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    n=$((n + 1))
    [[ "$name" == "$cur" || "$name" == "$PREVIOUS" || $n -le $KEEP_RELEASES ]] && continue
    maj_remove "$RELEASES_DIR/$name"
    echo "Ancienne version supprimée : $name"
  done < <(printf '%s\n' "${entries[@]}" | grep -E "$RELEASE_RE" | sort -Vr || true)
}

# --- 9. Configuration -------------------------------------------------------------------------------------------------
install_certs() {
  [[ "$VAEOM_TLS" == fichiers ]] || return 0
  ensure_dir "$CERT_DIR" root caddy 0750
  if [[ "$CERT_SRC" != "$CERT_DIR/fullchain.pem" ]]; then
    { cat "$CERT_SRC"; if [[ -n "$CA_SRC" ]]; then echo; cat "$CA_SRC"; fi; } | sed '/^$/d' | put_file root caddy 0640 "$CERT_DIR/fullchain.pem"
    put_file root caddy 0640 "$CERT_DIR/key.pem" <"$KEY_SRC"
  fi
  root_path "$CERT_DIR/fullchain.pem"; root_path "$CERT_DIR/key.pem"
  chown root:caddy "$CERT_DIR/fullchain.pem" "$CERT_DIR/key.pem"; chmod 0640 "$CERT_DIR/fullchain.pem" "$CERT_DIR/key.pem"
  echo "Certificat installé : $(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -subject | sed 's/^subject=//'), valable jusqu'au $(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -enddate | cut -d= -f2)."
}
deploy_file() {
  local src="$DEPLOY_SRC/deploy/$1"
  [[ -f "$src" && ! -L "$src" ]] || die "deploy/$1 absent ou lien symbolique dans la version $RELEASE_NAME"
  root_path "$2"
  install -m "$3" -o root -g root "$src" "$2"
}
write_config() {
  # Jeton partagé application <-> updater : créé une fois, conservé ensuite.
  root_path "$TOKEN_FILE"
  if ! grep -qxE '[0-9a-f]{64}' "$TOKEN_FILE" 2>/dev/null; then
    openssl rand -hex 32 | put_file root root 0600 "$TOKEN_FILE"
    echo "Jeton de l'updater créé."
  fi
  chown root:root "$TOKEN_FILE"; chmod 0600 "$TOKEN_FILE"
  local tls_value=$VAEOM_TLS tls_key="" log_level check_hours health_sec vaeom_extra
  [[ "$VAEOM_TLS" != fichiers ]] || { tls_value=$CERT_FILE; tls_key=$KEY_FILE; }
  # Réglages modifiés à la main : conservés (voir optional_settings).
  log_level=$(keep_setting "$VAEOM_ENV" LOG_LEVEL info)
  vaeom_extra=$(optional_settings "$VAEOM_ENV" "${VAEOM_OPTIONAL[@]}")
  check_hours=$(keep_setting "$MAJ_ENV" CHECK_INTERVAL_HOURS 6)
  health_sec=$(keep_setting "$MAJ_ENV" HEALTH_TIMEOUT_SEC 120)
  put_file root vaeom 0640 "$VAEOM_ENV" <<EOF
# Vaeom : application (vaeom.service). Jeton : LoadCredential (unité), jamais ici.
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
DATA_DIR=${DATA_DIR}
PUBLIC_ORIGIN=https://${VAEOM_DOMAIN}
# Updater joint par son socket local (S-43) : aucun autre compte ne peut le prendre (127.0.0.1:8081 le pourrait).
UPDATER_URL=unix:${UPDATER_SOCKET}
TRUST_PROXY=loopback
LOG_LEVEL=${log_level}
# Retour arrière : demande de restauration de la base écrite par l'updater, traitée par l'application au démarrage.
RESTORE_REQUEST_FILE=${REQ_FILE}
# Réglages facultatifs (SESSION_*, JOURNAL_*, EVENTS_*) : conservés quand install.sh réécrit ce fichier.
${vaeom_extra}
EOF
  put_file root vaeom-maj 0640 "$MAJ_ENV" <<EOF
# Vaeom : service de mise à jour (vaeom-maj.service). Jeton : LoadCredential (unité), jamais ici.
# L'updater ne touche jamais aux données (/var/lib/vaeom) : la base est restaurée par l'application.
UPDATER_HOST=127.0.0.1
UPDATER_PORT=8081
REPO_DIR=${REPO_DIR}
RELEASES_DIR=${RELEASES_DIR}
CURRENT_LINK=${COURANTE}
# Compilation isolée (S-04) : unités vaeom-dependances et vaeom-compilation, compte vaeom-compil.
COMPILE_DIR=${COMPIL_HOME}
STATE_FILE=${MAJ_HOME}/etat.json
# Clés autorisées à signer les tags (S-01), posées par install.sh ; socket local (S-43).
ALLOWED_SIGNERS_FILE=${SIGNERS_FILE}
UPDATER_SOCKET=${UPDATER_SOCKET}
# Dépôt public suivi en HTTPS anonyme (aucun identifiant).
REPO_URL=${REMOTE}
APP_UNIT=vaeom.service
SELF_UNIT=vaeom-maj.service
HEALTH_URL=${APP_URL}
HEALTH_TIMEOUT_SEC=${health_sec}
KEEP_RELEASES=${KEEP_RELEASES}
AUTO_UPDATE=${AUTO_UPDATE}
CHECK_INTERVAL_HOURS=${check_hours}
HOME=${MAJ_HOME}
EOF
  # Dossier dédié (S-17) : le composant de certificat n'écrit que là dans /etc/vaeom (ReadWritePaths).
  ensure_dir "$CADDY_ENV_DIR" root root 0755
  put_file root caddy 0640 "$CADDY_ENV" <<EOF
# Vaeom : variables du Caddyfile (/etc/caddy/Caddyfile), lues par caddy.service (drop-in vaeom.conf).
VAEOM_DOMAIN=${VAEOM_DOMAIN}
VAEOM_ALIASES="${VAEOM_ALIASES}"
VAEOM_TLS="${tls_value}"
VAEOM_TLS_KEY="${tls_key}"
EOF
  put_file root root 0600 "$INSTALL_ENV" <<EOF
# Vaeom : choix d'installation, relus quand on relance deploy/install.sh.
VAEOM_REPO=${REPO}
VAEOM_REF=${VAEOM_REF}
EOF
  install_certs
  deploy_file systemd/vaeom.service /etc/systemd/system/vaeom.service 0644
  deploy_file systemd/vaeom-maj.service /etc/systemd/system/vaeom-maj.service 0644
  install -d -m 0755 /etc/systemd/system/caddy.service.d
  deploy_file systemd/caddy-vaeom.conf /etc/systemd/system/caddy.service.d/vaeom.conf 0644
  [[ -d /etc/polkit-1/rules.d ]] || install -d -m 0755 /etc/polkit-1/rules.d
  deploy_file polkit/50-vaeom-maj.rules /etc/polkit-1/rules.d/50-vaeom-maj.rules 0644
  deploy_file vaeom /usr/local/bin/vaeom 0755
  # Fichiers d'installation désormais à jour : leur version est notée (comparée par l'application et l'updater à
  # celle qu'attend chaque version ; le bouton de mise à jour ne redéploie pas deploy/).
  local dv=""
  if [[ -f "$DEPLOY_SRC/deploy/DEPLOY_VERSION" && ! -L "$DEPLOY_SRC/deploy/DEPLOY_VERSION" ]]; then dv=$(head -c 32 "$DEPLOY_SRC/deploy/DEPLOY_VERSION"); dv=${dv%%$'\n'*}; fi
  if [[ "$dv" =~ ^[0-9]{1,6}$ ]]; then printf '%s\n' "$dv" | put_file root root 0644 "$INSTALLED_DEPLOY_VERSION_FILE"; fi
  install_certs_component
  # Caddyfile d'exemple du paquet mis de côté une fois (remis en place à la désinstallation).
  root_path /etc/caddy/Caddyfile
  if [[ -f /etc/caddy/Caddyfile && ! -e "$CADDY_ORIG" ]] && ! grep -q 'Vaeom Task Manager' /etc/caddy/Caddyfile; then
    install -m 0600 -o root -g root /etc/caddy/Caddyfile "$CADDY_ORIG"
  fi
  deploy_file Caddyfile /etc/caddy/Caddyfile 0644
  systemctl daemon-reload
  # Ancien emplacement (v0.20.2 et avant) : retiré APRÈS daemon-reload (le drop-in de Caddy lit désormais le nouveau).
  if [[ -f "$CADDY_ENV_OLD" && ! -L "$CADDY_ENV_OLD" ]]; then rm -f "$CADDY_ENV_OLD"; fi
  echo "Fichiers : $ETC (vaeom.env, maj.env, caddy/caddy.env, updater-token), unités systemd, règle polkit, /usr/local/bin/vaeom."
}
# Composant root du certificat déposé depuis l'administration (ADR-008) : programme (root:root, dossier de root),
# unités vaeom-certs.service (oneshot durci), vaeom-certs.path (surveillance de la zone d'attente) et vaeom-certs.timer
# (relevé quotidien : expiration d'une demande à l'AD en attente, ADR-010).
CERTS_OK=0
install_certs_component() {
  if [[ ! -f "$DEPLOY_SRC/deploy/certs/vaeom-certs.mjs" ]]; then
    warn "la version $VERSION ne contient pas le composant de certificat (ADR-008) : dépôt depuis l'interface indisponible."
    systemctl disable --now vaeom-certs.path vaeom-certs.timer 2>/dev/null || true
    systemctl disable vaeom-certs.service 2>/dev/null || true
    return 0
  fi
  [[ -d /usr/local/libexec ]] || install -d -m 0755 -o root -g root /usr/local/libexec
  ensure_dir "$CERTS_LIB" root root 0755
  deploy_file certs/verif.mjs "$CERTS_LIB/verif.mjs" 0644
  deploy_file certs/vaeom-certs.mjs "$CERTS_LIB/vaeom-certs.mjs" 0755
  deploy_file systemd/vaeom-certs.service /etc/systemd/system/vaeom-certs.service 0644
  deploy_file systemd/vaeom-certs.path /etc/systemd/system/vaeom-certs.path 0644
  if [[ -f "$DEPLOY_SRC/deploy/systemd/vaeom-certs.timer" ]]; then
    deploy_file systemd/vaeom-certs.timer /etc/systemd/system/vaeom-certs.timer 0644
  else
    # Version plus ancienne réinstallée : pas de relevé quotidien (l'ancien composant ignore demande-ad/).
    systemctl disable --now vaeom-certs.timer 2>/dev/null || true
    rm -f /etc/systemd/system/vaeom-certs.timer
  fi
  CERTS_OK=1
}
# Après Caddy : surveillance activée, service lancé aussi au démarrage de la machine (reprise d'un traitement
# interrompu par un arrêt), puis relevé du certificat en place (etat.json lu par l'application).
start_certs_component() {
  (( CERTS_OK )) || return 0
  systemctl enable vaeom-certs.path vaeom-certs.service >/dev/null 2>&1
  systemctl reset-failed vaeom-certs.service vaeom-certs.path 2>/dev/null || true
  systemctl restart vaeom-certs.path
  if [[ -f /etc/systemd/system/vaeom-certs.timer ]]; then
    systemctl enable vaeom-certs.timer >/dev/null 2>&1
    systemctl restart vaeom-certs.timer
  fi
  if systemctl start vaeom-certs.service; then
    echo "Certificat : dépôt depuis l'interface prêt (Administration → Certificat ; journal : vaeom journaux certs)."
  else
    warn "relevé du certificat en place impossible : vaeom journaux certs"
  fi
}

# --- 10. Démarrage, contrôle de santé, retour arrière ---------------------------------------------------------------
# Santé : /healthz avec le jeton PROPRE au contrôle de santé (S-43) : HMAC-SHA256(jeton, "vaeom-healthz"), comme
# l'updater (apps/updater/src/health.ts). Le port 8080 peut être pris par un autre compte pendant un redémarrage : le
# jeton partagé (qui ouvre l'API de l'updater) n'y est jamais envoyé. Calcul par node, jeton lu sur l'entrée standard
# (invisible dans « ps ») ; en-tête lu par curl sur son entrée. Réponse attendue : 200 et "version":"X.Y.Z".
health_body() {
  local h
  h=$(/usr/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(require("node:crypto").createHmac("sha256",s.trim()).update("vaeom-healthz").digest("hex")))' <"$TOKEN_FILE") || return 1
  printf 'Authorization: Bearer %s\n' "$h" | curl -fsS --max-time 3 --max-filesize 4096 -H @- "$APP_URL/healthz" 2>/dev/null
}
# wait_healthy VERSION [souple] : « souple » (retour arrière) accepte une réponse sans champ version
# (une version précédente peut ne pas l'annoncer), mais jamais une autre version.
wait_healthy() {
  local expected=$1 lenient=${2:-} deadline=$((SECONDS + 120)) body
  while (( SECONDS < deadline )); do
    systemctl -q is-failed vaeom.service && return 1
    if body=$(health_body); then
      [[ -z "$expected" || "$body" == *"\"version\":\"$expected\""* ]] && return 0
      [[ -n "$lenient" && "$body" != *'"version"'* ]] && return 0
      warn "l'application annonce $(printf '%s' "$body" | tr -cd '[:print:]' | cut -c1-200) au lieu de la version $expected"
      return 1
    fi
    sleep 2
  done
  return 1
}
# Bascule atomique du lien releases/courante (lien temporaire puis renommage), par vaeom-maj.
switch_to() {
  local t="$RELEASES_DIR/.courante.tmp-$$"
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'rm -f "$2" && ln -s "$1" "$2" && mv -T "$2" "$3"' sh "$1" "$t" "$COURANTE"
}
# Demande de restauration de la base : {"version":"X.Y.Z"} (version qui a échoué, sans retour à la ligne), écrite par
# vaeom-maj en création exclusive (set -C : jamais à travers un fichier ou un lien existant), 0640, groupe vaeom
# hérité du dossier releases (setgid) : lisible par l'application, par personne d'autre.
write_restore_request() {
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'rm -f "$1" && umask 027 && set -C && printf "{\"version\":\"%s\"}" "$2" >"$1"' sh "$REQ_FILE" "$1"
}
start_app() {
  local prev_version=""
  PREVIOUS=$(current_name)
  [[ "$PREVIOUS" != "$RELEASE_NAME" ]] || PREVIOUS=""
  [[ -z "$PREVIOUS" ]] || prev_version=$(release_version "$PREVIOUS")
  # Une demande de restauration restée d'un essai précédent ne doit jamais s'appliquer à cette version.
  as_maj rm -f "$REQ_FILE"
  switch_to "$RELEASE_NAME"
  systemctl enable vaeom.service vaeom-maj.service >/dev/null 2>&1
  systemctl reset-failed vaeom.service 2>/dev/null || true
  systemctl restart vaeom.service
  if wait_healthy "$VERSION"; then
    echo "Application ${VERSION} en bonne santé (127.0.0.1:8080)."
  elif [[ -n "$PREVIOUS" ]] && as_maj test -d "$RELEASES_DIR/$PREVIOUS"; then
    warn "la version $VERSION ne démarre pas : retour à la version précédente ($PREVIOUS)."
    journalctl -u vaeom.service -n 20 --no-pager >&2 || true
    systemctl stop vaeom.service || true
    # Même séquence que l'updater : demande de restauration, bascule, redémarrage ; l'application restaure elle-même
    # la sauvegarde d'avant migration faite par la version en échec, avant d'ouvrir la base.
    write_restore_request "$VERSION"
    switch_to "$PREVIOUS"
    systemctl reset-failed vaeom.service 2>/dev/null || true
    systemctl start vaeom.service
    # Si le redémarrage échoue, la demande reste en place (l'application la traitera au prochain démarrage).
    if wait_healthy "$prev_version" souple; then
      as_maj rm -f "$REQ_FILE"
      MAJ_STOPPED=0
      systemctl reset-failed vaeom-maj.service 2>/dev/null || true
      systemctl start vaeom-maj.service || true
      die "version $VERSION en échec ; la version précédente ${prev_version:-} est de nouveau en service. Journaux : vaeom journaux app"
    fi
    die "version $VERSION en échec, et la version précédente ne redémarre pas. Journaux : vaeom journaux app"
  else
    journalctl -u vaeom.service -n 30 --no-pager >&2 || true
    die "l'application ne démarre pas. Journaux : vaeom journaux app -n 100"
  fi
  # Nettoyage AVANT la relance de l'updater (il pourrait assembler une version pendant ce temps).
  prune_releases
  # Fin des opérations git et de compilation : l'updater peut reprendre.
  systemctl reset-failed vaeom-maj.service 2>/dev/null || true
  systemctl restart vaeom-maj.service
  MAJ_STOPPED=0
  local _ ok=0
  for _ in $(seq 1 15); do
    if curl -fsS --max-time 3 "$UPDATER_URL/healthz" >/dev/null 2>&1; then ok=1; break; fi
    sleep 2
  done
  if (( ok )); then echo "Service de mise à jour en service (127.0.0.1:8081)."
  else warn "le service de mise à jour ne répond pas (vaeom journaux maj) ; l'application fonctionne sans lui."; fi
}

# --- 11. HTTPS : Caddy, 443/TCP uniquement ---------------------------------------------------------------------------
start_caddy() {
  local tls_value=$VAEOM_TLS tls_key=""
  [[ "$VAEOM_TLS" != fichiers ]] || { tls_value=$CERT_FILE; tls_key=$KEY_FILE; }
  # Validation sous le compte caddy (même stockage que le service), avant toute bascule.
  runuser -u caddy -- env -i HOME=/var/lib/caddy PATH="$SYS_PATH" \
    VAEOM_DOMAIN="$VAEOM_DOMAIN" VAEOM_ALIASES="$VAEOM_ALIASES" VAEOM_TLS="$tls_value" VAEOM_TLS_KEY="$tls_key" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null >/dev/null 2>&1 \
    || { runuser -u caddy -- env -i HOME=/var/lib/caddy PATH="$SYS_PATH" VAEOM_DOMAIN="$VAEOM_DOMAIN" \
           VAEOM_ALIASES="$VAEOM_ALIASES" VAEOM_TLS="$tls_value" VAEOM_TLS_KEY="$tls_key" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null 2>&1 | tail -n 5 >&2
         die "configuration Caddy invalide (/etc/caddy/Caddyfile, $CADDY_ENV)"; }
  systemctl enable caddy.service >/dev/null 2>&1
  # Rechargement sans coupure si Caddy tourne déjà avec notre configuration (socket d'administration présent).
  if systemctl -q is-active caddy.service && [[ -S /run/caddy/admin.sock ]]; then
    systemctl reload caddy.service || systemctl restart caddy.service
  else
    systemctl restart caddy.service
  fi
  local _ ok=0 resolve=()
  [[ "$VAEOM_DOMAIN" =~ ^[0-9.]+$ ]] || resolve=(--resolve "$VAEOM_DOMAIN:443:127.0.0.1")
  for _ in $(seq 1 20); do
    if curl -fsS --max-time 5 -k "${resolve[@]}" "https://$VAEOM_DOMAIN/healthz" >/dev/null 2>&1; then ok=1; break; fi
    sleep 3
  done
  if (( ok )); then echo "HTTPS en service : https://$VAEOM_DOMAIN"
  else warn "HTTPS ne répond pas encore (certificat en cours d'obtention ?). Vérifier : vaeom journaux caddy"; fi
  # Contrôle de l'exigence « un seul port » : rien sur 80/tcp ni 443/udp.
  if ss -Hltn 'sport = :80' 2>/dev/null | grep -q .; then warn "un programme écoute sur le port 80 : ss -ltnp 'sport = :80'"; fi
  if ss -Hlun 'sport = :443' 2>/dev/null | grep -q .; then warn "un programme écoute sur 443/udp : ss -lunp 'sport = :443'"; fi
}

# --- Désinstallation ---------------------------------------------------------------------------------------------------
# Contenu d'un dossier d'un compte non privilégié : vidé par ce compte lui-même (ses processus déjà arrêtés),
# puis le dossier (désormais vide) supprimé par root.
empty_as() {
  local user=$1 dir=$2
  root_path "$dir"
  [[ -d "$dir" ]] || return 0
  if id -u "$user" >/dev/null 2>&1; then
    # shellcheck disable=SC2016
    run_bg "$user" / /bin/sh -c 'chmod -R u+w "$1" 2>/dev/null; find "$1" -mindepth 1 -delete' sh "$dir" || true
  fi
  rm -rf "$dir"
}
uninstall() {
  [[ $EUID -eq 0 ]] || die "lancer avec sudo"
  say "Désinstallation de Vaeom Task Manager"
  echo "Supprimés : services vaeom et vaeom-maj, $OPT (versions, dépôt), $ETC (configuration, jeton),"
  echo "  $INSTALL_STATE, règle polkit, /usr/local/bin/vaeom, configuration Caddy de Vaeom (Caddyfile d'origine remis)."
  echo "  Caddy est arrêté ; les paquets nodejs et caddy restent, mais leurs dépôts APT (NodeSource, Cloudsmith), leurs"
  echo "  clés et les mises à jour automatiques ajoutées sont retirés (sudo apt purge nodejs caddy pour les paquets)."
  if [[ "${VAEOM_PURGE:-}" == oui ]]; then
    echo "VAEOM_PURGE=oui : les DONNÉES ($DATA_DIR), $MAJ_HOME et les comptes sont AUSSI supprimés."
  else
    echo "Conservés : données $DATA_DIR et état de l'updater $MAJ_HOME (VAEOM_PURGE=oui pour les supprimer)."
  fi
  if interactive; then
    local r; read -r -p "Taper DESINSTALLER pour confirmer : " r </dev/tty
    [[ "$r" == DESINSTALLER ]] || die "abandon"
  elif [[ $YES -eq 0 ]]; then
    die "confirmation impossible sans terminal : ajouter --yes"
  fi
  systemctl disable --now vaeom-certs.timer vaeom-certs.path vaeom-maj.service vaeom.service 2>/dev/null || true
  systemctl disable --now vaeom-certs.service 2>/dev/null || true
  systemctl disable --now caddy.service 2>/dev/null || true
  systemctl stop "${COMPIL_UNITS[@]}" 2>/dev/null || true
  # Plus aucun processus de ces comptes pendant les suppressions.
  pkill -KILL -u vaeom-compil 2>/dev/null || true
  pkill -KILL -u vaeom-maj 2>/dev/null || true
  pkill -KILL -u vaeom 2>/dev/null || true
  local u
  for u in "${COMPIL_UNITS[@]}"; do rm -f "/etc/systemd/system/$u"; done
  for u in vaeom-maj.service vaeom-dependances.service; do
    rm -f "/etc/systemd/system/$u.d/vaeom-dns.conf"; rmdir "/etc/systemd/system/$u.d" 2>/dev/null || true
  done
  rm -f /etc/systemd/system/vaeom-certs.service /etc/systemd/system/vaeom-certs.path /etc/systemd/system/vaeom-certs.timer
  rm -rf "$CERTS_LIB"
  rm -f /etc/systemd/system/vaeom.service /etc/systemd/system/vaeom-maj.service \
    /etc/systemd/system/caddy.service.d/vaeom.conf /etc/polkit-1/rules.d/50-vaeom-maj.rules /usr/local/bin/vaeom
  rmdir /etc/systemd/system/caddy.service.d 2>/dev/null || true
  systemctl daemon-reload
  if [[ -d "$OPT" && ! -L "$OPT" ]]; then
    # /opt/vaeom à root avant d'y supprimer quoi que ce soit ; contenu de vaeom-maj vidé par lui-même.
    chown root:root "$OPT"; chmod 0755 "$OPT"
    empty_as vaeom-maj "$RELEASES_DIR"
    empty_as vaeom-maj "$REPO_DIR"
    rm -rf "$OPT"
  fi
  # Compilation : arbre et cache vidés par vaeom-compil, archive par vaeom-maj, puis le dossier de root supprimé.
  if [[ -d "$COMPIL_HOME" && ! -L "$COMPIL_HOME" ]]; then
    empty_as vaeom-compil "$COMPIL_HOME/travail"
    empty_as vaeom-compil "$COMPIL_HOME/cache"
    empty_as vaeom-maj "$COMPIL_HOME/source"
    rm -rf "$COMPIL_HOME"
  fi
  # Caddyfile : celui du paquet s'il a été mis de côté, sinon le nôtre est simplement retiré.
  if [[ -f "$CADDY_ORIG" ]]; then
    install -m 0644 -o root -g root "$CADDY_ORIG" /etc/caddy/Caddyfile
  elif [[ -f /etc/caddy/Caddyfile ]] && grep -q 'Vaeom Task Manager' /etc/caddy/Caddyfile; then
    rm -f /etc/caddy/Caddyfile
  fi
  rm -rf "$ETC" "$CERT_DIR" "$INSTALL_STATE"
  # Zone d'attente vidée par vaeom lui-même (une clé déposée n'y reste pas), puis l'état de root supprimé : etat.json,
  # demande-ad/ (clé d'une demande à l'AD en attente), demande-ad.csr et autorites.pem compris.
  if [[ -d "$CERTS_STATE" && ! -L "$CERTS_STATE" ]]; then
    empty_as vaeom "$CERTS_STATE/attente"
    rm -rf "$CERTS_STATE"
  fi
  if command -v ufw >/dev/null; then ufw delete allow 443/tcp >/dev/null 2>&1 || true; fi
  # Dépôts APT tiers (S-66) : plus de confiance accordée à NodeSource ni à Cloudsmith après le départ de Vaeom.
  rm -f /etc/apt/sources.list.d/nodesource.sources /etc/apt/sources.list.d/nodesource.list \
    /etc/apt/sources.list.d/caddy-stable.sources /etc/apt/sources.list.d/caddy-stable.list \
    /etc/apt/keyrings/nodesource.gpg /etc/apt/keyrings/caddy-stable-archive-keyring.gpg \
    /etc/apt/preferences.d/vaeom-depots-tiers /etc/apt/preferences.d/nodejs "$APT_AUTO_CONF" "$APT_HOOK"
  if [[ "${VAEOM_PURGE:-}" == oui ]]; then
    empty_as vaeom "$DATA_DIR"
    empty_as vaeom-maj "$MAJ_HOME"
    userdel vaeom-compil 2>/dev/null || true; userdel vaeom-maj 2>/dev/null || true; userdel vaeom 2>/dev/null || true
    groupdel vaeom-compil 2>/dev/null || true; groupdel vaeom-maj 2>/dev/null || true; groupdel vaeom 2>/dev/null || true
  fi
  echo "Terminé."
}

# --- Programme principal ------------------------------------------------------------------------------------------------
usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" 2>/dev/null; }
main() {
  local a uninstall_req=0
  for a in "$@"; do
    case "$a" in
      --yes|-y) YES=1 ;;
      --desinstaller) uninstall_req=1 ;;
      -h|--help) usage; return 0 ;;
      *) die "option inconnue : $a (options : --yes, --desinstaller)" ;;
    esac
  done
  if (( uninstall_req )); then uninstall; return 0; fi

  say "Vaeom Task Manager : installation (sans Docker)"
  flows

  step "Vérifications et configuration"
  preflight
  collect_config
  stop_updater

  step "Système (mises à jour, outils, heure exacte)"
  prepare_system

  step "Pare-feu (ufw) : SSH et 443/tcp"
  prepare_firewall

  step "Node.js ${NODE_MAJOR} et Caddy (dépôts officiels)"
  setup_packages

  step "Comptes système et dossiers"
  ensure_users
  ensure_layout

  step "Accès au dépôt (HTTPS, lecture seule, sans identifiant)"
  check_access

  step "Sources"
  sync_mirror
  resolve_target
  sync_updater_repo

  step "Compilation"
  build_release
  # Aucun processus laissé (S-04) : l'updater est arrêté, vaeom-maj et vaeom-compil n'ont rien d'autre à faire tourner.
  pkill -KILL -u vaeom-compil 2>/dev/null || true
  pkill -KILL -u vaeom-maj 2>/dev/null || true

  step "Configuration"
  write_config

  step "Démarrage et contrôle de santé"
  start_app

  step "HTTPS (Caddy, 443/TCP)"
  start_caddy
  start_certs_component

  local first
  # Octets UTF-8 invalides puis caractères de contrôle (C0, C1) retirés : pas de séquence d'échappement ; accents conservés.
  first=$(/usr/local/bin/vaeom premier-acces 2>&1 </dev/null | iconv -c -f UTF-8 -t UTF-8 | LC_ALL=C.UTF-8 sed 's/[[:cntrl:]]//g' || true)
  cat <<EOF

Vaeom Task Manager ${VERSION} est en service : https://${VAEOM_DOMAIN}
$([[ "$VAEOM_TLS" == fichiers ]] && echo "Certificat fourni : valable jusqu'au $(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -enddate | cut -d= -f2) ; le renouveler avant (relancer avec VAEOM_CERT, VAEOM_KEY, VAEOM_CA).")
$([[ "$VAEOM_TLS" == internal ]] && echo "(certificat interne : le navigateur avertira tant que l'autorité Caddy n'est pas installée sur les postes, voir le guide)")
$([[ -n "$VAEOM_REF" ]] && echo "Version de test (${VAEOM_REF}) : pas de mise à jour automatique ; relancer cette commande pour la mettre à jour.")

${first}

Administration : vaeom statut | vaeom journaux [app|maj|caddy|certs] [-f] [-n N] [--since X] | vaeom version | vaeom reset-admin | vaeom reset-mdp <identifiant>
Configuration : ${ETC} ; données : ${DATA_DIR} (à sauvegarder) ; versions : ${RELEASES_DIR}
Guide : docs/INSTALLATION.md et docs/tutoriels/administration-systeme.md dans le dépôt.
$([[ -f /var/run/reboot-required ]] && echo "
Redémarrage conseillé (nouveau noyau) : sudo reboot. L'application redémarre toute seule.")
EOF
}

main "$@"
