#!/bin/bash
# stop_worktree.sh <name> — stops the worktree's backend and frontend. Files, database and the Herdr workspace stay.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -eq 1 ] || { echo "Usage: $0 <name>"; exit 1; }
valid_name "$1"; load_instance "$1"
PIDS=$( { lsof -t -nP -iTCP:"$DASHBOARD_PORT" -sTCP:LISTEN; lsof -t -nP -iTCP:"$API_PORT" -sTCP:LISTEN; } 2>/dev/null | sort -u || true)
if [ -z "$PIDS" ]; then echo "$WORKTREE_NAME is not running."; exit 0; fi
for pid in $PIDS; do pkill -TERM -g "$(ps -o pgid= "$pid" | tr -d ' ')" 2>/dev/null || kill "$pid"; done
echo "Stopped $WORKTREE_NAME (ports $DASHBOARD_PORT, $API_PORT)."
