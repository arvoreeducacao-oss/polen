#!/usr/bin/env bash
set -euo pipefail

image="$1"
tag="polen-${image}:ci"
name="polen-smoke-${image}"
key() { head -c 32 /dev/urandom | base64; }
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

wait_for() {
  for _ in $(seq 1 60); do
    if "$@"; then return 0; fi
    sleep 1
  done
  docker logs "$name" || true
  return 1
}

case "$image" in
  computer)
    docker run --rm --entrypoint sh "$tag" -c 'claude --version && codex --version && gemini --version && test -f /app/apps/web/dist/index.html'
    docker run -d --name "$name" -p 127.0.0.1:14310:4310 \
      -e POLEN_COMPUTER=polen-smoke \
      -e POLEN_OWNER=ada@northwind.example.com \
      -e POLEN_PUBLIC_ORIGIN=https://polen.example.com \
      -e POLEN_IDENTITY_KEY="$(key)" \
      -e POLEN_MASTER_KEY="$(key)" \
      "$tag" >/dev/null
    wait_for sh -c 'test "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:14310/api/me)" = 401'
    ;;
  workbench)
    docker run --rm --entrypoint sh "$tag" -c '! command -v claude && ! command -v codex && ! command -v gemini && git --version && python3 --version'
    docker run -d --name "$name" --tmpfs /var/run/polen/identity:uid=1000,gid=1000,mode=0700 "$tag" >/dev/null
    wait_for docker exec --user 1000:2000 "$name" node -e 'require("http").get({ socketPath: "/run/polen-workbench/workbench.sock", path: "/health" }, (response) => process.exit(response.statusCode === 200 ? 0 : 1)).on("error", () => process.exit(1))'
    if docker exec --user 1000:1000 "$name" node -e 'require("net").connect("/run/polen-workbench/workbench.sock").on("connect", () => process.exit(0)).on("error", () => process.exit(3))'; then
      echo "the agent user opened the workbench socket" >&2
      exit 1
    fi
    if ! docker exec --user 1000:1000 "$name" sh -c 'umask 377 && echo smoke > /var/run/polen/identity/smoke.jwt && cat /var/run/polen/identity/smoke.jwt'; then
      echo "the agent user cannot read its identity tokens" >&2
      exit 1
    fi
    docker exec -i --user 1000:2000 "$name" node --input-type=module - < deploy/docker/workbench-probe.mjs
    docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
      --tmpfs /tmp --tmpfs /work:uid=1000,gid=1000,mode=0755 \
      --entrypoint node "$tag" --input-type=module - < deploy/docker/video-probe.mjs
    ;;
  gateway)
    docker run -d --name "$name" -p 127.0.0.1:18080:8080 \
      -e POLEN_PUBLIC_ORIGIN=https://polen.example.com \
      -e POLEN_ALLOWED_DOMAINS=northwind.example.com \
      -e POLEN_OIDC_CLIENT_ID=polen-smoke \
      -e POLEN_OIDC_CLIENT_SECRET=smoke \
      -e POLEN_GATEWAY_SESSION_KEY="$(key)" \
      -e POLEN_IDENTITY_MASTER_KEY="$(key)" \
      -e POLEN_STATIC_COMPUTER_URL=http://127.0.0.1:4310 \
      -e POLEN_STATIC_COMPUTER_NAME=polen-smoke \
      "$tag" >/dev/null
    wait_for sh -c 'test "$(curl -s http://127.0.0.1:18080/gateway/health)" = ok'
    test "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:18080/api/me)" = 401
    ;;
  org)
    docker run --rm --entrypoint node "$tag" --input-type=module -e 'await import("/app/apps/org/src/app.ts"); await import("/app/apps/org/src/migrations.ts")'
    log="$(mktemp)"
    if docker run --rm "$tag" >"$log" 2>&1; then
      echo "the organization service started without its configuration" >&2
      exit 1
    fi
    grep -q "Organization service configuration" "$log"
    ;;
  drive)
    docker run --rm --entrypoint node "$tag" --input-type=module -e 'await import("/app/apps/drive/src/app.ts"); await import("/app/apps/drive/src/migrations.ts"); await import("/app/apps/drive/src/blob-store.ts")'
    log="$(mktemp)"
    if docker run --rm "$tag" >"$log" 2>&1; then
      echo "the Drive started without its configuration" >&2
      exit 1
    fi
    grep -q "Drive configuration" "$log"
    ;;
  *)
    echo "unknown image: $image" >&2
    exit 2
    ;;
esac

echo "${image} image works"
