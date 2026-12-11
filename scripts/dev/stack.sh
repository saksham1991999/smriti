#!/usr/bin/env bash
# One-command local stack as native processes (docs/LOCAL_DEV.md). Docker is not needed.
#
#   scripts/dev/stack.sh            reset the stack database, publish content/, start API, worker, web
#   scripts/dev/stack.sh --keep-db  keep the database (create it only if missing) instead of resetting
#   scripts/dev/stack.sh --no-web   skip the web app
#   scripts/dev/stack.sh --smoke    start everything, run scripts/dev/stack_smoke.py, stop, exit with its status
#   scripts/dev/stack.sh --mobile   start everything, write apps/mobile/.env for this stack, run Expo
#
# Root scripts: `pnpm stack`, `pnpm stack:smoke` and `pnpm stack:mobile`. Ctrl-C stops every
# process this script started.
#
# Environment (all optional):
#   STACK_DB      database name (default smriti_stack; db.sh also makes STACK_DB_test)
#   STACK_HOST    host the apps use to reach the stack (default 127.0.0.1). Any other value (a LAN
#                 IP for a phone, 10.0.2.2 for the Android emulator) binds the API and web to 0.0.0.0
#   API_PORT      API port (default 8000)        WEB_PORT   web app port (default 5173)
#   REDIS_DB      Redis database index (default 5; Redis is shared on port 56379)
#   AI_PROVIDER   fake (default) or agnes; agnes needs AGNES_AI_API_KEY and AI_TIER_*_MODEL
#   PGBIN         Postgres binaries (db.sh finds them when unset)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STACK_DIR="$ROOT/.dev/stack"
CONTENT_OUT="$STACK_DIR/content"
LOGS="$STACK_DIR/logs"
STACK_DB="${STACK_DB:-smriti_stack}"
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-5173}"
PGPORT="${PGPORT:-54322}"
REDIS_PORT="${REDIS_PORT:-56379}"
REDIS_DB="${REDIS_DB:-5}"
STACK_HOST="${STACK_HOST:-127.0.0.1}"
METRO_PORT=8081

RESET=1
WEB=1
SMOKE=0
MOBILE=0
for arg in "$@"; do
  case "$arg" in
    --keep-db) RESET=0 ;;
    --no-web) WEB=0 ;;
    --smoke) SMOKE=1 ;;
    --mobile) MOBILE=1 ;;
    --) ;; # `pnpm stack -- --keep-db` passes the separator through
    -h | --help)
      sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "unknown option $arg (see --help)" >&2
      exit 2
      ;;
  esac
done

log() { printf '\033[1;36m[stack]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[stack]\033[0m %s\n' "$*" >&2; }

case "$STACK_HOST" in
  127.0.0.1 | localhost) BIND=127.0.0.1 ;;
  *) BIND=0.0.0.0 ;;
esac
# API_URL and WEB_URL are what clients use; the checks here always go through loopback.
API_URL="http://$STACK_HOST:$API_PORT"
WEB_URL="http://$STACK_HOST:$WEB_PORT"
LOCAL_API="http://127.0.0.1:$API_PORT"
LOCAL_WEB="http://127.0.0.1:$WEB_PORT"
export APP_ENV=local
export DATABASE_URL="postgresql+asyncpg://postgres:postgres@127.0.0.1:$PGPORT/$STACK_DB"
export REDIS_URL="redis://127.0.0.1:$REDIS_PORT/$REDIS_DB"
export AI_PROVIDER="${AI_PROVIDER:-fake}"
# The API serves the published folder at /v1/content/files, the way the CDN serves R2.
export CONTENT_LOCAL_DIR="$CONTENT_OUT"
export CONTENT_MANIFEST_PATH='manifests/{exam}.{locale}.json'
export CONTENT_ROOT="$ROOT/content"
export CONTENT_PUBLISH_REPORT_DIR="$CONTENT_OUT"
# Jobs go through Redis to the arq worker, as in production.
export JOBS_MODE=arq
export API_PUBLIC_URL="$API_URL"
export WEB_APP_URL="$WEB_URL"

PIDS=()
STOPPING=0

stop_all() {
  [ "$STOPPING" = 1 ] && return
  STOPPING=1
  if [ "${#PIDS[@]}" -gt 0 ]; then
    log "stopping ${#PIDS[@]} processes"
    for pid in "${PIDS[@]}"; do
      # Each process runs in its own process group (see start), so its children stop with it.
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    done
    for _ in $(seq 1 50); do
      local alive=0
      for pid in "${PIDS[@]}"; do
        kill -0 "$pid" 2>/dev/null && alive=1
      done
      [ "$alive" = 0 ] && break
      sleep 0.1
    done
    for pid in "${PIDS[@]}"; do
      kill -KILL -- "-$pid" 2>/dev/null || true
    done
  fi
}
trap 'stop_all' EXIT
trap 'stop_all; exit 130' INT TERM

# A new process group per process. macOS has no setsid(1), so perl's setpgrp does it there.
if command -v setsid >/dev/null 2>&1; then
  NEW_GROUP=(setsid)
else
  NEW_GROUP=(perl -e 'setpgrp; exec { $ARGV[0] } @ARGV or die "exec $ARGV[0]: $!\n"' --)
fi

# start NAME DIR COMMAND...: runs COMMAND in DIR in its own process group, output to logs/NAME.log.
start() {
  local name="$1" dir="$2"
  shift 2
  (cd "$dir" && exec "${NEW_GROUP[@]}" "$@") >"$LOGS/$name.log" 2>&1 &
  PIDS+=("$!")
  log "$name started (log: ${LOGS#"$ROOT"/}/$name.log)"
}

# wait_for NAME URL SECONDS: polls URL until it answers 2xx.
wait_for() {
  local name="$1" url="$2" seconds="$3"
  for _ in $(seq 1 $((seconds * 4))); do
    if curl -fsS -o /dev/null --max-time 2 "$url" 2>/dev/null; then
      return 0
    fi
    sleep 0.25
  done
  fail "$name did not answer at $url within ${seconds}s; last lines of its log:"
  tail -n 30 "$LOGS/$name.log" >&2 || true
  return 1
}

port_free() {
  ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

# fix_mobile_tsconfig: `expo start` can drop "expo-env.d.ts" from apps/mobile/tsconfig.json.
fix_mobile_tsconfig() {
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    config.include = config.include || [];
    if (!config.include.includes("expo-env.d.ts")) {
      config.include.push("expo-env.d.ts");
      fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
      console.log("[stack] restored expo-env.d.ts in apps/mobile/tsconfig.json");
    }
  ' "$ROOT/apps/mobile/tsconfig.json"
}

# write_mobile_env: points apps/mobile/.env at this stack. Other lines in the file are kept.
write_mobile_env() {
  local env_file="$ROOT/apps/mobile/.env"
  local keys='EXPO_PUBLIC_API_BASE_URL|EXPO_PUBLIC_DEV_REVENUECAT_WEBHOOK_AUTH|EXPO_PUBLIC_SIM_BASE_URL'
  {
    if [ -f "$env_file" ]; then grep -vE "^($keys)=" "$env_file" || true; fi
    echo "EXPO_PUBLIC_API_BASE_URL=$API_URL"
    # DEV_REVENUECAT_WEBHOOK_AUTH in apps/api/smriti_api/integrations/__init__.py (local and test only).
    echo "EXPO_PUBLIC_DEV_REVENUECAT_WEBHOOK_AUTH='Bearer dev-revenuecat-webhook'"
    echo "EXPO_PUBLIC_SIM_BASE_URL=$WEB_URL/sims"
  } >"$env_file.tmp"
  mv "$env_file.tmp" "$env_file"
  log "wrote apps/mobile/.env (API $API_URL, sims $WEB_URL/sims)"
}

mkdir -p "$LOGS" "$CONTENT_OUT"
for port in "$API_PORT" $([ "$WEB" = 1 ] && echo "$WEB_PORT") $([ "$MOBILE" = 1 ] && echo "$METRO_PORT"); do
  if ! port_free "$port"; then
    fail "port $port is in use; set API_PORT or WEB_PORT, or stop the other Metro"
    exit 1
  fi
done

# 1. Postgres and Redis, and the stack database (reset by default, so every run starts clean).
DB_CMD=up
[ "$RESET" = 1 ] && DB_CMD=reset
log "database $STACK_DB: db.sh $DB_CMD (log: ${LOGS#"$ROOT"/}/db.log)"
SMRITI_DB_NAME="$STACK_DB" bash "$ROOT/scripts/dev/db.sh" "$DB_CMD" >"$LOGS/db.log" 2>&1 || {
  fail "db.sh $DB_CMD failed:"
  tail -n 30 "$LOGS/db.log" >&2
  exit 1
}
grep -E 'migrations applied|already running|started on' "$LOGS/db.log" | sed 's/^/  /' || true

# 2. The real content publish (content/ → bundles, manifests, metadata.sql) into the stack folder,
#    then metadata.sql into the database and the card index, as the content publish job does.
log "publishing content/ to ${CONTENT_OUT#"$ROOT"/}"
pnpm --silent --filter @smriti/content-publish publish:local --out "$CONTENT_OUT" >"$LOGS/publish.log" 2>&1 || {
  fail "content publish failed:"
  tail -n 30 "$LOGS/publish.log" >&2
  exit 1
}
grep -m1 '^published' "$LOGS/publish.log" || true
SMRITI_DB_NAME="$STACK_DB" bash "$ROOT/scripts/dev/db.sh" psql -o /dev/null -f "$CONTENT_OUT/metadata.sql"
log "metadata.sql applied to $STACK_DB"
(cd "$ROOT" && uv run --quiet --project apps/api python scripts/dev/card_index.py "$ROOT/content")

# 3. API, an arq worker for every queue (crons live on the default one) and the web app on the
#    real API.
start api "$ROOT/apps/api" uv run --quiet uvicorn smriti_api.main:app --host "$BIND" --port "$API_PORT"
start worker "$ROOT/apps/worker" uv run --quiet python -m smriti_worker all
if [ "$WEB" = 1 ]; then
  pnpm --silent --filter @smriti/tokens build >"$LOGS/web-prep.log" 2>&1
  pnpm --silent --filter @smriti/web assets >>"$LOGS/web-prep.log" 2>&1
  VITE_APP_ENV=local VITE_AUTH_MODE=dev VITE_APP_VARIANT=all VITE_FAKE_API= \
    VITE_API_BASE_URL="$API_URL" \
    start web "$ROOT/apps/web" pnpm run dev:api --host "$BIND" --port "$WEB_PORT" --strictPort
fi

wait_for api "$LOCAL_API/readyz" 60
if [ "$WEB" = 1 ]; then
  wait_for web "$LOCAL_WEB/" 90
fi
sleep 1
for i in "${!PIDS[@]}"; do
  if ! kill -0 "${PIDS[$i]}" 2>/dev/null; then
    fail "a process exited early; see $LOGS"
    exit 1
  fi
done

log "ready"
log "  API      $API_URL   (docs: $API_URL/docs)"
[ "$WEB" = 1 ] && log "  Web      $WEB_URL   (the real API, dev sign-in)"
log "  Content  $API_URL/v1/content/files/manifests/"
log "  DB       $DATABASE_URL"
log "  Redis    $REDIS_URL   AI_PROVIDER=$AI_PROVIDER"

if [ "$SMOKE" = 1 ]; then
  log "running the smoke journey"
  status=0
  (cd "$ROOT" && STACK_API_URL="$LOCAL_API" STACK_WEB_URL="$([ "$WEB" = 1 ] && echo "$LOCAL_WEB")" \
    uv run --quiet --project apps/api python scripts/dev/stack_smoke.py) || status=$?
  if [ "$status" = 0 ]; then log "smoke passed"; else fail "smoke failed (exit $status)"; fi
  exit "$status"
fi

if [ "$MOBILE" = 1 ]; then
  write_mobile_env
  # A phone loads the bundle from Metro on STACK_HOST, not on the Mac's own name.
  [ "$BIND" = 0.0.0.0 ] && export REACT_NATIVE_PACKAGER_HOSTNAME="$STACK_HOST"
  # Restore the tsconfig entry once Metro answers (expo start rewrites the file), and on exit.
  (
    for _ in $(seq 1 240); do
      curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$METRO_PORT/status" 2>/dev/null && break
      sleep 0.5
    done
    fix_mobile_tsconfig
  ) &
  PIDS+=("$!")
  trap 'fix_mobile_tsconfig; stop_all' EXIT
  log "Expo in the foreground: i opens the iOS simulator, a the Android emulator; Ctrl-C stops all"
  status=0
  (cd "$ROOT/apps/mobile" && pnpm run dev --port "$METRO_PORT") || status=$?
  exit "$status"
fi

log "Ctrl-C to stop"
# Stay up until a process exits or Ctrl-C.
while true; do
  for pid in "${PIDS[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      fail "a process stopped; see $LOGS"
      exit 1
    fi
  done
  sleep 1
done
