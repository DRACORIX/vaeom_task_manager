#!/usr/bin/env bash
# Installation de Vaeom Task Manager sur Ubuntu Server (22.04, 24.04, 26.04), en une commande.
#
# Version publiée (images signées sur ghcr.io) :
#   curl -fsSL https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy/install.sh | sudo bash
# Version de test, compilée sur le serveur depuis une branche (dépôt privé : jeton GitHub, lecture du contenu) :
#   read -rsp "Jeton GitHub : " GH_TOKEN; echo; export GH_TOKEN; printf 'Authorization: token %s\n' "$GH_TOKEN" | curl -fsSL -H @- \
#     https://raw.githubusercontent.com/DRACORIX/task_manager/developpement/deploy/install.sh | sudo --preserve-env=GH_TOKEN VAEOM_REF=developpement bash; unset GH_TOKEN
#   (le jeton passe par l'environnement, jamais sur une ligne de commande visible dans « ps »)
# Sans questions : ajouter VAEOM_DOMAIN=… VAEOM_TLS=… devant bash, et « -s -- --yes » après.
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
ask() {
  local v="${!1:-}"
  if [[ -z "$v" && $YES -eq 0 && -r /dev/tty ]]; then read -r -p "$2 " v </dev/tty; fi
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
    DNS 53/udp+tcp, NTP 123/udp (heure exacte : indispensable aux certificats)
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

install_docker() {
  say "Installation de Docker Engine (dépôt officiel Docker)…"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  local codename code
  codename=$(. /etc/os-release; echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
  # Version d'Ubuntu toute récente pas encore publiée par Docker (404 seulement) : LTS précédente.
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://download.docker.com/linux/ubuntu/dists/${codename}/Release") || true
  [[ "$code" == 404 ]] && codename=noble
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${codename} stable" >/etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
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

write_env() {
  local guess; guess=$(hostname -I 2>/dev/null | awk '{print $1}')
  ask VAEOM_DOMAIN "Nom de domaine ou adresse IP du serveur [${guess}] :" "$guess"
  check VAEOM_DOMAIN '^[A-Za-z0-9.-]+$' "nom de domaine ou adresse IP"
  ask VAEOM_TLS "Certificat : e-mail pour Let's Encrypt (domaine public) ou 'internal' (réseau local) [internal] :" "internal"
  check VAEOM_TLS '^(internal|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})$' "'internal' ou une adresse e-mail"
  if [[ -z "$VAEOM_REF" ]]; then
    ask REGISTRY_TOKEN "Jeton GitHub read:packages (vide si images publiques) :" "${GH_TOKEN:-}"
    check REGISTRY_TOKEN '^[A-Za-z0-9_]*$' "lettres, chiffres et _ seulement"
    ask REGISTRY_USER "Utilisateur GitHub associé au jeton (vide si public) :" ""
    check REGISTRY_USER '^[A-Za-z0-9-]*$' "nom d'utilisateur GitHub"
    ask AUTO_UPDATE "Mise à jour automatique au démarrage et toutes les 6 h ? [true] :" "true"
    check AUTO_UPDATE '^(true|false)$' "true ou false"
  fi
  {
    echo "VAEOM_DOMAIN=${VAEOM_DOMAIN}"
    echo "VAEOM_TLS=${VAEOM_TLS}"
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
  say "Compilation de la version ${version} (${sha:0:7}) : 5 à 15 minutes la première fois…"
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

  command -v docker >/dev/null || install_docker
  docker compose version >/dev/null 2>&1 || die "plugin docker compose absent (paquet docker-compose-plugin)"

  mkdir -p "$DIR"; chmod 700 "$DIR"; cd "$DIR"

  if [[ -f .env ]]; then
    echo "Installation existante détectée : secrets et données conservés."
    set -a; . ./.env; set +a
    VAEOM_REF="$CLI_REF"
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

  if [[ -n "$VAEOM_REF" ]]; then build_from_source; else pull_release; fi

  docker compose up -d

  say "Démarrage…"
  local _
  for _ in $(seq 1 100); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] && break; sleep 3
  done
  [[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] || die "l'application ne démarre pas : cd ${DIR} && docker compose logs app"

  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
    echo "Pare-feu ufw : 80/tcp, 443/tcp et 443/udp ouverts."
  fi

  cat <<EOF

Vaeom Task Manager est lancé : https://${VAEOM_DOMAIN}
$([[ "$VAEOM_TLS" == internal ]] && echo "(certificat interne : le navigateur avertira tant que l'autorité Caddy n'est pas installée sur les postes, voir le guide)")

$(docker compose exec -T app /nodejs/bin/node /app/server.mjs premier-acces)

Fichiers : ${DIR} (.env en 600, à sauvegarder avec le volume vaeom-data).
Journaux : cd ${DIR} && docker compose logs -f
Guide : docs/INSTALLATION.md et docs/tutoriels/administration-systeme.md dans le dépôt.
EOF
}

main "$@"
