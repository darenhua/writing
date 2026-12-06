#!/bin/bash
# open_herdr_worktree.sh <name>
# Opens (or focuses) the worktree's Herdr workspace, lays it out like the Gleam worktrees
# (main: info / services / shell, plus claude and codex tabs) and starts its server.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -eq 1 ] || { echo "Usage: $0 <name>"; exit 1; }
valid_name "$1"; load_instance "$1"

OPEN=$(hd worktree open --cwd "$MAIN_REPO" --path "$WORKTREE_PATH" --label "$WORKTREE_NAME" --no-focus)
WS=$(jq -er '.result.workspace.workspace_id' <<<"$OPEN")
ROOT_TAB=$(jq -er '.result.tab.tab_id' <<<"$OPEN")
ROOT_PANE=$(jq -er '.result.root_pane.pane_id' <<<"$OPEN")
hd workspace report-metadata "$WS" --source writing-dev \
    --token "instance=$INSTANCE_ID" \
    --token "dashboard=http://127.0.0.1:$DASHBOARD_PORT" \
    --token "mcp=$MCP_URL" \
    --token "db=$DATABASE_NAME" >/dev/null

PANES=$(hd pane list --workspace "$WS")
SERVICES=$(jq -r '.result.panes[] | select(.label == "services") | .pane_id' <<<"$PANES" | head -n1)
if [ "$(jq '.result.panes | length' <<<"$PANES")" -eq 1 ]; then
    hd tab rename "$ROOT_TAB" main >/dev/null
    hd pane rename "$ROOT_PANE" info >/dev/null
    SERVICES=$(hd pane split "$ROOT_PANE" --direction right --ratio 0.5 --cwd "$WORKTREE_PATH" --no-focus | jq -er '.result.pane.pane_id')
    hd pane rename "$SERVICES" services >/dev/null
    SHELL_PANE=$(hd pane split "$ROOT_PANE" --direction down --ratio 0.6 --cwd "$WORKTREE_PATH" --no-focus | jq -er '.result.pane.pane_id')
    hd pane rename "$SHELL_PANE" shell >/dev/null
    CLAUDE=$(hd tab create --workspace "$WS" --cwd "$WORKTREE_PATH" --label claude --no-focus | jq -er '.result.root_pane.pane_id')
    CODEX=$(hd tab create --workspace "$WS" --cwd "$WORKTREE_PATH" --label codex --no-focus | jq -er '.result.root_pane.pane_id')
    command -v claude >/dev/null && hd pane run "$CLAUDE" claude >/dev/null
    command -v codex >/dev/null && hd pane run "$CODEX" codex >/dev/null
    cat > "$WORKTREE_PATH/.worktree-banner" <<BANNER

  writing · $WORKTREE_NAME
  Branch:   $BRANCH
  Dashboard: http://127.0.0.1:$DASHBOARD_PORT
  MCP:       $MCP_URL
  Database:  $DATABASE_NAME (local Postgres; npm run db:reset recreates it)
  Smoke:     PORT=$API_PORT npm run smoke

  From the Mac:  pdev ga browser $WORKTREE_NAME
  Stop servers:  ~/code/writing/bin/stop_worktree.sh $WORKTREE_NAME
  Delete slot:   ~/code/writing/bin/delete_worktree.sh $WORKTREE_NAME

BANNER
    hd pane run "$ROOT_PANE" "clear && cat .worktree-banner" >/dev/null
    hd tab focus "$ROOT_TAB" >/dev/null
fi

if ! port_open "$DASHBOARD_PORT"; then
    if [ -n "$SERVICES" ]; then
        echo "Starting the backend (port $API_PORT) and frontend (port $DASHBOARD_PORT)..."
        hd pane run "$SERVICES" "$MAIN_REPO/bin/start_worktree.sh $WORKTREE_NAME" >/dev/null
        for _ in $(seq 1 60); do port_open "$DASHBOARD_PORT" && break; sleep 1; done
        port_open "$DASHBOARD_PORT" || echo "Warning: server not listening yet; check the services pane."
    else
        echo "Warning: custom layout with no services pane; run bin/start_worktree.sh $WORKTREE_NAME yourself."
    fi
fi
echo "Herdr worktree ready: $WORKTREE_NAME  dashboard=http://127.0.0.1:$DASHBOARD_PORT  mcp=$MCP_URL"
