#!/usr/bin/env bash
# deploy-writing <git-sha|branch>
#
# Builds the given revision of the writing repo into /opt/writing/releases/<sha>,
# points /opt/writing/current at it, restarts the service and checks
# /health. If the new release is unhealthy, it points current back at the
# previous release and restarts that. Safe to re-run with the same revision.
set -euo pipefail

REF="${1:?usage: deploy-writing <git-sha|branch>}"
APP=/opt/writing
REPO_URL="$(cat /etc/writing/repo_url)"
HEALTH_URL="http://127.0.0.1:3000/health"
KEEP_RELEASES=3

log() { printf '[deploy-writing] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

# Refs reach this script from SSM; accept only plain SHAs and branch names.
[[ "$REF" =~ ^[A-Za-z0-9._/-]{1,100}$ && "$REF" != -* ]] || die "invalid ref: $REF"

exec 9>/run/deploy-writing.lock
flock -n 9 || die "another deploy is running"

as_app() { runuser -u writing -- env HOME="$APP" PATH=/usr/bin:/bin "$@"; }

cd "$APP"
if [[ ! -d repo.git ]]; then
  log "cloning $REPO_URL"
  as_app git clone --quiet --bare "$REPO_URL" repo.git
fi
as_app git --git-dir=repo.git fetch --quiet --prune origin '+refs/heads/*:refs/heads/*'
if [[ "$REF" =~ ^[0-9a-f]{40}$ ]] && ! as_app git --git-dir=repo.git cat-file -e "$REF^{commit}" 2>/dev/null; then
  as_app git --git-dir=repo.git fetch --quiet origin "$REF"
fi
SHA="$(as_app git --git-dir=repo.git rev-parse --verify --quiet "$REF^{commit}")" || die "unknown revision: $REF"
log "revision $REF -> $SHA"

RELEASE="$APP/releases/$SHA"
if [[ -f "$RELEASE/.mastra/output/index.mjs" ]]; then
  log "release $SHA already built"
else
  BUILD="$APP/releases/.build-$SHA"
  rm -rf "$BUILD"
  as_app mkdir -p "$BUILD"
  as_app sh -c "git --git-dir='$APP/repo.git' archive '$SHA' | tar -x -C '$BUILD'"
  log "installing dependencies"
  # mastra (the build CLI) is a devDependency, so include dev even though the
  # service itself runs with NODE_ENV=production.
  (cd "$BUILD" && as_app npm ci --include=dev --no-audit --no-fund --loglevel=error)
  log "building"
  (cd "$BUILD" && as_app npm run build --silent) || { rm -rf "$BUILD"; die "build failed"; }
  [[ -f "$BUILD/.mastra/output/index.mjs" ]] || { rm -rf "$BUILD"; die "build produced no .mastra/output/index.mjs"; }
  echo "$SHA" | as_app tee "$BUILD/REVISION" >/dev/null
  mv "$BUILD" "$RELEASE"
fi

PREVIOUS=""
if [[ -L "$APP/current" ]]; then PREVIOUS="$(readlink -f "$APP/current")"; fi

activate() {
  ln -sfn "$1" "$APP/current.new"
  mv -Tf "$APP/current.new" "$APP/current"
  systemctl restart writing
}

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -o /dev/null --max-time 2 "$HEALTH_URL" && return 0
    sleep 2
  done
  return 1
}

/usr/local/sbin/writing-env-sync
log "activating $SHA"
activate "$RELEASE"
if ! healthy; then
  log "release $SHA is unhealthy; recent service log:"
  journalctl -u writing -n 40 --no-pager || true
  if [[ -n "$PREVIOUS" && -d "$PREVIOUS" && "$PREVIOUS" != "$RELEASE" ]]; then
    log "rolling back to $(basename "$PREVIOUS")"
    activate "$PREVIOUS"
    healthy && log "rollback healthy" || log "rollback ALSO unhealthy"
  fi
  die "deploy of $SHA failed"
fi

# Keep the newest few releases, never the active or previous one.
ls -1dt "$APP"/releases/*/ 2>/dev/null | sed 's:/$::' | tail -n +$((KEEP_RELEASES + 1)) | while read -r old; do
  [[ "$old" == "$RELEASE" || "$old" == "$PREVIOUS" ]] && continue
  log "pruning $(basename "$old")"
  rm -rf "$old"
done

log "deployed $SHA"
