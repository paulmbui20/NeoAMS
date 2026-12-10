# Installing NeoAMS

Two ways to run it:

- **[Docker](#docker)** — the whole stack in containers. This is the way to
  put it on a server.
- **[From the sources](#from-the-sources)** — Bun on the machine. This is
  the way to work on it.

Either way, the first thing you do is open the site and create the first
administrator.

---

## Before you start

| What                                   | Why                             |
| :------------------------------------- | :------------------------------ |
| A Linux server with Docker             | The production runtime          |
| A domain name pointing at the server   | Traefik obtains the certificate |
| Ports 80 and 443 open                  | The web traffic                 |
| A copy of the database taken regularly | The only real backup            |

The system stores everything in one SQLite file plus a folder of images.
Both are small, and both are easy to back up.

---

## Docker

### Deploy with the guided script

CI runs checks, builds and scans both images, then publishes
`<username>/neoams-api` and `<username>/neoams-web` to Docker Hub. A successful
push to `main` publishes immutable `sha-<short-commit>` tags and updates the
moving `production` tag to those same image digests. Version tags also publish
versioned image tags. GitHub does not connect to the VPS: Watchtower in the
Compose stack polls Docker Hub and updates only the labeled API and web
containers. By default it checks every five minutes.

On a fresh Ubuntu/Debian VPS, install Docker Engine with its Compose v2 plugin,
then clone the repository on the VPS and run:

```bash
git clone <repository-url> neoams
cd neoams/deploy/prod
chmod +x install.sh deploy.sh backup.sh
./install.sh
```

The script asks whether this is a raw VPS or Dokploy deployment, prompts for
the image namespace, hostname, and tag, generates the auth/setup secrets, and
writes a mode `600` `.env`. The default image tag is `production`, which
Watchtower follows automatically. For raw VPS it also asks for the ACME email
and a zone-scoped Cloudflare DNS token, validates the Compose configuration,
and starts the stack. Point proxied DNS at the VPS, use Cloudflare Full
(strict), and allow ports 80/443 through the VPS firewall.

The Dokploy option prepares `docker-compose.dokploy.yml` and prints the routing
configuration to apply in Dokploy: `web:3000` for `/`, and `api:3000` for
`/api`, `/uploads`, and `/reference`. Dokploy provides TLS and the public
proxy, so do not start the raw Traefik compose project alongside it. Copy the
generated `.env` values into Dokploy's project environment. The Compose file
includes Watchtower, so the same `production` tag is updated without a GitHub
SSH connection.

Watchtower needs access to the Docker socket so it can replace containers.
The Compose configuration enables updates only for the API and web services
and excludes Watchtower itself from those checks.

### Required configuration and what each value controls

The guided script writes these values to `deploy/prod/.env` for raw VPS
installs. For Dokploy, enter the same values in the Dokploy Compose project's
environment panel. Use a hostname without a scheme or trailing slash for
`DOMAIN`; use the matching HTTPS origin for `PUBLIC_URL`.

| Variable                      | Required     | Correct value / effect                                                                                                                   |
| ----------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`                      | Yes          | Public DNS hostname only, e.g. `lodge.example.com`. Traefik uses this to match requests.                                                 |
| `PUBLIC_URL`                  | Yes          | Exactly `https://<DOMAIN>`, with no trailing slash. API origin checks, Better Auth cookies, and web `ORIGIN` depend on this exact match. |
| `DOCKERHUB_USERNAME`          | Yes          | Docker Hub namespace containing both `neoams-api` and `neoams-web`. The repos must be public for passwordless VPS pulls.                 |
| `IMAGE_TAG`                   | Yes          | `production` for automatic Watchtower updates. `sha-<short-commit>` pins a fixed image and stops following the moving channel.           |
| `WATCHTOWER_ENABLED`          | No           | Set `true` for `production`; set `false` for a pinned tag. The installer sets this automatically.                                        |
| `BETTER_AUTH_SECRET`          | Yes          | Generated 64-character hex secret. Keep stable; changing it invalidates sessions and signed receipts.                                    |
| `SETUP_TOKEN`                 | Yes          | Generated one-time setup gate. Keep private and use it on `/setup` for the initial admin.                                                |
| `SMTP_HOST`                   | No           | SMTP hostname. Set this with `SMTP_FROM` to enable password-reset emails.                                                                |
| `SMTP_FROM`                   | No           | Sender address for password-reset messages; required when `SMTP_HOST` is set.                                                            |
| `SMTP_PORT`                   | No           | SMTP port; defaults to `587`, where STARTTLS is required. Port `465` automatically enables implicit TLS.                                 |
| `SMTP_SECURE`                 | No           | Set `true` to use implicit TLS for other ports.                                                                                          |
| `SMTP_USER` / `SMTP_PASSWORD` | No           | Optional SMTP credentials. Configure both together or leave both empty.                                                                  |
| `ACME_EMAIL`                  | Raw VPS only | Email for Let's Encrypt certificate notices.                                                                                             |
| `CF_DNS_API_TOKEN`            | Raw VPS only | Cloudflare token scoped to the zone with DNS Edit and Zone Read. Used only for DNS-01 certificate issuance.                              |
| `WATCHTOWER_POLL_INTERVAL`    | No           | Seconds between registry checks; default `300` (five minutes).                                                                           |

For local development, unauthenticated Mailpit on `localhost:1025` is allowed
without TLS. Other SMTP connections require STARTTLS or implicit TLS.

The Compose files set the API's `DB_FILE_NAME`, `UPLOAD_DIR`, `PORT`,
`BETTER_AUTH_URL`, `FRONTEND_URL`, `TRUST_PROXY`, and `SETUP_TOKEN`. They set
the web's `ORIGIN`, `PORT`, and `HOST`. Do not add a trailing slash to
`PUBLIC_URL`. Avoid quotes or inline comments in entered values; Compose `.env`
files have their own interpolation rules. Raw VPS `.env` is mode `600` and is
gitignored.

When SMTP is configured, the API runs the Bunqueue worker inside the API
process; no separate worker container or command is needed. Jobs persist on the
API's `/data` volume and resume after an API restart. Add the optional SMTP
variables above to the raw VPS `.env` or Dokploy environment to enable delivery.
Without SMTP configuration, password-reset requests for existing accounts
return an error.

The API runs as the `bun` user. The raw VPS script fixes `/data` ownership
before starting the image, including for volumes created by an older
root-running release. On an existing Dokploy volume, run this once from the
Dokploy host before updating to the non-root API image:

```bash
docker compose -p <deployed-dokploy-project-name> -f docker-compose.dokploy.yml run --rm --no-deps --user 0 \
  --cap-add CHOWN --cap-add DAC_OVERRIDE \
  --entrypoint chown api -R bun:bun /data
```

Replace `<deployed-dokploy-project-name>` with the exact project name shown by
Dokploy. Do not run this command against the default `neoams` project.

### GitHub and Docker Hub setup

1. Create Docker Hub repositories `<username>/neoams-api` and
   `<username>/neoams-web`. Set both to **Public** so Watchtower can pull without
   server-side credentials.
2. Add GitHub Actions secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`. The
   token needs Docker Hub read/write access so Actions can publish images.
3. Protect `main` and require the CI check. A successful `main` build moves the
   `production` tags; version tags produce immutable semantic-version tags and
   a SHA tag.

### First start and confirm it

For raw VPS the script starts Compose. For Dokploy, create the project from
`docker-compose.dokploy.yml`, copy in the environment values, set the web and
API routes above, then deploy it in Dokploy. Configure proxied DNS and TLS
before expecting the public URL to work.

```bash
docker compose ps
docker compose logs --tail=100 api web watchtower traefik
curl -fsS https://lodge.example.com/api/v1/setup/status
```

`needsSetup: true` means the API is live; open `/setup` and submit the saved
`SETUP_TOKEN` to create the first administrator. For raw VPS, check
`docker compose logs traefik` if HTTPS is not ready. Check `docker compose
logs watchtower` to confirm registry polling. A successful release is normally
picked up within `WATCHTOWER_POLL_INTERVAL` seconds.

### Reproducible release, rollback, and source-map checks

`production` is a moving alias, so an auto-update follows the latest successful
main build. Each published SHA tag is immutable and points to the same image
digest that the workflow used for that commit. To record what is running:

```bash
API_ID="$(docker compose ps -q api)"
API_IMAGE="$(docker inspect "$API_ID" --format '{{.Image}}')"
docker image inspect "$API_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

Before a manual rollback, back up the database. Then pin a known SHA image on
the VPS by setting `IMAGE_TAG=sha-<short-commit>` and
`WATCHTOWER_ENABLED=false` in `.env`, then running
`docker compose up -d api web`. To resume automatic updates, restore
`IMAGE_TAG=production`, set `WATCHTOWER_ENABLED=true`, and run
`docker compose up -d api web`. Image rollback does not reverse SQLite
migrations.

For Dokploy, change `IMAGE_TAG` to `sha-<short-commit>` in the project's
environment, set `WATCHTOWER_ENABLED=false` in that environment where
Watchtower runs, and redeploy the project. To resume automatic updates, restore
`IMAGE_TAG=production` and `WATCHTOWER_ENABLED=true` in the same environment,
then redeploy.

The API Dockerfile compiles TypeScript into a minified standalone Bun binary;
the runtime image contains that binary and SQL migrations only. The web build
disables source maps, removes any emitted `.map` files, and copies only the
SvelteKit build output into the Node runtime image. Neither runtime image copies
the app's `.ts`, `.svelte`, or source-map files. The CI Docker smoke job builds
and boots both images.

### Create the initial administrator

Open the public site, submit the saved `SETUP_TOKEN`, then create the first
administrator. That account can create properties and staff; setup closes once
the first admin exists. Check the API status with the `curl` command above; a
`500` means the API could not initialize or reach its database. Read
`docker compose logs api` for the startup error.

---

## From the sources

### 1. Prerequisites

- [Bun](https://bun.sh) 1.4 or newer
- Node.js 22 or newer (only for the production web build)

### 2. Install

```bash
bun install
```

### 3. Configure

```bash
cp .env.example .env
```

For development, the defaults are right:

```env
DB_FILE_NAME=apps/api/neoams.sqlite
BETTER_AUTH_SECRET=<openssl rand -hex 32>
BETTER_AUTH_URL=http://localhost:3000
FRONTEND_URL=http://localhost:5173
```

### 4. Run

Two terminals:

```bash
# the API
bun run --filter neoams-api dev
```

```bash
# the web app
bun run --filter neoams-web dev
```

The API is on `http://localhost:3000`, the web app on
`http://localhost:5173`. Open the web app.

The schema is created automatically on the first start, so there is no
migration step to forget. To apply the migrations by hand instead:

```bash
bun run --filter neoams-api db:migrate
```

### 5. Production build

```bash
bun run --filter neoams-web build
node apps/web/build/index.js
```

The web app needs `ORIGIN` and `HOST`:

```bash
ORIGIN=https://lodge.example.com HOST=0.0.0.0 PORT=3000 node apps/web/build/index.js
```

---

## Backups

The database is one SQLite file. The source-tree `scripts/backup.sh` uses
SQLite's `.backup` command. The production `deploy/prod/backup.sh` creates a
consistent `VACUUM INTO` snapshot from the running API container.

```bash
# From the sources
scripts/backup.sh apps/api/neoams.sqlite

# Production stack: run from the deployment directory on the VPS.
cd deploy/prod && ./backup.sh
```

The source-tree script writes to `backups/neoams-<timestamp>/`, which holds:

- `neoams.sqlite` — the database
- `neoams.sqlite.sha256` — a checksum, so a restore can be checked
- `uploads/` — the images

The production script keeps SQLite snapshots under `/data/backups` in the
persistent Docker volume. It does not include `/data/uploads`; copy that
directory to off-server storage separately if the app stores uploaded images.

### Restoring

For a source-tree install, stop the server first, then:

```bash
scripts/restore.sh backups/neoams-20261118-120000 apps/api/neoams.sqlite
```

The database that was replaced is kept as `neoams.sqlite.before-restore`, so
a bad restore can be undone.

For a Compose production install, stop Watchtower first and wait for that
command to finish, then stop the API. This prevents an update from replacing
the API while the restore uses its volume. Keep Watchtower stopped until the
restored API is healthy. Each attempt creates a unique recovery directory under
`/data/neoams-before-restore.*`; it contains raw copies of the database and any
WAL/SHM files, plus a consistent SQLite snapshot when the database is readable.
Do not delete these recovery directories until the restored API is confirmed
healthy.

```bash
docker compose stop watchtower
docker compose stop api
docker compose run --rm --no-deps --entrypoint sh api -c \
  'set -eu
   SRC=/data/backups/neoams-YYYYMMDD-HHMMSS.sqlite
   STAGED=/data/neoams.sqlite.restore
   test -f "$SRC"
   rm -f "$STAGED" "$STAGED-wal" "$STAGED-shm"
   cp "$SRC" "$STAGED"
   bun -e "import { Database } from \"bun:sqlite\"; const db = new Database(\"$STAGED\", { readonly: true }); const r = db.query(\"PRAGMA integrity_check\").get(); db.close(); if (!r || r.integrity_check !== \"ok\") process.exit(1)"
   if [ -f /data/neoams.sqlite ] || [ -f /data/neoams.sqlite-wal ] || [ -f /data/neoams.sqlite-shm ]; then
     BACKUP_DIR="$(mktemp -d /data/neoams-before-restore.XXXXXX)"
     if [ -f /data/neoams.sqlite ]; then
       cp -p /data/neoams.sqlite "$BACKUP_DIR/neoams.sqlite.raw"
     fi
     for suffix in -wal -shm; do
       if [ -f "/data/neoams.sqlite$suffix" ]; then
         cp -p "/data/neoams.sqlite$suffix" "$BACKUP_DIR/neoams.sqlite$suffix.raw"
       fi
     done
     if [ -f /data/neoams.sqlite ]; then
       if bun -e "import { Database } from \"bun:sqlite\"; const db = new Database(\"/data/neoams.sqlite\"); db.run(\"VACUUM INTO '\''$BACKUP_DIR/neoams.sqlite'\''\"); db.close()"; then
         echo "consistent recovery snapshot saved in $BACKUP_DIR"
       else
         echo "warning: logical snapshot failed; raw database files are preserved in $BACKUP_DIR" >&2
       fi
     fi
   fi
   rm -f /data/neoams.sqlite-wal /data/neoams.sqlite-shm
   mv "$STAGED" /data/neoams.sqlite'
docker compose up -d --wait api &&
  docker compose start watchtower
```

If the live database is corrupt, the logical snapshot may fail; the procedure
keeps its raw files and continues with the already-validated restore. The API
must pass its health check before Watchtower is started.

### A nightly backup

```cron
15 2 * * * cd /opt/neoams && scripts/backup.sh apps/api/neoams.sqlite >> /var/log/neoams-backup.log 2>&1
```

Keep the copies off the server. A backup on the same disk as the database
does not survive the disk.

---

## Upgrading production

GitHub publishes the `production` tags after CI passes. Watchtower polls the
registry and replaces API/web containers without a GitHub-to-VPS SSH session.
Follow the rollout with `docker compose logs -f watchtower` on the VPS.
For an exact manual release or rollback, use a published `sha-<short-commit>`
tag as described above.

The API applies SQLite migrations when it starts. Back up the database before
a release that changes the schema; changing an image tag does not reverse a
migration.

Keep Traefik at 3.7.3 or newer with the access-log query-parameter drop rule
active (`--accesslog.fields.queryparameters.defaultmode=drop`, set in the
shipped compose files). Without it, search terms — including account and guest
contact details — can be written to the edge access-log volume. The API cannot
sanitize logs written by an upstream proxy.

---

## What to check after an install

- [ ] `GET /api/v1/setup/status` answers `{"needsSetup":false,...}`
- [ ] `https://your-domain/` shows the sign-in page
- [ ] `https://your-domain/reference/` shows the API reference
- [ ] You can sign in and change your password
- [ ] The first backup was taken and can be restored
