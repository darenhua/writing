# writing

An MCP server built with [Mastra](https://mastra.ai) that bridges a Claude Code session to a server-side research agent. The agent writes a **clarification** of the user's hackathon project: five fields (ideal user, user objective, problem, solution, subproblems) that mirror the user's own thinking.

## How it works

```
Claude Code (user)                         writing server (Mastra)
──────────────────                         ───────────────────────
/writing:clarify  ─▶ clarifier subagent ──MCP──▶ start_clarification ─▶ research agent turn
                      │   ▲                      reply_to_research   ─▶ research agent turn ...
                      │   └── questions ◀────────  (status needs_answers | complete)
                      └─ writing-chat CLI ──POST /evidence──▶ verbatim chat snapshots
                                                                │
                         browser ─▶ /dashboard ◀── clarifications, research trace, evidence
```

1. The `/writing:clarify` skill starts the plugin's `clarifier` subagent, so the long back-and-forth stays out of the main conversation.
2. The subagent can't see the main conversation, so it reads it with the `writing-chat` CLI, from the session transcript on disk.
3. It opens a clarification with a short brief. The research agent replies with questions.
4. For each round, the subagent searches the chat. The CLI uploads the supporting messages verbatim as evidence, so a model never retypes them. The subagent then answers each question, citing those evidence ids.
5. The agent saves fields as it goes. When it's done, it writes a compact report with its second skill and returns it. The subagent hands the report and a dashboard link back to the main conversation.

The server can't call into Claude Code, so each MCP call runs one agent turn and the whole conversation lives in the database. That makes each turn stateless.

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

The server listens on `127.0.0.1:4111`, or on `$PORT` when it is set. The MCP endpoint is:

```
http://127.0.0.1:4111/api/mcp/bridge/mcp
```

## Install the Claude Code plugin

The repo is also a plugin marketplace. The plugin bundles:

- the MCP server connection (`plugin/.mcp.json`)
- the `/writing:clarify` skill (`plugin/skills/clarify`)
- the `clarifier` subagent (`plugin/agents/clarifier.md`)
- the `writing-chat` CLI (`plugin/bin/writing-chat`). It has no dependencies. It reads `~/.claude/projects/<cwd>/<$CLAUDE_CODE_SESSION_ID>.jsonl` and supports `sessions`, `messages` (with `--grep`, `--role`, `--around`), `show` and `attach`.

```sh
claude plugin marketplace add darenhua/writing
claude plugin install writing@writing-marketplace --config username=<your-username>
```

Or inside Claude Code: `/plugin marketplace add darenhua/writing`, then `/plugin install writing@writing-marketplace`, which asks for a username. Change it later with `/plugin configure writing@writing-marketplace`.

The plugin connects to `http://127.0.0.1:4111/api/mcp/bridge/mcp`. To use another server, set `WRITING_MCP_URL` in the environment Claude Code starts from. The server must be reachable from the user's machine, so a shared server needs a public HTTPS URL.

Then, in a conversation about your project, run `/writing:clarify`.

## Accounts

There are no passwords yet. A username is the whole account: 2 to 32 letters, digits, `_` or `-`, matched case-insensitively. The first time a username is used, from Claude Code or the dashboard, the account is created. Everything stored is scoped to that user.

**In Claude Code**, the plugin sends the username from its settings as the `X-Username` header. Without the header (for example, a hand-added MCP server), tools take a `username` argument and Claude asks for it. When both are present the header wins, so a model can't switch accounts by passing another name.

**In the browser**, `/login` takes a username and sets a signed session cookie (HMAC over the user id, 90 days). `/dashboard` lists that user's clarifications. Each clarification page shows the five fields, the report and the research trace (see Tables). Tools return sign-in links of the form `/login?username=<name>&next=/dashboard/...`, so one click opens the right page. That's no weaker than the form, since the form needs only the username too.

Since a username is all it takes, anyone who knows yours can see your clarifications. Keep the server bound to localhost, or private, until there's real auth.

Data lives in SQLite at `data/app.db` in the checkout root, so each worktree slot has its own, alongside a generated `data/session-secret`. Override with `DATABASE_URL`, `DATA_DIR` and `SESSION_SECRET`. Set `PUBLIC_URL` when people reach the dashboard through a proxy, so links point at it.

## The research agent

`src/mastra/agent/` holds the agent and its parts:

- **`clarifier.ts`**: the Mastra agent. It uses `MASTER_MODEL`, default `vertex/gemini-4-neon`: Gemini 4 Neon on Vertex AI express mode, which needs `GOOGLE_VERTEX_API_KEY` in `.env` (see `.env.example`; on the pdev box `.env` is a symlink to `~/secret/.env`). Any Mastra model string also works, for example `anthropic/claude-opus-5-5` with `ANTHROPIC_API_KEY`. To bill Gemini to Google Cloud instead, set `MASTER_MODEL=vertex/<model>` with `GOOGLE_VERTEX_API_KEY` plus `GOOGLE_VERTEX_PROJECT` (calls then go to that project's `global` endpoint, where gemini-4-* is served; without a project, a key alone routes to us-central1, which doesn't serve it), or `GOOGLE_VERTEX_PROJECT` plus Application Default Credentials; `model.ts` builds that model with `@ai-sdk/google-vertex`. Gemini's thought summaries are requested and logged as "Thinking" in the trace.
- **`skills.ts`**: its two skills.
  - `clarify-project`: how to research and write the five fields as a mirror of the user's thinking, not a pitch.
  - `present-clarification`: the compact table report.
- **`tools.ts`**: its database tools: `read_clarification`, `write_field`, `set_title`, `ask_user_agent`, `complete` and `list_past_clarifications`. The user and clarification they act on come from server-set request context, never from the model.
- **`run.ts`**: one turn.
  - Rebuilds the prompt from the research log.
  - Runs the agent, writing every step to the trace as it happens: reasoning, text, each tool call and result, questions.
  - Returns `needs_answers` with question ids, `complete` with the report, or `failed`.
  - After `MAX_RESEARCH_ROUNDS` rounds of questions (default 6), it tells the agent to finish with what it has.

## MCP tools

| Tool | Called by | What it does |
| --- | --- | --- |
| `whoami` | anyone | The account (created on first use) and a dashboard sign-in link |
| `start_clarification` | clarifier subagent | Opens a clarification with a title and brief, then runs the first agent turn |
| `reply_to_research` | clarifier subagent | Answers questions by id, with `evidence_ids`, then runs the next turn |
| `get_clarification` | anyone | Status, fields and report of one clarification |
| `list_clarifications` | anyone | The user's clarifications with links |

Each takes an optional `username`, used only without the header. `POST /evidence` takes the per-research `evidence_token` that the tools return, so the CLI needs no username.

## Tables

- `users`: `id`, `username` (unique, case-insensitive)
- `clarifications`: `user_id`, `title`, `status` (`researching`, `needs_answers`, `complete` or `failed`), the five fields and `report`
- `research`: one research agent run per clarification for now. Its `field` column can later scope a run to one field. It also holds `status` and `evidence_token`.
- `research_events`: the run's sequential trace. Each row has an `actor` (`agent`, `user_agent` or `system`), a `kind` (`reasoning`, `text`, `tool_call`, `tool_result`, `question` or `answer`), an optional `field`, `content` and JSON `data`.
- `evidence`: verbatim chat snapshots uploaded by the CLI. An answer event can carry several (`event_id`), the way a chat message carries attachments.

The dashboard shows each run as a group chat:

- The research agent's messages and questions are on the left. Its thinking is collapsed, and tool calls are dim rows.
- "Your Claude" answers are on the right, with their evidence shown as quote cards.
- Each field links to just its part of the trace.

## Test

With the server running:

```sh
npm run smoke
```

- `npm run test:agent` runs the full clarification loop in-process with a scripted fake model and a throwaway database. It checks the trace, evidence, statuses and user isolation, and needs no API key or server.
- `npm run seed:demo` adds a demo clarification for user `demo` and prints its dashboard link.

`npm run smoke` checks the auth flow with Mastra's MCP client: a header creates a user, the same name returns the same user regardless of case, an argument works without a header, the header beats the argument, and a call with neither fails with a message telling Claude what to do.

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
  index.ts            Mastra instance: MCP server, X-Username mapping, dashboard routes
  db.ts               SQLite connection, tables and user-scoped queries
  identity.ts         resolves the caller from the header or argument; dashboard links
  session.ts          signed session cookies
  agent/              research agent, its skills, tools and turn runner
  evidence-route.ts   POST /evidence for the CLI
  dashboard/          /login, /logout, /dashboard pages, research trace view
  mcp/bridge.ts       MCPServer that exposes only the listed tools
  tools/              whoami and the clarification tools
.claude-plugin/       marketplace.json
plugin/               the Claude Code plugin: plugin.json, .mcp.json, skills/clarify, agents/clarifier.md, bin/writing-chat
scripts/              smoke test, agent loop test with a fake model, demo seed
scripts/smoke.ts    auth flow test with an MCP client
data/app.db         the database (git-ignored)
```

## Not done yet

- Real auth: usernames aren't verified, so anyone who can reach the server can act as any user. Keep it bound to localhost.
- A run with a real model: the agent loop is only tested with a scripted fake model so far.
- Research runs per field (the schema allows it).
- TLS and a public URL, for example with Caddy.
- A systemd service.

## Worktree slots

Each slot is a git worktree with its own Mastra server, so its own studio and MCP endpoint. Slot N listens on port 4120+N, so slot-1's endpoint is `http://127.0.0.1:4121/api/mcp/bridge/mcp`. Slots open as native Herdr worktrees under this checkout's workspace.

```sh
pdev ga create slot-1        # from the Mac: worktree, dependencies, Herdr layout, server
pdev ga browser slot-1       # open slot-1's studio in a testing Chrome on the Mac
pdev ga status               # list slots and whether their servers are up
bin/list_worktrees.sh        # the same, on the VM
```

`pdev ga` runs the scripts in `bin/`. Worktrees live in `~/code/writing-worktrees`.
