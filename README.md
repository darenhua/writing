# writing

A hello world MCP server built with [Mastra](https://mastra.ai). It exposes one tool, `hello`, over Streamable HTTP.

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

Clients see the tool as `bridge_hello`. Its input is `{ "name": string }`, with `name` defaulting to `"world"`, and it returns `{ "message": "Hello, <name>!" }`.

## Test

With the server running:

```sh
npm run smoke
```

This connects with Mastra's MCP client, lists the tools and calls `hello`.

## MCP Inspector

The server speaks the 2026-07-28 MCP spec. It also has `legacy: 'stateless'` turned on, so 2025-era clients such as MCP Inspector, VS Code and Cursor can list and call tools.

From the command line:

```sh
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:4111/api/mcp/bridge/mcp \
  --transport http --method tools/call --tool-name hello --tool-arg name=world
```

To use the web UI on a remote box, tunnel its ports from your laptop:

```sh
ssh -L 6274:localhost:6274 -L 6277:localhost:6277 ubuntu@<host>
```

Run `npx @modelcontextprotocol/inspector` on the box, then open the printed URL, including its token, on your laptop. Choose **Streamable HTTP**, enter the endpoint above, and click **Connect**.

## Layout

```
src/mastra/
  index.ts          Mastra instance; registers the MCP server
  mcp/bridge.ts     MCPServer that exposes only the listed tools
  tools/hello.ts    the hello tool
scripts/smoke.ts    end-to-end test with an MCP client
```

## Production

Production runs on the shared pdev apps host behind Caddy, at `https://mcp.writing.52-8-99-85.sslip.io/mcp` (the older `https://mcp.52-8-99-85.sslip.io/mcp` still works). Its admin dashboard (Mastra Studio) is at `https://dashboard.writing.52-8-99-85.sslip.io/` behind basic auth (user `daren`, password in Secrets Manager `pdev/writing/dashboard`). The manual **Release** workflow deploys both. `pdev-app.json` tells the host how to build, run and publish the server. See [infra/README.md](infra/README.md).

## Not done yet

- Auth: there is no `server.auth`, and the public `/mcp` endpoint is unauthenticated. Next: OAuth per the MCP authorization spec.

## Worktree slots

Each slot is a git worktree with its own Mastra server, so its own studio and MCP endpoint. Slot N listens on port 4120+N, so slot-1's endpoint is `http://127.0.0.1:4121/api/mcp/bridge/mcp`. Slots open as native Herdr worktrees under this checkout's workspace.

```sh
pdev ga create slot-1        # from the Mac: worktree, dependencies, Herdr layout, server
pdev ga browser slot-1       # open slot-1's studio in a testing Chrome on the Mac
pdev ga status               # list slots and whether their servers are up
bin/list_worktrees.sh        # the same, on the VM
```

`pdev ga` runs the scripts in `bin/`. Worktrees live in `~/code/writing-worktrees`.
