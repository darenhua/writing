#!/bin/bash
# open_worktree.sh <name> — opens the worktree's dashboard in a VM Chrome on the VM desktop,
# with its own profile and debug port (for agents). From the Mac use: pdev ga browser <name>.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/worktree-lib.sh"
[ $# -eq 1 ] || { echo "Usage: $0 <name>"; exit 1; }
valid_name "$1"; load_instance "$1"
CHROME="${PROJECT_CHROME_BIN:-}"
[ -x "$CHROME" ] || CHROME=$(command -v google-chrome-stable || command -v chromium || true)
[ -n "$CHROME" ] || { echo "Error: no Chrome on the VM."; exit 1; }
PROFILE="$HOME/.cache/writing-chrome/$WORKTREE_NAME"
mkdir -p "$PROFILE"
DISPLAY="${DISPLAY:-:99}" setsid "$CHROME" --user-data-dir="$PROFILE" \
    --remote-debugging-port="$CHROME_DEBUG_PORT" --no-first-run --no-default-browser-check \
    "http://127.0.0.1:$DASHBOARD_PORT" >/dev/null 2>&1 < /dev/null &
echo "Opened $WORKTREE_NAME in VM Chrome (debug port $CHROME_DEBUG_PORT): http://127.0.0.1:$DASHBOARD_PORT"
