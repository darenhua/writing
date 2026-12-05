# writing

An MCP server built with [Mastra](https://mastra.ai) that bridges a Claude Code session to a server-side research agent. The agent writes a **clarification** of the user's hackathon project: five fields (ideal user, user objective, problem, solution, subproblems) that mirror the user's own thinking.

## How it works

There are two ways in. Both use the same username and end on the same dashboard.

```
Plugin (back-and-forth, reports back)              writing server (Mastra)
─────────────────────────────────────              ───────────────────────
/writing:clarify ─▶ clarifier subagent
                    └─ writing-chat CLI ──HTTP /v1──▶ start / reply ─▶ agent turn (background)
                         │   ▲                        status       ◀─ needs_answers | complete
                         │   └── questions, report
                         └── POST /evidence ─────────▶ verbatim chat snapshots

MCP (fire and forget)
any MCP client ──/mcp──▶ clarify_project ─▶ autonomous run (background, no questions)
                ◀─ story_url right away

browser ─▶ /stories, /research ◀── clarifications, research log, evidence
```

**Plugin (`/writing:clarify`).**

1. The skill starts the plugin's `clarifier` subagent, so the back-and-forth stays out of the main conversation.
2. The subagent reads the main conversation with the `writing-chat` CLI, from the session transcript on disk.
3. It opens a clarification with a short brief through the CLI.
4. For each round of the research agent's questions, it searches the chat. It uploads the supporting messages verbatim as evidence, then answers each question citing those evidence ids.
5. When the agent completes, the subagent hands the report and the story link back to the main conversation.

**MCP (`clarify_project`).** For any MCP client.

1. Claude sends the relevant context from the conversation once.
2. The tool returns the story link immediately.
3. The research agent then works without asking questions, and the result appears on the dashboard. The tool never returns results itself, so it doesn't block the session.

**Turns run in the background.** Every agent turn runs in the background on the server. The conversation lives in the database, so each turn is stateless. The CLI waits for a turn by polling its status, up to about 100 s per command so it fits in a Bash call. A turn interrupted by a server restart is marked failed.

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

The repo is also a plugin marketplace. The plugin bundles:

- the `/writing:clarify` skill (`plugin/skills/clarify`)
- the `clarifier` subagent (`plugin/agents/clarifier.md`), which may only use Bash
- the `writing-chat` CLI (`plugin/bin/writing-chat`), which has no dependencies. It reads `~/.claude/projects/<cwd>/<$CLAUDE_CODE_SESSION_ID>.jsonl` (`sessions`, `messages`, `show`) and talks to the server (`whoami`, `start`, `status`, `attach`, `reply`). Run `writing-chat --help` for details.

The plugin does not add an MCP server.

```sh
claude plugin marketplace add darenhua/writing
claude plugin install writing@writing-marketplace --config username=<your-username>
```

Or inside Claude Code: `/plugin marketplace add darenhua/writing`, then `/plugin install writing@writing-marketplace`, which asks for a username. Change it later with `/plugin configure writing@writing-marketplace`.

The CLI reads that username through `claude plugin configure writing@writing-marketplace --json`. You can override it with `--username` or `WRITING_USERNAME`. It talks to `https://mcp.writing.52-8-99-85.sslip.io` unless `--server` or `WRITING_URL` says otherwise (for a worktree slot, `http://127.0.0.1:412N`).

Then, in a conversation about your project, run `/writing:clarify`.

## Use the MCP server directly

```sh
claude mcp add --transport http writing https://mcp.writing.52-8-99-85.sslip.io/mcp \
  --header "X-Username: <your-username>"
```

Then ask Claude to clarify your project. It calls `clarify_project`, gives you the story link and carries on. The clarification appears on the dashboard a few minutes later.

## Accounts

There are no passwords yet. A username is the whole account: 2 to 32 letters, digits, `_` or `-`, matched case-insensitively. The first time a username is used, from Claude Code or the dashboard, the account is created.

**Over MCP**, the plugin sends the username from its settings as the `X-Username` header, and `server.mcpOptions.setRequestAuth` turns it into the request's auth info. Without the header (for example, a hand-added MCP server), tools take a `username` argument and Claude asks for it. When both are present the header wins, so a model can't switch accounts by passing another name.

**In the browser**, `/login` is a single username field; it sets a signed session cookie (an HMAC over the user id, valid for 90 days) and returns you to the page you came from. `whoami` returns a one-click sign-in link (`/login?username=<name>&next=/stories`). That's no weaker than the form, since the form only needs the username too.

Since a username is all it takes, anyone who knows yours can act as you. Treat this as identification, not authentication, until real auth (OAuth) lands.

Data lives in SQLite at `data/app.db` in the checkout root, so each worktree slot has its own, next to a generated `data/session-secret`. A build with no git checkout uses `data/` under its working directory. Override with `DATABASE_URL`, `DATA_DIR` and `SESSION_SECRET`. Set `PUBLIC_URL` to the address people open the dashboard at, so sign-in links point there.

## The research agent

`src/mastra/agent/` holds the agent and its parts. The work is split in two:

- The **loop agent** (`clarifier.ts`) runs on a fast model. It holds the back-and-forth with the user's Claude over MCP (asking questions with `ask_user_agent` and getting answers and quotes back each turn) and does all the bookkeeping through its tools.
- The **advisor** (`advisor.ts`) is pure thinking: one call to a stronger, slower model with the whole research log. It returns an organized synthesis (draft fields, what's uncertain, what changed, what's still worth asking). It has no tools and never writes to the database; the loop agent decides what to save from it.

Files:

- **`model.ts`**: builds models from specs.
  - `vertex/<model>` is Gemini on Vertex AI: `GOOGLE_VERTEX_API_KEY` plus `GOOGLE_VERTEX_PROJECT`. Calls go to that project's `global` endpoint, the only place gemini-4-* is served; a key alone routes to us-central1. `GOOGLE_VERTEX_PROJECT` plus Application Default Credentials also works. Any other Mastra model string (such as `anthropic/claude-opus-5-5`) is passed through.
  - **Retries go through Mastra's model list** (`ModelWithRetries[]`). Each entry is retried with exponential backoff (1 s, 2 s, 4 s, capped at 10 s), then the next entry is tried. The loop uses `MASTER_MODEL` with `MASTER_MODEL_RETRIES` (default 1), then `MASTER_MODEL_FALLBACK` (default `vertex/gemini-3.5-flash`, or `none`). All calls use the `global` endpoint, which draws on worldwide shared capacity.
  - Our tier runs on shared capacity, which fails in two ways. A 429 is an error, so it is retried. A slow 200 is not: Vertex queues the request and answers much later. Measured on 2026-12-05: Gemini 4 Neon took 93–140 s and Carbon 220 s to return about 95 tokens, and flash took up to 40 s. So each request gets a first-output timeout (`MASTER_MODEL_TIMEOUT_MS`, default 20 s; advisor `ADVISOR_TIMEOUT_MS`, default 120 s). When it passes, the request is aborted with a retryable `ModelQueueTimeoutError`.
  - Thought summaries (`includeThoughts`) are always requested and logged as "Thinking" in the trace. The loop uses `MASTER_THINKING_LEVEL`, default `low` (turns of about 3–7 s). `low` often returns no thought summary, though the agent's plain-text reasoning is still logged. `medium` returns a summary more often but takes about 6–11 s per turn.
- **`clarifier.ts`**: the loop agent, on `MASTER_MODEL` (default `vertex/gemini-3.8-flash`). The `clarify-project` guide is part of its instructions, so a turn doesn't spend a model call loading it. The agent is told to make all of a turn's tool calls in one response and to keep it short, because response length sets latency (about 60–100 output tokens/s).
- **`advisor.ts`**: `consultAdvisor()`, one streamed call to `ADVISOR_MODEL` (default `vertex/gemini-4-neon`) with one retry. If it still has no answer, the loop model gives the advice instead, and the tool result says so.
- **`skills.ts`**: two skills.
  - `clarify-project`: how to research and write the five fields as a mirror of the user's thinking, not a pitch. It is inlined in the instructions and also loadable.
  - `present-clarification`: the compact table report.
- **`tools.ts`**: the loop agent's tools: `read_clarification`, `write_field`, `set_title`, `ask_user_agent`, `consult_advisor` (at most 2 per research run; the result includes the advisor's thought summary), `complete` and `list_past_clarifications`. The user and clarification they act on come from server-set request context, never from the model.
- **`run.ts`**: one turn.
  - Rebuilds the prompt from the research log.
  - Streams the agent, writing every step to the trace as it happens: reasoning, text, each tool call and result, questions.
  - Stops right after `ask_user_agent` or `complete`.
  - Returns `needs_answers` with question ids, `complete` with the report, or `failed`.
  - After `MAX_RESEARCH_ROUNDS` rounds of questions (default 6), it tells the agent to finish with what it has.

Live checks (they need `.env`):

- `npm run check:model` makes one call to the loop model.
- `npm run check:turn` runs a realistic first turn in a throwaway database and prints per-call timing, tokens, the trace and the questions. Add `-- --advise` to also answer those questions with quotes and time one advisor call.

## MCP tools

| Tool | What it does |
| --- | --- |
| `whoami` | The account (created on first use) and a dashboard sign-in link |
| `clarify_project` | Starts an autonomous clarification from `title` and `context`, and returns `story_url` immediately. It never returns the result |
| `get_clarification` | Status, fields and report of one clarification |
| `list_clarifications` | The user's clarifications with links |

Each takes an optional `username`, used only without the `X-Username` header.

## CLI API

The HTTP API the CLI uses. Every request needs the `X-Username` header.

| Route | What it does |
| --- | --- |
| `GET /v1/whoami` | The account |
| `POST /v1/clarifications` `{title, brief}` | Starts an interactive clarification; returns 202 with `research_id` |
| `GET /v1/research/<id>` | `running`, `needs_answers` (open questions and an evidence upload token), `complete` (report, fields) or `failed` (error) |
| `POST /v1/research/<id>/answers` `{answers: [{question_id, answer, evidence_ids?}]}` | Answers the open questions; returns 202 and starts the next turn |
| `POST /evidence` `{token, messages}` | Verbatim chat snapshots for a run, authorized by its upload token |

## Tables

- `users`: `id`, `username` (unique, case-insensitive)
- `clarifications`: `user_id`, `title`, `status` (`researching`, `needs_answers`, `complete` or `failed`), the five fields and `report`
- `research`: one research agent run per clarification for now. Its `mode` is `interactive` (CLI: the user's Claude answers questions) or `autonomous` (MCP: no questions). Its `field` column can later scope a run to one field. It also holds `status` and `evidence_token`.
- `research_events`: the run's sequential trace. Each row has an `actor` (`agent`, `user_agent` or `system`), a `kind` (`reasoning`, `text`, `tool_call`, `tool_result`, `question` or `answer`), an optional `field`, `content` and JSON `data`.
- `evidence`: verbatim chat snapshots uploaded by the CLI. An answer event can carry several (`event_id`), the way a chat message carries attachments.

The dashboard is plain HTML (no colors, no client scripts). A sidebar has **Stories**, **Research** and a **Log in** / **Log out** button. Every page needs a signed-in user and otherwise sends you to `/login` and back.

| Page | Shows |
| --- | --- |
| `/stories` | The user's clarifications (stories): title, status, number of research runs, last update |
| `/stories/<id>` | The five fields, each with a "Why" link into the research log filtered to that field; the report; the story's research runs |
| `/research` | Every research run: its story (linked), the fields it covers, status, rounds of questions, quotes, start time |
| `/research/<id>` | The run as a chat: the research agent's messages and numbered questions on the left, "Your Claude" answers on the right with their quoted evidence attached, and collapsed thinking and tool calls in between. `?field=` shows one field's part |

Old `/dashboard` links redirect to `/stories`.

## Test

With the server running:

```sh
npm run smoke
```

- `npm run test:agent` runs the full clarification loop in-process with a scripted fake model and a throwaway database. It checks the trace, evidence, statuses and user isolation, and needs no API key or server.
- `npm run seed:demo` adds a demo clarification for user `demo` and prints its dashboard link.

`npm run smoke` checks the auth flow end to end against the running server (set `PORT` for a slot):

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
  index.ts            Mastra instance: MCP server, X-Username mapping, dashboard routes
  db.ts               SQLite connection, tables and user-scoped queries
  identity.ts         resolves the caller from the header or argument; dashboard links
  session.ts          signed session cookies
  agent/              research agent, its skills, tools and turn runner
  evidence-route.ts   POST /evidence for the CLI
  dashboard/          /login, /logout, /stories and /research pages
  mcp/bridge.ts       MCPServer that exposes only the listed tools
  tools/              whoami and the clarification tools
.claude-plugin/       marketplace.json
plugin/               the Claude Code plugin: plugin.json, .mcp.json, skills/clarify, agents/clarifier.md, bin/writing-chat
scripts/              smoke test, agent loop test with a fake model, demo seed
data/app.db         the database (git-ignored)
```

## Production

Production runs on the shared pdev apps host behind Caddy, at `https://mcp.writing.52-8-99-85.sslip.io/mcp` (the older `https://mcp.52-8-99-85.sslip.io/mcp` still works). The user dashboard is on the same host: `https://mcp.writing.52-8-99-85.sslip.io/stories` (sign in at `/login`). The admin dashboard (Mastra Studio) is at `https://dashboard.writing.52-8-99-85.sslip.io/`, with no login. The manual **Release** workflow deploys both. `pdev-app.json` tells the host how to build, run and publish the server. See [infra/README.md](infra/README.md).

## Not done yet

- Real auth: usernames identify people but aren't verified, so the public `/mcp` endpoint is still effectively unauthenticated. Next: OAuth per the MCP authorization spec.
- Sign-in links from the MCP tools use `PUBLIC_URL`. Production needs `PUBLIC_URL=https://mcp.writing.52-8-99-85.sslip.io` in the secret `pdev/writing/app`; without it the links point at `127.0.0.1`.
- Production storage: the server writes SQLite under `data/`. On the host, set `DATA_DIR` (or `DATABASE_URL`) to a path that survives deploys, or move to the Postgres database the deploy already provides.
- A run with a real model: the agent loop is only tested with a scripted fake model so far.
- Research runs per field (the schema allows it).

## Worktree slots

Each slot is a git worktree with its own Mastra server, so its own studio and MCP endpoint. Slot N listens on port 4120+N, so slot-1's endpoint is `http://127.0.0.1:4121/api/mcp/bridge/mcp`. Slots open as native Herdr worktrees under this checkout's workspace.

```sh
pdev ga create slot-1        # from the Mac: worktree, dependencies, Herdr layout, server
pdev ga browser slot-1       # open slot-1's studio in a testing Chrome on the Mac
pdev ga status               # list slots and whether their servers are up
bin/list_worktrees.sh        # the same, on the VM
```

`pdev ga` runs the scripts in `bin/`. Worktrees live in `~/code/writing-worktrees`.
