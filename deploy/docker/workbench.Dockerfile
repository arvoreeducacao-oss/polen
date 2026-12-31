# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.21.1-bookworm

FROM ${NODE_IMAGE} AS source
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
RUN pnpm fetch --prod
COPY . .
RUN pnpm install --offline --frozen-lockfile --prod --filter "@polen/workbench..."

FROM ${NODE_IMAGE}
RUN apt-get update \
  && apt-get install -y --no-install-recommends jq ripgrep tini python3-pip python3-venv python3-pandas python3-openpyxl python3-xlrd \
    chromium ffmpeg fontconfig \
    fonts-inter fonts-lato fonts-league-spartan fonts-ebgaramond fonts-jetbrains-mono fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/* \
  && printf '[global]\nbreak-system-packages = true\n' > /etc/pip.conf
WORKDIR /app
COPY --from=source /app/package.json ./package.json
COPY --from=source /app/node_modules ./node_modules
COPY --from=source /app/apps/workbench ./apps/workbench
RUN mkdir -p /work /run/polen-workbench \
  && chown node:node /work \
  && test -x /usr/bin/setpriv \
  && printf '#!/bin/sh\nexec node /app/apps/workbench/src/video/main.ts "$@"\n' > /usr/local/bin/polen-video \
  && chmod 755 /usr/local/bin/polen-video
ENV HOME=/work/.home \
    NPM_CONFIG_PREFIX=/work/.home/.npm-global \
    PATH=/work/.home/.npm-global/bin:/work/.home/.local/bin:$PATH \
    POLEN_WORK_ROOT=/work \
    POLEN_WORKBENCH_SOCKET=/run/polen-workbench/workbench.sock \
    POLEN_AGENT_UID=1000 \
    POLEN_AGENT_GID=1000 \
    POLEN_SOCKET_GID=2000
WORKDIR /work
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/apps/workbench/src/main.ts"]
