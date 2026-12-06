#!/bin/bash
# start_worktree.sh <name> — runs the worktree's own backend (MCP + API) and frontend in the foreground.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -eq 1 ] || { echo "Usage: $0 <name>"; exit 1; }
valid_name "$1"; load_instance "$1"
cd "$WORKTREE_PATH"
echo "$WORKTREE_NAME: dashboard http://127.0.0.1:$DASHBOARD_PORT  mcp $MCP_URL  db $DATABASE_NAME"
ensure_postgres
PORT="$API_PORT" WEB_PORT="$DASHBOARD_PORT" exec npm run dev
