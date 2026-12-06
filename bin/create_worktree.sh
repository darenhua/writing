#!/bin/bash
# create_worktree.sh <branch_prefix> <name> [base_ref]
# Creates a git worktree as a native Herdr worktree of the writing workspace, gives it its
# own database (writing_slotN in the local Postgres), installs its dependencies, then opens
# its layout and starts its own backend and frontend.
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
API_PORT=$((4170 + INSTANCE_ID))
CHROME_DEBUG_PORT=$((9420 + INSTANCE_ID))
DATABASE_NAME=writing_slot$INSTANCE_ID
META
load_instance "$NAME"
create_slot_db "$DATABASE_NAME"
[ -e "$PATH_/.env" ] || write_slot_env "$PATH_" "$DATABASE_NAME"
write_slot_claude_md "$PATH_" "$DATABASE_NAME"

echo "Installing dependencies..."
(cd "$PATH_" && npm ci --prefer-offline --no-audit --no-fund --loglevel=error)

"$MAIN_REPO/bin/open_herdr_worktree.sh" "$NAME"
