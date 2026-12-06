#!/bin/bash
# Shared helpers for writing's worktree slots. Each slot is a git worktree with its own
# backend (MCP + REST API, on API_PORT), web frontend (on DASHBOARD_PORT) and database
# (writing_slotN in the shared local Postgres), opened as a native Herdr worktree.

MAIN_REPO="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --path-format=absolute --git-common-dir)"
MAIN_REPO="$(dirname "$MAIN_REPO")"
WORKTREE_BASE="${WRITING_WORKTREE_BASE:-$HOME/code/writing-worktrees}"
HERDR_SESSION_NAME="${PDEV_HERDR_SESSION:-org}"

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
    API_PORT="${API_PORT:-$((4170 + INSTANCE_ID))}" # slots created before the backend split
    DATABASE_NAME="${DATABASE_NAME:-writing_slot$INSTANCE_ID}"
    MCP_URL="http://127.0.0.1:${API_PORT}/mcp"
}

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# ---- slot databases: one per slot in the main checkout's Postgres container ----
# pdev passes PDEV_POSTGRES_URL (RDS); slots never use it. Dev databases are local.

PG_HOSTPORT="127.0.0.1:55440"
slot_postgres_url() { printf 'postgres://writing:writing@%s/%s\n' "$PG_HOSTPORT" "$1"; }

compose() { docker compose -f "$MAIN_REPO/docker-compose.yml" "$@"; }
psql_admin() { compose exec -T postgres psql -v ON_ERROR_STOP=1 -U writing -d postgres -Atq "$@"; }

ensure_postgres() {
    compose up -d --wait postgres >/dev/null 2>&1 || { echo "Error: could not start the local Postgres (docker compose up postgres)." >&2; exit 1; }
}

valid_db_name() {
    [[ "$1" =~ ^writing_slot[0-9]+$ ]] || { echo "Error: refusing database name '$1'." >&2; exit 1; }
}

create_slot_db() {
    valid_db_name "$1"
    ensure_postgres
    if [ -z "$(psql_admin -c "SELECT 1 FROM pg_database WHERE datname = '$1'")" ]; then
        psql_admin -c "CREATE DATABASE $1"
        echo "Created database $1."
    fi
}

drop_slot_db() {
    valid_db_name "$1"
    ensure_postgres
    psql_admin -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)"
    echo "Dropped database $1."
}

# write_slot_env <worktree path> <database>: POSTGRES_URL for the slot's own database,
# then every other key of the main checkout's .env (GOOGLE_VERTEX_*, ...).
write_slot_env() {
    local path="$1" db="$2"
    {
        echo "# Written by bin/create_worktree.sh: this slot's own database. Never point it at prod."
        echo "POSTGRES_URL=$(slot_postgres_url "$db")"
        if [ -f "$MAIN_REPO/.env" ]; then
            grep -vE '^[[:space:]]*(export[[:space:]]+)?(POSTGRES_URL|PDEV_POSTGRES_URL|DATABASE_URL|PORT|WEB_PORT|PUBLIC_URL)=' "$MAIN_REPO/.env" || true
        fi
    } > "$path/.env"
}

# The slot's Claude context (gitignored).
write_slot_claude_md() {
    local path="$1" db="$2"
    cat > "$path/CLAUDE.local.md" <<CLAUDE
# This worktree slot

- Your database is \`$db\` in the local Docker Postgres (POSTGRES_URL in .env). Never touch prod \`writing\` (RDS).
- Backend (MCP + /api/v1): http://127.0.0.1:$API_PORT/mcp. Dashboard: http://127.0.0.1:$DASHBOARD_PORT.
- Schema changes: edit src/domain/db/schema.ts, run \`npm run db:generate\`, read the SQL, restart. \`npm run db:reset\` recreates this slot's database.
CLAUDE
}
