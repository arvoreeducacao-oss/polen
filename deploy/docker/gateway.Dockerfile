# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.21.1-bookworm
ARG RUNTIME_IMAGE=node:22.21.1-bookworm-slim

FROM ${NODE_IMAGE} AS source
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
RUN pnpm fetch --prod
COPY . .
RUN pnpm install --offline --frozen-lockfile --prod --filter "@polen/gateway..."

FROM ${NODE_IMAGE} AS web
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile --filter "@polen/web..." \
  && pnpm --filter @polen/web build

FROM ${RUNTIME_IMAGE}
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=source /app/package.json ./package.json
COPY --from=source /app/node_modules ./node_modules
COPY --from=source /app/packages/shared ./packages/shared
COPY --from=source /app/packages/identity ./packages/identity
COPY --from=source /app/apps/gateway ./apps/gateway
COPY --from=web /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /var/lib/polen-gateway \
  && chown node:node /var/lib/polen-gateway \
  && chmod 700 /var/lib/polen-gateway
ENV NODE_ENV=production \
    POLEN_GATEWAY_PORT=8080 \
    POLEN_GATEWAY_WEB_DIR=/app/apps/web/dist
USER node
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/gateway/src/main.ts"]
