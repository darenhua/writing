import { randomBytes } from 'node:crypto';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { inTransaction, ready, type Executor } from './db/client';
import { clarifications, evidence, evidenceLinks, research, researchEvents } from './db/schema';
import { findClarification, type Clarification, type Field } from './clarifications';

export type Research = typeof research.$inferSelect;
export type ResearchStatus = Research['status'];
export type ResearchMode = Research['mode'];
export type ResearchEvent = typeof researchEvents.$inferSelect;
export type EventActor = ResearchEvent['actor'];
export type EventKind = ResearchEvent['kind'];
export type Evidence = typeof evidence.$inferSelect & {
  /** The answer this copy is attached to (from evidence_links), or null when unattached. */
  event_id: number | null;
};
export type EvidenceInput = {
  session_id: string;
  message_uuid: string;
  message_role: 'user' | 'assistant';
  message_timestamp?: string | null;
  content: string;
};

export type ResearchLog = {
  research: Research;
  events: ResearchEvent[];
  // One entry per (evidence, answer) link, plus one with event_id null for each
  // unattached piece. The same evidence id can appear under several answers.
  evidence: Evidence[];
};

export async function createResearch(
  clarificationId: number,
  opts: { field?: Field | null; mode?: ResearchMode } = {},
  tx?: Executor,
): Promise<Research> {
  const db = tx ?? (await ready());
  const token = randomBytes(18).toString('base64url');
  const [row] = await db
    .insert(research)
    .values({ clarification_id: clarificationId, field: opts.field ?? null, mode: opts.mode ?? 'interactive', evidence_token: token })
    .returning();
  return row;
}

/** A research run by id, whoever owns it. For the agent's own tools, which act on server-set context. */
export async function getResearch(researchId: number): Promise<Research | null> {
  const db = await ready();
  return (await db.select().from(research).where(eq(research.id, researchId)))[0] ?? null;
}

/** A research run, only if it belongs to one of this user's clarifications. */
export async function findResearch(userId: number, researchId: number, tx?: Executor): Promise<Research | null> {
  const db = tx ?? (await ready());
  const rows = await db
    .select({ r: research })
    .from(research)
    .innerJoin(clarifications, eq(clarifications.id, research.clarification_id))
    .where(and(eq(research.id, researchId), eq(clarifications.user_id, userId)));
  return rows[0]?.r ?? null;
}

export async function findResearchByToken(token: string): Promise<Research | null> {
  const db = await ready();
  return (await db.select().from(research).where(eq(research.evidence_token, token)))[0] ?? null;
}

export async function setResearchStatus(researchId: number, status: ResearchStatus, tx?: Executor): Promise<void> {
  const db = tx ?? (await ready());
  await db.update(research).set({ status }).where(eq(research.id, researchId));
}

/** How many rounds of questions (ask_user_agent calls) a research run has used. */
export async function countRounds(researchId: number): Promise<number> {
  const db = await ready();
  const [row] = await db
    .select({ n: count() })
    .from(researchEvents)
    .where(and(eq(researchEvents.research_id, researchId), eq(researchEvents.kind, 'tool_call'), eq(researchEvents.content, 'ask_user_agent')));
  return row?.n ?? 0;
}

/**
 * Appends an event to a research run's log and returns it. seq is MAX+1, so
 * concurrent appends to one run are serialized on the run's row.
 */
export async function appendEvent(
  researchId: number,
  e: { actor: EventActor; kind: EventKind; content?: string; field?: Field | null; data?: unknown },
  tx?: Executor,
): Promise<ResearchEvent> {
  return inTransaction(tx, async (t) => {
    await t.execute(sql`SELECT 1 FROM research WHERE id = ${researchId} FOR UPDATE`);
    const [row] = await t
      .insert(researchEvents)
      .values({
        research_id: researchId,
        seq: sql`(SELECT COALESCE(MAX(seq), 0) + 1 FROM research_events WHERE research_id = ${researchId})`,
        actor: e.actor,
        kind: e.kind,
        field: e.field ?? null,
        content: e.content ?? '',
        data: e.data === undefined ? null : JSON.stringify(e.data),
      })
      .returning();
    return row;
  });
}

/** Stores verbatim chat snapshots for a research run. Re-uploading a message returns its existing row. */
export async function addEvidence(researchId: number, items: EvidenceInput[]): Promise<Evidence[]> {
  const db = await ready();
  const out: Evidence[] = [];
  for (const m of items) {
    await db
      .insert(evidence)
      .values({
        research_id: researchId,
        session_id: m.session_id,
        message_uuid: m.message_uuid,
        message_role: m.message_role,
        message_timestamp: m.message_timestamp ?? null,
        content: m.content,
      })
      .onConflictDoNothing({ target: [evidence.research_id, evidence.message_uuid] });
    const [row] = await db
      .select()
      .from(evidence)
      .where(and(eq(evidence.research_id, researchId), eq(evidence.message_uuid, m.message_uuid)));
    out.push({ ...row, event_id: null });
  }
  return out;
}

/** Attaches evidence rows (of the same research run) to an answer event. Returns the ids attached. */
export async function attachEvidence(researchId: number, eventId: number, evidenceIds: number[], tx?: Executor): Promise<number[]> {
  const db = tx ?? (await ready());
  const attached: number[] = [];
  for (const id of evidenceIds) {
    const rows = await db.execute<{ evidence_id: number }>(sql`
      INSERT INTO evidence_links (event_id, evidence_id)
      SELECT ${eventId}, id FROM evidence WHERE id = ${id} AND research_id = ${researchId}
      ON CONFLICT DO NOTHING RETURNING evidence_id`);
    if (rows.length) attached.push(id);
  }
  return attached;
}

export async function getResearchLog(researchId: number): Promise<ResearchLog | null> {
  const db = await ready();
  const [run] = await db.select().from(research).where(eq(research.id, researchId));
  if (!run) return null;
  const events = await db.select().from(researchEvents).where(eq(researchEvents.research_id, researchId)).orderBy(asc(researchEvents.seq));
  const rows = await db
    .select({ e: evidence, event_id: evidenceLinks.event_id })
    .from(evidence)
    .leftJoin(evidenceLinks, eq(evidenceLinks.evidence_id, evidence.id))
    .where(eq(evidence.research_id, researchId))
    .orderBy(asc(evidence.id), asc(evidenceLinks.event_id));
  return { research: run, events, evidence: rows.map((r) => ({ ...r.e, event_id: r.event_id })) };
}

/** A clarification with every research run's log, scoped to the user. */
export async function getClarificationDetail(
  userId: number,
  id: number,
): Promise<{ clarification: Clarification; logs: ResearchLog[] } | null> {
  const clarification = await findClarification(userId, id);
  if (!clarification) return null;
  const db = await ready();
  const runs = await db.select({ id: research.id }).from(research).where(eq(research.clarification_id, id)).orderBy(asc(research.id));
  const logs = (await Promise.all(runs.map((r) => getResearchLog(r.id)))).filter((l): l is ResearchLog => !!l);
  return { clarification, logs };
}

export type ResearchListItem = Research & { story_title: string; rounds: number; events: number; evidence: number };

/** All of a user's research runs, newest first, with their story's title and counts. For the dashboard. */
export async function listResearch(userId: number): Promise<ResearchListItem[]> {
  const db = await ready();
  const rows = await db
    .select({
      r: research,
      story_title: clarifications.title,
      rounds: sql<number>`(SELECT count(*) FROM research_events e WHERE e.research_id = ${research.id} AND e.kind = 'tool_call' AND e.content = 'ask_user_agent')::int`,
      events: sql<number>`(SELECT count(*) FROM research_events e WHERE e.research_id = ${research.id})::int`,
      evidence: sql<number>`(SELECT count(*) FROM evidence v WHERE v.research_id = ${research.id})::int`,
    })
    .from(research)
    .innerJoin(clarifications, eq(clarifications.id, research.clarification_id))
    .where(eq(clarifications.user_id, userId))
    .orderBy(sql`${research.id} DESC`);
  return rows.map(({ r, ...counts }) => ({ ...r, ...counts }));
}
