FROM node:22.21.1-bookworm-slim
ARG VERSION
WORKDIR /app
COPY . .
RUN echo "${VERSION}" > /app/VERSION \
  && mkdir -p /home/moss /work /run/polen-workbench \
  && chown node:node /home/moss /work /run/polen-workbench
ENV NODE_ENV=production \
    HOME=/home/moss \
    POLEN_MODE=server \
    POLEN_HOST=0.0.0.0 \
    POLEN_DATA_DIR=/home/moss/.moss \
    POLEN_WORK_ROOT=/work
USER node
CMD ["node", "apps/workbench/src/main.ts"]
