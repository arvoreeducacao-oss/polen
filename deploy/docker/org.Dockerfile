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
RUN pnpm install --offline --frozen-lockfile --prod --filter "@polen/org..."

FROM ${RUNTIME_IMAGE}
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=source /app/package.json ./package.json
COPY --from=source /app/node_modules ./node_modules
COPY --from=source /app/packages/shared ./packages/shared
COPY --from=source /app/packages/identity ./packages/identity
COPY --from=source /app/packages/service ./packages/service
COPY --from=source /app/apps/org ./apps/org
ENV NODE_ENV=production \
    POLEN_ORG_PORT=8091
USER node
EXPOSE 8091
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/org/src/main.ts"]
