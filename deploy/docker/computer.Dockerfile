# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.21.1-bookworm
ARG RUNTIME_IMAGE=node:22.21.1-bookworm-slim

FROM ${NODE_IMAGE} AS source
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
RUN pnpm fetch
COPY . .

FROM source AS web
RUN pnpm install --offline --frozen-lockfile --filter "@polen/web..." \
  && pnpm --filter @polen/web build

FROM source AS engine
RUN pnpm install --offline --frozen-lockfile --prod --filter "@polen/engine..."

FROM ${RUNTIME_IMAGE}
ARG CLAUDE_CODE_VERSION=2.1.322
ARG CODEX_VERSION=0.167.1
ARG GEMINI_CLI_VERSION=0.68.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git tini chromium fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global --no-fund --no-audit \
    "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
    "@openai/codex@${CODEX_VERSION}" \
    "@google/gemini-cli@${GEMINI_CLI_VERSION}" \
  && npm cache clean --force
WORKDIR /app
COPY --from=engine /app/package.json ./package.json
COPY --from=engine /app/node_modules ./node_modules
COPY --from=engine /app/packages/shared ./packages/shared
COPY --from=engine /app/packages/identity ./packages/identity
COPY --from=engine /app/apps/workbench ./apps/workbench
COPY --from=engine /app/apps/engine ./apps/engine
COPY --from=web /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /home/moss /run/polen-workbench \
  && chown node:node /home/moss /run/polen-workbench
ENV NODE_ENV=production \
    HOME=/home/moss \
    POLEN_MODE=server \
    POLEN_HOST=0.0.0.0 \
    POLEN_PORT=4310 \
    POLEN_DATA_DIR=/home/moss/.moss \
    POLEN_WEB_DIR=/app/apps/web/dist \
    POLEN_WORKBENCH_SOCKET=/run/polen-workbench/workbench.sock \
    POLEN_WORK_ROOT=/work \
    POLEN_BROWSER_EXECUTABLE=/usr/bin/chromium \
    DISABLE_AUTOUPDATER=1
USER node
EXPOSE 4310
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/engine/src/main.ts"]
