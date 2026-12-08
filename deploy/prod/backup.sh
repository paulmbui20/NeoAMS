#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
KEEP="${KEEP:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

docker compose exec -T api sh -c 'mkdir -p /data/backups'
# VACUUM INTO writes a consistent snapshot even while the API is running (WAL mode)
docker compose exec -T api bun -e "
  import { Database } from 'bun:sqlite';
  const db = new Database('/data/neoams.sqlite');
  db.run(\"VACUUM INTO '/data/backups/neoams-${STAMP}.sqlite'\");
  db.close();
"
docker compose exec -T api sh -c "ls -1t /data/backups/neoams-*.sqlite | tail -n +$((KEEP+1)) | xargs -r rm --"
echo "backup: neoams-${STAMP}.sqlite"
