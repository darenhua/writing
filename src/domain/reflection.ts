import { batchStoryScope } from './jobs';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { inTransaction, ready, type Executor, type Tx } from './db/client';
import {
  candidates,
  edits,
  evalResults,
  evalRuns,
  generations,
  inferences,
  mirrorChoices,
  playbookProposals,
  playbooks,
  playbookVersions,
  reflectionBatches,
  unitEvals,
  users,
} from './db/schema';
import { createVersion, ensureBasePlaybook, getVersion, PlaybookConflictError } from './playbooks';
import { changedPrincipleKeys, decideGate } from '../evals/gate';
import { track } from '../observe/posthog';
import type { BatchDetail } from '../shared/learning-api';
import type { GateDecision, ReflectionResult, ReflectionSnapshot, SignalEdit, SignalSwap, SuiteReport, UnitEvalOutcome } from '../shared/learning';

// Reflection batches after Reflect queued them (signals.ts): the dev box lists
// and pulls a snapshot, then sends a ReflectionResult back. Applying it is one
// transaction that re-decides the gate, compare-and-swaps the user's active
// version, and either merges (new version, inferences, unit evals, proposal,
// eval runs) or abandons (signals go back to pending). A user's loop only ever
// writes that user's own playbook.

/** The batch is not in a state that allows this step (already finished, not pulled, ...). */
export class BatchStateError extends Error {
  override name = 'BatchStateError';
}
/** No batch with this id. Named NotFoundError so the API answers 404. */
export class BatchNotFoundError extends BatchStateError {
  override name = 'NotFoundError';
}
/** The result names rows that do not belong to the batch's user. Nothing is written. */
export class BatchOwnershipError extends Error {
  override name = 'BatchOwnershipError';
}

const OPEN = ['queued', 'pulled', 'running'] as const;
const reflectorModel = () => process.env.REFLECTOR_MODEL || 'claude-code';

export async function listQueuedBatches(): Promise<{ id: number; user_id: number; username: string; requested_at: string }[]> {
  const db = await ready();
  return db
    .select({ id: reflectionBatches.id, user_id: reflectionBatches.user_id, username: users.username, requested_at: reflectionBatches.requested_at })
    .from(reflectionBatches)
    .innerJoin(users, eq(users.id, reflectionBatches.user_id))
    .where(eq(reflectionBatches.status, 'queued'))
    .orderBy(asc(reflectionBatches.id));
}

async function lockBatch(tx: Tx, batchId: number) {
  const [b] = await tx.select().from(reflectionBatches).where(eq(reflectionBatches.id, batchId)).for('update');
  if (!b) throw new BatchNotFoundError(`No batch ${batchId}.`);
  return b;
}

async function batchSignals(db: Executor, batchId: number, extra: { editIds?: number[]; swapIds?: number[] } = {}) {
  const editIds = extra.editIds ?? [];
  const swapIds = extra.swapIds ?? [];
  const e = await db
    .select()
    .from(edits)
    .where(editIds.length ? sql`${edits.batch_id} = ${batchId} OR ${inArray(edits.id, editIds)}` : eq(edits.batch_id, batchId))
    .orderBy(asc(edits.id));
  const s = await db.execute<{ id: number; generation_id: number; field: string; final_text: string | null; shown_text: string; picked_text: string; created_at: string }>(sql`
    SELECT m.id, m.generation_id, g.field, g.final_text, s.text AS shown_text, p.text AS picked_text, m.created_at
    FROM ${mirrorChoices} m
    JOIN ${generations} g ON g.id = m.generation_id
    JOIN ${candidates} s ON s.id = m.shown_candidate_id
    JOIN ${candidates} p ON p.id = m.picked_candidate_id
    WHERE m.batch_id = ${batchId} ${swapIds.length ? sql`OR m.id IN (${sql.join(swapIds.map((id) => sql`${id}`), sql`, `)})` : sql``}
    ORDER BY m.id`);
  const swaps: SignalSwap[] = [...s].map((r) => ({
    id: Number(r.id),
    generation_id: Number(r.generation_id),
    context: `${r.field}: ${r.final_text ?? ''}`,
    shown_text: r.shown_text,
    picked_text: r.picked_text,
    created_at: new Date(r.created_at).toISOString(),
  }));
  const editsOut: SignalEdit[] = e.map((r) => ({
    id: r.id,
    field: r.field,
    context: r.context,
    before_text: r.before_text,
    after_text: r.after_text,
    sentence_index: r.sentence_index,
    created_at: r.created_at,
  }));
  return { edits: editsOut, swaps };
}

/** Everything the dev box needs for one batch. Moves queued → pulled; pulling again is allowed. */
export async function pullSnapshot(batchId: number): Promise<ReflectionSnapshot> {
  return inTransaction(undefined, async (tx) => {
    const batch = await lockBatch(tx, batchId);
    if (batch.status !== 'queued' && batch.status !== 'pulled') throw new BatchStateError(`Batch ${batchId} is ${batch.status}, not queued or pulled.`);
    await tx.update(reflectionBatches).set({ status: 'pulled', pulled_at: sql`now()` }).where(eq(reflectionBatches.id, batchId));
    const [user] = await tx.select({ id: users.id, username: users.username }).from(users).where(eq(users.id, batch.user_id));
    const base = await getVersion(batch.base_version_id, tx);
    const shared = await ensureBasePlaybook(tx);
    const sharedVersion = await getVersion(shared.version_id, tx);
    const evals = await tx.select().from(unitEvals).where(eq(unitEvals.user_id, batch.user_id)).orderBy(asc(unitEvals.id));
    return {
      batch_id: batchId,
      user,
      base_version: { id: base.id, version: base.version, content: base.content },
      base_playbook: sharedVersion.content,
      unit_evals: evals.map((u) => ({ id: u.id, principle_key: u.principle_key, spec: u.spec, status: u.status, source: u.source })),
      signals: await batchSignals(tx, batchId),
    };
  });
}

export async function markBatchRunning(batchId: number): Promise<void> {
  await inTransaction(undefined, async (tx) => {
    const batch = await lockBatch(tx, batchId);
    if (batch.status === 'running') return;
    if (batch.status !== 'pulled') throw new BatchStateError(`Batch ${batchId} is ${batch.status}, not pulled.`);
    await tx.update(reflectionBatches).set({ status: 'running' }).where(eq(reflectionBatches.id, batchId));
  });
}

/** The user's active version id, read inside the transaction (the CAS read). */
async function activeVersionId(tx: Tx, userId: number): Promise<number | null> {
  const [row] = await tx
    .select({ id: playbookVersions.id })
    .from(playbookVersions)
    .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbook_id))
    .where(and(eq(playbooks.user_id, userId), eq(playbookVersions.status, 'active')));
  return row?.id ?? null;
}

/**
 * Validates that every id in the result belongs to the batch's user. Throws
 * BatchOwnershipError (nothing written) on a stranger's row.
 */
async function checkOwnership(tx: Tx, batch: { id: number; user_id: number; base_version_id: number }, result: ReflectionResult) {
  const [base] = await tx
    .select({ user_id: playbooks.user_id })
    .from(playbookVersions)
    .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbook_id))
    .where(eq(playbookVersions.id, result.base_version_id));
  // An abandon writes no version, so a stale or odd base must not keep the batch open.
  if (result.outcome === 'merge' && (!base || base.user_id !== batch.user_id)) throw new BatchOwnershipError(`Version ${result.base_version_id} is not this user's playbook.`);

  const editIds = result.inferences.filter((i) => i.signal.kind === 'edit').map((i) => i.signal.id);
  const swapIds = result.inferences.filter((i) => i.signal.kind === 'mirror_choice').map((i) => i.signal.id);
  if (editIds.length) {
    const ok = await tx.select({ id: edits.id }).from(edits).where(and(inArray(edits.id, editIds), eq(edits.batch_id, batch.id)));
    if (ok.length !== new Set(editIds).size) throw new BatchOwnershipError('An inference names an edit outside this batch.');
  }
  if (swapIds.length) {
    const ok = await tx.select({ id: mirrorChoices.id }).from(mirrorChoices).where(and(inArray(mirrorChoices.id, swapIds), eq(mirrorChoices.batch_id, batch.id)));
    if (ok.length !== new Set(swapIds).size) throw new BatchOwnershipError('An inference names a variant swap outside this batch.');
  }
  const revisedIds = result.revised_unit_evals.map((r) => r.id);
  if (revisedIds.length) {
    const ok = await tx.select({ id: unitEvals.id }).from(unitEvals).where(and(inArray(unitEvals.id, revisedIds), eq(unitEvals.user_id, batch.user_id)));
    if (ok.length !== new Set(revisedIds).size) throw new BatchOwnershipError("A revised unit eval is not this user's.");
  }
  const resultIds = [
    ...new Set(result.rounds.flatMap((r) => [...r.candidate.results, ...r.baseline.results].map((x) => x.unit_eval_id).filter((x): x is number => x != null))),
  ];
  if (resultIds.length) {
    const ok = await tx.select({ id: unitEvals.id }).from(unitEvals).where(and(inArray(unitEvals.id, resultIds), eq(unitEvals.user_id, batch.user_id)));
    if (ok.length !== resultIds.length) throw new BatchOwnershipError("A round's results name a unit eval that is not this user's.");
  }
  for (const e of result.new_unit_evals) {
    if (e.inference_index != null && !result.inferences[e.inference_index]) throw new BatchOwnershipError(`new_unit_evals names inference ${e.inference_index}, which does not exist.`);
  }
}

/**
 * Maps the last round's results to stored unit_eval ids: known ids pass through,
 * and the i-th result with unit_eval_id null is new_unit_evals[i] (runSuite keeps
 * input order; reflect.ts passes existing evals first, then new-evals.json).
 * Earlier rounds may have judged a different set of new evals, so their new
 * results stay null.
 */
function resolveIds(results: UnitEvalOutcome[], newIds: (number | null)[]): (number | null)[] {
  let n = 0;
  return results.map((r) => (r.unit_eval_id != null ? r.unit_eval_id : (newIds[n++] ?? null)));
}

type Applied = { status: 'merged' | 'abandoned'; version?: number; version_id?: number; gate?: GateDecision; reason: string; username: string; userId: number };

/**
 * Merges or abandons one batch, in one transaction. Merge needs outcome
 * 'merge', a candidate, a passing gate on the last round (re-decided here), and
 * the user's active version still equal to result.base_version_id. Anything else
 * abandons: the batch is closed, its signals are unclaimed, the proposal is
 * rejected. Inferences, the proposal and the eval runs are kept either way so the
 * batch view can show why; unit evals and eval revisions are saved only on merge.
 */
export async function applyReflectionResult(result: ReflectionResult): Promise<{ status: 'merged' | 'abandoned'; version?: number; gate?: GateDecision }> {
  const applied = await inTransaction<Applied>(undefined, async (tx) => {
    const batch = await lockBatch(tx, result.batch_id);
    if (!(OPEN as readonly string[]).includes(batch.status)) throw new BatchStateError(`Batch ${batch.id} is already ${batch.status}.`);
    const userId = batch.user_id;
    const [{ username }] = await tx.select({ username: users.username }).from(users).where(eq(users.id, userId));
    await checkOwnership(tx, batch, result);

    // ---- decide ----
    let gate: GateDecision | undefined;
    let reason = 'merged';
    let newVersion: { version_id: number; version: number } | null = null;
    const last = result.rounds.length ? result.rounds[result.rounds.length - 1] : null;
    if (result.outcome !== 'merge') reason = 'reflector abandoned';
    else if (!result.candidate_content) reason = 'no candidate content';
    else if (!last) reason = 'no eval rounds';
    else if (result.base_version_id !== batch.base_version_id) reason = 'conflict: result base differs from the pulled base';
    else {
      const base = await getVersion(batch.base_version_id, tx);
      gate = decideGate(last.candidate, last.baseline, changedPrincipleKeys(base.content, result.candidate_content));
      const newInLast = last.candidate.results.filter((r) => r.unit_eval_id == null).length;
      if (newInLast !== result.new_unit_evals.length) {
        gate = { ...gate, merge: false, reasons: [...gate.reasons, `the last round judged ${newInLast} new evals but the result carries ${result.new_unit_evals.length}`] };
      }
      if (!gate.merge) reason = 'gate failed';
      else if ((await activeVersionId(tx, userId)) !== result.base_version_id) reason = 'conflict: active version moved';
      else {
        try {
          // A savepoint, so a failed CAS does not poison the outer transaction.
          newVersion = await tx.transaction((sp) =>
            createVersion(userId, result.candidate_content!, 'reflector', { activate: true, expectedActiveId: result.base_version_id, mergedInBatchId: batch.id }, sp),
          );
        } catch (err) {
          if (!(err instanceof PlaybookConflictError)) throw err;
          reason = 'conflict: active version moved';
        }
      }
    }
    const merged = newVersion != null;

    // ---- inferences (kept either way) ----
    const infIds: number[] = [];
    for (const inf of result.inferences) {
      const [row] = await tx
        .insert(inferences)
        .values({
          batch_id: batch.id,
          edit_id: inf.signal.kind === 'edit' ? inf.signal.id : null,
          mirror_choice_id: inf.signal.kind === 'mirror_choice' ? inf.signal.id : null,
          why_before_worse: inf.why_before_worse,
          why_after_better: inf.why_after_better,
          principle_keys: inf.principle_keys,
          new_principle_proposal: inf.new_principle_proposal ?? null,
          confidence: inf.confidence,
          reflector_model: reflectorModel(),
        })
        .returning({ id: inferences.id });
      infIds.push(row.id);
    }

    // ---- unit evals: new + revisions, merge only ----
    const newEvalIds: (number | null)[] = result.new_unit_evals.map(() => null);
    if (merged) {
      for (const [i, e] of result.new_unit_evals.entries()) {
        const [row] = await tx
          .insert(unitEvals)
          .values({
            user_id: userId,
            principle_key: e.principle_key,
            spec: e.spec,
            source: e.source,
            source_id: e.source_id,
            inference_id: e.inference_index != null ? infIds[e.inference_index] : null,
            created_in_batch_id: batch.id,
          })
          .returning({ id: unitEvals.id });
        newEvalIds[i] = row.id;
      }
      for (const r of result.revised_unit_evals) {
        await tx
          .update(unitEvals)
          .set({ status: r.status, status_reason: r.reason, revised_in_batch_id: batch.id, ...(r.spec ? { spec: r.spec, principle_key: r.spec.principle_key } : {}) })
          .where(and(eq(unitEvals.id, r.id), eq(unitEvals.user_id, userId)));
      }
    }

    // ---- proposal (the PR) ----
    const [proposal] = await tx
      .insert(playbookProposals)
      .values({
        user_id: userId,
        batch_id: batch.id,
        from_version_id: batch.base_version_id,
        candidate_version_id: newVersion?.version_id ?? null,
        candidate_content: result.candidate_content,
        diff_md: result.diff_md ?? '',
        rationale: result.rationale ?? '',
        status: merged ? 'shipped' : 'rejected',
        decided_at: sql`now()`,
      })
      .returning({ id: playbookProposals.id });

    // ---- eval runs, one per round; the last round's candidate is the merged version ----
    for (const [i, round] of result.rounds.entries()) {
      const isLast = i === result.rounds.length - 1;
      const byPrinciple: Record<string, { passed: number; total: number; baseline?: number }> = {};
      for (const [k, v] of Object.entries(round.candidate.by_principle)) byPrinciple[k] = { ...v };
      for (const [k, v] of Object.entries(round.baseline.by_principle)) byPrinciple[k] = { ...(byPrinciple[k] ?? { passed: 0, total: 0 }), baseline: v.passed };
      const [run] = await tx
        .insert(evalRuns)
        .values({
          user_id: userId,
          batch_id: batch.id,
          proposal_id: proposal.id,
          playbook_version_id: isLast && newVersion ? newVersion.version_id : null,
          round: round.round,
          where: 'local',
          pass_rate: round.candidate.pass_rate,
          baseline_pass_rate: round.baseline.pass_rate,
          by_principle: byPrinciple,
          finished_at: sql`now()`,
        })
        .returning({ id: evalRuns.id });
      const candIds = resolveIds(round.candidate.results, isLast ? newEvalIds : []);
      // Pair each candidate outcome with the baseline outcome of the same eval: by id, or the k-th new with the k-th new.
      const baseById = new Map(round.baseline.results.filter((r) => r.unit_eval_id != null).map((r) => [r.unit_eval_id!, r]));
      const baseNew = round.baseline.results.filter((r) => r.unit_eval_id == null);
      let k = 0;
      if (round.candidate.results.length) {
        await tx.insert(evalResults).values(
          round.candidate.results.map((r, idx) => {
            const b = r.unit_eval_id != null ? baseById.get(r.unit_eval_id) : baseNew[k++];
            return {
              eval_run_id: run.id,
              unit_eval_id: candIds[idx],
              passed: r.passed,
              probability: r.probability,
              detail: { principle_key: r.principle_key, new: r.unit_eval_id == null, baseline: b ? { passed: b.passed, probability: b.probability } : null },
            };
          }),
        );
      }
    }

    // ---- close the batch ----
    await tx
      .update(reflectionBatches)
      .set({ status: merged ? 'merged' : 'abandoned', finished_at: sql`now()`, summary_md: result.summary_md || null })
      .where(eq(reflectionBatches.id, batch.id));
    if (!merged) {
      await tx.update(edits).set({ batch_id: null }).where(eq(edits.batch_id, batch.id));
      await tx.update(mirrorChoices).set({ batch_id: null }).where(eq(mirrorChoices.batch_id, batch.id));
    }
    return { status: merged ? 'merged' : 'abandoned', version: newVersion?.version, version_id: newVersion?.version_id, gate, reason, username, userId };
  });

  const common = {
    batch_id: result.batch_id,
    base_version_id: result.base_version_id,
    rounds: result.rounds.length,
    inferences: result.inferences.length,
    new_evals: result.new_unit_evals.length,
    pass_rate: applied.gate?.candidate.pass_rate ?? null,
    baseline_pass_rate: applied.gate?.baseline.pass_rate ?? null,
  };
  if (applied.status === 'merged') track(applied.username, 'playbook_merged', { ...common, version: applied.version ?? null, version_id: applied.version_id ?? null });
  else track(applied.username, 'batch_abandoned', { ...common, reason: applied.reason });

  return { status: applied.status, ...(applied.version != null ? { version: applied.version } : {}), ...(applied.gate ? { gate: applied.gate } : {}) };
}

// ---- batch detail (shared with loop-view) ----

/** One batch: signals → inferences → evals → rounds → outcome. userId null = internal caller (no user filter). */
export async function getBatchDetail(userId: number | null, batchId: number): Promise<BatchDetail | null> {
  const db = await ready();
  const [batch] = await db
    .select()
    .from(reflectionBatches)
    .where(userId == null ? eq(reflectionBatches.id, batchId) : and(eq(reflectionBatches.id, batchId), eq(reflectionBatches.user_id, userId)));
  if (!batch) return null;

  const [infs, newEvals, revised, runs, [proposal], [baseV], [mergedV]] = await Promise.all([
    db.select().from(inferences).where(eq(inferences.batch_id, batchId)).orderBy(asc(inferences.id)),
    db.select().from(unitEvals).where(eq(unitEvals.created_in_batch_id, batchId)).orderBy(asc(unitEvals.id)),
    db.select().from(unitEvals).where(eq(unitEvals.revised_in_batch_id, batchId)).orderBy(asc(unitEvals.id)),
    db.select().from(evalRuns).where(eq(evalRuns.batch_id, batchId)).orderBy(asc(evalRuns.round), asc(evalRuns.id)),
    db.select().from(playbookProposals).where(eq(playbookProposals.batch_id, batchId)),
    db.select({ version: playbookVersions.version }).from(playbookVersions).where(eq(playbookVersions.id, batch.base_version_id)),
    db.select({ version: playbookVersions.version }).from(playbookVersions).where(eq(playbookVersions.merged_in_batch_id, batchId)),
  ]);

  // Abandoned batches unclaim their signals; the inferences still name them.
  const sig = await batchSignals(db, batchId, {
    editIds: infs.map((i) => i.edit_id).filter((x): x is number => x != null),
    swapIds: infs.map((i) => i.mirror_choice_id).filter((x): x is number => x != null),
  });

  // The gate has no column: re-decide it from the last round's stored results.
  let gate: GateDecision | null = null;
  const lastRun = runs[runs.length - 1];
  if (lastRun) {
    const results = await db.select().from(evalResults).where(eq(evalResults.eval_run_id, lastRun.id)).orderBy(asc(evalResults.id));
    let changed: string[] = [];
    if (proposal?.candidate_content) {
      try {
        changed = changedPrincipleKeys((await getVersion(batch.base_version_id)).content, proposal.candidate_content);
      } catch {}
    }
    gate = rebuildGate(lastRun, results, new Set(newEvals.map((e) => e.id)), changed);
    if (batch.status !== 'merged' && gate.merge) gate = { ...gate, merge: false, reasons: [...gate.reasons, 'not merged: the reflector abandoned or the active version moved'] };
  }

  const scope = await batchStoryScope(batch.user_id, batch);
  return {
    ...scope,
    batch_id: batch.id,
    status: batch.status,
    requested_at: batch.requested_at,
    finished_at: batch.finished_at,
    base_version: baseV?.version ?? 0,
    merged_version: mergedV?.version ?? null,
    summary_md: batch.summary_md,
    signals: [
      ...sig.edits.map((e) => ({ kind: 'edit' as const, id: e.id, before: e.before_text, after: e.after_text })),
      ...sig.swaps.map((s) => ({ kind: 'mirror_choice' as const, id: s.id, before: s.shown_text, after: s.picked_text })),
    ],
    inferences: infs.map((i) => ({
      signal_id: (i.edit_id ?? i.mirror_choice_id)!,
      why_before_worse: i.why_before_worse,
      why_after_better: i.why_after_better,
      principle_keys: i.principle_keys,
      confidence: i.confidence,
    })),
    new_evals: newEvals.map((e) => ({ id: e.id, principle_key: e.principle_key, spec: e.spec })),
    revised_evals: revised.map((e) => ({ id: e.id, principle_key: e.principle_key, status: e.status, reason: e.status_reason, spec: e.spec })),
    rounds: runs.map((r) => ({ round: r.round, pass_rate: r.pass_rate, baseline_pass_rate: r.baseline_pass_rate ?? 0, by_principle: r.by_principle })),
    proposal: proposal ? { diff_md: proposal.diff_md, rationale: proposal.rationale, status: proposal.status } : null,
    gate,
  };
}

type ResultDetail = { principle_key?: string; new?: boolean; baseline?: { passed: boolean; probability: number } | null };

function rebuildGate(
  run: typeof evalRuns.$inferSelect,
  rows: (typeof evalResults.$inferSelect)[],
  newIds: Set<number>,
  changedKeys: string[],
): GateDecision {
  const report = (pick: (r: (typeof rows)[number], d: ResultDetail) => { passed: boolean; probability: number } | null): SuiteReport => {
    const results: UnitEvalOutcome[] = [];
    const by: SuiteReport['by_principle'] = {};
    for (const r of rows) {
      const d = (r.detail ?? {}) as ResultDetail;
      const o = pick(r, d);
      if (!o) continue;
      const key = d.principle_key ?? 'unknown';
      const isNew = d.new ?? (r.unit_eval_id != null && newIds.has(r.unit_eval_id));
      results.push({ unit_eval_id: isNew ? null : r.unit_eval_id, principle_key: key, passed: o.passed, probability: o.probability });
      by[key] ??= { passed: 0, total: 0 };
      by[key].total++;
      if (o.passed) by[key].passed++;
    }
    const passed = results.filter((x) => x.passed).length;
    return { pass_rate: results.length ? passed / results.length : 0, by_principle: by, results };
  };
  const candidate = report((r) => ({ passed: r.passed, probability: r.probability }));
  const baseline = report((_r, d) => d.baseline ?? null);
  candidate.pass_rate = run.pass_rate;
  if (run.baseline_pass_rate != null) baseline.pass_rate = run.baseline_pass_rate;
  return decideGate(candidate, baseline, changedKeys);
}

export async function latestBatchId(userId: number): Promise<number | null> {
  const db = await ready();
  const [b] = await db.select({ id: reflectionBatches.id }).from(reflectionBatches).where(eq(reflectionBatches.user_id, userId)).orderBy(desc(reflectionBatches.id)).limit(1);
  return b?.id ?? null;
}
