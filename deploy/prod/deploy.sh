#!/usr/bin/env bash
# Usage: ./deploy.sh <image-tag>      e.g. ./deploy.sh sha-1a2b3c4   (also used for rollback)
set -euo pipefail
cd "$(dirname "$0")"

TAG="${1:-${IMAGE_TAG:-production}}"
[[ "$TAG" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "Invalid image tag: $TAG" >&2; exit 1; }
[ -f .env ] || { echo ".env is missing"; exit 1; }
unset IMAGE_TAG WATCHTOWER_ENABLED

set_tag() {
  local watchtower_enabled=false
  [ "$1" = production ] && watchtower_enabled=true
  if grep -q '^IMAGE_TAG=' .env; then sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env
  else echo "IMAGE_TAG=$1" >> .env; fi
  if grep -q '^WATCHTOWER_ENABLED=' .env; then
    sed -i "s/^WATCHTOWER_ENABLED=.*/WATCHTOWER_ENABLED=$watchtower_enabled/" .env
  else
    echo "WATCHTOWER_ENABLED=$watchtower_enabled" >> .env
  fi
}
PREV="$(grep '^IMAGE_TAG=' .env | cut -d= -f2 || true)"

DOCKERHUB_USERNAME="$(
  docker compose config --images 2>/dev/null |
    awk '/\/neoams-api:/ { sub(/\/neoams-api:.*/, "", $0); print $0; exit }'
)"
if [ -z "$DOCKERHUB_USERNAME" ]; then
  echo "Could not resolve DOCKERHUB_USERNAME from the Compose configuration." >&2
  exit 1
fi

# 1. Snapshot the database before a migration can touch it
if docker compose ps --status running --services 2>/dev/null | grep -qx api; then
  ./backup.sh
fi

# Save currently running image digests for a safe rollback (the tag is a moving alias)
PREV_API="$(docker compose ps -q api 2>/dev/null | xargs -r docker inspect --format '{{.Image}}' 2>/dev/null || true)"
PREV_WEB="$(docker compose ps -q web 2>/dev/null | xargs -r docker inspect --format '{{.Image}}' 2>/dev/null || true)"

# 2. Pull first, so the switch itself is quick
set_tag "$TAG"
if ! docker compose pull; then
  echo "Could not pull $TAG; restoring the previous configured tag." >&2
  if [ -n "$PREV" ]; then set_tag "$PREV"; fi
  exit 1
fi

# Repair volumes created by a previous root-running API image before the
# non-root API starts. This also initializes ownership on first deploy.
if ! docker compose run --rm --no-deps --user 0 --cap-add CHOWN --cap-add DAC_OVERRIDE --entrypoint chown api -R bun:bun /data; then
  echo "Could not set API data volume ownership; restoring the previous configured tag." >&2
  if [ -n "$PREV" ]; then set_tag "$PREV"; fi
  exit 1
fi

# 3. Start and wait for health checks; roll back on failure
if docker compose up -d --remove-orphans --wait --wait-timeout 120; then
  echo "deployed $TAG"
  docker image prune -f >/dev/null
else
  echo "deploy of $TAG failed, rolling back to ${PREV:-<none>}" >&2
  docker compose logs --tail 50 api web || true
  if [ -n "$PREV" ]; then
    # Restore previous running image digests (not just the tag string)
    [ -n "$PREV_API" ] && docker tag "$PREV_API" "${DOCKERHUB_USERNAME}/neoams-api:production"
    [ -n "$PREV_WEB" ] && docker tag "$PREV_WEB" "${DOCKERHUB_USERNAME}/neoams-web:production"
    set_tag "$PREV"
    docker compose up -d --wait --wait-timeout 120
  fi
  exit 1
fi
