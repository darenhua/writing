#!/bin/bash
# start_worktree.sh <name> — runs the worktree's own Mastra dev server (studio + MCP) in the foreground.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -eq 1 ] || { echo "Usage: $0 <name>"; exit 1; }
valid_name "$1"; load_instance "$1"
cd "$WORKTREE_PATH"
echo "$WORKTREE_NAME: studio http://localhost:$DASHBOARD_PORT  mcp $MCP_URL"
PORT="$DASHBOARD_PORT" exec npm run dev
