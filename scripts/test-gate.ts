// The merge gate's conditions, on hand-built suite reports (no Jev, no DB):
// pass rate, per-principle drop (including the float boundary), new evals, and
// the min-evals rule for retuned principles.
// Usage: npm run test:gate
import assert from 'node:assert/strict';
import { changedPrincipleKeys, decideGate } from '../src/evals/gate';
import type { PlaybookContent, Principle, SuiteReport, UnitEvalOutcome } from '../src/shared/learning';

/** results from [principle, passed, total, newCount?]: new evals are the first `newCount` of a principle's passes. */
function report(rows: [string, number, number, number?][]): SuiteReport {
  const results: UnitEvalOutcome[] = [];
  let id = 1;
  for (const [key, passed, total, fresh = 0] of rows)
    for (let i = 0; i < total; i++) results.push({ unit_eval_id: i < fresh ? null : id++, principle_key: key, passed: i < passed, probability: i < passed ? 0.8 : 0.2 });
  const by_principle: SuiteReport['by_principle'] = {};
  for (const r of results) {
    const row = (by_principle[r.principle_key] ??= { passed: 0, total: 0 });
    row.total++;
    if (r.passed) row.passed++;
  }
  return { pass_rate: results.filter((r) => r.passed).length / results.length, by_principle, results };
}

// Equal reports merge.
const base = report([['brevity', 3, 4], ['plain_words', 7, 10]]);
assert.equal(decideGate(base, base).merge, true);

// A lower overall pass rate is refused.
assert.equal(decideGate(report([['brevity', 2, 4], ['plain_words', 7, 10]]), base).merge, false);

// Exactly 5 points down on one principle is allowed (75% → 70%, float 0.75-0.70 > 0.05),
// and the overall rate still holds because another principle rises.
const at5 = decideGate(report([['brevity', 14, 20], ['plain_words', 10, 10]]), report([['brevity', 15, 20], ['plain_words', 8, 10]]));
assert.equal(at5.merge, true, at5.reasons.join('\n'));
// More than 5 points down is refused even when the total rises.
const over5 = decideGate(report([['brevity', 13, 20], ['plain_words', 10, 10]]), report([['brevity', 15, 20], ['plain_words', 6, 10]]));
assert.equal(over5.merge, false);
assert.match(over5.reasons.join('\n'), /brevity/);

// A failing new eval blocks the merge; passing new evals don't.
assert.equal(decideGate(report([['brevity', 3, 5, 2]]), report([['brevity', 3, 5]])).merge, true);
const freshFail = report([['brevity', 4, 5]]);
freshFail.results[4] = { ...freshFail.results[4], unit_eval_id: null };
assert.equal(decideGate(freshFail, report([['brevity', 3, 5]])).merge, false);

// A retuned principle needs >= 5 evals.
assert.equal(decideGate(base, base, ['brevity']).merge, false);
assert.equal(decideGate(report([['brevity', 5, 5]]), report([['brevity', 5, 5]]), ['brevity']).merge, true);

// changedPrincipleKeys: examples/statement free; question, threshold, weight, new keys count.
const p = (key: string, over: Partial<Principle> = {}): Principle => ({
  key,
  statement: key,
  kind: 'preference',
  question: { type: 'choice', instructions: `Which follows ${key}?` },
  threshold: 0.5,
  weight: 1,
  examples: [],
  ...over,
});
const a: PlaybookContent = { sections: {}, principles: [p('brevity'), p('plain_words'), p('leads_with_subject')] };
const b: PlaybookContent = {
  sections: {},
  principles: [p('brevity', { examples: [{ before: 'x y z', after: 'x' }], statement: 'shorter' }), p('plain_words', { weight: 2 }), p('mirrors_user_terms')],
};
assert.deepEqual(changedPrincipleKeys(a, b), ['plain_words', 'mirrors_user_terms']);

console.log('gate: all checks passed');
