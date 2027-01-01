# Debian, not Alpine: workerd needs glibc
ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY wrangler.jsonc vite.config.ts ./
COPY client client
COPY src src
RUN npx wrangler deploy --dry-run --outdir dist/worker

FROM ${NODE_IMAGE} AS runtime-deps
WORKDIR /app
COPY docker/package.json docker/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
# workerd reads the system certificates, needed to fetch Access signing keys
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates \
	&& rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production DATA_DIR=/data LISTEN_PORT=8420 HOME=/tmp
WORKDIR /app
COPY --from=runtime-deps /app/node_modules node_modules
COPY --from=build /build/dist/worker/index.js /build/dist/worker/*.md dist/worker/
COPY --from=build /build/dist/client dist/client
COPY migrations migrations
COPY docker/*.mjs docker/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8420
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "docker/healthcheck.mjs"]
CMD ["node", "docker/server.mjs"]
