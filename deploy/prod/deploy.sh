#!/usr/bin/env bash
# Usage: ./deploy.sh <image-tag>      e.g. ./deploy.sh sha-1a2b3c4   (also used for rollback)
set -euo pipefail
cd "$(dirname "$0")"

TAG="${1:?usage: deploy.sh <image-tag>}"
[ -f .env ] || { echo ".env is missing"; exit 1; }

set_tag() {
  if grep -q '^IMAGE_TAG=' .env; then sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env
  else echo "IMAGE_TAG=$1" >> .env; fi
}
PREV="$(grep '^IMAGE_TAG=' .env | cut -d= -f2 || true)"

# 1. Snapshot the database before a migration can touch it
if docker compose ps --status running --services 2>/dev/null | grep -qx api; then
  ./backup.sh
fi

# 2. Pull first, so the switch itself is quick
set_tag "$TAG"
docker compose pull

# 3. Start and wait for health checks; roll back on failure
if docker compose up -d --remove-orphans --wait --wait-timeout 120; then
  echo "deployed $TAG"
  docker image prune -f >/dev/null
else
  echo "deploy of $TAG failed, rolling back to ${PREV:-<none>}" >&2
  docker compose logs --tail 50 api web || true
  if [ -n "$PREV" ]; then
    set_tag "$PREV"
    docker compose up -d --wait --wait-timeout 120
  fi
  exit 1
fi
