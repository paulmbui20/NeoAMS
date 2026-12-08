#!/usr/bin/env bash
# Interactive first deployment. Run from deploy/prod on a Linux VPS with Docker Compose.
set -euo pipefail
cd "$(dirname "$0")"

secret() { openssl rand -hex "$1"; }

if [ -f .env ]; then
  echo "Existing .env found; leaving it untouched."
  read -r -p "Choose deployment target [raw/dokploy] (default raw): " TARGET
else
  echo "NeoAMS first deployment"
  echo "Choose raw VPS (Traefik + Cloudflare DNS challenge) or Dokploy (proxy managed by Dokploy)."
  read -r -p "Target [raw/dokploy] (default raw): " TARGET
  TARGET="${TARGET:-raw}"
  read -r -p "Public hostname (for example lodge.example.com): " DOMAIN
  [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Enter a hostname, without https://" >&2; exit 1; }
  PUBLIC_URL="https://${DOMAIN}"
  read -r -p "Docker Hub username or organization: " DOCKERHUB_USERNAME
  [[ "$DOCKERHUB_USERNAME" =~ ^[a-z0-9][a-z0-9_-]{1,29}$ ]] || { echo "Enter a valid Docker Hub namespace" >&2; exit 1; }
  BETTER_AUTH_SECRET="$(secret 32)"
  SETUP_TOKEN="$(secret 16)"
  read -r -p "Published image tag to install [production]: " IMAGE_TAG
  IMAGE_TAG="${IMAGE_TAG:-production}"
  [[ "$IMAGE_TAG" =~ ^[A-Za-z0-9_.-]+$ ]] && [ -n "$IMAGE_TAG" ] || { echo "Enter a valid Docker image tag" >&2; exit 1; }
  if [ "$IMAGE_TAG" != production ]; then
    echo "Note: this pins the install to $IMAGE_TAG. Automatic updates follow the production tag only."
  fi
  WATCHTOWER_ENABLED=$([ "$IMAGE_TAG" = production ] && echo true || echo false)
  if [ "$TARGET" = raw ]; then
    read -r -p "Email for TLS certificate notices: " ACME_EMAIL
    read -r -p "Cloudflare API token (Zone:Read + DNS:Edit for this zone): " -s CF_DNS_API_TOKEN
    printf '\n'
  elif [ "$TARGET" != dokploy ]; then
    echo "Target must be raw or dokploy" >&2; exit 1
  fi
  umask 077
  cat > .env <<EOF
DOMAIN=${DOMAIN}
PUBLIC_URL=${PUBLIC_URL}
DOCKERHUB_USERNAME=${DOCKERHUB_USERNAME}
IMAGE_TAG=${IMAGE_TAG}
WATCHTOWER_ENABLED=${WATCHTOWER_ENABLED:-true}
BETTER_AUTH_SECRET=${BETTER_AUTH_SECRET}
SETUP_TOKEN=${SETUP_TOKEN}
ACME_EMAIL=${ACME_EMAIL:-}
CF_DNS_API_TOKEN=${CF_DNS_API_TOKEN:-}
WATCHTOWER_POLL_INTERVAL=300
EOF
  chmod 600 .env
  echo "Created .env with generated auth and setup secrets (mode 600). Back it up securely."
fi

TARGET="${TARGET:-raw}"
if [ "$TARGET" != raw ] && [ "$TARGET" != dokploy ]; then
  echo "Target must be raw or dokploy" >&2
  exit 1
fi
if [ -f .env ]; then chmod 600 .env; fi

if [ "$TARGET" = dokploy ]; then
  echo "In Dokploy, create a Compose project from this directory using docker-compose.dokploy.yml."
  echo "Copy .env values into the project environment. Attach web to ${DOMAIN:-your-domain} on port 3000."
  echo "Attach api to the same hostname on port 3000 with path prefixes /api, /uploads, and /reference."
  echo "This stack uses Watchtower to track the production image tag (or pin a sha-<commit> tag for a fixed release)."
  exit 0
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is required. Install Docker, then rerun this script." >&2
  exit 1
fi
docker compose -f docker-compose.yml config >/dev/null
TAG="$(sed -n 's/^IMAGE_TAG=//p' .env | sed 's/[[:space:]]*#.*//' | tr -d '[:space:]')"
./deploy.sh "$TAG"
DOMAIN="$(sed -n 's/^DOMAIN=//p' .env | sed 's/[[:space:]]*#.*//' | tr -d '[:space:]')"
echo "Open https://${DOMAIN}/setup and use SETUP_TOKEN from .env to create the first administrator."
