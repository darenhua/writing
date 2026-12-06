import { sql, type SQL } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

// The source of truth for the database's structure. Change it here, run
// `npm run db:generate`, read the SQL it writes to drizzle/, and commit both.
// The backend applies new migrations when it boots.

import {
  CLARIFICATION_STATUSES,
  EVENT_ACTORS,
  EVENT_KINDS,
  FIELDS,
  RESEARCH_MODES,
  RESEARCH_STATUSES,
  TURN_STATUSES,
} from '../../shared/vocabulary';

export { FIELDS };

/** `col IN ('a','b')`, for CHECK constraints. The values are our own constants. */
const oneOf = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} IN (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;

const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    username: text().notNull(),
    created_at: createdAt(),
  },
  // Usernames match case-insensitively. Look them up with lower(username) = lower($1).
  (t) => [uniqueIndex('users_username_lower').on(sql`lower(${t.username})`)],
);

// One clarification per request: the five fields of the project mirror, plus
// the report the agent presents back to the user.
export const clarifications = pgTable(
  'clarifications',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    user_id: integer()
      .notNull()
      .references(() => users.id),
    title: text().notNull(),
    status: text({ enum: CLARIFICATION_STATUSES }).notNull().default('researching'),
    ideal_user: text(),
    user_objective: text(),
    problem: text(),
    solution: text(),
    subproblems: text(),
    report: text(),
    created_at: createdAt(),
    updated_at: timestamp({ withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [index('clarifications_user').on(t.user_id), check('clarifications_status_check', oneOf(t.status, CLARIFICATION_STATUSES))],
);

// One research run of the master agent. Usually one per clarification; later
// there may be one per field. evidence_token lets the user's CLI upload chat
// snapshots to this run without a username.
export const research = pgTable(
  'research',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    clarification_id: integer()
      .notNull()
      .references(() => clarifications.id, { onDelete: 'cascade' }),
    field: text({ enum: FIELDS }),
    status: text({ enum: RESEARCH_STATUSES }).notNull().default('running'),
    evidence_token: text().notNull().unique(),
    mode: text({ enum: RESEARCH_MODES }).notNull().default('interactive'),
    created_at: createdAt(),
  },
  (t) => [
    index('research_clarification').on(t.clarification_id),
    check('research_mode_check', oneOf(t.mode, RESEARCH_MODES)),
    check('research_field_check', oneOf(t.field, FIELDS)),
    check('research_status_check', oneOf(t.status, RESEARCH_STATUSES)),
  ],
);

// The research run's trace: a sequential log, read like a group chat.
//   actor 'agent':      the master agent. kind: reasoning | text | tool_call | tool_result | question
//   actor 'user_agent': the user's Claude Code subagent. kind: answer (a text reply)
//   actor 'system':     server notes. kind: text
// data holds JSON for tool calls and results ({ name, args } / { name, result }).
export const researchEvents = pgTable(
  'research_events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    research_id: integer()
      .notNull()
      .references(() => research.id, { onDelete: 'cascade' }),
    seq: integer().notNull(),
    actor: text({ enum: EVENT_ACTORS }).notNull(),
    kind: text({ enum: EVENT_KINDS }).notNull(),
    field: text({ enum: FIELDS }),
    content: text().notNull().default(''),
    data: text(),
    created_at: createdAt(),
  },
  (t) => [
    unique('research_events_research_seq').on(t.research_id, t.seq),
    check('research_events_actor_check', oneOf(t.actor, EVENT_ACTORS)),
    check('research_events_kind_check', oneOf(t.kind, EVENT_KINDS)),
    check('research_events_field_check', oneOf(t.field, FIELDS)),
  ],
);

// Verbatim snapshots of messages from the user's Claude Code conversation,
// uploaded by the CLI (never retyped by a model).
export const evidence = pgTable(
  'evidence',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    research_id: integer()
      .notNull()
      .references(() => research.id, { onDelete: 'cascade' }),
    session_id: text().notNull(),
    message_uuid: text().notNull(),
    message_role: text({ enum: ['user', 'assistant'] }).notNull(),
    message_timestamp: text(),
    content: text().notNull(),
    created_at: createdAt(),
  },
  (t) => [
    unique('evidence_research_message').on(t.research_id, t.message_uuid),
    check('evidence_role_check', oneOf(t.message_role, ['user', 'assistant'])),
  ],
);

// Which answers cite which evidence, the way a chat message carries
// attachments. One message can back several answers.
export const evidenceLinks = pgTable(
  'evidence_links',
  {
    event_id: integer()
      .notNull()
      .references(() => researchEvents.id, { onDelete: 'cascade' }),
    evidence_id: integer()
      .notNull()
      .references(() => evidence.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.event_id, t.evidence_id] })],
);

// One queued run of the master agent on a research run. Starting or answering a clarification enqueues a
// turn and returns at once; a backend worker claims it (FOR UPDATE SKIP LOCKED),
// keeps heartbeat_at fresh while it runs, and stores the outcome in result
// (JSON TurnResult) for status requests. A research run has at most one
// queued or running turn.
export const researchTurns = pgTable(
  'research_turns',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    research_id: integer()
      .notNull()
      .references(() => research.id, { onDelete: 'cascade' }),
    status: text({ enum: TURN_STATUSES }).notNull().default('queued'),
    attempts: integer().notNull().default(0),
    claimed_by: text(),
    heartbeat_at: timestamp({ withTimezone: true, mode: 'string' }),
    result: text(),
    created_at: createdAt(),
    finished_at: timestamp({ withTimezone: true, mode: 'string' }),
  },
  (t) => [
    uniqueIndex('research_turns_one_active')
      .on(t.research_id)
      .where(sql`${t.status} IN ('queued', 'running')`),
    index('research_turns_research').on(t.research_id),
    index('research_turns_queued').on(t.id).where(sql`${t.status} = 'queued'`),
    check('research_turns_status_check', oneOf(t.status, TURN_STATUSES)),
  ],
);
export * from './schema-learning';
