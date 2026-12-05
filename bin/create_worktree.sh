#!/bin/bash
# create_worktree.sh <branch_prefix> <name> [base_ref]
# Creates a git worktree as a native Herdr worktree of the writing workspace, installs its
# dependencies, then opens its layout and starts its own Mastra server.
# Env from pdev: PDEV_PORT_BASE (port block, default 4120) and, when the Mac created the slot's
# platform Postgres database, PDEV_POSTGRES_URL, written to the worktree .env as POSTGRES_URL.
# DATABASE_URL is left alone: writing uses it for libsql.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"

[ $# -ge 2 ] || { echo "Usage: $0 <branch_prefix> <name> [base_ref]"; exit 1; }
PREFIX="$1"; NAME="$2"; BASE="${3:-main}"
valid_name "$PREFIX"; valid_name "$NAME"
PATH_="$(worktree_path "$NAME")"
BRANCH="$PREFIX/$NAME"
[ ! -e "$PATH_" ] || { echo "Error: $PATH_ already exists."; exit 1; }
mkdir -p "$WORKTREE_BASE"

INSTANCE_ID=$(allocate_instance "$NAME")
echo "Creating $NAME (instance $INSTANCE_ID) on branch $BRANCH from $BASE..."
hd worktree create --cwd "$MAIN_REPO" --branch "$BRANCH" --base "$BASE" \
    --path "$PATH_" --label "$NAME" --no-focus >/dev/null

cat > "$PATH_/.worktree-instance" <<META
# Written by bin/create_worktree.sh. Read by pdev and the bin/ scripts.
INSTANCE_ID=$INSTANCE_ID
WORKTREE_NAME=$NAME
BRANCH=$BRANCH
DASHBOARD_HOST=127.0.0.1
DASHBOARD_PORT=$((PORT_BASE + INSTANCE_ID))
CHROME_DEBUG_PORT=$((PORT_BASE + 5300 + INSTANCE_ID))
META
[ -f "$MAIN_REPO/.env" ] && [ ! -e "$PATH_/.env" ] && cp "$MAIN_REPO/.env" "$PATH_/.env"
if [ -n "${PDEV_POSTGRES_URL:-}" ]; then
    touch "$PATH_/.env"
    (umask 077; grep -v "^POSTGRES_URL=" "$PATH_/.env" > "$PATH_/.env.tmp" || true)
    printf "POSTGRES_URL=%s\n" "$PDEV_POSTGRES_URL" >> "$PATH_/.env.tmp"
    mv "$PATH_/.env.tmp" "$PATH_/.env"
    echo "Wrote this slot's POSTGRES_URL to $PATH_/.env"
fi

echo "Installing dependencies..."
(cd "$PATH_" && npm ci --prefer-offline --no-audit --no-fund --loglevel=error)

"$MAIN_REPO/bin/open_herdr_worktree.sh" "$NAME"
