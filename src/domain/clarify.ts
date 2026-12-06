import { sql } from 'drizzle-orm';
import { inTransaction } from './db/client';
import { FIELDS, createClarification, findClarification, updateClarification, type Field } from './clarifications';
import { appendEvent, attachEvidence, createResearch, findResearch, setResearchStatus, type Research, type ResearchMode } from './research';
import { enqueueTurn, hasActiveTurn, latestTurn, type TurnResult } from './turns';

// The clarification conversation as use cases. Two ways in:
//  - interactive: a back-and-forth between the writing plugin's clarifier
//    subagent (through the writing-chat CLI and /api/v1/cli) and the research
//    agent. The subagent's moves (start, reply) are recorded and queued at once;
//    the agent's turn runs in the backend worker, and waitForResearch reports
//    its outcome.
//  - autonomous: the MCP tool clarify_project hands over the conversation's
//    context once. Nobody answers questions; the agent finishes on its own and
//    the result appears on the dashboard.

export class DomainError extends Error {
  constructor(
    readonly code: 'not_found' | 'conflict',
    message: string,
  ) {
    super(message);
  }
}

/** How long a caller should wait before asking again while a turn runs. */
export const POLL_AFTER_MS = 2000;

export type Answer = { question_id: number; answer: string; evidence_ids?: number[] };

/** Opens a clarification with the caller's brief and queues the agent's first turn. */
export async function startClarification(
  userId: number,
  title: string,
  brief: string,
  mode: ResearchMode = 'interactive',
): Promise<Research> {
  return inTransaction(undefined, async (tx) => {
    const c = await createClarification(userId, title.trim().slice(0, 120) || 'Untitled project', tx);
    const research = await createResearch(c.id, { mode }, tx);
    await appendEvent(research.id, { actor: 'user_agent', kind: 'answer', content: brief }, tx);
    await enqueueTurn(research.id, tx);
    return research;
  });
}

/** Records the subagent's answers (with evidence) and queues the agent's next turn. */
export async function replyToResearch(userId: number, researchId: number, answers: Answer[]): Promise<Research> {
  return inTransaction(undefined, async (tx) => {
    // Lock the run so two replies can't both pass the checks below.
    await tx.execute(sql`SELECT 1 FROM research WHERE id = ${researchId} FOR UPDATE`);
    const research = await findResearch(userId, researchId, tx);
    if (!research) throw new DomainError('not_found', `No research ${researchId} for this user.`);
    if (research.mode === 'autonomous') throw new DomainError('conflict', 'This research run is autonomous: it takes no answers.');
    if (research.status === 'done') throw new DomainError('conflict', 'This clarification is already complete. Start a new one to revise it.');
    if (await hasActiveTurn(research.id, tx)) {
      throw new DomainError('conflict', 'The research agent is still working on the last reply. Wait for its questions first.');
    }
    if (research.status !== 'waiting') {
      throw new DomainError('conflict', `Research ${researchId} is ${research.status}, not waiting for answers.`);
    }
    for (const a of answers) {
      const event = await appendEvent(research.id, { actor: 'user_agent', kind: 'answer', content: a.answer, data: { question_id: a.question_id } }, tx);
      if (a.evidence_ids?.length) await attachEvidence(research.id, event.id, a.evidence_ids, tx);
    }
    await setResearchStatus(research.id, 'running', tx);
    await updateClarification(userId, research.clarification_id, { status: 'researching' }, tx);
    await enqueueTurn(research.id, tx);
    return { ...research, status: 'running' };
  });
}

export type ResearchOutcome = { status: 'running' } | TurnResult;

/** Where a research run stands: its newest turn is still running, or here is what it ended with. */
export async function researchOutcome(userId: number, researchId: number): Promise<{ research: Research; outcome: ResearchOutcome }> {
  const research = await findResearch(userId, researchId);
  if (!research) throw new DomainError('not_found', `No research ${researchId} for this user.`);
  const turn = await latestTurn(research.id);
  if (turn && (turn.status === 'queued' || turn.status === 'running')) return { research, outcome: { status: 'running' } };
  if (turn?.result) return { research, outcome: JSON.parse(turn.result) as TurnResult };
  // Runs from before the turn queue (or seeded ones) have no turn row.
  const c = await findClarification(userId, research.clarification_id);
  if (research.status === 'done' && c?.report) {
    const fields = Object.fromEntries(FIELDS.map((f) => [f, c[f]])) as Record<Field, string | null>;
    return { research, outcome: { status: 'complete', report: c.report, fields } };
  }
  return { research, outcome: { status: 'failed', error: 'This research run has no recorded turn.' } };
}

/**
 * Waits up to timeoutMs for the run's current turn to finish, checking the
 * database (so it works whichever process runs the turn). Returns the
 * outcome, or { status: 'running' } when time runs out.
 */
export async function waitForResearch(
  userId: number,
  researchId: number,
  timeoutMs: number,
  opts: { intervalMs?: number; signal?: AbortSignal; onTick?: (elapsedMs: number) => void } = {},
): Promise<{ research: Research; outcome: ResearchOutcome }> {
  const started = Date.now();
  for (;;) {
    const r = await researchOutcome(userId, researchId);
    const elapsed = Date.now() - started;
    if (r.outcome.status !== 'running' || elapsed >= timeoutMs || opts.signal?.aborted) return r;
    opts.onTick?.(elapsed);
    await new Promise((res) => setTimeout(res, Math.min(opts.intervalMs ?? 500, timeoutMs - elapsed)));
  }
}

/** Marks a research run and its clarification failed, with a note in the trace. For the worker, not for users. */
export async function failResearch(researchId: number, message: string): Promise<void> {
  await inTransaction(undefined, async (tx) => {
    await appendEvent(researchId, { actor: 'system', kind: 'text', content: message }, tx);
    await setResearchStatus(researchId, 'failed', tx);
    await tx.execute(sql`
      UPDATE clarifications SET status = 'failed', updated_at = now()
      WHERE id = (SELECT clarification_id FROM research WHERE id = ${researchId})`);
  });
}
