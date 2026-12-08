# apps/web/Dockerfile
# The web image. The SvelteKit app is built with the node adapter, so the
# runtime is plain Node — no Bun needed in the final image.
#
#   docker build -f apps/web/Dockerfile -t neoams-web .
FROM oven/bun:1.4-alpine AS build

WORKDIR /app

COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/web apps/web

WORKDIR /app/apps/web
RUN bun run build \
 && find build -type f -name '*.map' -exec rm -f '{}' ';' \
 && find build -type f \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' \) \
      -exec sed -i '/sourceMappingURL=/d' '{}' ';'

# --- the runtime -----------------------------------------------------------

FROM node:22-alpine AS runtime

WORKDIR /app
# ORIGIN is overridden at run time by docker compose.
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    ORIGIN=http://localhost:3000
RUN printf '{"type":"module"}\n' > package.json

# The SSR build is bundled; runtime receives no workspace sources, package
# manifests, dependency trees, or source maps.
COPY --from=build --chown=node:node /app/apps/web/build ./build
USER node

EXPOSE 3000
CMD ["node", "build/index.js"]
