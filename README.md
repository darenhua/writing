# writing

An MCP server built with [Mastra](https://mastra.ai) that connects a Claude Code session to the writing server. This part adds accounts: a person picks a username once, and everything the server stores is scoped to it, both over MCP and on a small web dashboard.

## Requirements

- Node 22 or later

## Setup

```sh
npm install
```

## Run

```sh
npm run dev      # dev server with file watching and the Mastra playground
npm run build    # production build into .mastra/output
npm start        # run the production build
```

The server listens on `127.0.0.1:4111`, or on `$HOST`/`$PORT` when they are set. The MCP endpoint is:

```
http://127.0.0.1:4111/api/mcp/bridge/mcp
```

## Install the Claude Code plugin

The repo is also a plugin marketplace. The plugin connects Claude Code to the MCP server and sends your username with every request.

```sh
claude plugin marketplace add darenhua/writing
claude plugin install writing@writing-marketplace --config username=<your-username>
```

Or inside Claude Code: `/plugin marketplace add darenhua/writing`, then `/plugin install writing@writing-marketplace`, which asks for a username. Change it later with `/plugin configure writing@writing-marketplace`.

The plugin connects to `http://127.0.0.1:4111/api/mcp/bridge/mcp`. To use another server, set `WRITING_MCP_URL` in the environment Claude Code starts from (for a worktree slot, `http://127.0.0.1:412N/api/mcp/bridge/mcp`).

## Accounts

There are no passwords yet. A username is the whole account: 2 to 32 letters, digits, `_` or `-`, matched case-insensitively. The first time a username is used, from Claude Code or the dashboard, the account is created.

**Over MCP**, the plugin sends the username from its settings as the `X-Username` header, and `server.mcpOptions.setRequestAuth` turns it into the request's auth info. Without the header (for example, a hand-added MCP server), tools take a `username` argument and Claude asks for it. When both are present the header wins, so a model can't switch accounts by passing another name.

**In the browser**, `/login` takes a username and sets a signed session cookie: an HMAC over the user id, valid for 90 days. `/dashboard` shows that account; clarifications will be listed there once they ship. `whoami` returns a one-click sign-in link (`/login?username=<name>&next=/dashboard`). That's no weaker than the form, since the form only needs the username too.

Since a username is all it takes, anyone who knows yours can act as you. Treat this as identification, not authentication, until real auth (OAuth) lands.

Data lives in SQLite at `data/app.db` in the checkout root, so each worktree slot has its own, next to a generated `data/session-secret`. A build with no git checkout uses `data/` under its working directory. Override with `DATABASE_URL`, `DATA_DIR` and `SESSION_SECRET`. Set `PUBLIC_URL` to the address people open the dashboard at, so sign-in links point there.

## Tools

| Tool | Input | Returns |
| --- | --- | --- |
| `whoami` | `username?`, only used without the header | `user_id`, `username`, `created_at`, `source` (`header` or `argument`), `dashboard_url` |

## Test

With the server running:

```sh
npm run smoke
```

It checks the auth flow end to end against the running server (set `PORT` for a slot):

- Over MCP:
  - the header creates a user
  - the same name in any case returns the same user
  - an argument works without the header
  - the header beats the argument
  - a call with neither fails with a message telling Claude what to do
- In the browser:
  - signed-out redirect
  - bad usernames rejected
  - login reaches the same account as MCP
  - the one-click link works
  - redirects never leave the site
  - a forged cookie is refused
  - logout clears the session

## MCP Inspector

The server speaks the 2026-07-28 MCP spec. It also has `legacy: 'stateless'` turned on, so 2025-era clients such as MCP Inspector, VS Code and Cursor can list and call tools.

From the command line:

```sh
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:4111/api/mcp/bridge/mcp \
  --transport http --method tools/call --tool-name whoami --tool-arg username=alice
```

To use the web UI on a remote box, tunnel its ports from your laptop:

```sh
ssh -L 6274:localhost:6274 -L 6277:localhost:6277 ubuntu@<host>
```

Run `npx @modelcontextprotocol/inspector` on the box, then open the printed URL, including its token, on your laptop. Choose **Streamable HTTP**, enter the endpoint above, and click **Connect**.

## Layout

```
src/mastra/
  index.ts          Mastra instance: MCP server, X-Username mapping, dashboard routes
  db.ts             SQLite connection and the users table
  identity.ts       resolves the caller from the header or argument; sign-in links
  session.ts        signed session cookies
  dashboard/        /login, /logout and /dashboard
  mcp/bridge.ts     MCPServer that exposes only the listed tools
  tools/whoami.ts   the whoami tool
.claude-plugin/     marketplace.json
plugin/             the Claude Code plugin: plugin.json (username setting) and .mcp.json
scripts/smoke.ts    auth flow test, over MCP and in the browser
```

## Production

Production runs on the shared pdev apps host behind Caddy, at `https://mcp.writing.52-8-99-85.sslip.io/mcp` (the older `https://mcp.52-8-99-85.sslip.io/mcp` still works). Its admin dashboard (Mastra Studio) is at `https://dashboard.writing.52-8-99-85.sslip.io/`, with no login. The manual **Release** workflow deploys both. `pdev-app.json` tells the host how to build, run and publish the server. See [infra/README.md](infra/README.md).

## Not done yet

- Real auth: usernames identify people but aren't verified, so the public `/mcp` endpoint is still effectively unauthenticated. Next: OAuth per the MCP authorization spec.
- Production routes only `/mcp` and `/health` on the MCP host, so `/login` and `/dashboard` are reachable only through the dashboard host, where Mastra Studio also lives. Give them a route of their own before sharing sign-in links.
- Production storage: the server writes SQLite under `data/`. On the host, set `DATA_DIR` (or `DATABASE_URL`) to a path that survives deploys, or move to the Postgres database the deploy already provides.

## Worktree slots

Each slot is a git worktree with its own Mastra server, so its own studio and MCP endpoint. Slot N listens on port 4120+N, so slot-1's endpoint is `http://127.0.0.1:4121/api/mcp/bridge/mcp`. Slots open as native Herdr worktrees under this checkout's workspace.

```sh
pdev ga create slot-1        # from the Mac: worktree, dependencies, Herdr layout, server
pdev ga browser slot-1       # open slot-1's studio in a testing Chrome on the Mac
pdev ga status               # list slots and whether their servers are up
bin/list_worktrees.sh        # the same, on the VM
```

`pdev ga` runs the scripts in `bin/`. Worktrees live in `~/code/writing-worktrees`.
