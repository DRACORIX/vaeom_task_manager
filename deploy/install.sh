#!/usr/bin/env bash
# Installation de Vaeom Task Manager sur Ubuntu Server (22.04, 24.04, 26.04).
# Usage : sudo bash install.sh            (interactif)
#         sudo VAEOM_DOMAIN=vaeom.exemple.fr VAEOM_TLS=admin@exemple.fr bash install.sh --yes
set -euo pipefail
umask 077

DIR=/opt/vaeom
REPO_RAW="${VAEOM_REPO_RAW:-https://raw.githubusercontent.com/DRACORIX/task_manager/production/deploy}"
YES=0; [[ "${1:-}" == "--yes" ]] && YES=1

die() { echo "ERREUR : $*" >&2; exit 1; }
ask() { local v="${!1:-}"; if [[ -z "$v" && $YES -eq 0 ]]; then read -r -p "$2 " v; fi; printf -v "$1" '%s' "${v:-$3}"; }
secret() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48; }

[[ $EUID -eq 0 ]] || die "lancer avec sudo"
command -v docker >/dev/null || die "Docker absent. Installer Docker Engine : https://docs.docker.com/engine/install/ubuntu/"
docker compose version >/dev/null 2>&1 || die "plugin docker compose absent (paquet docker-compose-plugin)"

mkdir -p "$DIR"; chmod 700 "$DIR"; cd "$DIR"

if [[ -f .env ]]; then
  echo "Installation existante détectée : secrets conservés."
  set -a; . ./.env; set +a
else
  ask VAEOM_DOMAIN "Nom de domaine ou IP du serveur (ex. vaeom.exemple.fr) :" ""
  [[ -n "$VAEOM_DOMAIN" ]] || die "VAEOM_DOMAIN requis"
  [[ "$VAEOM_DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "VAEOM_DOMAIN invalide"
  ask VAEOM_TLS "Certificat : e-mail pour Let's Encrypt (domaine public) ou 'internal' (réseau local) [internal] :" "internal"
  ask REGISTRY_TOKEN "Jeton GitHub read:packages (vide si dépôt public) :" ""
  ask REGISTRY_USER "Utilisateur GitHub associé au jeton (vide si public) :" ""
  ask AUTO_UPDATE "Mise à jour automatique au démarrage et toutes les 6 h ? [true] :" "true"
  cat > .env <<EOF
VAEOM_DOMAIN=${VAEOM_DOMAIN}
VAEOM_TLS=${VAEOM_TLS}
UPDATER_TOKEN=$(secret)
REGISTRY_USER=${REGISTRY_USER}
REGISTRY_TOKEN=${REGISTRY_TOKEN}
AUTO_UPDATE=${AUTO_UPDATE}
DOCKER_GID=$(stat -c %g /var/run/docker.sock)
EOF
  chmod 600 .env
  set -a; . ./.env; set +a
fi

auth=()
[[ -n "${REGISTRY_TOKEN:-}" ]] && auth=(-H "Authorization: token ${REGISTRY_TOKEN}")
for f in docker-compose.yml Caddyfile; do
  curl -fsSL "${auth[@]}" -H "Accept: application/vnd.github.raw" "${REPO_RAW}/${f}" -o "$f.tmp" && mv "$f.tmp" "$f"
done
chmod 644 Caddyfile

if [[ -n "${REGISTRY_TOKEN:-}" ]]; then
  echo "$REGISTRY_TOKEN" | docker login ghcr.io -u "${REGISTRY_USER:-token}" --password-stdin >/dev/null
fi

docker compose pull
docker compose up -d

echo "Démarrage…"
for _ in $(seq 1 60); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] && break; sleep 3
done
[[ "$(docker inspect -f '{{.State.Health.Status}}' vaeom-app 2>/dev/null)" == healthy ]] || die "l'application ne démarre pas : docker compose logs app"

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
fi

cat <<EOF

Vaeom Task Manager est lancé : https://${VAEOM_DOMAIN}

$(docker compose exec -T app /nodejs/bin/node /app/server.mjs premier-acces)

Fichiers : ${DIR} (.env en 600, à sauvegarder avec le volume vaeom-data).
Journaux : cd ${DIR} && docker compose logs -f
Guide d'administration : https://github.com/DRACORIX/task_manager/blob/production/docs/tutoriels/administration-systeme.md
EOF
