// Runs fields through the writer's oracle loop and prints every slot's
// hill-climb as a table: each iteration's variants, Jev's per-principle
// probabilities, the compound score and the pick. Fake mode by default
// (WRITER_MODE=fake JEV_MODE=fake): deterministic and offline.
//
// It also checks what the demo depends on, and exits non-zero if any fails:
//   - two runs are byte-identical
//   - iteration 1's best does not already clear every threshold
//   - the best score rises strictly over at least two iterations on some slot
//   - every demo slot climbs at least once, 3/4 of clean-draft slots do too, and
//     none ends below where it started
//   - list fields keep their lines
// With --db it also runs generateField on a throwaway local database and reads
// the rollout back through getGenerationDetail and getSentencesView.
//
// Usage: npm run demo:write [-- --field problem --text "..."] [-- --db]
process.env.WRITER_MODE ??= 'fake';
process.env.JEV_MODE ??= 'fake';

import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({
  options: { field: { type: 'string' }, text: { type: 'string' }, db: { type: 'boolean', default: false } },
});

const { BASE_PLAYBOOK } = await import('../src/playbook/base');
const { climbField } = await import('../src/writer/generate');
const { FakeJev } = await import('../src/jev');
type ClimbedField = Awaited<ReturnType<typeof climbField>>;

const EVIDENCE: Record<string, string[]> = {
  ideal_user: ['it is for people at their first hackathon who use Claude to build their project'],
  problem: ['their thinking is scattered across a long conversation', 'they cannot explain the project when judges ask'],
  subproblems: ['first find the decisions in the conversation', 'drop the ideas they replaced'],
  user_objective: ['they want to explain their project clearly'],
  solution: ['mirror the chat back as five fields'],
};
type Draft = { field: string; text: string };
const DRAFTS: Draft[] = opts.text
  ? [{ field: opts.field ?? 'problem', text: opts.text }]
  : [
      // Clarifier drafts with several problems each, so the climb has steps to take.
      { field: 'ideal_user', text: 'When they are at their first hackathon, participants utilize Claude in order to build their project in a seamless way.' },
      {
        field: 'problem',
        text: 'Due to the fact that their thinking is basically scattered across a really long conversation, they are not able to explain the project when judges ask. It is worth noting that they lose track of decisions.',
      },
      { field: 'subproblems', text: '1. In order to start, identify the decisions in the conversation\n2. Drop ideas that have been superseded' },
    ];

/** The agent mock's drafts (short and clean): checked, not printed. */
const PLAIN_DRAFTS: Draft[] = [
  { field: 'ideal_user', text: 'First-time hackathon participants.' },
  { field: 'user_objective', text: 'Explain their project clearly.' },
  { field: 'problem', text: 'Their thinking is scattered across a long chat.' },
  { field: 'solution', text: 'Mirror the chat back as five fields.' },
  { field: 'subproblems', text: '1. Find the decisions\n2. Drop superseded ideas' },
];

const playbook = { user_id: 0, version_id: 0, version: 1, content: BASE_PLAYBOOK };
const keys = BASE_PLAYBOOK.principles.map((p) => p.key);
const short: Record<string, string> = { brevity: 'brev', plain_words: 'plain', leads_with_subject: 'lead', mirrors_user_terms: 'mirror', no_banned_words: 'ban' };

async function runAll(drafts = DRAFTS): Promise<ClimbedField[]> {
  const out: ClimbedField[] = [];
  for (const d of drafts) out.push(await climbField({ field: d.field, draft: d.text, evidence: EVIDENCE[d.field] ?? [], playbook, jev: new FakeJev() }));
  return out;
}

const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
function printField(field: string, c: ClimbedField) {
  console.log(`\n=== ${field}  (${c.question})`);
  for (const s of c.sentences) {
    const slot = c.slots[s.slot_index];
    console.log(`\n  slot ${s.slot_index}: ${slot.point}`);
    console.log(`  ${'it'.padEnd(3)}${'angle'.padEnd(20)}${'score'.padStart(6)}  ${keys.map((k) => (short[k] ?? k).padStart(6)).join('')}  text`);
    for (const it of s.iterations) {
      it.variants.forEach((v, i) => {
        const pick = i === it.best_index ? '*' : ' ';
        const probs = keys.map((k) => {
          const j = v.judgements.find((x) => x.principle_key === k);
          return (j ? `${j.probability.toFixed(2)}${j.passed ? ' ' : '!'}` : '  -  ').padStart(6);
        });
        console.log(`  ${String(it.attempt).padEnd(2)}${pick}${pad(v.angle ?? '', 20)}${v.score.toFixed(3).padStart(6)}  ${probs.join('')}  ${v.text}`);
      });
    }
    console.log(`  -> ${s.flagged ? 'FLAGGED ' : ''}${s.score.toFixed(3)} after ${s.iterations.length} iteration(s): ${s.text}`);
  }
  console.log(`\n  prose (smoothed=${c.smoothed}):\n${c.prose.split('\n').map((l) => `    ${l}`).join('\n')}`);
}

const first = await runAll();
first.forEach((c, i) => printField(DRAFTS[i].field, c));

// ---- checks (fake mode only: they rely on determinism) ----
const fake = process.env.WRITER_MODE === 'fake' && process.env.JEV_MODE === 'fake';
if (!fake) {
  console.log('\n(checks skipped: they need WRITER_MODE=fake JEV_MODE=fake)');
  process.exit(0);
}
const second = await runAll();
const strip = (cs: ClimbedField[]) => JSON.stringify(cs.map(({ calls, ...rest }) => ({ ...rest, calls: calls.map(({ latency_ms, ...c }) => c) })));
assert.equal(strip(second), strip(first), 'two runs are byte-identical');

const plain = opts.text ? [] : await runAll(PLAIN_DRAFTS);
const slots = first.flatMap((c) => c.sentences);
const plainSlots = plain.flatMap((c) => c.sentences);
const bestPerIteration = (s: (typeof slots)[number]) => s.iterations.map((it) => it.variants[it.best_index].score);
const rose = (s: (typeof slots)[number]) => {
  const b = bestPerIteration(s);
  return b.length >= 2 && b[b.length - 1] > b[0] + 1e-9;
};
assert.ok(
  slots.some((s) => s.iterations[0] && !s.iterations[0].variants[s.iterations[0].best_index].judgements.every((j) => j.passed)),
  "some slot's first iteration does not already clear every threshold",
);
const climbs = slots.filter((s) => {
  const b = bestPerIteration(s);
  let ups = 0;
  for (let i = 1; i < b.length; i++) if (b[i] > b[i - 1] + 1e-9) ups++;
  return ups >= 2;
});
assert.ok(opts.text || climbs.length > 0, 'the best score rises strictly over at least two iterations on some slot');
for (const s of [...slots, ...plainSlots]) assert.ok(s.score + 1e-9 >= (bestPerIteration(s)[0] ?? 0), `slot ${s.slot_index} ends no lower than it started`);
if (!opts.text) for (const s of slots) assert.ok(rose(s), `slot ${s.slot_index} (${s.text}) climbs at least once`);
// Clean drafts leave less room; most must still climb.
const plainRose = plainSlots.filter(rose).length;
assert.ok(plainRose * 4 >= plainSlots.length * 3, `${plainRose}/${plainSlots.length} clean-draft slots climb (need 3/4)`);
const list = first.find((_, i) => DRAFTS[i].field === 'subproblems');
if (list) assert.match(list.prose, /^1\. .*\n2\. /, 'the list keeps its lines');

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
console.log(
  `\nclimb: mean best score iteration 1 = ${mean(slots.map((s) => bestPerIteration(s)[0] ?? 0)).toFixed(3)} -> final = ${mean(slots.map((s) => s.score)).toFixed(3)}; ` +
    `${climbs.length}/${slots.length} slots rose twice; ${slots.filter((s) => s.flagged).length} flagged; clean drafts: ${plainRose}/${plainSlots.length} climbed`,
);

// ---- persisted path ----
if (opts.db) {
  const { withTestDatabase } = await import('./test-db');
  await withTestDatabase(async () => {
    const db = await import('../src/domain');
    const { generateField } = await import('../src/writer/generate');
    const { getGenerationDetail, getSentencesView } = await import('../src/domain/generations');
    const user = await db.getOrCreateUser('demowriter');
    const c = await db.createClarification(user.id, 'Demo');
    const d = DRAFTS.find((x) => x.field === 'problem') ?? DRAFTS[0];
    const g = await generateField({ userId: user.id, clarificationId: c.id, field: d.field, draft: d.text, evidence: EVIDENCE[d.field] ?? [] });
    await db.updateClarification(user.id, c.id, { [d.field]: g.prose });
    const detail = (await getGenerationDetail(user.id, g.generation_id))!;
    assert.ok(detail, 'generation detail reads back');
    assert.equal(detail.slots.length, g.sentences.length);
    for (const [i, s] of detail.slots.entries()) {
      assert.equal(s.final_text, g.sentences[i].text, 'chosen candidate is the accepted sentence');
      assert.equal(s.iterations.length, g.sentences[i].iterations.length, 'every iteration is stored');
      assert.ok(g.prose.includes(s.final_text), 'accepted sentence appears verbatim in the prose');
    }
    assert.equal(await getGenerationDetail(user.id + 999, g.generation_id), null, "another user can't read it");
    const view = await getSentencesView(user.id, c.id);
    const f = view.fields.find((x) => x.field === d.field)!;
    assert.equal(f.generation_id, g.generation_id);
    assert.ok(f.sentences.every((s) => s.variants.length >= 2 && s.variants.some((v) => v.text === s.text)), 'each sentence has variants including itself');
    console.log(`\n--db: generation ${g.generation_id} saved and read back (${detail.slots.length} slots, jev ${detail.jev_model}, writer ${detail.writer_model})`);
  });
}

console.log('\ndemo-write checks passed');
process.exit(0);
