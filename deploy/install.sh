#!/usr/bin/env bash
# Installation de Vaeom Task Manager sur une Ubuntu Server vierge (22.04, 24.04, 26.04) : un seul script fait tout.
#   1. système à jour (apt full-upgrade), outils de base, heure synchronisée (NTP)
#   2. pare-feu ufw : port SSH détecté (jamais coupé), 80/tcp, 443/tcp, 443/udp
#   3. Docker Engine + compose depuis le dépôt officiel Docker
#   4. application : secrets, compilation ou téléchargement, HTTPS, identifiants administrateur
#
# Version de test, depuis une branche (dépôt privé) : voir docs/INSTALLATION.md, en résumé
#   read -rsp "Jeton GitHub : " GH_TOKEN; echo        (seule, puis coller le jeton)
#   export GH_TOKEN; URL=https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh
#   printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$URL" -o install.sh
#   sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement bash install.sh; unset GH_TOKEN; rm -f install.sh
#   (le jeton passe par l'environnement, jamais sur une ligne de commande visible dans « ps » ;
#    sans GH_TOKEN, le script le demande lui-même, sans l'afficher)
# Version publiée (images signées sur ghcr.io) : même chose depuis la branche production, sans VAEOM_REF.
# Sans questions : VAEOM_DOMAIN=… VAEOM_TLS=… devant bash et « --yes » après.
# Certificat fourni (ex. wildcard d'entreprise) : VAEOM_TLS=fichiers VAEOM_CERT=… VAEOM_KEY=… [VAEOM_CA=…]
#   (certificat, clé privée non chiffrée, chaîne intermédiaire ; PEM) : vérifiés puis copiés dans /opt/vaeom/certs (600).
# Étapes facultatives : VAEOM_UPGRADE=false (pas d'apt full-upgrade), VAEOM_FIREWALL=false (ufw non touché).
#
# Relancer la même commande met à jour (secrets et données conservés).
#
# Tout est dans main(), appelée à la dernière ligne : un téléchargement interrompu n'exécute rien.
set -euo pipefail
umask 077

DIR=/opt/vaeom
REPO="${VAEOM_REPO:-DRACORIX/task_manager}"
REPO_RAW="${VAEOM_REPO_RAW:-https://raw.githubusercontent.com/${REPO}/production/deploy}"
YES=0
CLI_REF="${VAEOM_REF:-}"
GH_TOKEN="${GH_TOKEN:-${REGISTRY_TOKEN:-}}"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { echo "ERREUR : $*" >&2; exit 1; }
# Questions lues sur le terminal : fonctionne aussi quand le script arrive par « curl … | bash ».
TTY=0; { : </dev/tty; } 2>/dev/null && TTY=1
ask() {
  local v="${!1:-}"
  if [[ -z "$v" && $YES -eq 0 && $TTY -eq 1 ]]; then read -r -p "$2 " v </dev/tty; fi
  printf -v "$1" '%s' "${v:-$3}"
}
# Liste blanche : les valeurs finissent dans .env (relu par bash et compose) et dans le Caddyfile.
check() { [[ "${!1}" =~ $2 ]] || die "$1 invalide : $3"; }
secret() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48; }
# En-tête d'authentification lu par curl sur son entrée (printf est interne au shell) : invisible dans « ps ».
gh() {
  if [[ -n "$GH_TOKEN" ]]; then printf 'Authorization: Bearer %s\n' "$GH_TOKEN" | curl -fsSL -H @- "$@"; else curl -fsSL "$@"; fi
}

flows() {
  cat <<'EOF'
Flux réseau
  ENTRANTS (postes des utilisateurs -> ce serveur)
    443/tcp   HTTPS : l'application
    80/tcp    HTTP : redirection vers HTTPS, et validation Let's Encrypt si certificat public
    443/udp   HTTP/3 (facultatif, plus rapide)
    22/tcp    SSH : administration (restreindre aux postes d'admin)
  SORTANTS (ce serveur -> Internet), 443/tcp sauf mention
    DNS 53/udp+tcp ; heure exacte (indispensable aux certificats) : NTP 123/udp,
      + NTS 4460/tcp vers *.ntp.ubuntu.com (Ubuntu 25.10 et suivantes), ou un serveur NTP interne
    80+443/tcp : *.archive.ubuntu.com, security.ubuntu.com (ports.ubuntu.com sur ARM)
    download.docker.com : installation de Docker
    registry-1.docker.io, auth.docker.io, production.cloudflare.docker.com,
      *.r2.cloudflarestorage.com : images Docker Hub (Caddy, images de base)
    ghcr.io, pkg-containers.githubusercontent.com : images Vaeom et mises à jour
    github.com, api.github.com, codeload.github.com, raw.githubusercontent.com : script et sources
    tuf-repo-cdn.sigstore.dev, rekor.sigstore.dev : vérification des signatures des mises à jour
    acme-v02.api.letsencrypt.org : certificat public (seulement avec un e-mail Let's Encrypt)
    En mode « sources » en plus : gcr.io, storage.googleapis.com, dl-cdn.alpinelinux.org,
      registry.npmjs.org, proxy.golang.org, sum.golang.org (compilation sur le serveur)
  Aucun port à ouvrir entre conteneurs : ils communiquent sur un réseau Docker interne.
EOF
}

# 1. Système : mises à jour, outils, heure exacte (les certificats en dépendent).
APT=(apt-get -qq -o DPkg::Lock::Timeout=600)
prepare_system() {
  # Non interactif, configurations locales conservées (dpkg et ucf), aucun service redémarré automatiquement.
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l UCF_FORCE_CONFFOLD=1
  say "1/4 Système"
  "${APT[@]}" update
  if [[ "${VAEOM_UPGRADE:-true}" == true ]]; then
    echo "Mise à jour des paquets (apt full-upgrade), le verrou d'apt est attendu jusqu'à 10 min…"
    "${APT[@]}" -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold full-upgrade >/dev/null
  fi
  "${APT[@]}" install -y ca-certificates curl ufw >/dev/null
  if [[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" != yes ]]; then
    timedatectl set-ntp true 2>/dev/null || true
    echo "Attention : horloge pas encore synchronisée. Ubuntu 25.10+ (chrony, NTS) : ouvrir 123/udp et 4460/tcp vers *.ntp.ubuntu.com,"
    echo "  ou utiliser un serveur NTP interne (voir docs/INSTALLATION.md, « Heure »). Vérifier : chronyc sources"
  fi
}

# 2. Pare-feu : le port SSH en service est autorisé AVANT l'activation, pour ne jamais couper la session.
prepare_firewall() {
  [[ "${VAEOM_FIREWALL:-true}" == true ]] || return 0
  say "2/4 Pare-feu (ufw)"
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
  ufw allow 80/tcp comment "Vaeom HTTP" >/dev/null
  ufw allow 443/tcp comment "Vaeom HTTPS" >/dev/null
  ufw allow 443/udp comment "Vaeom HTTP/3" >/dev/null
  if ! ufw status | grep -q "Status: active"; then
    ufw --force enable >/dev/null || { echo "Attention : ufw indisponible ici (conteneur ?), pare-feu non activé."; return 0; }
  fi
  echo "Ouverts : SSH ($(echo $ports | tr '\n' ' ' | sed 's/ $//; s/ /,/g')/tcp), 80/tcp, 443/tcp, 443/udp."
}

install_docker() {
  echo "Installation de Docker Engine (dépôt officiel Docker)…"
  export DEBIAN_FRONTEND=noninteractive
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  local codename code
  codename=$(. /etc/os-release; echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
  # Version d'Ubuntu toute récente pas encore publiée par Docker (404 seulement) : LTS précédente.
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://download.docker.com/linux/ubuntu/dists/${codename}/Release") || true
  [[ "$code" == 404 ]] && codename=noble
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${codename} stable" >/etc/apt/sources.list.d/docker.list
  "${APT[@]}" update
  "${APT[@]}" install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  systemctl enable --now docker >/dev/null
}

# Compilation sur le serveur : 3 Go de mémoire conseillés ; sinon fichier d'échange de 2 Go (permanent).
ensure_memory() {
  local mem swap
  mem=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo); swap=$(awk '/SwapTotal/{print int($2/1024)}' /proc/meminfo)
  if (( mem + swap < 3000 )) && [[ ! -e /swapfile ]]; then
    say "Mémoire ${mem} Mo : ajout d'un fichier d'échange de 2 Go pour la compilation…"
    if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
    else
      rm -f /swapfile; echo "Attention : fichier d'échange impossible, la compilation peut manquer de mémoire."
    fi
  fi
}

CERT_FILES="/certs/fullchain.pem /certs/key.pem"
# Certificat fourni : la clé doit correspondre au certificat, et le nom demandé doit être couvert.
install_certs() {
  local cert="${VAEOM_CERT:-}" key="${VAEOM_KEY:-}" ca="${VAEOM_CA:-}" d="$DIR/certs"
  if [[ -z "$cert" && -s "$d/fullchain.pem" && -s "$d/key.pem" ]]; then cert="$d/fullchain.pem"; key="$d/key.pem"; fi
  ask cert "Fichier du certificat (PEM) :" ""
  ask key "Fichier de la clé privée (PEM, non chiffrée) :" ""
  [[ "$cert" == "$d/fullchain.pem" ]] || ask ca "Fichier de la chaîne intermédiaire (PEM, vide si déjà incluse) :" ""
  [[ -f "$cert" && -f "$key" ]] || die "certificat ou clé introuvable"
  [[ -z "$ca" || -f "$ca" ]] || die "chaîne intermédiaire introuvable : $ca"
  [[ "$(openssl x509 -in "$cert" -noout -pubkey 2>/dev/null)" == "$(openssl pkey -in "$key" -pubout 2>/dev/null)" ]] \
    || die "la clé privée ne correspond pas au certificat (ou clé chiffrée)"
  openssl x509 -in "$cert" -noout -checkhost "$VAEOM_DOMAIN" 2>/dev/null | grep -q "does match" \
    || die "le certificat ne couvre pas $VAEOM_DOMAIN"
  openssl x509 -in "$cert" -noout -checkend 0 >/dev/null || die "certificat expiré"
  install -d -m 700 "$d"
  if [[ "$cert" != "$d/fullchain.pem" ]]; then
    { cat "$cert"; [[ -n "$ca" ]] && { echo; cat "$ca"; }; } | sed '/^$/d' >"$d/fullchain.pem.new"
    install -m 600 "$key" "$d/key.pem.new"
    chmod 600 "$d/fullchain.pem.new"
    mv "$d/fullchain.pem.new" "$d/fullchain.pem"; mv "$d/key.pem.new" "$d/key.pem"
  fi
  echo "Certificat installé : $(openssl x509 -in "$d/fullchain.pem" -noout -subject | sed 's/^subject=//'), valable jusqu'au $(openssl x509 -in "$d/fullchain.pem" -noout -enddate | cut -d= -f2)."
}

write_env() {
  local guess; guess=$(hostname -I 2>/dev/null | awk '{print $1}')
  ask VAEOM_DOMAIN "Nom de domaine ou adresse IP du serveur [${guess}] :" "$guess"
  check VAEOM_DOMAIN '^[A-Za-z0-9.-]+$' "nom de domaine ou adresse IP"
  ask VAEOM_TLS "Certificat : 'internal' (adresse IP ou réseau local), 'fichiers' (certificat fourni, ex. wildcard) ou e-mail Let's Encrypt (domaine public) [internal] :" "internal"
  check VAEOM_TLS '^(internal|fichiers|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})$' "'internal', 'fichiers' ou une adresse e-mail"
  if [[ "$VAEOM_TLS" == fichiers ]]; then
    [[ "$VAEOM_DOMAIN" =~ ^[0-9.]+$ ]] && die "un certificat fourni s'utilise avec un nom (ex. vaeom.entreprise.fr), pas une adresse IP"
    install_certs
    VAEOM_TLS="$CERT_FILES"
  fi
  VAEOM_DOMAIN="${VAEOM_DOMAIN,,}"; VAEOM_DOMAIN="${VAEOM_DOMAIN%.}"
  if [[ "$VAEOM_TLS" != internal && "$VAEOM_TLS" != "$CERT_FILES" ]] && [[ "$VAEOM_DOMAIN" =~ ^[0-9.]+$ || "$VAEOM_DOMAIN" != *.* || "$VAEOM_DOMAIN" =~ \.(local|localdomain|localhost|lan|internal|intra|intranet|corp|home|home\.arpa|test|invalid|example)$ ]]; then
    die "Let's Encrypt exige un nom de domaine public joignable depuis Internet ; pour une adresse IP ou un nom interne, répondre 'internal'"
  fi
  if [[ -z "$VAEOM_REF" ]]; then
    ask REGISTRY_TOKEN "Jeton GitHub read:packages (vide si images publiques) :" "${GH_TOKEN:-}"
    check REGISTRY_TOKEN '^[A-Za-z0-9_]*$' "lettres, chiffres et _ seulement"
    ask REGISTRY_USER "Utilisateur GitHub associé au jeton (vide si public) :" ""
    check REGISTRY_USER '^[A-Za-z0-9-]*$' "nom d'utilisateur GitHub"
    ask AUTO_UPDATE "Mise à jour automatique au démarrage et toutes les 6 h ? [true] :" "true"
    check AUTO_UPDATE '^(true|false)$' "true ou false"
  fi
  # Autres adresses qui redirigent vers l'adresse officielle (IP, nom court) : certificat interne ou fourni seulement.
  if [[ "$VAEOM_TLS" == internal || "$VAEOM_TLS" == "$CERT_FILES" ]]; then
    ask VAEOM_ALIASES "Autres adresses menant à l'application, séparées par des espaces (ex. IP, nom court ; vide = aucune) :" ""
    check VAEOM_ALIASES '^[A-Za-z0-9. -]*$' "noms ou adresses IP séparés par des espaces"
    [[ " $VAEOM_ALIASES " != *" $VAEOM_DOMAIN "* ]] || die "VAEOM_ALIASES ne doit pas contenir l'adresse officielle"
  fi
  {
    echo "VAEOM_DOMAIN=${VAEOM_DOMAIN}"
    echo "VAEOM_ALIASES=\"${VAEOM_ALIASES:-}\""
    echo "VAEOM_TLS=\"${VAEOM_TLS}\""
    echo "UPDATER_TOKEN=$(secret)"
    echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock)"
    if [[ -n "$VAEOM_REF" ]]; then
      # Version de test compilée ici : pas de mise à jour automatique depuis ghcr.io, le jeton n'est pas conservé.
      echo "VAEOM_IMAGE=localhost/task_manager"
      echo "AUTO_UPDATE=false"
    else
      echo "REGISTRY_USER=${REGISTRY_USER}"
      echo "REGISTRY_TOKEN=${REGISTRY_TOKEN}"
      echo "AUTO_UPDATE=${AUTO_UPDATE}"
    fi
  } >.env
  chmod 600 .env
}

build_from_source() {
  check VAEOM_REF '^[A-Za-z0-9._/-]+$' "nom de branche ou de tag"
  say "Sources : ${REPO}@${VAEOM_REF}"
  local sha version f
  if [[ -z "$GH_TOKEN" && $YES -eq 0 && $TTY -eq 1 ]]; then
    read -rsp "Jeton GitHub (lecture du contenu ; vide si dépôt public) : " GH_TOKEN </dev/tty; echo
  fi
  sha=$(gh -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/${REPO}/commits/${VAEOM_REF}") \
    || die "branche introuvable ou dépôt privé sans jeton valide (GH_TOKEN, droit « Contents: read »)"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "réponse inattendue de GitHub"
  rm -rf "$DIR/src.new" && mkdir "$DIR/src.new"
  # Archive figée sur ce commit précis.
  gh "https://api.github.com/repos/${REPO}/tarball/${sha}" | tar xz --no-same-owner --strip-components=1 -C "$DIR/src.new"
  rm -rf "$DIR/src" && mv "$DIR/src.new" "$DIR/src"
  for f in docker-compose.yml Caddyfile; do
    [[ -f "src/deploy/$f" && ! -L "src/deploy/$f" ]] || die "src/deploy/$f absent ou lien symbolique"
    cp "src/deploy/$f" "$f"
  done
  chmod 644 Caddyfile
  version=$(sed -n 's/^  "version": "\([0-9A-Za-z.-]*\)",$/\1/p' src/package.json | head -1)
  ensure_memory
  say "4/4 Compilation de la version ${version} (${sha:0:7}) : 5 à 15 minutes la première fois…"
  docker build -t localhost/task_manager:latest --build-arg VERSION="$version" --build-arg REVISION="$sha" -f src/Dockerfile src
  docker build -t localhost/task_manager-updater:latest --build-arg VERSION="$version" -f src/Dockerfile.updater src
  docker compose pull -q caddy
}

pull_release() {
  local f
  for f in docker-compose.yml Caddyfile; do
    if [[ -n "${REGISTRY_TOKEN:-}" ]]; then
      printf 'Authorization: token %s\n' "$REGISTRY_TOKEN" | curl -fsSL -H @- -H "Accept: application/vnd.github.raw" "${REPO_RAW}/${f}" -o "$f.tmp"
    else
      curl -fsSL "${REPO_RAW}/${f}" -o "$f.tmp"
    fi
    mv "$f.tmp" "$f"
  done
  chmod 644 Caddyfile
  if [[ -n "${REGISTRY_TOKEN:-}" ]]; then
    printf '%s' "$REGISTRY_TOKEN" | docker login ghcr.io -u "${REGISTRY_USER:-token}" --password-stdin >/dev/null
  fi
  docker compose pull -q
}

main() {
  [[ "${1:-}" == "--yes" ]] && YES=1
  [[ $EUID -eq 0 ]] || die "lancer avec sudo"
  [[ "$(. /etc/os-release; echo "$ID")" == ubuntu ]] || echo "Attention : prévu pour Ubuntu Server ; autre système détecté."

  say "Vaeom Task Manager : installation"
  flows

  prepare_system
  prepare_firewall
  say "3/4 Docker"
  command -v docker >/dev/null || install_docker
  docker compose version >/dev/null 2>&1 || die "plugin docker compose absent (paquet docker-compose-plugin)"
  echo "$(docker --version)"

  mkdir -p "$DIR"; chmod 700 "$DIR"; cd "$DIR"

  if [[ -f .env ]]; then
    echo "Installation existante détectée : secrets et données conservés."
    local new_cert="${VAEOM_CERT:-}" new_key="${VAEOM_KEY:-}" new_ca="${VAEOM_CA:-}"
    set -a; . ./.env; set +a
    VAEOM_REF="$CLI_REF"
    # Certificat renouvelé : relancer avec VAEOM_CERT, VAEOM_KEY (et VAEOM_CA).
    if [[ "$VAEOM_TLS" == "$CERT_FILES" && -n "$new_cert" ]]; then VAEOM_CERT="$new_cert" VAEOM_KEY="$new_key" VAEOM_CA="$new_ca" install_certs; fi
    # Le mode (publié ou sources) est fixé à la première installation.
    if [[ "${VAEOM_IMAGE:-}" == localhost/* ]]; then
      [[ -n "$VAEOM_REF" ]] || VAEOM_REF=developpement
    elif [[ -n "$VAEOM_REF" ]]; then
      die "installation en mode publié : le mode sources demande une installation neuve (voir « Désinstaller » dans docs/INSTALLATION.md)"
    fi
  else
    VAEOM_REF="$CLI_REF"
    write_env
    set -a; . ./.env; set +a
  fi

  if [[ -n "$VAEOM_REF" ]]; then build_from_source; else say "4/4 Téléchargement des images"; pull_release; fi

  docker compose up -d

  say "Démarrage…"
  local _
  for _ in $(seq 1 100); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] && break; sleep 3
  done
  [[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] || die "l'application ne démarre pas : cd ${DIR} && docker compose logs app"


  cat <<EOF

Vaeom Task Manager est lancé : https://${VAEOM_DOMAIN}
$([[ "$VAEOM_TLS" == "$CERT_FILES" ]] && echo "Certificat fourni : $(openssl x509 -in "$DIR/certs/fullchain.pem" -noout -enddate | cut -d= -f2) ; le renouveler avant cette date (voir le guide).")
$([[ "$VAEOM_TLS" == internal ]] && echo "(certificat interne : le navigateur avertira tant que l'autorité Caddy n'est pas installée sur les postes, voir le guide)")

$(docker compose exec -T app /nodejs/bin/node /app/server.mjs premier-acces)

Fichiers : ${DIR} (.env en 600, à sauvegarder avec le volume vaeom-data).
Journaux : cd ${DIR} && docker compose logs -f
Guide : docs/INSTALLATION.md et docs/tutoriels/administration-systeme.md dans le dépôt.
$([[ -f /var/run/reboot-required ]] && echo "
Redémarrage conseillé (nouveau noyau) : sudo reboot. L'application redémarre toute seule.")
EOF
}

main "$@"
