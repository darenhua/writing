#!/bin/bash
# delete_worktree.sh <name> [--force]
# Stops the worktree's servers, drops its database (writing_slotN) and removes the git
# worktree. Its branch stays. --force also removes a worktree with uncommitted changes.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -ge 1 ] && [ $# -le 2 ] || { echo "Usage: $0 <name> [--force]"; exit 1; }
valid_name "$1"; load_instance "$1"
FORCE=()
[ "${2:-}" = --force ] && FORCE=(--force)
"$MAIN_REPO/bin/stop_worktree.sh" "$WORKTREE_NAME"
git -C "$MAIN_REPO" worktree remove "${FORCE[@]}" "$WORKTREE_PATH"
drop_slot_db "$DATABASE_NAME"
echo "Deleted $WORKTREE_NAME. Branch $BRANCH is kept; close its Herdr workspace if it is still open."
