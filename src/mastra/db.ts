import { createClient, type Client, type InValue } from '@libsql/client';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// SQLite via libsql. The build runs from .mastra/output, so a relative path would
// land there. By default the data directory is data/ in the checkout root (each
// worktree slot gets its own). Without a git checkout, it is data/ under the
// working directory. With an absolute file: DATABASE_URL (production), it is that
// file's directory. DATA_DIR overrides all of these.
function findDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  // Production sets DATABASE_URL=file:/var/lib/apps/<p>/<p>.db: keep the session
  // secret next to it, where it survives deploys and the app can write.
  const file = process.env.DATABASE_URL?.match(/^file:(\/.+)$/)?.[1];
  if (file) return dirname(file);
  let dir = process.cwd();
  while (!existsSync(join(dir, '.git')) && dirname(dir) !== dir) dir = dirname(dir);
  return join(existsSync(join(dir, '.git')) ? dir : process.cwd(), 'data');
}

/** Holds app.db and the session secret. */
export const dataDir = findDataDir();
mkdirSync(dataDir, { recursive: true });

export const db: Client = createClient({ url: process.env.DATABASE_URL ?? `file:${join(dataDir, 'app.db')}` });

// Bump when the clarification tables change shape. Before real data exists,
// an older version just drops and recreates them (users are kept).
const SCHEMA_VERSION = 4;

const ready = (async () => {
  await db.execute('PRAGMA foreign_keys = ON');
  const { rows } = await db.execute('PRAGMA user_version');
  const version = Number(rows[0]?.user_version ?? 0);
  // Versions before 3 predate real data: drop and recreate their clarification tables.
  if (version < 3) {
    await db.executeMultiple(`
      DROP TABLE IF EXISTS evidence_links;
      DROP TABLE IF EXISTS evidence;
      DROP TABLE IF EXISTS research_events;
      DROP TABLE IF EXISTS research;
      DROP TABLE IF EXISTS clarifications;
    `);
  }
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- One clarification per request: the five fields of the project mirror,
    -- plus the report the agent presents back to the user.
    CREATE TABLE IF NOT EXISTS clarifications (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id        INTEGER NOT NULL REFERENCES users(id),
      title          TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'researching'
                     CHECK (status IN ('researching','needs_answers','complete','failed')),
      ideal_user     TEXT,
      user_objective TEXT,
      problem        TEXT,
      solution       TEXT,
      subproblems    TEXT,
      report         TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS clarifications_user ON clarifications(user_id);

    -- One research run of the master agent. Usually one per clarification; later
    -- there may be one per field (field set). evidence_token lets the user's CLI
    -- upload chat snapshots to this run without a username.
    CREATE TABLE IF NOT EXISTS research (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      clarification_id INTEGER NOT NULL REFERENCES clarifications(id) ON DELETE CASCADE,
      field            TEXT CHECK (field IN ('ideal_user','user_objective','problem','solution','subproblems')),
      status           TEXT NOT NULL DEFAULT 'running'
                       CHECK (status IN ('running','waiting','done','failed')),
      evidence_token   TEXT NOT NULL UNIQUE,
      -- interactive: the user's Claude answers questions (CLI). autonomous: no
      -- questions, the agent works from the context it was given (MCP).
      mode             TEXT NOT NULL DEFAULT 'interactive' CHECK (mode IN ('interactive','autonomous')),
      created_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS research_clarification ON research(clarification_id);

    -- The research run's trace: a sequential log, read like a group chat.
    --   actor 'agent':      the master agent. kind: reasoning | text | tool_call | tool_result | question
    --   actor 'user_agent': the user's Claude Code subagent. kind: answer (a text reply)
    --   actor 'system':     server notes. kind: text
    -- data holds JSON for tool calls and results ({ name, args } / { name, result }).
    CREATE TABLE IF NOT EXISTS research_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      research_id INTEGER NOT NULL REFERENCES research(id) ON DELETE CASCADE,
      seq         INTEGER NOT NULL,
      actor       TEXT NOT NULL CHECK (actor IN ('agent','user_agent','system')),
      kind        TEXT NOT NULL CHECK (kind IN ('reasoning','text','tool_call','tool_result','question','answer')),
      field       TEXT CHECK (field IN ('ideal_user','user_objective','problem','solution','subproblems')),
      content     TEXT NOT NULL DEFAULT '',
      data        TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (research_id, seq)
    );

    -- Verbatim snapshots of messages from the user's Claude Code conversation,
    -- uploaded by the CLI (never retyped by a model).
    CREATE TABLE IF NOT EXISTS evidence (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      research_id       INTEGER NOT NULL REFERENCES research(id) ON DELETE CASCADE,
      session_id        TEXT NOT NULL,
      message_uuid      TEXT NOT NULL,
      message_role      TEXT NOT NULL CHECK (message_role IN ('user','assistant')),
      message_timestamp TEXT,
      content           TEXT NOT NULL,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (research_id, message_uuid)
    );

    -- Which answers cite which evidence, the way a chat message carries
    -- attachments. One message can back several answers.
    CREATE TABLE IF NOT EXISTS evidence_links (
      event_id    INTEGER NOT NULL REFERENCES research_events(id) ON DELETE CASCADE,
      evidence_id INTEGER NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
      PRIMARY KEY (event_id, evidence_id)
    );

  `);
  // Version 4 adds research.mode. Tables created above already have it; older ones get it here.
  const cols = await db.execute("SELECT name FROM pragma_table_info('research')");
  if (!cols.rows.some((r) => r.name === 'mode')) {
    await db.execute(
      "ALTER TABLE research ADD COLUMN mode TEXT NOT NULL DEFAULT 'interactive' CHECK (mode IN ('interactive','autonomous'))",
    );
  }
  await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
})();

const plain = <T>(row: Record<string, unknown>) => ({ ...row }) as T;
async function all<T>(sql: string, args: InValue[] = []): Promise<T[]> {
  await ready;
  return (await db.execute({ sql, args })).rows.map((r) => plain<T>(r));
}
async function one<T>(sql: string, args: InValue[] = []): Promise<T | null> {
  return (await all<T>(sql, args))[0] ?? null;
}
async function run(sql: string, args: InValue[] = []) {
  await ready;
  return db.execute({ sql, args });
}

// ---------- users ----------

export type User = { id: number; username: string; created_at: string };

export async function getUserById(id: number): Promise<User | null> {
  return one<User>('SELECT id, username, created_at FROM users WHERE id = ?', [id]);
}

/** Returns the user with this username, creating it on first use. */
export async function getOrCreateUser(username: string): Promise<User> {
  const select = 'SELECT id, username, created_at FROM users WHERE username = ?';
  let user = await one<User>(select, [username]);
  if (!user) {
    // ON CONFLICT covers two first requests racing; checking first keeps ids from skipping.
    await run('INSERT INTO users (username) VALUES (?) ON CONFLICT DO NOTHING', [username]);
    user = await one<User>(select, [username]);
  }
  return user!;
}

// ---------- clarifications ----------

export const FIELDS = ['ideal_user', 'user_objective', 'problem', 'solution', 'subproblems'] as const;
export type Field = (typeof FIELDS)[number];

export type ClarificationStatus = 'researching' | 'needs_answers' | 'complete' | 'failed';
export type Clarification = {
  id: number;
  user_id: number;
  title: string;
  status: ClarificationStatus;
  report: string | null;
  created_at: string;
  updated_at: string;
} & Record<Field, string | null>;

// Every read takes the user id and filters on it, so one user never sees
// another user's rows.

export async function listClarifications(userId: number): Promise<Clarification[]> {
  return all<Clarification>('SELECT * FROM clarifications WHERE user_id = ? ORDER BY id DESC', [userId]);
}

export async function findClarification(userId: number, id: number): Promise<Clarification | null> {
  return one<Clarification>('SELECT * FROM clarifications WHERE id = ? AND user_id = ?', [id, userId]);
}

export async function createClarification(userId: number, title: string): Promise<Clarification> {
  const r = await run('INSERT INTO clarifications (user_id, title) VALUES (?, ?)', [userId, title]);
  return (await findClarification(userId, Number(r.lastInsertRowid)))!;
}

export async function updateClarification(
  userId: number,
  id: number,
  patch: Partial<Record<Field, string | null>> & { status?: ClarificationStatus; report?: string | null; title?: string },
): Promise<void> {
  const keys = Object.keys(patch).filter((k) => [...FIELDS, 'status', 'report', 'title'].includes(k));
  if (!keys.length) return;
  await run(
    `UPDATE clarifications SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`,
    [...keys.map((k) => (patch as Record<string, InValue>)[k] ?? null), id, userId],
  );
}

// ---------- research, events, evidence ----------

export type ResearchStatus = 'running' | 'waiting' | 'done' | 'failed';
export type Research = {
  id: number;
  clarification_id: number;
  field: Field | null;
  status: ResearchStatus;
  evidence_token: string;
  mode: ResearchMode;
  created_at: string;
};
export type ResearchMode = 'interactive' | 'autonomous';

export type EventActor = 'agent' | 'user_agent' | 'system';
export type EventKind = 'reasoning' | 'text' | 'tool_call' | 'tool_result' | 'question' | 'answer';
export type ResearchEvent = {
  id: number;
  research_id: number;
  seq: number;
  actor: EventActor;
  kind: EventKind;
  field: Field | null;
  content: string;
  data: string | null; // JSON
  created_at: string;
};

export type Evidence = {
  id: number;
  research_id: number;
  /** The answer this copy is attached to (from evidence_links), or null when unattached. */
  event_id: number | null;
  session_id: string;
  message_uuid: string;
  message_role: 'user' | 'assistant';
  message_timestamp: string | null;
  content: string;
  created_at: string;
};

export async function createResearch(
  clarificationId: number,
  opts: { field?: Field | null; mode?: ResearchMode } = {},
): Promise<Research> {
  const token = randomBytes(18).toString('base64url');
  const r = await run('INSERT INTO research (clarification_id, field, evidence_token, mode) VALUES (?, ?, ?, ?)', [
    clarificationId,
    opts.field ?? null,
    token,
    opts.mode ?? 'interactive',
  ]);
  return (await getResearch(Number(r.lastInsertRowid)))!;
}

export async function getResearch(researchId: number): Promise<Research | null> {
  return one<Research>('SELECT * FROM research WHERE id = ?', [researchId]);
}

/** Marks a run as running unless a turn already is. Returns false when another turn holds it. */
export async function claimResearch(researchId: number): Promise<boolean> {
  const r = await run("UPDATE research SET status = 'running' WHERE id = ? AND status != 'running'", [researchId]);
  return r.rowsAffected > 0;
}

/** A research run, only if it belongs to one of this user's clarifications. */
export async function findResearch(userId: number, researchId: number): Promise<Research | null> {
  return one<Research>(
    `SELECT r.* FROM research r JOIN clarifications c ON c.id = r.clarification_id
     WHERE r.id = ? AND c.user_id = ?`,
    [researchId, userId],
  );
}

export async function findResearchByToken(token: string): Promise<Research | null> {
  return one<Research>('SELECT * FROM research WHERE evidence_token = ?', [token]);
}

export async function setResearchStatus(researchId: number, status: ResearchStatus): Promise<void> {
  await run('UPDATE research SET status = ? WHERE id = ?', [status, researchId]);
}

/** How many rounds of questions (ask_user_agent calls) a research run has used. */
export async function countRounds(researchId: number): Promise<number> {
  const row = await one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM research_events WHERE research_id = ? AND kind = 'tool_call' AND content = 'ask_user_agent'`,
    [researchId],
  );
  return Number(row?.n ?? 0);
}

/** Appends an event to a research run's log and returns it. */
export async function appendEvent(
  researchId: number,
  e: { actor: EventActor; kind: EventKind; content?: string; field?: Field | null; data?: unknown },
): Promise<ResearchEvent> {
  const r = await run(
    `INSERT INTO research_events (research_id, seq, actor, kind, field, content, data)
     VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM research_events WHERE research_id = ?), ?, ?, ?, ?, ?)`,
    [
      researchId,
      researchId,
      e.actor,
      e.kind,
      e.field ?? null,
      e.content ?? '',
      e.data === undefined ? null : JSON.stringify(e.data),
    ],
  );
  return (await one<ResearchEvent>('SELECT * FROM research_events WHERE id = ?', [Number(r.lastInsertRowid)]))!;
}

/** Stores verbatim chat snapshots for a research run. Re-uploading a message returns its existing row. */
export async function addEvidence(
  researchId: number,
  items: Array<{ session_id: string; message_uuid: string; message_role: 'user' | 'assistant'; message_timestamp?: string | null; content: string }>,
): Promise<Evidence[]> {
  const out: Evidence[] = [];
  for (const m of items) {
    await run(
      `INSERT INTO evidence (research_id, session_id, message_uuid, message_role, message_timestamp, content)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (research_id, message_uuid) DO NOTHING`,
      [researchId, m.session_id, m.message_uuid, m.message_role, m.message_timestamp ?? null, m.content],
    );
    out.push((await one<Evidence>('SELECT *, NULL AS event_id FROM evidence WHERE research_id = ? AND message_uuid = ?', [researchId, m.message_uuid]))!);
  }
  return out;
}

/** Attaches evidence rows (of the same research run) to an answer event. Returns the ids attached. */
export async function attachEvidence(researchId: number, eventId: number, evidenceIds: number[]): Promise<number[]> {
  const attached: number[] = [];
  for (const id of evidenceIds) {
    const r = await run(
      `INSERT INTO evidence_links (event_id, evidence_id)
       SELECT ?, id FROM evidence WHERE id = ? AND research_id = ? ON CONFLICT DO NOTHING`,
      [eventId, id, researchId],
    );
    if (r.rowsAffected) attached.push(id);
  }
  return attached;
}

export type ResearchLog = {
  research: Research;
  events: ResearchEvent[];
  // One entry per (evidence, answer) link, plus one with event_id null for each
  // unattached piece. The same evidence id can appear under several answers.
  evidence: Evidence[];
};

export async function getResearchLog(researchId: number): Promise<ResearchLog | null> {
  const research = await one<Research>('SELECT * FROM research WHERE id = ?', [researchId]);
  if (!research) return null;
  const events = await all<ResearchEvent>('SELECT * FROM research_events WHERE research_id = ? ORDER BY seq', [researchId]);
  const evidence = await all<Evidence>(
    `SELECT e.*, l.event_id FROM evidence e LEFT JOIN evidence_links l ON l.evidence_id = e.id
     WHERE e.research_id = ? ORDER BY e.id, l.event_id`,
    [researchId],
  );
  return { research, events, evidence };
}

/** A clarification with every research run's log, scoped to the user. For the dashboard. */
export async function getClarificationDetail(
  userId: number,
  id: number,
): Promise<{ clarification: Clarification; logs: ResearchLog[] } | null> {
  const clarification = await findClarification(userId, id);
  if (!clarification) return null;
  const runs = await all<Research>('SELECT * FROM research WHERE clarification_id = ? ORDER BY id', [id]);
  const logs = (await Promise.all(runs.map((r) => getResearchLog(r.id)))).filter(Boolean) as ResearchLog[];
  return { clarification, logs };
}

export type ResearchListItem = Research & {
  story_title: string;
  rounds: number;
  events: number;
  evidence: number;
};

/** All of a user's research runs, newest first, with their story's title and counts. For the dashboard. */
export async function listResearch(userId: number): Promise<ResearchListItem[]> {
  return all<ResearchListItem>(
    `SELECT r.*, c.title AS story_title,
       (SELECT COUNT(*) FROM research_events e WHERE e.research_id = r.id AND e.kind = 'tool_call' AND e.content = 'ask_user_agent') AS rounds,
       (SELECT COUNT(*) FROM research_events e WHERE e.research_id = r.id) AS events,
       (SELECT COUNT(*) FROM evidence v WHERE v.research_id = r.id) AS evidence
     FROM research r JOIN clarifications c ON c.id = r.clarification_id
     WHERE c.user_id = ? ORDER BY r.id DESC`,
    [userId],
  );
}
