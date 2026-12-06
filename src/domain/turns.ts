import { EventEmitter } from 'node:events';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ready, type Executor } from './db/client';
import { clarifications, research, researchTurns } from './db/schema';
import type { Field } from './clarifications';
import type { Research } from './research';

// The queue of research-agent turns. MCP tools enqueue and return; the
// backend's worker (src/worker.ts) claims, runs and finishes them. The table
// is the queue, so turns survive restarts and two backends never run one twice.

export type Turn = typeof researchTurns.$inferSelect;

export type Question = { id: number; question: string; field: Field | null };
/** What a finished turn asks for next. Stored as JSON in research_turns.result. */
export type TurnResult =
  | { status: 'needs_answers'; questions: Question[]; round: number; max_rounds: number }
  | { status: 'complete'; report: string; fields: Record<Field, string | null> }
  | { status: 'failed'; error: string };

/** Turns that need the worker. In-process only: the worker also polls, for turns other processes enqueue. */
export const turnSignals = new EventEmitter();

/** Queues a turn for a research run. Fails (unique index) if one is already queued or running. */
export async function enqueueTurn(researchId: number, tx?: Executor): Promise<Turn> {
  const db = tx ?? (await ready());
  const [row] = await db.insert(researchTurns).values({ research_id: researchId }).returning();
  // Wake the worker once the caller's transaction has had a moment to commit; it re-polls anyway.
  setImmediate(() => turnSignals.emit('queued'));
  return row;
}

/** The run's newest turn, if any. */
export async function latestTurn(researchId: number): Promise<Turn | null> {
  const db = await ready();
  return (await db.select().from(researchTurns).where(eq(researchTurns.research_id, researchId)).orderBy(desc(researchTurns.id)).limit(1))[0] ?? null;
}

export async function hasActiveTurn(researchId: number, tx?: Executor): Promise<boolean> {
  const db = tx ?? (await ready());
  const rows = await db
    .select({ id: researchTurns.id })
    .from(researchTurns)
    .where(and(eq(researchTurns.research_id, researchId), sql`${researchTurns.status} IN ('queued', 'running')`));
  return rows.length > 0;
}

export type ClaimedTurn = { turn: Turn; research: Research; userId: number };

/**
 * Claims the oldest queued turn for this worker, or returns null. One UPDATE
 * with FOR UPDATE SKIP LOCKED, so concurrent workers in any process each get
 * a different turn and no turn is claimed twice.
 */
export async function claimNextTurn(workerId: string): Promise<ClaimedTurn | null> {
  const db = await ready();
  const [turn] = await db
    .update(researchTurns)
    .set({ status: 'running', claimed_by: workerId, heartbeat_at: sql`now()`, attempts: sql`${researchTurns.attempts} + 1` })
    .where(
      eq(
        researchTurns.id,
        sql`(SELECT id FROM research_turns WHERE status = 'queued' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)`,
      ),
    )
    .returning();
  if (!turn) return null;
  const [row] = await db
    .select({ r: research, userId: clarifications.user_id })
    .from(research)
    .innerJoin(clarifications, eq(clarifications.id, research.clarification_id))
    .where(eq(research.id, turn.research_id));
  return { turn, research: row.r, userId: row.userId };
}

/** Keeps a running turn's lease. False if this worker no longer owns it. */
export async function heartbeatTurn(turnId: number, workerId: string): Promise<boolean> {
  const db = await ready();
  const rows = await db
    .update(researchTurns)
    .set({ heartbeat_at: sql`now()` })
    .where(and(eq(researchTurns.id, turnId), eq(researchTurns.claimed_by, workerId), eq(researchTurns.status, 'running')))
    .returning({ id: researchTurns.id });
  return rows.length > 0;
}

/** Records a turn's outcome. Ignored if the turn was taken back from this worker. */
export async function finishTurn(turnId: number, workerId: string, result: TurnResult): Promise<boolean> {
  const db = await ready();
  const rows = await db
    .update(researchTurns)
    .set({ status: result.status === 'failed' ? 'failed' : 'done', result: JSON.stringify(result), finished_at: sql`now()` })
    .where(and(eq(researchTurns.id, turnId), eq(researchTurns.claimed_by, workerId), eq(researchTurns.status, 'running')))
    .returning({ id: researchTurns.id });
  return rows.length > 0;
}

/** Puts this worker's running turns back in the queue (shutdown), so another process picks them up at once. */
export async function releaseTurns(workerId: string): Promise<number> {
  const db = await ready();
  const rows = await db
    .update(researchTurns)
    .set({ status: 'queued', claimed_by: null, heartbeat_at: null })
    .where(and(eq(researchTurns.claimed_by, workerId), eq(researchTurns.status, 'running')))
    .returning({ id: researchTurns.id });
  return rows.length;
}

/**
 * Takes back turns whose worker stopped heartbeating (a crashed or killed
 * process). Live turns in another backend keep a fresh heartbeat and are left
 * alone. A turn that has already been tried maxAttempts times fails instead.
 */
export async function recoverStaleTurns(staleMs: number, maxAttempts: number): Promise<{ requeued: Turn[]; failed: Turn[] }> {
  const db = await ready();
  const stale = sql`${researchTurns.status} = 'running' AND ${researchTurns.heartbeat_at} < now() - make_interval(secs => ${staleMs / 1000})`;
  const failed = await db
    .update(researchTurns)
    .set({
      status: 'failed',
      finished_at: sql`now()`,
      result: JSON.stringify({ status: 'failed', error: `The research turn was interrupted ${maxAttempts} times.` } satisfies TurnResult),
    })
    .where(and(stale, sql`${researchTurns.attempts} >= ${maxAttempts}`))
    .returning();
  const requeued = await db
    .update(researchTurns)
    .set({ status: 'queued', claimed_by: null, heartbeat_at: null })
    .where(stale)
    .returning();
  if (requeued.length) turnSignals.emit('queued');
  return { requeued, failed };
}
