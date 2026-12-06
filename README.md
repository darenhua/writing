# writing

A backend that bridges a Claude Code session to a server-side research agent, over MCP. The agent writes a **clarification** of the user's hackathon project: five fields (ideal user, user objective, problem, solution, subproblems) that mirror the user's own thinking.

## How it works

There are two ways in, both with the same username:

```
Claude Code (user)                               writing backend (Hono, one process)
──────────────────                               ───────────────────────────────────
/writing:clarify ─▶ clarifier subagent ─▶ writing-chat CLI ──/api/v1/cli──▶ start / reply: record input,
  (plugin)              │   ▲              (X-Username)                     queue a turn, return 202
                        │   └── questions/report ◀── status --wait ◀──────  (holds ≤25 s per request)
                        └─ writing-chat attach ──/api/v1/evidence──▶ verbatim chat snapshots
                                                                             │
any MCP client ──/mcp──▶ clarify_project ─▶ autonomous run, returns a link   ▼
                                                     turn worker ─▶ research agent (Mastra)
browser ─▶ web frontend (static) ──/api/v1──▶ same backend ◀──────────────── Postgres
```

**Interactive, through the plugin (`/writing:clarify`):**

1. The `/writing:clarify` skill starts the plugin's `clarifier` subagent, so the long back-and-forth stays out of the main conversation. The subagent has only Bash; the plugin adds no MCP server.
2. The subagent can't see the main conversation, so it reads it with the `writing-chat` CLI, from the session transcript on disk.
3. `writing-chat start` opens a clarification with a short brief. The server queues the research agent's turn and answers at once; the CLI then waits for the turn (each status request holds up to 25 s, and the CLI keeps asking for up to about 100 s, which fits one Bash call).
4. For each round, the subagent searches the chat. `writing-chat attach` uploads the supporting messages verbatim as evidence, so a model never retypes them. `writing-chat reply` answers each question, citing those evidence ids, and waits again.
5. The agent saves fields as it goes. When it's done, it writes a compact report with its second skill. The subagent hands the report and the story link back to the main conversation.

**Fire-and-forget, over MCP (`clarify_project`):** Claude sends the conversation's context once, and the tool returns the story link at once. The research agent then works without asking questions (an *autonomous* run) and the result appears on the dashboard. If the agent stops early it gets one nudge to finish; then the run fails rather than waiting for answers nobody will give.

The server can't call into Claude Code, so the whole conversation lives in the database and each agent turn is stateless. Turns run in the backend's worker, not inside requests: a turn can take minutes (the advisor alone can take two), longer than a client will hold a request open.

### Processes

| Process | Code | Dev | Production |
| --- | --- | --- | --- |
| Backend: MCP (`/mcp`), REST API (`/api/v1`, with the CLI's `/api/v1/cli`), turn worker | `src/server.ts` | `127.0.0.1:4111` | `mcp.writing.<domain>`, and `/api/*` on `web.writing.<domain>` |
| Web frontend: the user dashboard, static files | `web/` | `127.0.0.1:4112`, forwards `/api` to the backend | `web.writing.<domain>` |
| Mastra Studio: admin view of the agent | `src/mastra/index.ts` | `npm run studio`, `127.0.0.1:4113` | `dashboard.writing.<domain>` |

All three share the domain layer in `src/domain/`: the Drizzle schema, migrations, and every query. The REST API and the MCP tools call only that layer, and the research agent's tools do too.

## Requirements

- Node 22 or later
- Docker, for the local Postgres

## Setup

```sh
npm install
cp .env.example .env   # POSTGRES_URL points at the local Postgres; add Vertex settings for real turns
npm run db:up          # Postgres 17 on 127.0.0.1:55440, database writing_main
```

## Run

```sh
npm run dev      # backend on :4111 and frontend on :4112, with file watching
npm run studio   # Mastra Studio on :4113 (optional)
npm run build    # production build: dist/server.mjs, web/dist/app.js, .mastra/output (Studio)
npm start        # run the built backend
```

The backend applies pending migrations when it boots, so `npm run dev` on a fresh database creates the tables. It listens on `127.0.0.1:4111`, or on `$HOST`/`$PORT`. The MCP endpoint is:

```
http://127.0.0.1:4111/mcp
```

Open the dashboard at `http://127.0.0.1:4112`. The frontend server forwards `/api/*` to the backend, the way Caddy does in production, so the session cookie is same-origin in both.

## Database

Postgres everywhere: local Docker in dev (`docker-compose.yml`), RDS in production. The app reads only `POSTGRES_URL`.

| Where | Database |
| --- | --- |
| Main checkout | `writing_main` in the local container |
| Worktree slot N | `writing_slotN` in the same container |
| Production | RDS `writing` (pdev injects `POSTGRES_URL`) |

The schema lives in `src/domain/db/schema.ts`. To change it:

1. Edit `schema.ts`.
2. `npm run db:generate` writes `drizzle/00NN_*.sql` and its snapshot. Read the SQL.
3. Restart the backend; it applies the migration (under a Postgres advisory lock, so two processes booting together are safe).
4. Commit the schema, the SQL and `drizzle/meta/` together. In production, pressing Release is what applies it.

A migration must work with the previous release too, because a rollback runs the old code on the new schema: add columns as nullable or defaulted, and drop them a release later.

- `npm run db:reset` drops and recreates this checkout's own database (the one in `POSTGRES_URL`). It refuses anything not on loopback.
- `npm run db:studio` opens Drizzle Studio.
- Two branches that each generate `000N` conflict in `drizzle/meta/_journal.json`. Rebase, delete your branch's generated files, run `db:generate` again, then `db:reset` in your slot.

## Install the Claude Code plugin

The repo is also a plugin marketplace. The plugin bundles:

- the `/writing:clarify` skill (`plugin/skills/clarify`)
- the `clarifier` subagent (`plugin/agents/clarifier.md`), which has only Bash
- the `writing-chat` CLI (`plugin/bin/writing-chat`). It has no dependencies. It reads `~/.claude/projects/<cwd>/<$CLAUDE_CODE_SESSION_ID>.jsonl` (`sessions`, `messages` with `--grep`, `--role`, `--around`, `show`, `attach`) and talks to the research agent (`whoami`, `start`, `status`, `reply`).

The plugin adds no MCP server.

```sh
claude plugin marketplace add darenhua/writing
claude plugin install writing@writing-marketplace --config username=<your-username>
```

Or inside Claude Code: `/plugin marketplace add darenhua/writing`, then `/plugin install writing@writing-marketplace`, which asks for a username. Change it later with `/plugin configure writing@writing-marketplace`.

The CLI talks to `https://web.writing.52-8-99-85.sslip.io` (production, where `/api/*` reaches the backend). To use another server, set `WRITING_URL` in the environment Claude Code starts from (local dev: `http://127.0.0.1:4112`; a worktree slot: `http://127.0.0.1:412N`), or pass `--server`. The username comes from the plugin's setting; `--username` or `WRITING_USERNAME` override it.

For the fire-and-forget version, add the MCP endpoint to any MCP client with an `X-Username: <name>` header (production: `https://mcp.writing.52-8-99-85.sslip.io/mcp`; local: `http://127.0.0.1:4111/mcp`) and ask it to clarify your project.

Then, in a conversation about your project, run `/writing:clarify`.

## Accounts

There are no passwords yet. A username is the whole account: 2 to 32 letters, digits, `_` or `-`, matched case-insensitively. The first time a username is used, from Claude Code or the dashboard, the account is created.

**From Claude Code**, the CLI sends the username from the plugin's settings as the `X-Username` header. An MCP client sends the same header from its MCP config, and `setRequestAuthFromHeader` turns it into the request's auth info. Without the header (for example, a hand-added MCP server), tools take a `username` argument and Claude asks for it. When both are present the header wins, so a model can't switch accounts by passing another name.

**In the browser**, the frontend's `/login` page posts a username to `POST /api/v1/login`, which sets a signed session cookie: an HMAC over the user id, valid for 90 days. The dashboard (`/stories`, `/research`) shows that account. `whoami` returns a one-click sign-in link (`/api/v1/login?username=<name>&next=/stories`). That's no weaker than the form, since the form only needs the username too.

Since a username is all it takes, anyone who knows yours can act as you. Treat this as identification, not authentication, until real auth (OAuth) lands.

The session secret is generated into `data/session-secret` in the checkout root (each worktree slot has its own); a build with no git checkout uses `data/` under its working directory. In production it sits next to the file `DATABASE_URL` that pdev writes (`/var/lib/apps/writing/`). Override with `DATA_DIR` or `SESSION_SECRET`. Set `PUBLIC_URL` to the address people open the dashboard at, so sign-in links and the evidence upload URL point there.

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
- **`run.ts`**: one turn. The backend's turn worker (`src/worker.ts`) calls it; MCP requests never do.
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
| `clarify_project` | Starts an autonomous clarification from `title` and `context` (everything relevant from the conversation) and returns at once with `story_url`. Its description tells Claude to give the user the link and carry on, not to wait or poll |
| `get_clarification` | Status, fields and report of one clarification |
| `list_clarifications` | The user's clarifications with links |

Each takes an optional `username`, used only without the header. The interactive back-and-forth isn't on MCP: the plugin's subagent holds it through the CLI.

**Turns.** Starting or answering a clarification records the input, marks the research `running` and inserts a row in `research_turns`, in one transaction. Every backend process runs a worker that claims queued turns with `FOR UPDATE SKIP LOCKED`, so with two processes, or a restart, a turn runs exactly once. A running turn heartbeats every 10 s; a turn whose process died is requeued after 45 s by any backend, and fails after three tries. On SIGTERM a backend hands its running turns straight back to the queue. A research run has at most one queued or running turn (a partial unique index). Status requests poll the database, so they work whichever process runs the turn.

**Modes.** `research.mode` is `interactive` (the CLI answers questions) or `autonomous` (`clarify_project`). An autonomous run refuses answers, and its `ask_user_agent` tool refuses to ask.

## REST API

`/api/v1`, JSON in and out, validated against the zod schemas in `src/shared/api.ts`. The frontend imports its types from there.

| Route | Auth | What |
| --- | --- | --- |
| `POST /login` `{ username }` | none | Signs in (creating the account) and sets the session cookie |
| `GET /login?username=&next=` | none | The one-click link from the MCP tools and the CLI: signs in and redirects within `/stories` or `/research` |
| `POST /logout` | none | Clears the cookie |
| `GET /me` | cookie | The signed-in user |
| `GET /clarifications` | cookie | The user's clarifications, newest first |
| `GET /clarifications/:id` | cookie | One clarification: fields, report and every research run's trace and evidence |
| `GET /research` | cookie | The user's research runs, newest first, with their story's title, mode and counts |
| `GET /research/:id` | cookie | One run's trace and evidence, with its story |
| `POST /evidence` `{ token, messages }` | evidence token | The `writing-chat` CLI's upload of verbatim chat messages |

Responses leave out user ids and evidence tokens.

`/api/v1/cli` is the `writing-chat` CLI's API. It signs in by the `X-Username` header, like MCP, never by the cookie.

| Route | What |
| --- | --- |
| `GET /cli/whoami` | The account and a dashboard link |
| `POST /cli/clarifications` `{ title, brief }` | Opens an interactive clarification and queues the first turn: `202 { story_id, research_id, status: 'running' }` |
| `GET /cli/research/:id?wait=<s>` | Where the run stands, holding up to 25 s while a turn runs: `running`, `needs_answers` (question ids, round, evidence upload URL and token), `complete` (report and fields) or `failed` |
| `POST /cli/research/:id/answers` `{ answers }` | One answer per question id with `evidence_ids`; queues the next turn: `202`. 409 while a turn runs, for a finished run, or for an autonomous one; 404 for another user's run |

## Tables

- `users`: `id`, `username` (unique, case-insensitive)
- `clarifications`: `user_id`, `title`, `status` (`researching`, `needs_answers`, `complete` or `failed`), the five fields and `report`
- `research`: one research agent run per clarification for now. Its `field` column can later scope a run to one field. It also holds `status`, `mode` (`interactive` or `autonomous`) and `evidence_token`.
- `research_events`: the run's sequential trace. Each row has an `actor` (`agent`, `user_agent` or `system`), a `kind` (`reasoning`, `text`, `tool_call`, `tool_result`, `question` or `answer`), an optional `field`, `content` and JSON `data`.
- `evidence`: verbatim chat snapshots uploaded by the CLI. `evidence_links` attaches them to answer events, the way a chat message carries attachments.
- `research_turns`: the queue of agent turns: `status` (`queued`, `running`, `done` or `failed`), `attempts`, the worker that claimed it and its heartbeat, and the outcome as JSON for status requests.

The dashboard is plain HTML with no colors. A sidebar has **Stories**, **Research** and a **Log in** / **Log out** button. Every page needs a signed-in user and otherwise sends you to `/login`, a single username field, and back.

| Page | Shows |
| --- | --- |
| `/stories` | The user's clarifications (stories): title, status, number of research runs, last update |
| `/stories/<id>` | The five fields, each with a "Why" link into the research log filtered to that field; the report; the story's research runs |
| `/research` | Every research run: its story (linked), mode, status, rounds of questions, quotes, start time |
| `/research/<id>` | The run as a chat: the research agent's messages and numbered questions on one side, "Your Claude" answers on the other with their quoted evidence attached, and collapsed thinking and tool calls in between. `?field=` shows one field's part |

Old `/dashboard` links redirect to `/stories`.

## Test

The tests need the local Postgres (`npm run db:up`), create throwaway `writing_test_*` databases and drop them afterwards. They use a scripted fake model, so they need no API key.

```sh
npm test          # both of the below
npm run typecheck
```

- `npm run test:turns`: the concurrency paths. Two backends booting together on an empty database both come up and the migrations apply once; two worker processes draining one queue run every turn exactly once; a turn whose worker died is requeued; concurrent appends to one research log don't collide.
- `npm run test:agent`: both paths through the backend's HTTP app and its worker, with a deliberately slow model. Interactive: the plugin's real `writing-chat` CLI starts and replies at once, `status --wait` returns the questions and then the report, and a second reply, another user and a finished run are refused. Autonomous: a real MCP client's `clarify_project` returns in under a second, the run completes with no further calls, and answers and `ask_user_agent` are refused. It also checks the trace, evidence, the round limit and the advisor.
- `npm run smoke` checks the auth flow end to end against a running backend (set `PORT` for a slot): over MCP (header, case-insensitive names, argument, header beats argument, no identity) and over the REST API (signed-out 401, bad usernames, login reaches the MCP user's account, the one-click link, redirects never leave the site, the Research API, the CLI API's X-Username sign-in, forged cookies, logout).
- `npm run seed:demo` adds a demo clarification for user `demo` and prints its sign-in link. It refuses non-loopback databases.

## MCP Inspector

The server speaks the 2026-07-28 MCP spec. It also has `legacy: 'stateless'` turned on, so 2025-era clients such as MCP Inspector, VS Code and Cursor can list and call tools.

From the command line:

```sh
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:4111/mcp \
  --transport http --method tools/call --tool-name whoami --tool-arg username=alice
```

To use the web UI on a remote box, tunnel its ports from your laptop:

```sh
ssh -L 6274:localhost:6274 -L 6277:localhost:6277 ubuntu@<host>
```

Run `npx @modelcontextprotocol/inspector` on the box, then open the printed URL, including its token, on your laptop. Choose **Streamable HTTP**, enter the endpoint above, and click **Connect**.

## Layout

```
src/
  server.ts           the backend: migrate, start the turn worker, serve
  worker.ts           claims and runs queued research turns
  config.ts           PORT, PUBLIC_URL, dashboard and evidence links
  api/                Hono app: /health, /mcp, /api/v1 routes (cli.ts: the CLI's /api/v1/cli), session cookies
  mcp/                MCP server, its task-shaped tools, X-Username identity
  domain/             the domain layer: schema, client, migrations, users, clarifications, research, turns
  shared/             wire contracts (api.ts) and names (vocabulary.ts), shared with the frontend
  mastra/             Mastra instance for Studio; agent/: research agent, skills, tools, turn runner
web/                  the frontend: index.html, src/app.ts (bundled to dist/app.js), serve.mjs
drizzle/              generated, committed migrations
docker-compose.yml    local Postgres
.claude-plugin/       marketplace.json
plugin/               the Claude Code plugin: plugin.json, skills/clarify, agents/clarifier.md, bin/writing-chat
scripts/              tests, smoke test, demo seed, dev runner, db:reset
```

## Production

Production runs on the shared pdev apps host behind Caddy, as three servers of one build (see [infra/README.md](infra/README.md)):

- MCP: `https://mcp.writing.52-8-99-85.sslip.io/mcp` (the older `https://mcp.52-8-99-85.sslip.io/mcp` still works).
- Dashboard: `https://web.writing.52-8-99-85.sslip.io/`, with `/api/*` on the same hostname going to the backend.
- Mastra Studio: `https://dashboard.writing.52-8-99-85.sslip.io/`, with no login.

The manual **Release** workflow deploys them. `pdev-app.json` tells the host how to build, run and publish each server. The database is RDS `writing`; the backend migrates it on boot.

## Not done yet

- Real auth: usernames identify people but aren't verified, so the public `/mcp` endpoint is still effectively unauthenticated. Next: OAuth per the MCP authorization spec.
- A run with a real model in production: the agent loop is tested with a scripted fake model; `npm run check:turn` times a real turn locally.
- Research runs per field (the schema allows it).

## Worktree slots

Each slot is a git worktree with its own backend, frontend and database. Slot N serves its dashboard on port 4120+N and its backend on 4170+N, so slot-1's MCP endpoint is `http://127.0.0.1:4171/mcp`. Its database is `writing_slotN` in the main checkout's Postgres container: `bin/create_worktree.sh` creates it and writes the slot's `.env` (its `POSTGRES_URL`, plus the main checkout's other keys) and a gitignored `CLAUDE.local.md`; `bin/delete_worktree.sh` drops it. Each slot's database migrates on its own, so slots can sit at different migrations. Slots open as native Herdr worktrees under this checkout's workspace.

```sh
pdev ga create slot-1        # from the Mac: worktree, dependencies, Herdr layout, server
pdev ga browser slot-1       # open slot-1's studio in a testing Chrome on the Mac
pdev ga status               # list slots and whether their servers are up
bin/list_worktrees.sh        # the same, on the VM
bin/delete_worktree.sh slot-1   # stop it, drop writing_slot1, remove the worktree
```

`pdev ga` runs the scripts in `bin/`. Worktrees live in `~/code/writing-worktrees`.
