#!/bin/bash
# list_worktrees.sh — writing worktrees, their ports, databases and whether their servers are up.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
printf '%-12s %-8s %-6s %-16s %-24s %s\n' NAME STATE PORT DATABASE BRANCH MCP
for meta in "$WORKTREE_BASE"/*/.worktree-instance; do
    [ -f "$meta" ] || continue
    load_instance "$(basename "$(dirname "$meta")")"
    state=stopped; port_open "$DASHBOARD_PORT" && port_open "$API_PORT" && state=running
    printf '%-12s %-8s %-6s %-16s %-24s %s\n' "$WORKTREE_NAME" "$state" "$DASHBOARD_PORT" "$DATABASE_NAME" "$BRANCH" "$MCP_URL"
done
