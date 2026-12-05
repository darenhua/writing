#!/bin/bash
# Shared helpers for writing's worktree slots. Each slot is a git worktree with its own
# Mastra server (dev server + MCP endpoint) on its own port, opened as a native Herdr worktree.

MAIN_REPO="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --path-format=absolute --git-common-dir)"
MAIN_REPO="$(dirname "$MAIN_REPO")"
WORKTREE_BASE="${WRITING_WORKTREE_BASE:-$HOME/code/writing-worktrees}"
HERDR_SESSION_NAME="${PDEV_HERDR_SESSION:-org}"
# pdev gives each project its own block of 100 ports (writing 4120, the next project 4220, ...).
# Only new slots use it: existing slots keep the absolute ports in their .worktree-instance.
PORT_BASE="${PDEV_PORT_BASE:-4120}"

hd() { herdr --session "$HERDR_SESSION_NAME" "$@"; }

valid_name() {
    [[ "$1" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Error: invalid worktree name '$1'." >&2; exit 1; }
}

worktree_path() { printf '%s/%s\n' "$WORKTREE_BASE" "$1"; }

# slot-N gets instance N; other names get the lowest free instance from 10 up.
allocate_instance() {
    local name="$1" used n
    used=$(cat "$WORKTREE_BASE"/*/.worktree-instance 2>/dev/null | sed -n 's/^INSTANCE_ID=//p')
    if [[ "$name" =~ ^slot-([0-9]+)$ ]] && (( BASH_REMATCH[1] >= 1 && BASH_REMATCH[1] <= 9 )); then
        n=${BASH_REMATCH[1]}
        if ! grep -qx "$n" <<<"$used"; then echo "$n"; return; fi
    fi
    for n in $(seq 10 49); do grep -qx "$n" <<<"$used" || { echo "$n"; return; }; done
    echo "Error: no free worktree instance." >&2; exit 1
}

load_instance() {
    local path
    path=$(worktree_path "$1")
    [ -f "$path/.worktree-instance" ] || { echo "Error: '$1' is not a writing worktree (no $path/.worktree-instance)." >&2; exit 1; }
    # shellcheck disable=SC1091
    source "$path/.worktree-instance"
    WORKTREE_PATH="$path"
    MCP_URL="http://127.0.0.1:${DASHBOARD_PORT}/api/mcp/bridge/mcp"
}

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
