#!/usr/bin/env bash
# One reflector cycle on the dev box (run by writing-reflector.service every 5 min):
#   1. skip if stopped (auth trouble) or another cycle holds the lock
#   2. `reflect pull` claims queued batches into .reflect/<id>/
#   3. for every local batch not yet submitted: headless `claude -p "/reflect <id>"`,
#      which writes the batch files, runs `reflect eval`, and submits or abandons
#   4. classify each run from its JSON (never the exit code alone): auth trouble
#      stops the reflector and alerts; a rate limit ends the cycle quietly; any other
#      failure counts an attempt, and a batch abandons after REFLECT_MAX_ATTEMPTS
#      (a batch stuck in `pulled` would block that user's next Reflect).
# Alerts and logs carry batch ids and classifications only, never user content.
# Exit: 0 ok/busy/stopped, 2 cycle failed, 3 auth (now stopped), 4 config.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO" || exit 4
STATE="${REFLECT_STATE_DIR:-$HOME/.local/state/writing-reflector}"
STOP_FILE="$STATE/STOPPED"
LOCK="$STATE/lock"
MAX_ATTEMPTS="${REFLECT_MAX_ATTEMPTS:-3}"
CLAUDE_BIN="${CLAUDE_BIN:-claude}"
mkdir -p "$STATE/attempts" "$STATE/runs" && chmod 700 "$STATE"

log() { echo "[reflector $(date -u +%FT%TZ)] $*" >&2; }

alert() {
  log "ALERT: $1"
  if [[ -n "${REFLECTOR_ALERT_WEBHOOK:-}" ]]; then
    local body
    body=$(node -e 'console.log(JSON.stringify({ text: `writing-reflector on ${require("os").hostname()}: ${process.argv[1]}` }))' "$1")
    curl -fsS -m 10 -H 'content-type: application/json' -d "$body" "$REFLECTOR_ALERT_WEBHOOK" >/dev/null || log "alert webhook failed"
  fi
}

stop_and_alert() {
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" >"$STOP_FILE"
  alert "STOPPED: $1. Fix it, then: rm $STOP_FILE"
  exit 3
}

reflect() { npm run --silent reflect -- "$@"; }

# ---- 1. stopped? locked? ----
if [[ -f "$STOP_FILE" ]]; then
  log "stopped since $(cat "$STOP_FILE"); rm $STOP_FILE to resume"
  exit 0
fi
# mkdir is atomic on every platform (flock is Linux-only); a dead holder's lock is reclaimed.
if ! mkdir "$LOCK" 2>/dev/null; then
  holder=$(cat "$LOCK/pid" 2>/dev/null || true)
  if [[ -n "$holder" ]] && kill -0 "$holder" 2>/dev/null; then
    log "lock held by pid $holder; skipping"
    exit 0
  fi
  log "reclaiming stale lock (pid ${holder:-?})"
  rm -rf "$LOCK"
  mkdir "$LOCK" || exit 0
fi
echo $$ >"$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT

command -v "$CLAUDE_BIN" >/dev/null || { log "claude not found (CLAUDE_BIN=$CLAUDE_BIN)"; exit 4; }

# ---- 2. pull ----
reflect pull >/dev/null
rc=$?
case $rc in
  0) ;;
  3) stop_and_alert "the API rejected INTERNAL_SERVICE_TOKEN (reflect pull exit 3)" ;;
  4) stop_and_alert "reflector config: INTERNAL_SERVICE_TOKEN unset here or on the API (reflect pull exit 4)" ;;
  *) log "reflect pull failed (exit $rc); retrying next cycle"; exit 2 ;;
esac

# ---- 3. reflect every open local batch ----
# Headless can't approve tools, so allow what /reflect needs: file tools, and Bash only for the
# reflect/eval CLIs. Override with REFLECT_ALLOWED_TOOLS (comma-separated).
ALLOWED=(Read Write Edit Glob Grep Skill 'Bash(npm run reflect:*)' 'Bash(npm run --silent reflect:*)' 'Bash(npm run eval:*)')
if [[ -n "${REFLECT_ALLOWED_TOOLS:-}" ]]; then IFS=, read -r -a ALLOWED <<<"$REFLECT_ALLOWED_TOOLS"; fi

failed=0
for batch in $(reflect pending); do
  attempts_file="$STATE/attempts/$batch"
  attempts=$(cat "$attempts_file" 2>/dev/null || echo 0)
  if ((attempts >= MAX_ATTEMPTS)); then
    log "batch $batch: $attempts failed runs; abandoning"
    if reflect abandon "$batch" --reason "The reflector gave up after $attempts failed runs."; then
      rm -f "$attempts_file"
    else
      alert "batch $batch could not be abandoned after $attempts failed runs"
    fi
    continue
  fi
  echo $((attempts + 1)) >"$attempts_file"

  out="$STATE/runs/$batch-$((attempts + 1)).json"
  err="$STATE/runs/$batch-$((attempts + 1)).err"
  log "batch $batch: claude run $((attempts + 1))/$MAX_ATTEMPTS"
  timeout "${REFLECT_TIMEOUT_SEC:-900}" "$CLAUDE_BIN" -p "/reflect $batch" \
    --setting-sources project \
    --output-format json \
    --model "${REFLECT_MODEL:-sonnet}" \
    --permission-mode dontAsk \
    --allowedTools "${ALLOWED[@]}" \
    --disallowedTools WebFetch WebSearch Task NotebookEdit \
    --no-session-persistence \
    >"$out" 2>"$err" </dev/null
  rc=$?
  chmod 600 "$out" "$err"

  # is_error / api_error_status from the result JSON; "parse" when there is none.
  read -r is_error api_status < <(node -e '
    try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
          console.log(j.is_error ? 1 : 0, j.api_error_status ?? "-") } catch { console.log("parse", "-") }' "$out")

  if [[ "$api_status" == "401" || "$api_status" == "403" ]] ||
     { [[ $rc -ne 0 || "$is_error" != "0" ]] && grep -Eiqs 'authenticat|credential|oauth|log ?in|401|api key' "$out" "$err"; }; then
    echo "$attempts" >"$attempts_file" # not the batch's fault
    stop_and_alert "claude auth failure on batch $batch (exit $rc); see $err"
  fi
  if [[ "$api_status" == "429" || "$api_status" == "529" ]] ||
     { [[ $rc -ne 0 || "$is_error" != "0" ]] && grep -Eiqs 'rate.?limit|overloaded|429|529' "$out" "$err"; }; then
    echo "$attempts" >"$attempts_file"
    log "batch $batch: rate limited (exit $rc); ending this cycle"
    exit 0
  fi

  if [[ -f "$REPO/.reflect/$batch/submitted" ]]; then
    log "batch $batch: done ($(cat "$REPO/.reflect/$batch/submitted" | tr -d '\n' | head -c 200))"
    rm -f "$attempts_file"
  else
    failed=1
    log "batch $batch: run ended without submit or abandon (exit $rc, is_error $is_error); will retry"
  fi
done

exit $((failed ? 2 : 0))
