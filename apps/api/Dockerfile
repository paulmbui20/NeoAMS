# Build a standalone API executable. The runtime stage receives only the
# executable and the SQL migrations required at startup, never TypeScript files.
FROM oven/bun:1.4-alpine AS build

WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/api apps/api

WORKDIR /app/apps/api
RUN mkdir -p /out/drizzle \
 && for migration in drizzle/*/migration.sql; do \
      name="${migration%/*}"; name="${name##*/}"; \
      mkdir -p "/out/drizzle/$name"; \
      cp "$migration" "/out/drizzle/$name/migration.sql"; \
    done \
 && bun build src/server.ts --compile --minify --sourcemap=none --outfile /out/neoams-api

FROM oven/bun:1.4-alpine AS runtime

ENV DB_FILE_NAME=/data/neoams.sqlite \
    UPLOAD_DIR=/data/uploads \
    MIGRATIONS_FOLDER=/app/drizzle \
    NODE_ENV=production

WORKDIR /app
COPY --from=build --chown=bun:bun /out/neoams-api /usr/local/bin/neoams-api
COPY --from=build --chown=bun:bun /out/drizzle ./drizzle
RUN mkdir -p /data/uploads && chown -R bun:bun /data
VOLUME ["/data"]

USER bun
EXPOSE 3000
CMD ["neoams-api"]
