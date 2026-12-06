// Mission-critical checks for the signals → reflection path:
//   1. diffSentences: one row per changed sentence, inserts/deletes pair with ''.
//   2. One DB round trip on the local database in .env: edit → requestReflection →
//      pullSnapshot → apply (merge), then a second batch whose apply hits a moved
//      active version (CAS conflict) and is abandoned with its signals unclaimed.
// Usage: tsx --env-file=.env scripts/test-signals.ts   (needs the local Postgres: npm run db:up)
import assert from 'node:assert/strict';
import { diffSentences, splitSentences } from '../src/playbook/sentences';
import type { ReflectionResult, SuiteReport } from '../src/shared/learning';

// ---- 1. diffSentences ----
assert.deepEqual(splitSentences('One thing.  Two things!  '), ['One thing.', 'Two things!']);
assert.deepEqual(diffSentences('A cat sat. It was big.', 'A cat sat. It was big.  '), [], 'whitespace alone is no change');
assert.deepEqual(diffSentences('A cat sat. It was big. Then it left.', 'A cat sat. It was huge. Then it left.'), [
  { sentence_index: 1, before_text: 'It was big.', after_text: 'It was huge.' },
]);
assert.deepEqual(diffSentences('A cat sat. Then it left.', 'A cat sat. It was big. Then it left.'), [{ sentence_index: 1, before_text: '', after_text: 'It was big.' }]);
assert.deepEqual(diffSentences('A cat sat. It was big. Then it left.', 'A cat sat. Then it left.'), [{ sentence_index: 1, before_text: 'It was big.', after_text: '' }]);
// Uneven runs pair position by position; the extra one pairs with ''.
assert.deepEqual(diffSentences('Keep. Old one. Old two. End.', 'Keep. New one. End.'), [
  { sentence_index: 1, before_text: 'Old one.', after_text: 'New one.' },
  { sentence_index: 2, before_text: 'Old two.', after_text: '' },
]);
assert.deepEqual(diffSentences('', 'Fresh start.'), [{ sentence_index: 0, before_text: '', after_text: 'Fresh start.' }]);
console.log('ok diffSentences');

// ---- 2. DB round trip ----
const url = process.env.POSTGRES_URL ?? '';
if (!url) {
  console.log('skip DB round trip: POSTGRES_URL is not set');
  process.exit(0);
}
const { assertLoopback } = await import('./test-db');
assertLoopback(url);

const { closeDatabase, ready } = await import('../src/domain/db/client');
const { getOrCreateUser } = await import('../src/domain/users');
const { createClarification, findClarification } = await import('../src/domain/clarifications');
const { getEffectivePlaybook, createVersion } = await import('../src/domain/playbooks');
const { recordFieldEdit, requestReflection, getSignalsView, BatchOpenError, NoSignalsError } = await import('../src/domain/signals');
const { pullSnapshot, markBatchRunning, applyReflectionResult, getBatchDetail, BatchStateError } = await import('../src/domain/reflection');
const { getLoopView, getStageTable, getEvalsView } = await import('../src/domain/loop-view');
const { LOOP_STAGES } = await import('../src/shared/learning');
const { sql } = await import('drizzle-orm');

const user = await getOrCreateUser(`b3test_${Date.now().toString(36)}`);
const clar = await createClarification(user.id, 'signals test');
const db = await ready();

const report = (passed: boolean[], ids: (number | null)[]): SuiteReport => ({
  pass_rate: passed.filter(Boolean).length / passed.length,
  by_principle: { brevity: { passed: passed.filter(Boolean).length, total: passed.length } },
  results: passed.map((p, i) => ({ unit_eval_id: ids[i], principle_key: 'brevity', passed: p, probability: p ? 0.8 : 0.3 })),
});

try {
  await assert.rejects(requestReflection(user.id), NoSignalsError);

  const before = 'We built a tool. It is a tool that is able to help people to find out about their sleep patterns.';
  const after = 'We built a tool. It shows people their sleep patterns.';
  const rec = await recordFieldEdit(user.id, { clarification_id: clar.id, field: 'problem', before, after });
  assert.equal(rec.edits.length, 1);
  assert.equal(rec.edits[0].sentence_index, 1);
  assert.equal(rec.unreflected, 1);
  assert.equal((await findClarification(user.id, clar.id))?.problem, after, 'field text saved');
  assert.equal((await recordFieldEdit(user.id, { clarification_id: clar.id, field: 'problem', before: after, after: after + ' ' })).edits.length, 0);

  const base = await getEffectivePlaybook(user.id);
  const q1 = await requestReflection(user.id);
  assert.equal(q1.signal_count, 1);
  await assert.rejects(requestReflection(user.id), BatchOpenError);

  const snap = await pullSnapshot(q1.batch_id);
  assert.equal(snap.base_version.id, base.version_id);
  assert.equal(snap.signals.edits.length, 1);
  assert.equal(snap.signals.edits[0].context, before);
  await markBatchRunning(q1.batch_id);

  const candidate = structuredClone(snap.base_version.content);
  const brevity = candidate.principles.find((p) => p.key === 'brevity');
  if (brevity) brevity.examples.push({ before: rec.edits[0].before_text, after: rec.edits[0].after_text, edit_id: rec.edits[0].id });
  const mergeResult: ReflectionResult = {
    batch_id: q1.batch_id,
    base_version_id: snap.base_version.id,
    outcome: 'merge',
    summary_md: 'Prefers the short version.',
    inferences: [{ signal: { kind: 'edit', id: rec.edits[0].id }, why_before_worse: 'wordy', why_after_better: 'short', principle_keys: ['brevity'], confidence: 0.9 }],
    new_unit_evals: [
      {
        principle_key: 'brevity',
        spec: { context: before, preferred: rec.edits[0].after_text, rejected: rec.edits[0].before_text, principle_key: 'brevity', threshold: 0.5 },
        source: 'edit',
        source_id: rec.edits[0].id,
        inference_index: 0,
      },
    ],
    revised_unit_evals: [],
    candidate_content: candidate,
    diff_md: '+ brevity example',
    rationale: 'test',
    rounds: [{ round: 1, candidate: report([true], [null]), baseline: report([false], [null]) }],
  };
  const merged = await applyReflectionResult(mergeResult);
  assert.equal(merged.status, 'merged', JSON.stringify(merged.gate?.reasons));
  assert.equal(merged.version, base.version + 1);
  await assert.rejects(applyReflectionResult(mergeResult), BatchStateError, 'a finished batch cannot be applied twice');
  const [ev] = await db.execute<{ id: number; inference_id: number | null }>(sql`SELECT id, inference_id FROM unit_evals WHERE user_id = ${user.id}`);
  assert.ok(ev?.inference_id, 'new eval saved with its inference');
  const [res] = await db.execute<{ unit_eval_id: number }>(sql`SELECT er.unit_eval_id FROM eval_results er JOIN eval_runs r ON r.id = er.eval_run_id WHERE r.batch_id = ${q1.batch_id}`);
  assert.equal(Number(res.unit_eval_id), Number(ev.id), 'eval result linked to the new eval');
  const detail = await getBatchDetail(user.id, q1.batch_id);
  assert.equal(detail?.merged_version, merged.version);
  assert.equal(detail?.gate?.merge, true);
  assert.equal(await getBatchDetail(user.id + 1_000_000, q1.batch_id), null, "another user's batch is hidden");
  console.log(`ok merge: batch ${q1.batch_id} → v${merged.version}`);

  // ---- conflict: the active version moves between pull and apply ----
  const rec2 = await recordFieldEdit(user.id, { clarification_id: clar.id, field: 'problem', before: after, after: 'We built a tool. It shows your sleep.' });
  const q2 = await requestReflection(user.id);
  const snap2 = await pullSnapshot(q2.batch_id);
  await createVersion(user.id, snap2.base_version.content, 'user', { activate: true });
  const conflicted = await applyReflectionResult({
    ...mergeResult,
    batch_id: q2.batch_id,
    base_version_id: snap2.base_version.id,
    inferences: [{ ...mergeResult.inferences[0], signal: { kind: 'edit', id: rec2.edits[0].id } }],
    new_unit_evals: [],
    rounds: [{ round: 1, candidate: report([true], [Number(ev.id)]), baseline: report([true], [Number(ev.id)]) }],
  });
  assert.equal(conflicted.status, 'abandoned');
  const [{ status }] = await db.execute<{ status: string }>(sql`SELECT status FROM reflection_batches WHERE id = ${q2.batch_id}`);
  assert.equal(status, 'abandoned');
  const [{ n }] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM edits WHERE user_id = ${user.id} AND batch_id IS NULL`);
  assert.equal(n, 1, 'signals unclaimed after the conflict');
  assert.equal((await getBatchDetail(user.id, q2.batch_id))?.signals.length, 1, 'abandoned batch still shows its signal');
  const q3 = await requestReflection(user.id);
  assert.equal(q3.signal_count, 1, 'the unclaimed signal can be reflected again');
  console.log(`ok conflict: batch ${q2.batch_id} abandoned, batch ${q3.batch_id} re-queued`);

  // ---- variant swap: flips chosen, rewrites the field, records a mirror choice ----
  const [gen] = await db.execute<{ id: number }>(sql`
    INSERT INTO generations (user_id, clarification_id, field, context_hash, playbook_version_id, writer_model, final_text, plan)
    VALUES (${user.id}, ${clar.id}, 'solution', 'h', ${base.version_id}, 'fake', 'Intro. It costs $5 a month.',
            ${JSON.stringify({ slots: [{ slot_index: 1, evidence: ['we charge a fiver'] }] })}::jsonb) RETURNING id`);
  const cands = await db.execute<{ id: number; chosen: boolean }>(sql`
    INSERT INTO candidates (generation_id, slot_index, attempt, text, chosen) VALUES
      (${gen.id}, 1, 1, 'It costs $5 a month.', true), (${gen.id}, 1, 2, 'It costs $& five dollars.', false) RETURNING id, chosen`);
  await db.execute(sql`UPDATE clarifications SET solution = 'Intro. It costs $5 a month.' WHERE id = ${clar.id}`);
  const picked = Number(cands.find((c) => !c.chosen)!.id);
  const swap = await (await import('../src/domain/signals')).recordSwap(user.id, { generation_id: Number(gen.id), slot_index: 1, picked_candidate_id: picked });
  assert.ok(swap.id > 0);
  assert.equal((await findClarification(user.id, clar.id))?.solution, 'Intro. It costs $& five dollars.', 'field rewritten literally');
  const [{ chosen }] = await db.execute<{ chosen: boolean }>(sql`SELECT chosen FROM candidates WHERE id = ${picked}`);
  assert.equal(chosen, true);
  console.log('ok swap');

  // An edit of a written sentence carries its slot's evidence quotes in context.
  const ev2 = await recordFieldEdit(user.id, { clarification_id: clar.id, field: 'solution', before: 'Intro. It costs $& five dollars.', after: 'Intro. A fiver a month.' });
  const [{ context, candidate_id }] = await db.execute<{ context: string; candidate_id: number | null }>(sql`SELECT context, candidate_id FROM edits WHERE id = ${ev2.edits[0].id}`);
  assert.equal(Number(candidate_id), picked, 'edit linked to the chosen candidate');
  assert.match(context, /\n\nEvidence:\n- we charge a fiver$/);
  console.log('ok edit evidence');

  // ---- read models don't throw and filter by user ----
  const loop = await getLoopView(user.id);
  assert.deepEqual(loop.stages.map((s) => s.key), LOOP_STAGES.map((s) => s.key));
  for (const s of LOOP_STAGES) await getStageTable(user.id, s.key, 10);
  const evals = await getEvalsView(user.id);
  assert.equal(evals.evals.length, 1);
  const signals = await getSignalsView(user.id);
  assert.equal(signals.open_batch?.id, q3.batch_id);
  assert.ok(signals.recent.some((r) => r.why), 'a reflected signal shows its why');
  console.log('ok read models');
} finally {
  // Best-effort cleanup of the throwaway user.
  try {
    await db.execute(sql`DELETE FROM reflection_batches WHERE user_id = ${user.id}`);
    await db.execute(sql`DELETE FROM generations WHERE user_id = ${user.id}`);
    await db.execute(sql`DELETE FROM playbooks WHERE user_id = ${user.id}`);
    await db.execute(sql`DELETE FROM clarifications WHERE user_id = ${user.id}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${user.id}`);
  } catch (err) {
    console.log(`cleanup left user ${user.username}: ${err instanceof Error ? err.message : err}`);
  }
  await closeDatabase();
}
console.log('all signal checks passed');
