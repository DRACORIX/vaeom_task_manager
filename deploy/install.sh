#!/usr/bin/env bash
# Installation de Vaeom Task Manager sur Ubuntu Server (26.04 conseillée, 24.04 possible), SANS Docker : un seul script fait tout.
#    1. vérifications et questions          7. sources : version demandée (dernier tag vX.Y.Z par défaut)
#    2. système à jour, heure exacte (NTP)   8. compilation sur le serveur (comme l'updater)
#    3. pare-feu ufw : SSH + 443/tcp         9. configuration, jeton, services systemd, polkit, certificat
#    4. Node.js 26 (NodeSource) et Caddy     10. démarrage et contrôle de santé (retour arrière si échec)
#    5. comptes système et dossiers          11. HTTPS (Caddy, 443/TCP uniquement)
#    6. accès au dépôt GitHub par clé de déploiement (ssh.github.com:443)
#
# Téléchargement du script (dépôt privé) : voir docs/INSTALLATION.md, en résumé
#   read -rsp "Jeton GitHub : " GH_TOKEN; echo        (seule, puis coller le jeton)
#   URL=https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy/install.sh
#   printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh; unset GH_TOKEN
#   sudo bash install.sh                               version publiée : dernier tag vX.Y.Z
#   sudo VAEOM_REF=developpement bash install.sh       version de test (branche ou tag)
# Le jeton GitHub ne sert QU'À télécharger ce script : il n'est ni demandé, ni utilisé, ni conservé ici.
# L'accès aux sources passe ensuite par une clé de déploiement en lecture seule propre au serveur (/etc/vaeom/deploy_key).
#
# Sans questions : VAEOM_DOMAIN=… VAEOM_TLS=… devant bash et « --yes » après.
#   VAEOM_TLS : internal (adresse IP ou réseau local) | fichiers (certificat fourni) | e-mail Let's Encrypt (domaine public)
#   Certificat fourni (ex. wildcard d'entreprise, autorité de l'AD) : VAEOM_TLS=fichiers VAEOM_CERT=… VAEOM_KEY=… [VAEOM_CA=…]
#     (certificat, clé privée non chiffrée, chaîne intermédiaire ; PEM) : vérifiés puis copiés dans /etc/caddy/certs.
#   VAEOM_ALIASES="IP nom-court" : autres adresses redirigées vers l'adresse officielle (certificat interne ou fourni).
#   VAEOM_NTP="ip-dc1 ip-dc2" : serveurs de temps internes (ex. contrôleurs de domaine) si l'heure n'est pas synchronisée.
#   AUTO_UPDATE=true|false : mise à jour automatique (versions publiées seulement).
#   VAEOM_REF=publiee : revenir aux versions publiées après une installation de test.
#   VAEOM_REPO=propriétaire/dépôt : autre dépôt GitHub (retenu pour les relances).
# Étapes facultatives : VAEOM_UPGRADE=false (pas d'apt full-upgrade), VAEOM_FIREWALL=false (ufw non touché).
#
# Relancer la même commande met à jour ou répare (jeton, configuration, clé, données conservés).
# Changer d'adresse ou de certificat : relancer avec les nouvelles variables (ex. VAEOM_DOMAIN=…, VAEOM_CERT=…).
# Un tag publié n'est jamais déplacé : s'il l'a été dans GitHub, le script s'arrête (voir docs/MISE-A-JOUR.md).
# Désinstaller : sudo bash install.sh --desinstaller   (données conservées, sauf VAEOM_PURGE=oui)
#
# Tout est dans main(), appelée à la dernière ligne : un téléchargement interrompu n'exécute rien.
set -Eeuo pipefail
umask 077
cd /
# Le jeton de téléchargement ne doit être transmis à aucun programme lancé ensuite.
unset GH_TOKEN REGISTRY_TOKEN GITHUB_TOKEN 2>/dev/null || true

# --- Constantes ---------------------------------------------------------------------------------------------------
# Règle de sécurité : root ne lit, n'écrit, ne modifie ni ne supprime JAMAIS à travers un chemin qu'un compte non
# privilégié contrôle (/opt/vaeom/releases et /opt/vaeom/repo : vaeom-maj ; /var/lib/vaeom : vaeom).
# Ces opérations passent par as_maj / as_vaeom (le compte propriétaire agit lui-même) ; root garde ses propres chemins
# (/opt/vaeom, /etc/vaeom, /var/lib/vaeom-install) et refuse tout lien symbolique à leur place.
REPO_SET=0; [[ -n "${VAEOM_REPO+x}" ]] && REPO_SET=1
REPO="${VAEOM_REPO:-DRACORIX/task_manager}"
REMOTE=""
OPT=/opt/vaeom
REPO_DIR=$OPT/repo
RELEASES_DIR=$OPT/releases
CURRENT_LINK=$OPT/current
COURANTE=$RELEASES_DIR/courante
REQ_FILE=$RELEASES_DIR/restauration.json
DATA_DIR=/var/lib/vaeom
MAJ_HOME=/var/lib/vaeom-maj
BUILD_DIR=$MAJ_HOME/build
INSTALL_STATE=/var/lib/vaeom-install
MIRROR=$INSTALL_STATE/depot.git
CADDY_ORIG=$INSTALL_STATE/Caddyfile.paquet
ETC=/etc/vaeom
VAEOM_ENV=$ETC/vaeom.env
MAJ_ENV=$ETC/maj.env
CADDY_ENV=$ETC/caddy.env
INSTALL_ENV=$ETC/installation.env
TOKEN_FILE=$ETC/updater-token
DEPLOY_KEY=$ETC/deploy_key
KNOWN_HOSTS=$ETC/github_known_hosts
CERT_DIR=/etc/caddy/certs
CERT_FILES="$CERT_DIR/fullchain.pem $CERT_DIR/key.pem"
APP_URL=http://127.0.0.1:8080
UPDATER_URL=http://127.0.0.1:8081
NODE_MAJOR=26
KEEP_RELEASES=3
SYS_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
RELEASE_RE='^[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{7}$'
# Commande SSH commune (install.sh ET updater) : aucun fichier ~/.ssh, clés d'hôte épinglées, jamais de question.
SSH_BASE="ssh -F /dev/null -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o UserKnownHostsFile=$KNOWN_HOSTS"
SSH_MAJ="$SSH_BASE -i $DEPLOY_KEY"

# Clés d'hôte de GitHub, épinglées pour [ssh.github.com]:443 (pas de confiance au premier contact).
# Source : documentation GitHub « GitHub's SSH key fingerprints »
#   https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
# (identiques à https://api.github.com/meta, champ ssh_keys ; relevées le 2026-11-24). Empreintes publiées :
#   SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU (Ed25519)
#   SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM (ECDSA)
#   SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s (RSA)
# Si GitHub change ses clés : mettre à jour ces lignes ET les empreintes ci-dessous, depuis la documentation.
GITHUB_HOSTKEYS=(
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl"
  "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg="
  "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk="
)
GITHUB_FINGERPRINTS=(
  "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"
  "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM"
  "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s"
)

YES=0
ASK=1
STEP="démarrage"
STEP_NO=0
NSTEPS=11
POLICY_RC_CREATED=0
MAJ_STOPPED=0
CHILD=""
DEPLOY_SRC=""
ROOT_KEY_DIR=""
ROOT_KEY=""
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
  if [[ -n "$ROOT_KEY_DIR" && -d "$ROOT_KEY_DIR" ]]; then rm -rf "$ROOT_KEY_DIR"; fi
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
    *) die "compte inattendu : $user" ;;
  esac
  # shellcheck disable=SC2016 # $1 et $@ sont développés par /bin/sh, pas ici.
  setsid -w runuser -u "$user" -- env -i HOME="$home" USER="$user" LOGNAME="$user" PATH="$SYS_PATH" LANG=C.UTF-8 TZ=UTC \
    npm_config_cache="$MAJ_HOME/npm-cache" npm_config_update_notifier=false GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="$SSH_MAJ" \
    /bin/sh -c 'umask 0027 && cd "$1" && shift && exec "$@"' "$user" "$dir" "$@"
}
# Entrée standard fermée ; lancé en arrière-plan puis attendu, pour que Ctrl+C reste possible (wait est interruptible).
run_bg() {
  local rc=0
  run_as "$@" </dev/null > >(cat) 2>&1 &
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
  run_as vaeom-maj / "$@" > >(cat) 2>&1
}
# Suppression par vaeom-maj lui-même (versions en lecture seule : droits d'écriture rendus avant).
maj_remove() {
  # shellcheck disable=SC2016
  as_maj /bin/sh -c 'if [ -L "$1" ]; then rm -f "$1"; elif [ -e "$1" ]; then chmod -R u+w "$1" 2>/dev/null; rm -rf "$1"; fi' sh "$1"
}
# git de root, uniquement sur SON miroir (/var/lib/vaeom-install/depot.git) ou pour un test d'accès.
root_git() { GIT_SSH_COMMAND="$SSH_BASE -i $ROOT_KEY" GIT_TERMINAL_PROMPT=0 git "$@"; }
mirror_git() { root_git -C "$MIRROR" "$@"; }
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
    ssh.github.com (443/tcp, SSH) : sources et mises à jour (clé de déploiement en lecture seule)
    github.com, raw.githubusercontent.com : téléchargement de ce script, ajout de la clé de déploiement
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
  if [[ "$id" != ubuntu ]]; then
    warn "prévu pour Ubuntu Server ; autre système détecté ($id)."
  elif ver_lt "$ver.0" "24.04.0"; then
    die "Ubuntu $ver trop ancienne : 24.04 au minimum (règles polkit JavaScript, systemd récent) ; 26.04 conseillée"
  fi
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
  local saved_tls saved_repo
  if [[ -f "$CADDY_ENV" ]]; then
    ASK=0
    echo "Installation existante détectée : configuration, jeton, clé et données conservés."
    [[ -n "${VAEOM_DOMAIN+x}" ]] || VAEOM_DOMAIN=$(env_get "$CADDY_ENV" VAEOM_DOMAIN)
    [[ -n "${VAEOM_ALIASES+x}" ]] || VAEOM_ALIASES=$(env_get "$CADDY_ENV" VAEOM_ALIASES)
    if [[ -z "${VAEOM_TLS+x}" ]]; then
      saved_tls=$(env_get "$CADDY_ENV" VAEOM_TLS)
      if [[ "$saved_tls" == "$CERT_FILES" ]]; then VAEOM_TLS=fichiers; else VAEOM_TLS=$saved_tls; fi
    fi
    [[ -n "${AUTO_UPDATE+x}" ]] || AUTO_UPDATE=$(env_get "$MAJ_ENV" AUTO_UPDATE)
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
  REMOTE="ssh://git@ssh.github.com:443/${REPO}.git"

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
      local _ phase
      for _ in $(seq 1 300); do
        phase=$(printf 'Authorization: Bearer %s
' "$(<"$TOKEN_FILE")"           | curl -fsS --max-time 3 -H @- "$UPDATER_URL/status" 2>/dev/null | grep -o '"phase":"[a-z_]*"' | cut -d'"' -f4 || true)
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
    install ca-certificates curl gnupg git openssh-client openssl ufw polkitd tar util-linux >/dev/null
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
fetch_key() {
  local url=$1 dest=$2 tmp
  tmp=$(mktemp -d)
  curl -fsSL --proto '=https' --tlsv1.2 "$url" -o "$tmp/key"
  gpg --batch --yes --dearmor -o "$tmp/key.gpg" "$tmp/key"
  install -m 0644 -o root -g root "$tmp/key.gpg" "$dest"
  rm -rf "$tmp"
}
setup_packages() {
  local arch; arch=$(dpkg --print-architecture)
  install -d -m 0755 /etc/apt/keyrings
  # NodeSource (méthode « nodistro » de nodesource/distributions, scripts/deb/setup_26.x) ; clé dans /etc/apt/keyrings.
  fetch_key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key /etc/apt/keyrings/nodesource.gpg
  rm -f /etc/apt/sources.list.d/nodesource.list
  put_file root root 0644 /etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_${NODE_MAJOR}.x
Suites: nodistro
Components: main
Architectures: ${arch}
Signed-By: /etc/apt/keyrings/nodesource.gpg
EOF
  # Le paquet nodejs vient de NodeSource, même si Ubuntu en propose un autre.
  put_file root root 0644 /etc/apt/preferences.d/nodejs <<'EOF'
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600
EOF
  # Caddy : dépôt officiel (caddyserver.com/docs/install, Cloudsmith caddy/stable).
  fetch_key https://dl.cloudsmith.io/public/caddy/stable/gpg.key /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
  rm -f /etc/apt/sources.list.d/caddy-stable.list
  put_file root root 0644 /etc/apt/sources.list.d/caddy-stable.sources <<'EOF'
Types: deb
URIs: https://dl.cloudsmith.io/public/caddy/stable/deb/debian
Suites: any-version
Components: main
Signed-By: /etc/apt/keyrings/caddy-stable-archive-keyring.gpg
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
  fi
  [[ -x /usr/bin/node ]] || die "Node.js absent après installation (/usr/bin/node)"
  local major; major=$(/usr/bin/node -p 'process.versions.node.split(".")[0]')
  (( major >= NODE_MAJOR )) || die "Node.js $major installé, $NODE_MAJOR requis (vérifier /etc/apt/preferences.d et apt policy nodejs)"
  getent group caddy >/dev/null || die "groupe caddy absent : paquet caddy mal installé"
  echo "$(/usr/bin/node --version | sed 's/^v/Node.js /'), npm $(/usr/bin/npm --version), $(caddy version | awk '{print "Caddy " $1}')"
}

# --- 5. Comptes système et dossiers ---------------------------------------------------------------------------------
# Arborescence (relance et migration depuis la première arborescence native comprises) :
#   /opt/vaeom root:root 0755 ; current -> releases/courante (lien de root, posé une fois)
#   /opt/vaeom/releases vaeom-maj:vaeom 2750 (versions, lien « courante », demande restauration.json)
#   /opt/vaeom/repo vaeom-maj 0700 (dépôt de l'updater) ; /var/lib/vaeom-install root 0700 (miroir de ce script)
#   /var/lib/vaeom vaeom:vaeom 0750, backups/ 0700 ; /var/lib/vaeom-maj vaeom-maj 0700
ensure_users() {
  getent group vaeom >/dev/null || groupadd --system vaeom
  id -u vaeom >/dev/null 2>&1 || useradd --system --gid vaeom --home-dir "$DATA_DIR" --no-create-home \
    --shell /usr/sbin/nologin --comment "Vaeom Task Manager" vaeom
  getent group vaeom-maj >/dev/null || groupadd --system vaeom-maj
  id -u vaeom-maj >/dev/null 2>&1 || useradd --system --gid vaeom-maj --home-dir "$MAJ_HOME" --no-create-home \
    --shell /usr/sbin/nologin --comment "Vaeom Task Manager, mises a jour" vaeom-maj
  # Ancienne arborescence : vaeom-maj était membre du groupe vaeom (restauration de la base) ; plus maintenant.
  if id -nG vaeom-maj | tr ' ' '\n' | grep -qx vaeom; then
    gpasswd -d vaeom-maj vaeom >/dev/null
    echo "vaeom-maj retiré du groupe vaeom (la base est désormais restaurée par l'application elle-même)."
  fi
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
  as_maj mkdir -p "$BUILD_DIR" "$MAJ_HOME/npm-cache"
  ensure_dir "$DATA_DIR" vaeom vaeom 0750
  # Contenu de /var/lib/vaeom : par vaeom lui-même (anciens dossiers en 2770 ramenés à 0700, sans setgid).
  # shellcheck disable=SC2016
  as_vaeom /bin/sh -c 'mkdir -p backups && chmod 0700 backups && chmod g-s backups'
  ensure_current_link
  echo "Comptes vaeom (application) et vaeom-maj (mises à jour) et dossiers prêts."
}
# /opt/vaeom/current : lien de root vers releases/courante, jamais modifié ensuite (la bascule se fait sur « courante »).
# Ancienne arborescence : current -> releases/<version>, lien de vaeom-maj ; converti sans interrompre l'application.
ensure_current_link() {
  local old name
  find "$OPT" -mindepth 1 -maxdepth 1 -type l -name 'current.tmp-*' -delete
  if [[ -L "$CURRENT_LINK" ]]; then
    old=$(readlink "$CURRENT_LINK")
    if [[ "$old" == releases/courante && "$(stat -c %u "$CURRENT_LINK")" == 0 ]]; then return 0; fi
    name=${old##*/}
    if [[ "$name" =~ $RELEASE_RE ]] && ! as_maj test -L "$COURANTE"; then
      as_maj ln -s "$name" "$COURANTE"
      echo "Ancienne arborescence convertie : releases/courante -> $name."
    fi
  elif [[ -e "$CURRENT_LINK" ]]; then
    die "$CURRENT_LINK existe et n'est pas un lien symbolique : à examiner"
  fi
  rm -f "$OPT/.current.tmp"
  ln -s releases/courante "$OPT/.current.tmp"
  mv -T "$OPT/.current.tmp" "$CURRENT_LINK"
}

# --- 6. Accès au dépôt : clé de déploiement ed25519 (root), clés d'hôte de GitHub épinglées -----------------------------
setup_key() {
  local tmpd pub fp k
  root_path "$DEPLOY_KEY"; root_path "$DEPLOY_KEY.pub"; root_path "$KNOWN_HOSTS"
  # ssh refuse une clé de root lisible par un groupe : root utilise une copie privée (0600), effacée en fin de script.
  ROOT_KEY_DIR=$(mktemp -d "$INSTALL_STATE/cle.XXXXXX")
  if [[ ! -s "$DEPLOY_KEY" ]]; then
    tmpd=$ROOT_KEY_DIR
    # Ancienne arborescence : clé dans ~vaeom-maj/.ssh, lue par vaeom-maj lui-même (root ne suit aucun de ses chemins),
    # puis contrôlée ici : clé ed25519 valide, sans phrase de passe. Sinon, nouvelle clé.
    if as_maj test -f "$MAJ_HOME/.ssh/id_ed25519" \
      && as_maj head -c 4096 "$MAJ_HOME/.ssh/id_ed25519" >"$tmpd/k" 2>/dev/null \
      && pub=$(ssh-keygen -y -P "" -f "$tmpd/k" 2>/dev/null) && [[ "$pub" == "ssh-ed25519 "* ]]; then
      echo "Clé de déploiement existante reprise (déjà enregistrée dans GitHub)."
    else
      rm -f "$tmpd/k"
      ssh-keygen -q -t ed25519 -N "" -C "vaeom-maj@$(hostname -s)" -f "$tmpd/k" </dev/null
      echo "Nouvelle clé de déploiement créée."
    fi
    install -o root -g vaeom-maj -m 0640 "$tmpd/k" "$DEPLOY_KEY"
    rm -f "$tmpd/k" "$tmpd/k.pub"
  fi
  chown root:vaeom-maj "$DEPLOY_KEY"; chmod 0640 "$DEPLOY_KEY"
  ROOT_KEY="$ROOT_KEY_DIR/cle"
  install -o root -g root -m 0600 "$DEPLOY_KEY" "$ROOT_KEY"
  pub=$(ssh-keygen -y -P "" -f "$ROOT_KEY" 2>/dev/null) || die "clé de déploiement illisible : $DEPLOY_KEY"
  [[ "$pub" == "ssh-ed25519 "* ]] || die "clé de déploiement inattendue (ed25519 attendue) : $DEPLOY_KEY"
  printf '%s vaeom-maj@%s\n' "$(printf '%s' "$pub" | awk '{print $1, $2}')" "$(hostname -s)" | put_file root root 0644 "$DEPLOY_KEY.pub"
  # Ancienne arborescence : plus aucune clé ni configuration SSH chez vaeom-maj (supprimées par lui-même).
  maj_remove "$MAJ_HOME/.ssh"
  for k in "${GITHUB_HOSTKEYS[@]}"; do echo "[ssh.github.com]:443 $k"; done | put_file root root 0644 "$KNOWN_HOSTS"
  # Contrôle des clés écrites contre les empreintes publiées par GitHub.
  for fp in "${GITHUB_FINGERPRINTS[@]}"; do
    ssh-keygen -l -f "$KNOWN_HOSTS" | grep -qF " $fp " || die "clé d'hôte GitHub altérée dans ce script (empreinte $fp absente)"
  done
  local out
  while :; do
    if out=$(timeout 60 env GIT_SSH_COMMAND="$SSH_BASE -i $ROOT_KEY" GIT_TERMINAL_PROMPT=0 git ls-remote --exit-code "$REMOTE" HEAD 2>&1); then
      echo "Accès au dépôt ${REPO} : OK (ssh.github.com:443, clé de déploiement)."
      return 0
    fi
    # Problème réseau (pare-feu, inspection TLS, DNS) : inutile de redemander la clé
    if printf '%s' "$out" | grep -Eqi 'kex_exchange_identification|connection (reset|refused|timed out|closed)|could not resolve|network is unreachable|no route to host'; then
      cat <<EOF

ssh.github.com:443 est injoignable depuis ce serveur (la clé de déploiement n'est pas en cause) :
  $(printf '%s' "$out" | grep -Ei 'kex_exchange_identification|connection|resolve|unreachable|route' | head -n 2 | tr '\n' ' ' | tr -cd '[:print:]')
Cause habituelle : pare-feu d'entreprise qui inspecte le 443 (inspection TLS, contrôle applicatif) et coupe SSH.
Faire autoriser : ce serveur -> ssh.github.com, 443/tcp, SANS inspection TLS ni contrôle applicatif (ou application SSH permise).
Test : sudo ssh -F /dev/null -i $DEPLOY_KEY -o UserKnownHostsFile=$KNOWN_HOSTS -p 443 git@ssh.github.com
EOF
      die "accès réseau à ssh.github.com:443 impossible : relancer la même commande une fois le pare-feu corrigé"
    fi
    cat <<EOF

Le serveur n'a pas encore accès au dépôt ${REPO}.
Ajoutez cette clé publique dans GitHub : dépôt ${REPO} > Settings > Deploy keys > Add deploy key
  Titre : vaeom-$(hostname -s)
  Clé   : $(cat "$DEPLOY_KEY.pub")
  NE PAS cocher « Allow write access » (lecture seule).
Réponse de GitHub : $(printf '%s' "$out" | tail -n 2 | tr '\n' ' ')
EOF
    interactive || die "clé de déploiement à ajouter dans GitHub (ci-dessus), puis relancer la même commande"
    read -r -p "Appuyez sur Entrée une fois la clé ajoutée (Ctrl+C pour abandonner)… " _ </dev/tty
  done
}

# --- 7. Sources -----------------------------------------------------------------------------------------------------
# Miroir NU de root : seule source de vérité de ce script (choix de la version, fichiers deploy/, archive à compiler).
# Le dépôt de l'updater (/opt/vaeom/repo, à vaeom-maj) n'est jamais lu par root.
tag_moved_help() {
  cat >&2 <<EOF
Un tag déjà récupéré a été DÉPLACÉ dans GitHub (même nom, autre commit). Un tag publié ne doit jamais l'être :
publier plutôt une nouvelle version. Si c'est voulu et vérifié, supprimer le tag local puis relancer :
  sudo git -C ${MIRROR} tag -d <tag>
  sudo -u vaeom-maj git -C ${REPO_DIR} tag -d <tag>
EOF
}
sync_mirror() {
  root_path "$MIRROR"
  if [[ ! -f "$MIRROR/HEAD" ]]; then
    rm -rf "$MIRROR"
    git init -q --bare "$MIRROR"
  fi
  mirror_git config remote.origin.url "$REMOTE"
  mirror_git config --unset-all remote.origin.fetch || true
  # Branches forcées (une branche de test peut être réécrite) ; tags JAMAIS forcés (un tag déplacé arrête tout).
  mirror_git config --add remote.origin.fetch '+refs/heads/*:refs/heads/*'
  mirror_git config --add remote.origin.fetch 'refs/tags/*:refs/tags/*'
  mirror_git config transfer.fsckObjects true
  local out
  if ! out=$(timeout 600 env GIT_SSH_COMMAND="$SSH_BASE -i $ROOT_KEY" GIT_TERMINAL_PROMPT=0 git -C "$MIRROR" fetch --quiet --prune --no-tags origin 2>&1); then
    printf '%s\n' "$out" | tail -n 5 >&2
    if [[ "$out" == *"would clobber existing tag"* || "$out" == *"rejected"* ]]; then tag_moved_help; fi
    die "récupération des sources impossible (dépôt ${REPO})"
  fi
}
resolve_target() {
  local ref want="" tag
  if [[ -z "$VAEOM_REF" ]]; then
    tag=$(mirror_git tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
    [[ -n "$tag" ]] || die "aucune version publiée (tag vX.Y.Z) dans ${REPO} ; pour un test : VAEOM_REF=<branche>"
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
  mirror_git cat-file -e "${SHA}:deploy/systemd/vaeom.service" 2>/dev/null \
    || die "la version choisie (${ref#refs/*/}) est antérieure à l'installation sans Docker (0.15.0) ; pour un test : VAEOM_REF=developpement"
  VERSION=$(mirror_git show "${SHA}:package.json" | /usr/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s).version??"")))')
  [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "version « $VERSION » (package.json) refusée : X.Y.Z attendu, sans suffixe"
  [[ -z "$want" || "$VERSION" == "$want" ]] || die "le tag v$want contient la version $VERSION (package.json) : tag incohérent"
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
}
# Dépôt de l'updater : créé et mis à jour par vaeom-maj lui-même (même commande SSH que l'updater).
sync_updater_repo() {
  local out
  if ! as_maj test -d "$REPO_DIR/.git"; then
    # shellcheck disable=SC2016
    as_maj /bin/sh -c 'find "$1" -mindepth 1 -maxdepth 1 -exec rm -rf {} +' sh "$REPO_DIR"
    as_maj timeout 600 git clone --quiet --no-checkout "$REMOTE" "$REPO_DIR"
  else
    as_maj git -C "$REPO_DIR" remote set-url origin "$REMOTE"
    if ! out=$(as_maj timeout 600 git -C "$REPO_DIR" fetch --quiet --prune --prune-tags --tags origin 2>&1); then
      printf '%s\n' "$out" | tail -n 5 >&2
      if [[ "$out" == *"would clobber existing tag"* || "$out" == *"rejected"* ]]; then tag_moved_help; fi
      die "mise à jour du dépôt de l'updater impossible ($REPO_DIR)"
    fi
  fi
  as_maj chmod 0700 "$REPO_DIR"
}

# --- 8. Compilation : mêmes commandes que l'updater, sous le compte vaeom-maj ---------------------------------------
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
build_release() {
  local rel="$RELEASES_DIR/$RELEASE_NAME" b="$BUILD_DIR/$RELEASE_NAME" tmp="$RELEASES_DIR/.$RELEASE_NAME.tmp" f
  if release_complete "$rel"; then echo "Version ${RELEASE_NAME} déjà compilée : réutilisée."; return 0; fi
  [[ "$(current_name)" != "$RELEASE_NAME" ]] \
    || die "la version en service ($rel) est incomplète : à examiner (vaeom statut)"
  ensure_memory
  echo "Compilation de ${RELEASE_NAME} : 3 à 10 minutes…"
  as_maj mkdir -p "$BUILD_DIR" "$MAJ_HOME/npm-cache"
  maj_remove "$b"; maj_remove "$tmp"; maj_remove "$rel"
  as_maj mkdir "$b"
  # Archive du commit choisi, fournie par le miroir de root à travers un tube : root n'écrit rien chez vaeom-maj.
  mirror_git archive --format=tar "$SHA" | as_maj_pipe tar -x --no-same-owner -f - -C "$b"
  [[ "$(as_maj_in "$b" /usr/bin/node -p 'require("./package.json").version')" == "$VERSION" ]] || die "package.json incohérent dans l'archive"
  echo "Dépendances (npm ci)…"
  as_maj_in "$b" npm ci --ignore-scripts --no-audit --no-fund --include=dev --loglevel=error
  echo "Compilation (npm run build : web, serveur, updater)…"
  as_maj_in "$b" npm run build --silent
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
  # Lecture seule pour tous (dossiers 0555, fichiers 0444), comme l'updater ; /opt/vaeom/releases reste en 2750.
  as_maj chmod -R a=rX "$tmp"
  as_maj mv -T "$tmp" "$rel"
  maj_remove "$b"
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
  local tls_value=$VAEOM_TLS
  [[ "$VAEOM_TLS" != fichiers ]] || tls_value=$CERT_FILES
  put_file root vaeom 0640 "$VAEOM_ENV" <<EOF
# Vaeom : application (vaeom.service). Jeton : LoadCredential (unité), jamais ici.
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
DATA_DIR=${DATA_DIR}
PUBLIC_ORIGIN=https://${VAEOM_DOMAIN}
UPDATER_URL=${UPDATER_URL}
TRUST_PROXY=loopback
LOG_LEVEL=info
# Retour arrière : demande de restauration de la base écrite par l'updater, traitée par l'application au démarrage.
RESTORE_REQUEST_FILE=${REQ_FILE}
EOF
  put_file root vaeom-maj 0640 "$MAJ_ENV" <<EOF
# Vaeom : service de mise à jour (vaeom-maj.service). Jeton : LoadCredential (unité), jamais ici.
# L'updater ne touche jamais aux données (/var/lib/vaeom) : la base est restaurée par l'application.
UPDATER_HOST=127.0.0.1
UPDATER_PORT=8081
REPO_DIR=${REPO_DIR}
RELEASES_DIR=${RELEASES_DIR}
CURRENT_LINK=${COURANTE}
BUILD_DIR=${BUILD_DIR}
STATE_FILE=${MAJ_HOME}/etat.json
DEPLOY_KEY=${DEPLOY_KEY}
KNOWN_HOSTS=${KNOWN_HOSTS}
APP_UNIT=vaeom.service
SELF_UNIT=vaeom-maj.service
HEALTH_URL=${APP_URL}
HEALTH_TIMEOUT_SEC=120
KEEP_RELEASES=${KEEP_RELEASES}
AUTO_UPDATE=${AUTO_UPDATE}
CHECK_INTERVAL_HOURS=6
HOME=${MAJ_HOME}
npm_config_cache=${MAJ_HOME}/npm-cache
EOF
  put_file root caddy 0640 "$CADDY_ENV" <<EOF
# Vaeom : variables du Caddyfile (/etc/caddy/Caddyfile), lues par caddy.service (drop-in vaeom.conf).
VAEOM_DOMAIN=${VAEOM_DOMAIN}
VAEOM_ALIASES="${VAEOM_ALIASES}"
VAEOM_TLS="${tls_value}"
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
  # Caddyfile d'exemple du paquet mis de côté une fois (remis en place à la désinstallation).
  root_path /etc/caddy/Caddyfile
  if [[ -f /etc/caddy/Caddyfile && ! -e "$CADDY_ORIG" ]] && ! grep -q 'Vaeom Task Manager' /etc/caddy/Caddyfile; then
    install -m 0600 -o root -g root /etc/caddy/Caddyfile "$CADDY_ORIG"
  fi
  deploy_file Caddyfile /etc/caddy/Caddyfile 0644
  systemctl daemon-reload
  echo "Fichiers : $ETC (vaeom.env, maj.env, caddy.env, updater-token, deploy_key), unités systemd, règle polkit, /usr/local/bin/vaeom."
}

# --- 10. Démarrage, contrôle de santé, retour arrière ---------------------------------------------------------------
# Santé : /healthz avec le jeton (en-tête lu par curl sur son entrée, invisible dans « ps ») répond 200
# et annonce la version attendue ("version":"X.Y.Z"), comme le contrôle de l'updater.
health_body() {
  printf 'Authorization: Bearer %s\n' "$(<"$TOKEN_FILE")" | curl -fsS --max-time 3 -H @- "$APP_URL/healthz" 2>/dev/null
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
  local tls_value=$VAEOM_TLS
  [[ "$VAEOM_TLS" != fichiers ]] || tls_value=$CERT_FILES
  # Validation sous le compte caddy (même stockage que le service), avant toute bascule.
  runuser -u caddy -- env -i HOME=/var/lib/caddy PATH="$SYS_PATH" \
    VAEOM_DOMAIN="$VAEOM_DOMAIN" VAEOM_ALIASES="$VAEOM_ALIASES" VAEOM_TLS="$tls_value" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null >/dev/null 2>&1 \
    || { runuser -u caddy -- env -i HOME=/var/lib/caddy PATH="$SYS_PATH" VAEOM_DOMAIN="$VAEOM_DOMAIN" \
           VAEOM_ALIASES="$VAEOM_ALIASES" VAEOM_TLS="$tls_value" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null 2>&1 | tail -n 5 >&2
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
  echo "Supprimés : services vaeom et vaeom-maj, $OPT (versions, dépôt), $ETC (configuration, jeton, clé de déploiement),"
  echo "  $INSTALL_STATE, règle polkit, /usr/local/bin/vaeom, configuration Caddy de Vaeom (Caddyfile d'origine remis)."
  echo "  Caddy est arrêté ; les paquets nodejs et caddy restent."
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
  systemctl disable --now vaeom-maj.service vaeom.service 2>/dev/null || true
  systemctl disable --now caddy.service 2>/dev/null || true
  # Plus aucun processus de ces comptes pendant les suppressions.
  pkill -KILL -u vaeom-maj 2>/dev/null || true
  pkill -KILL -u vaeom 2>/dev/null || true
  rm -f /etc/systemd/system/vaeom.service /etc/systemd/system/vaeom-maj.service \
    /etc/systemd/system/caddy.service.d/vaeom.conf /etc/polkit-1/rules.d/50-vaeom-maj.rules /usr/local/bin/vaeom
  rmdir /etc/systemd/system/caddy.service.d 2>/dev/null || true
  systemctl daemon-reload
  if [[ -d "$OPT" && ! -L "$OPT" ]]; then
    # Première arborescence native : /opt/vaeom appartenait à vaeom-maj ; repris par root avant d'y supprimer quoi que ce soit.
    chown root:root "$OPT"; chmod 0755 "$OPT"
    empty_as vaeom-maj "$RELEASES_DIR"
    empty_as vaeom-maj "$REPO_DIR"
    rm -rf "$OPT"
  fi
  # Caddyfile : celui du paquet s'il a été mis de côté, sinon le nôtre est simplement retiré.
  if [[ -f "$CADDY_ORIG" ]]; then
    install -m 0644 -o root -g root "$CADDY_ORIG" /etc/caddy/Caddyfile
  elif [[ -f /etc/caddy/Caddyfile ]] && grep -q 'Vaeom Task Manager' /etc/caddy/Caddyfile; then
    rm -f /etc/caddy/Caddyfile
  fi
  rm -rf "$ETC" "$CERT_DIR" "$INSTALL_STATE"
  if command -v ufw >/dev/null; then ufw delete allow 443/tcp >/dev/null 2>&1 || true; fi
  if [[ "${VAEOM_PURGE:-}" == oui ]]; then
    empty_as vaeom "$DATA_DIR"
    empty_as vaeom-maj "$MAJ_HOME"
    userdel vaeom-maj 2>/dev/null || true; userdel vaeom 2>/dev/null || true
    groupdel vaeom-maj 2>/dev/null || true; groupdel vaeom 2>/dev/null || true
  fi
  echo "Terminé. Pensez à supprimer la clé de déploiement « vaeom-$(hostname -s) » dans GitHub (Settings > Deploy keys)."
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

  step "Accès au dépôt GitHub (clé de déploiement)"
  setup_key

  step "Sources"
  sync_mirror
  resolve_target
  sync_updater_repo

  step "Compilation"
  build_release
  # Aucun processus laissé par la compilation (dépendance npm piégée) : l'updater est arrêté, vaeom-maj n'a rien d'autre à faire tourner.
  pkill -KILL -u vaeom-maj 2>/dev/null || true

  step "Configuration"
  write_config

  step "Démarrage et contrôle de santé"
  start_app

  step "HTTPS (Caddy, 443/TCP)"
  start_caddy

  local first
  first=$(/usr/local/bin/vaeom premier-acces 2>&1 </dev/null | tr -cd '[:print:]
' || true)
  cat <<EOF

Vaeom Task Manager ${VERSION} est en service : https://${VAEOM_DOMAIN}
$([[ "$VAEOM_TLS" == fichiers ]] && echo "Certificat fourni : valable jusqu'au $(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -enddate | cut -d= -f2) ; le renouveler avant (relancer avec VAEOM_CERT, VAEOM_KEY, VAEOM_CA).")
$([[ "$VAEOM_TLS" == internal ]] && echo "(certificat interne : le navigateur avertira tant que l'autorité Caddy n'est pas installée sur les postes, voir le guide)")
$([[ -n "$VAEOM_REF" ]] && echo "Version de test (${VAEOM_REF}) : pas de mise à jour automatique ; relancer cette commande pour la mettre à jour.")

${first}

Administration : vaeom statut | vaeom journaux [app|maj|caddy] [-f] [-n N] [--since X] | vaeom version | vaeom reset-admin | vaeom reset-mdp <identifiant>
Configuration : ${ETC} ; données : ${DATA_DIR} (à sauvegarder) ; versions : ${RELEASES_DIR}
Le jeton GitHub de téléchargement n'est plus utile : il peut être révoqué.
Guide : docs/INSTALLATION.md et docs/tutoriels/administration-systeme.md dans le dépôt.
$([[ -f /var/run/reboot-required ]] && echo "
Redémarrage conseillé (nouveau noyau) : sudo reboot. L'application redémarre toute seule.")
EOF
}

main "$@"
