import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { inTransaction, ready, type Executor } from './db/client';
import { candidates, clarifications, edits, generations, inferences, mirrorChoices, reflectionBatches, users } from './db/schema';
import { isField, updateClarification } from './clarifications';
import { getEffectivePlaybook } from './playbooks';
import { diffSentences } from '../playbook/sentences';
import { track } from '../observe/posthog';
import type { EditRecorded, EditRequest, ReflectQueued, SignalsView, SwapRequest } from '../shared/learning-api';

// User signals: sentence-level edits and variant swaps, stored the instant they
// happen (one write plus a PostHog event, no model call), and the Reflect
// request that claims every unclaimed signal into one reflection batch. The
// batch itself (pull, merge, abandon) lives in reflection.ts.

export class NoSignalsError extends Error {
  override name = 'NoSignalsError';
  constructor() {
    super('No new signals to reflect on.');
  }
}
export class BatchOpenError extends Error {
  override name = 'BatchOpenError';
  constructor(public batchId: number | null) {
    super(`A reflection batch is already open${batchId ? ` (#${batchId})` : ''}.`);
  }
}
/** Bad input or a row the user does not own: the API answers 400/404. */
export class SignalInputError extends Error {
  override name = 'SignalInputError';
}

/** A Postgres unique violation on this constraint, whether drizzle wrapped it or not. */
export function isUniqueViolation(err: unknown, constraint: string): boolean {
  for (let e: any = err; e; e = e.cause) {
    if (e.code === '23505' && (e.constraint_name === constraint || e.constraint === constraint)) return true;
  }
  return false;
}

/** Evidence quotes stored in a generation's plan: one slot's, or all slots' (deduped) when slotIndex is null. */
function evidenceOf(plan: unknown, slotIndex: number | null): string[] {
  const slots = ((plan as { slots?: { slot_index?: number; evidence?: unknown }[] } | null)?.slots ?? []).filter(
    (s) => slotIndex == null || s.slot_index === slotIndex,
  );
  const quotes = slots.flatMap((s) => (Array.isArray(s.evidence) ? s.evidence.filter((q): q is string => typeof q === 'string' && q.trim() !== '') : []));
  return [...new Set(quotes.map((q) => q.trim()))];
}

async function usernameOf(userId: number, db: Executor): Promise<string> {
  const [u] = await db.select({ username: users.username }).from(users).where(eq(users.id, userId));
  if (!u) throw new SignalInputError(`No user ${userId}.`);
  return u.username;
}

/** Edits plus variant swaps the user made that no batch has claimed yet. */
export async function countUnreflected(userId: number, tx?: Executor): Promise<number> {
  const db = tx ?? (await ready());
  const [{ n }] = await db.execute<{ n: number }>(sql`
    SELECT (SELECT count(*) FROM ${edits} WHERE user_id = ${userId} AND batch_id IS NULL)
         + (SELECT count(*) FROM ${mirrorChoices} WHERE user_id = ${userId} AND batch_id IS NULL) AS n`);
  return Number(n);
}

/**
 * Called when the field editor saves. Stores one edit per changed sentence
 * (context = the whole field before the save), links the chosen writer candidate
 * the user rewrote when the before-sentence matches one, and saves the new field
 * text, all in one transaction. A save that changes no sentence records nothing.
 */
export async function recordFieldEdit(userId: number, req: EditRequest): Promise<EditRecorded> {
  if (!isField(req.field)) throw new SignalInputError(`Unknown field ${req.field}.`);
  const before = req.before ?? '';
  const after = req.after ?? '';
  const diffs = diffSentences(before, after);

  const result = await inTransaction(undefined, async (tx) => {
    const [owned] = await tx
      .select({ id: clarifications.id })
      .from(clarifications)
      .where(and(eq(clarifications.id, req.clarification_id), eq(clarifications.user_id, userId)));
    if (!owned) throw new SignalInputError(`No clarification ${req.clarification_id}.`);

    await updateClarification(userId, req.clarification_id, { [req.field]: after }, tx);
    if (!diffs.length)
      return {
        edits: [],
        unreflected: await countUnreflected(userId, tx),
        username: await usernameOf(userId, tx),
      };

    // Chosen candidates of this field's generations, newest first: the first text match wins.
    const chosen = await tx
      .select({
        id: candidates.id,
        text: candidates.text,
        generation_id: candidates.generation_id,
        slot_index: candidates.slot_index,
      })
      .from(candidates)
      .innerJoin(generations, eq(generations.id, candidates.generation_id))
      .where(
        and(
          eq(generations.user_id, userId),
          eq(generations.clarification_id, req.clarification_id),
          eq(generations.field, req.field),
          eq(candidates.chosen, true),
        ),
      )
      .orderBy(desc(generations.id));
    const candidateFor = (text: string) => (text ? (chosen.find((c) => c.text.trim() === text) ?? null) : null);

    // The user's own terms for the reflector: the evidence quotes behind the
    // linked candidate's slot, else every slot of the field's latest generation.
    const [latest] = await tx
      .select({ id: generations.id, plan: generations.plan })
      .from(generations)
      .where(and(eq(generations.user_id, userId), eq(generations.clarification_id, req.clarification_id), eq(generations.field, req.field)))
      .orderBy(desc(generations.id))
      .limit(1);
    const plans = new Map<number, unknown>(latest ? [[latest.id, latest.plan]] : []);
    for (const genId of new Set(chosen.map((c) => c.generation_id))) {
      if (!plans.has(genId)) {
        const [g] = await tx.select({ plan: generations.plan }).from(generations).where(eq(generations.id, genId));
        plans.set(genId, g?.plan ?? null);
      }
    }
    const contextFor = (link: { generation_id: number; slot_index: number } | null) => {
      const quotes = link ? evidenceOf(plans.get(link.generation_id), link.slot_index) : latest ? evidenceOf(latest.plan, null) : [];
      return quotes.length ? `${before}\n\nEvidence:\n${quotes.map((q) => `- ${q}`).join('\n')}` : before;
    };

    const rows = await tx
      .insert(edits)
      .values(
        diffs.map((d) => {
          const link = candidateFor(d.before_text);
          return {
            user_id: userId,
            clarification_id: req.clarification_id,
            candidate_id: link?.id ?? null,
            field: req.field,
            before_text: d.before_text,
            after_text: d.after_text,
            sentence_index: d.sentence_index,
            context: contextFor(link),
          };
        }),
      )
      .returning({
        id: edits.id,
        sentence_index: edits.sentence_index,
        before_text: edits.before_text,
        after_text: edits.after_text,
        candidate_id: edits.candidate_id,
      });
    return {
      edits: rows,
      unreflected: await countUnreflected(userId, tx),
      username: await usernameOf(userId, tx),
    };
  });

  for (const e of result.edits) {
    track(result.username, 'user_edit', {
      edit_id: e.id,
      clarification_id: req.clarification_id,
      field: req.field,
      sentence_index: e.sentence_index,
      linked_candidate: e.candidate_id != null,
      kind: !e.before_text ? 'insert' : !e.after_text ? 'delete' : 'rewrite',
      unreflected: result.unreflected,
    });
  }
  return {
    edits: result.edits.map(({ id, sentence_index, before_text, after_text }) => ({
      id,
      sentence_index,
      before_text,
      after_text,
    })),
    unreflected: result.unreflected,
  };
}

/**
 * The user picked another variant for one sentence slot. Flips candidates.chosen,
 * swaps the sentence in the field text (when the shown sentence is still there
 * verbatim) and records a mirror choice.
 */
export async function recordSwap(userId: number, req: SwapRequest): Promise<{ id: number }> {
  const out = await inTransaction(undefined, async (tx) => {
    const [gen] = await tx
      .select()
      .from(generations)
      .where(and(eq(generations.id, req.generation_id), eq(generations.user_id, userId)));
    if (!gen) throw new SignalInputError(`No generation ${req.generation_id}.`);
    const slot = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.generation_id, gen.id), eq(candidates.slot_index, req.slot_index)));
    const picked = slot.find((c) => c.id === req.picked_candidate_id);
    if (!picked) throw new SignalInputError(`Candidate ${req.picked_candidate_id} is not in slot ${req.slot_index} of generation ${gen.id}.`);
    const shown = slot.find((c) => c.chosen);
    if (!shown) throw new SignalInputError(`Slot ${req.slot_index} has no chosen sentence.`);
    if (shown.id === picked.id) throw new SignalInputError('That variant is already the chosen one.');

    await tx.update(candidates).set({ chosen: false }).where(eq(candidates.id, shown.id));
    await tx.update(candidates).set({ chosen: true }).where(eq(candidates.id, picked.id));

    const swap = (text: string | null) => (text && text.includes(shown.text) ? text.replace(shown.text, () => picked.text) : null);
    const finalText = swap(gen.final_text);
    if (finalText != null) await tx.update(generations).set({ final_text: finalText }).where(eq(generations.id, gen.id));
    if (gen.clarification_id != null && isField(gen.field)) {
      const [c] = await tx.select().from(clarifications).where(eq(clarifications.id, gen.clarification_id));
      const fieldText = swap((c as Record<string, unknown>)?.[gen.field] as string | null);
      if (fieldText != null) await updateClarification(userId, gen.clarification_id, { [gen.field]: fieldText }, tx);
    }

    const [row] = await tx
      .insert(mirrorChoices)
      .values({
        user_id: userId,
        generation_id: gen.id,
        shown_candidate_id: shown.id,
        picked_candidate_id: picked.id,
        source: 'user',
      })
      .returning({ id: mirrorChoices.id });
    return {
      id: row.id,
      username: await usernameOf(userId, tx),
      unreflected: await countUnreflected(userId, tx),
    };
  });
  track(out.username, 'variant_swap', {
    mirror_choice_id: out.id,
    generation_id: req.generation_id,
    slot_index: req.slot_index,
    picked_candidate_id: req.picked_candidate_id,
    unreflected: out.unreflected,
  });
  return { id: out.id };
}

async function openBatch(userId: number, db: Executor) {
  return (
    (
      await db
        .select({
          id: reflectionBatches.id,
          status: reflectionBatches.status,
          requested_at: reflectionBatches.requested_at,
        })
        .from(reflectionBatches)
        .where(and(eq(reflectionBatches.user_id, userId), inArray(reflectionBatches.status, ['queued', 'pulled', 'running'])))
    )[0] ?? null
  );
}

/** The unreflected count, the open batch, and recent signals with the reflector's inferred "why" once reflected. */
export async function getSignalsView(userId: number, limit = 50): Promise<SignalsView> {
  const db = await ready();
  const [unreflected, open, editRows, swapRows] = await Promise.all([
    countUnreflected(userId, db),
    openBatch(userId, db),
    db.select().from(edits).where(eq(edits.user_id, userId)).orderBy(desc(edits.id)).limit(limit),
    db.execute<{
      id: number;
      field: string;
      before: string;
      after: string;
      created_at: string;
      batch_id: number | null;
    }>(sql`
      SELECT m.id, g.field, s.text AS before, p.text AS after, m.created_at, m.batch_id
      FROM ${mirrorChoices} m
      JOIN ${generations} g ON g.id = m.generation_id
      JOIN ${candidates} s ON s.id = m.shown_candidate_id
      JOIN ${candidates} p ON p.id = m.picked_candidate_id
      WHERE m.user_id = ${userId}
      ORDER BY m.id DESC LIMIT ${limit}`),
  ]);

  // Newest inference per signal.
  const editIds = editRows.map((e) => e.id);
  const swapIds = [...swapRows].map((s) => Number(s.id));
  const infs =
    editIds.length || swapIds.length
      ? await db
          .select()
          .from(inferences)
          .where(
            sql`${editIds.length ? inArray(inferences.edit_id, editIds) : sql`false`} OR ${swapIds.length ? inArray(inferences.mirror_choice_id, swapIds) : sql`false`}`,
          )
          .orderBy(desc(inferences.id))
      : [];
  const why = (pick: (i: (typeof infs)[number]) => number | null, id: number) => {
    const i = infs.find((x) => pick(x) === id);
    return i
      ? {
          worse: i.why_before_worse,
          better: i.why_after_better,
          principle_keys: i.principle_keys,
        }
      : null;
  };

  const recent: SignalsView['recent'] = [
    ...editRows.map((e) => ({
      kind: 'edit' as const,
      id: e.id,
      field: e.field,
      before: e.before_text,
      after: e.after_text,
      created_at: e.created_at,
      batch_id: e.batch_id,
      why: why((i) => i.edit_id, e.id),
    })),
    ...[...swapRows].map((s) => ({
      kind: 'mirror_choice' as const,
      id: Number(s.id),
      field: s.field,
      before: s.before,
      after: s.after,
      created_at: new Date(s.created_at).toISOString(),
      batch_id: s.batch_id == null ? null : Number(s.batch_id),
      why: why((i) => i.mirror_choice_id, Number(s.id)),
    })),
  ]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, limit);

  return { unreflected, open_batch: open, recent };
}

/**
 * Reflect: queues a batch that claims all of the user's unclaimed edits and
 * mirror choices, pinned to the user's active playbook version (the CAS base).
 * Throws BatchOpenError when one is already open, NoSignalsError when there is
 * nothing new.
 */
/**
 * Queues a reflection batch claiming the user's unreflected signals. With
 * `clarificationId` (a learning job) it claims only that story's edits and the
 * swaps on that story's generations, and records the story on the batch.
 */
export async function requestReflection(userId: number, opts: { clarificationId?: number } = {}): Promise<ReflectQueued> {
  const story = opts.clarificationId ?? null;
  let out: {
    batch_id: number;
    signal_count: number;
    edits: number;
    swaps: number;
    base_version_id: number;
    username: string;
  };
  try {
    out = await inTransaction(undefined, async (tx) => {
      const open = await openBatch(userId, tx);
      if (open) throw new BatchOpenError(open.id);
      if (story == null && (await countUnreflected(userId, tx)) === 0) throw new NoSignalsError();
      const { version_id } = await getEffectivePlaybook(userId, tx);
      const [batch] = await tx
        .insert(reflectionBatches)
        .values({ user_id: userId, base_version_id: version_id, clarification_id: story })
        .returning({ id: reflectionBatches.id });
      const e = await tx
        .update(edits)
        .set({ batch_id: batch.id })
        .where(and(eq(edits.user_id, userId), isNull(edits.batch_id), story == null ? undefined : eq(edits.clarification_id, story)))
        .returning({ id: edits.id });
      const m = await tx
        .update(mirrorChoices)
        .set({ batch_id: batch.id })
        .where(
          and(
            eq(mirrorChoices.user_id, userId),
            isNull(mirrorChoices.batch_id),
            story == null ? undefined : sql`${mirrorChoices.generation_id} IN (SELECT id FROM ${generations} WHERE clarification_id = ${story})`,
          ),
        )
        .returning({ id: mirrorChoices.id });
      if (e.length + m.length === 0) throw new NoSignalsError(); // nothing to claim, or raced with another request
      return {
        batch_id: batch.id,
        signal_count: e.length + m.length,
        edits: e.length,
        swaps: m.length,
        base_version_id: version_id,
        username: await usernameOf(userId, tx),
      };
    });
  } catch (err) {
    if (isUniqueViolation(err, 'reflection_batches_one_open')) throw new BatchOpenError(null);
    throw err;
  }
  track(out.username, 'reflection_requested', {
    batch_id: out.batch_id,
    signal_count: out.signal_count,
    edits: out.edits,
    swaps: out.swaps,
    base_version_id: out.base_version_id,
    clarification_id: story,
  });
  return { batch_id: out.batch_id, signal_count: out.signal_count };
}
