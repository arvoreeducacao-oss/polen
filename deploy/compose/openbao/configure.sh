#!/bin/sh
set -eu

: "${BAO_TOKEN:?set BAO_TOKEN to a token that can manage auth methods}"
mount="${POLEN_AUTH_PATH:-polen}"
issuer="${POLEN_ISSUER:-http://org:8091/org}"
jwks_url="${POLEN_JWKS_URL:-http://org:8091/org/.well-known/jwks.json}"

if ! bao auth list -format=json | grep -q "\"${mount}/\""; then
  bao auth enable -path="${mount}" jwt
fi
bao write "auth/${mount}/config" jwks_url="${jwks_url}" bound_issuer="${issuer}"

plain() {
  case "$2" in
    "" | *[!A-Za-z0-9:_.,-]*)
      echo "$1 may hold only letters, digits and : _ . , -" >&2
      exit 1
      ;;
  esac
}

if [ -n "${POLEN_ROLE:-}" ]; then
  : "${POLEN_AUDIENCE:?set POLEN_AUDIENCE to the audience the agent asks a token for}"
  : "${POLEN_SUBJECT:?set POLEN_SUBJECT to the agent, as agent:<id>}"
  plain POLEN_ROLE "${POLEN_ROLE}"
  plain POLEN_AUDIENCE "${POLEN_AUDIENCE}"
  plain POLEN_SUBJECT "${POLEN_SUBJECT}"
  plain POLEN_POLICIES "${POLEN_POLICIES:-default}"
  policies="$(printf '%s' "${POLEN_POLICIES:-default}" | sed 's/[^,][^,]*/"&"/g')"
  bao write "auth/${mount}/role/${POLEN_ROLE}" - <<ROLE
{
  "role_type": "jwt",
  "bound_audiences": ["${POLEN_AUDIENCE}"],
  "bound_subject": "${POLEN_SUBJECT}",
  "user_claim": "sub",
  "claim_mappings": { "computer": "computer", "email": "email" },
  "token_policies": [${policies}],
  "token_ttl": "15m",
  "token_max_ttl": "15m",
  "token_type": "service"
}
ROLE
fi
