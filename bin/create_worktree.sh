#!/bin/bash
# create_worktree.sh <branch_prefix> <name> [base_ref]
# Creates a git worktree as a native Herdr worktree of the writing workspace, installs its
# dependencies, then opens its layout and starts its own Mastra server.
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
DASHBOARD_PORT=$((4120 + INSTANCE_ID))
CHROME_DEBUG_PORT=$((9420 + INSTANCE_ID))
META
[ -f "$MAIN_REPO/.env" ] && [ ! -e "$PATH_/.env" ] && cp "$MAIN_REPO/.env" "$PATH_/.env"

echo "Installing dependencies..."
(cd "$PATH_" && npm ci --prefer-offline --no-audit --no-fund --loglevel=error)

"$MAIN_REPO/bin/open_herdr_worktree.sh" "$NAME"
