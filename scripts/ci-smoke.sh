#!/usr/bin/env bash
# CI boot/render smoke test: build (done by the workflow), boot the
# production compose stack (db + worker + web) against a throwaway
# database, seed fixture rows, and assert key pages render.
#
# The worker runs with GW2_WORKER_JOBS=off: it performs the startup
# bootstrap (migrations + seed + roles) and idles without scheduler
# jobs, so CI never calls the live GW2 API. Web starting at all
# proves the depends_on worker-healthy gate. Worker jobs are covered
# by mocked/pglite tests.
#
# Required env (dummy CI values, set by .github/workflows/ci.yml):
#   POSTGRES_PASSWORD, GW2_WEB_PASSWORD, GW2_WORKER_PASSWORD,
#   ACCOUNT_SESSION_SECRET
# Optional: GW2_IMAGE_TAG (default ci), WEB_PORT (default 3210).
# The image must already exist locally as
# ghcr.io/ckleinhans/gw2-tools:$GW2_IMAGE_TAG (the workflow builds it
# with that name/tag and loads it, never pushes); compose is run with
# --no-build and the tag is not latest, so nothing is pulled.
set -euo pipefail

cd "$(dirname "$0")/.."

export GW2_IMAGE_TAG="${GW2_IMAGE_TAG:-ci}"
export WEB_PORT="${WEB_PORT:-3210}"
BASE="http://127.0.0.1:${WEB_PORT}"
COMPOSE=(docker compose -f docker-compose.prod.yml)

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    echo "::group::container logs (smoke failed)"
    "${COMPOSE[@]}" ps -a || true
    "${COMPOSE[@]}" logs --no-color --tail=200 || true
    echo "::endgroup::"
  fi
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

echo "==> Starting worker (bootstrap + idle; waits for healthy)"
# --wait blocks until the worker healthcheck passes, which requires
# the startup bootstrap to have completed. Jobs are off so no live
# GW2 API calls happen in CI.
export GW2_WORKER_JOBS=off
"${COMPOSE[@]}" up -d --no-build --wait --wait-timeout 180 worker

echo "==> Inserting fixture rows"
"${COMPOSE[@]}" exec -T db \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-gw2}" -d "${POSTGRES_DB:-gw2}" \
  < scripts/ci-smoke-fixture.sql

echo "==> Starting web (depends on healthy worker)"
"${COMPOSE[@]}" up -d --no-build --wait --wait-timeout 180 web

echo "==> Waiting for /api/health"
deadline=$((SECONDS + 120))
until curl -fsS "${BASE}/api/health" -o /tmp/ci-health.json 2>/dev/null; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "FAIL: web did not become healthy within 120s" >&2
    exit 1
  fi
  sleep 2
done
cat /tmp/ci-health.json
echo

echo "==> Asserting /api/health shape"
jq -e '
  .database == "connected"
  and (.status == "ok" or .status == "empty")
  and (.counts.items >= 2)
  and (.counts.prices >= 2)
  and (.jobs | type == "array" and length > 0)
  and (.freshness | type == "object")
' /tmp/ci-health.json >/dev/null || {
  echo "FAIL: unexpected /api/health shape" >&2
  exit 1
}

failures=0
check_page() {
  local path="$1" marker="$2"
  local body status
  body="$(mktemp)"
  status="$(curl -sS -o "$body" -w '%{http_code}' "${BASE}${path}")" || status="curl-error"
  if [ "$status" != "200" ]; then
    echo "FAIL ${path}: HTTP ${status} (expected 200)" >&2
    failures=$((failures + 1))
  elif ! grep -qF "$marker" "$body"; then
    echo "FAIL ${path}: marker not found: ${marker}" >&2
    failures=$((failures + 1))
  elif ! grep -qi "unofficial" "$body"; then
    echo "FAIL ${path}: unofficial/ArenaNet notice missing" >&2
    failures=$((failures + 1))
  else
    echo "ok   ${path} (200, marker: ${marker})"
  fi
  rm -f "$body"
}

echo "==> Asserting public assets are served"
# Regression: the runtime image once omitted apps/web/public, so the
# header logo 404ed in Docker while the favicon (a compiled route) worked.
brand_headers="$(curl -sS -o /dev/null -D - "${BASE}/brand-mark.png")" || brand_headers=""
if ! grep -qi '^HTTP/[^ ]* 200' <<<"$brand_headers"; then
  echo "FAIL /brand-mark.png: not HTTP 200" >&2
  failures=$((failures + 1))
elif ! grep -qi '^content-type: image/png' <<<"$brand_headers"; then
  echo "FAIL /brand-mark.png: content-type is not image/png" >&2
  failures=$((failures + 1))
else
  echo "ok   /brand-mark.png (200, image/png)"
fi

echo "==> Asserting pages render"
check_page "/" "Guild Wars 2 profit rankings"
check_page "/items" "Item search"
check_page "/items?q=CI+Smoke" "CI Smoke Test Widget"
# Item detail canonicalizes to /items/<id>-<slug>; bare id 307-redirects there.
check_page "/items/999001-ci-smoke-test-widget" "CI Smoke Test Widget"
check_page "/recipes" "Recipes"
check_page "/forge" "Mystic Forge"
check_page "/exchange" "Currency exchange"
check_page "/craft" "Craft list"
check_page "/guide" "Guide"
check_page "/account" "Account"

if [ "$failures" -ne 0 ]; then
  echo "FAIL: ${failures} page check(s) failed" >&2
  exit 1
fi

echo "==> Smoke test passed"
