import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  BATCH_STATUSES,
  EVAL_SOURCES,
  PROPOSAL_STATUSES,
  UNIT_EVAL_STATUSES,
  VERSION_CREATORS,
  VERSION_STATUSES,
} from '../../shared/learning';
import type { PlaybookContent, UnitEvalSpec } from '../../shared/learning';
import { clarifications, research, users } from './schema';

// Per-user playbooks judged by Jev, the signals users give (sentence edits and
// variant swaps), and the reflection batches that turn signals into unit evals and
// new playbook versions. See src/playbook/README.md for the flow.

const oneOf = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} IN (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const id = () => integer().primaryKey().generatedAlwaysAsIdentity();

// ---- Playbooks ----------------------------------------------------------------

/** One base playbook (user_id null) and one per user that inherits from it. */
export const playbooks = pgTable(
  'playbooks',
  {
    id: id(),
    user_id: integer().references(() => users.id, { onDelete: 'cascade' }),
    parent_playbook_id: integer().references((): AnyPgColumn => playbooks.id),
    name: text().notNull(),
    created_at: createdAt(),
  },
  (t) => [
    uniqueIndex('playbooks_one_per_user').on(t.user_id).where(sql`${t.user_id} IS NOT NULL`),
    uniqueIndex('playbooks_one_base').on(sql`(${t.user_id} IS NULL)`).where(sql`${t.user_id} IS NULL`),
  ],
);

/**
 * Immutable snapshots. `content` is the whole version (sections + principles +
 * examples) in one piece: what the writer and Jev load, and what the reflector
 * pulls and merges. Never updated except status.
 */
export const playbookVersions = pgTable(
  'playbook_versions',
  {
    id: id(),
    playbook_id: integer()
      .notNull()
      .references(() => playbooks.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    status: text({ enum: VERSION_STATUSES }).notNull().default('candidate'),
    parent_version_id: integer().references((): AnyPgColumn => playbookVersions.id),
    created_by: text({ enum: VERSION_CREATORS }).notNull(),
    content: jsonb().$type<PlaybookContent>().notNull(),
    merged_in_batch_id: integer(),
    created_at: createdAt(),
  },
  (t) => [
    uniqueIndex('playbook_versions_number').on(t.playbook_id, t.version),
    uniqueIndex('playbook_versions_one_active').on(t.playbook_id).where(sql`${t.status} = 'active'`),
    check('playbook_versions_status_check', oneOf(t.status, VERSION_STATUSES)),
    check('playbook_versions_created_by_check', oneOf(t.created_by, VERSION_CREATORS)),
  ],
);

// ---- Runtime: writer + Jev ----------------------------------------------------

/** One writer pass for one field: a set of sentence slots, each hill-climbed. */
export const generations = pgTable(
  'generations',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clarification_id: integer().references(() => clarifications.id, { onDelete: 'cascade' }),
    research_id: integer().references(() => research.id, { onDelete: 'set null' }),
    field: text().notNull(),
    context_hash: text().notNull(),
    playbook_version_id: integer()
      .notNull()
      .references(() => playbookVersions.id),
    writer_model: text().notNull(),
    /** The bullet tree (question → point → sentence) and the smoothed prose. */
    plan: jsonb(),
    final_text: text(),
    smoothed: boolean().notNull().default(false),
    created_at: createdAt(),
  },
  (t) => [index('generations_user').on(t.user_id), index('generations_clarification').on(t.clarification_id)],
);

export const candidates = pgTable(
  'candidates',
  {
    id: id(),
    generation_id: integer()
      .notNull()
      .references(() => generations.id, { onDelete: 'cascade' }),
    slot_index: integer().notNull(),
    attempt: integer().notNull(),
    text: text().notNull(),
    angle: text(),
    compound_score: real(),
    rank: integer(),
    chosen: boolean().notNull().default(false),
    flagged: boolean().notNull().default(false),
  },
  (t) => [index('candidates_generation').on(t.generation_id, t.slot_index), check('candidates_attempt_check', sql`${t.attempt} BETWEEN 1 AND 3`)],
);

export const judgements = pgTable(
  'judgements',
  {
    id: id(),
    candidate_id: integer()
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    principle_key: text().notNull(),
    answer: text().notNull(),
    probability: real().notNull(),
    passed: boolean().notNull(),
    jev_model_version: text().notNull(),
    latency_ms: integer().notNull(),
  },
  (t) => [index('judgements_candidate').on(t.candidate_id)],
);

// ---- Signals ------------------------------------------------------------------

export const mirrorChoices = pgTable(
  'mirror_choices',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    generation_id: integer()
      .notNull()
      .references(() => generations.id, { onDelete: 'cascade' }),
    shown_candidate_id: integer()
      .notNull()
      .references(() => candidates.id),
    picked_candidate_id: integer()
      .notNull()
      .references(() => candidates.id),
    source: text({ enum: ['auto', 'user'] }).notNull(),
    batch_id: integer().references((): AnyPgColumn => reflectionBatches.id, { onDelete: 'set null' }),
    created_at: createdAt(),
  },
  (t) => [index('mirror_choices_unclaimed').on(t.user_id).where(sql`${t.batch_id} IS NULL`)],
);

/** One changed sentence, computed when the field editor saves. */
export const edits = pgTable(
  'edits',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clarification_id: integer().references(() => clarifications.id, { onDelete: 'cascade' }),
    candidate_id: integer().references(() => candidates.id, { onDelete: 'set null' }),
    field: text().notNull(),
    before_text: text().notNull(),
    after_text: text().notNull(),
    sentence_index: integer().notNull(),
    /** The whole field before the save, as context for the reflector and the unit eval. */
    context: text(),
    batch_id: integer().references((): AnyPgColumn => reflectionBatches.id, { onDelete: 'set null' }),
    created_at: createdAt(),
  },
  (t) => [index('edits_unclaimed').on(t.user_id).where(sql`${t.batch_id} IS NULL`)],
);

// ---- Reflection ---------------------------------------------------------------

export const reflectionBatches = pgTable(
  'reflection_batches',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text({ enum: BATCH_STATUSES }).notNull().default('queued'),
    base_version_id: integer()
      .notNull()
      .references(() => playbookVersions.id),
    /** Set when the batch is a learning job for one story: it claimed only that story's signals. */
    clarification_id: integer().references(() => clarifications.id, { onDelete: 'set null' }),
    requested_at: ts('requested_at').notNull().defaultNow(),
    pulled_at: ts('pulled_at'),
    finished_at: ts('finished_at'),
    summary_md: text(),
  },
  (t) => [
    index('reflection_batches_queued').on(t.id).where(sql`${t.status} = 'queued'`),
    uniqueIndex('reflection_batches_one_open').on(t.user_id).where(sql`${t.status} IN ('queued', 'pulled', 'running')`),
    check('reflection_batches_status_check', oneOf(t.status, BATCH_STATUSES)),
  ],
);

export const inferences = pgTable('inferences', {
  id: id(),
  batch_id: integer()
    .notNull()
    .references(() => reflectionBatches.id, { onDelete: 'cascade' }),
  edit_id: integer().references(() => edits.id, { onDelete: 'cascade' }),
  mirror_choice_id: integer().references(() => mirrorChoices.id, { onDelete: 'cascade' }),
  why_before_worse: text().notNull(),
  why_after_better: text().notNull(),
  principle_keys: jsonb().$type<string[]>().notNull(),
  new_principle_proposal: jsonb(),
  confidence: real().notNull(),
  reflector_model: text().notNull(),
  created_at: createdAt(),
});

/** A pairwise test: under principle_key, Jev should prefer spec.preferred over spec.rejected. */
export const unitEvals = pgTable(
  'unit_evals',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    principle_key: text().notNull(),
    spec: jsonb().$type<UnitEvalSpec>().notNull(),
    source: text({ enum: EVAL_SOURCES }).notNull(),
    source_id: integer(),
    inference_id: integer().references(() => inferences.id, { onDelete: 'set null' }),
    status: text({ enum: UNIT_EVAL_STATUSES }).notNull().default('active'),
    status_reason: text(),
    created_in_batch_id: integer().references(() => reflectionBatches.id, { onDelete: 'set null' }),
    revised_in_batch_id: integer().references(() => reflectionBatches.id, { onDelete: 'set null' }),
    created_at: createdAt(),
  },
  (t) => [
    index('unit_evals_user').on(t.user_id, t.status),
    check('unit_evals_source_check', oneOf(t.source, EVAL_SOURCES)),
    check('unit_evals_status_check', oneOf(t.status, UNIT_EVAL_STATUSES)),
  ],
);

export const playbookProposals = pgTable(
  'playbook_proposals',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    batch_id: integer()
      .notNull()
      .unique()
      .references(() => reflectionBatches.id, { onDelete: 'cascade' }),
    from_version_id: integer()
      .notNull()
      .references(() => playbookVersions.id),
    candidate_version_id: integer().references(() => playbookVersions.id),
    candidate_content: jsonb().$type<PlaybookContent>(),
    diff_md: text().notNull().default(''),
    rationale: text().notNull().default(''),
    status: text({ enum: PROPOSAL_STATUSES }).notNull().default('pending'),
    decided_at: ts('decided_at'),
    created_at: createdAt(),
  },
  (t) => [check('playbook_proposals_status_check', oneOf(t.status, PROPOSAL_STATUSES))],
);

export const evalRuns = pgTable(
  'eval_runs',
  {
    id: id(),
    user_id: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    batch_id: integer().references(() => reflectionBatches.id, { onDelete: 'cascade' }),
    proposal_id: integer().references(() => playbookProposals.id, { onDelete: 'cascade' }),
    /** Null when the run judged an unsaved local candidate (see proposal.candidate_content). */
    playbook_version_id: integer().references(() => playbookVersions.id),
    round: integer().notNull().default(1),
    where: text({ enum: ['local', 'prod'] }).notNull().default('local'),
    pass_rate: real().notNull(),
    baseline_pass_rate: real(),
    by_principle: jsonb().$type<Record<string, { passed: number; total: number; baseline?: number }>>().notNull(),
    started_at: ts('started_at').notNull().defaultNow(),
    finished_at: ts('finished_at'),
  },
  (t) => [index('eval_runs_batch').on(t.batch_id)],
);

export const evalResults = pgTable('eval_results', {
  id: id(),
  eval_run_id: integer()
    .notNull()
    .references(() => evalRuns.id, { onDelete: 'cascade' }),
  unit_eval_id: integer().references(() => unitEvals.id, { onDelete: 'cascade' }),
  passed: boolean().notNull(),
  probability: real().notNull(),
  detail: jsonb(),
});
