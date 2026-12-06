// The mission-critical Jev paths, offline:
//   1. compoundScore: a failed hard rule gives 0, and a heavier principle counts for more.
//   2. judgePair: P(preferred beats rejected) and the threshold.
//   3. FakeJev learns from examples: adding the user's edit as an example flips the unit
//      eval built from that edit, and banned words are learned from removed words.
//   4. mirrors_user_terms rewards evidence-term coverage and a kept figure, not shortness.
// Usage: npm run test:jev
//        npm run test:jev -- --live   (one real call through getJev(), e.g. JEV_MODE=llm)
import assert from 'node:assert/strict';
import type { JevClient, JevJudgement, JevRequest, JevResponse, Principle, UnitEvalSpec } from '../src/shared/learning';
import { FakeJev, compoundScore, getJev, judgePair, weakestPrinciples } from '../src/jev';

const pref = (key: string, weight = 1, threshold = 0.6): Principle => ({
  key,
  statement: key,
  kind: 'preference',
  question: { type: 'choice', instructions: `Which candidate best follows ${key}?` },
  threshold,
  weight,
  examples: [],
});
const hard = (key: string): Principle => ({ ...pref(key), kind: 'hard_rule', question: { type: 'yes_no', instructions: 'Does it violate?' } });
const j = (candidate_index: number, principle_key: string, probability: number, threshold = 0.6): JevJudgement => ({
  candidate_index,
  principle_key,
  answer: '',
  probability,
  passed: probability >= threshold,
});

if (process.argv.includes('--live')) {
  const req: JevRequest = {
    context: 'Field: ideal user. Point: who the tool is for. Evidence: "solo founders who write their own specs"',
    candidates: [
      'Solo founders who write their own specs.',
      'In order to leverage synergies, the ideal user persona is a founder operating independently.',
    ],
    principles: [pref('brevity'), pref('plain_words'), pref('mirrors_user_terms'), hard('no_banned_words')],
  };
  const res = await getJev().judge(req);
  console.log(JSON.stringify({ model: res.model, scores: res.scores, ranking: res.ranking, latency_ms: res.latency_ms }, null, 2));
  for (const x of res.judgements) console.log(`  [${x.candidate_index}] ${x.principle_key}: ${x.probability.toFixed(2)} ${x.passed ? 'pass' : 'FAIL'} (${x.answer})`);
  process.exit(0);
}

// 1. compoundScore
{
  const ps = [pref('brevity', 1), pref('plain_words', 1), hard('no_banned_words')];
  const js = [j(0, 'brevity', 0.9), j(0, 'plain_words', 0.8), j(0, 'no_banned_words', 0.03)];
  assert.equal(compoundScore(js, ps, 0), 0, 'a failed hard rule gives 0');
  js[2] = j(0, 'no_banned_words', 0.97);
  const s = compoundScore(js, ps, 0);
  assert.ok(Math.abs(s - Math.sqrt(0.9 * 0.8)) < 1e-9, 'weighted geometric mean of the preferences');

  // A strong on brevity, B strong on plain words: the heavier principle decides.
  const both = [j(0, 'brevity', 0.9), j(0, 'plain_words', 0.4), j(1, 'brevity', 0.4), j(1, 'plain_words', 0.9)];
  const brevityHeavy = [pref('brevity', 3), pref('plain_words', 1)];
  const plainHeavy = [pref('brevity', 1), pref('plain_words', 3)];
  assert.ok(compoundScore(both, brevityHeavy, 0) > compoundScore(both, brevityHeavy, 1), 'brevity weight 3 favors A');
  assert.ok(compoundScore(both, plainHeavy, 1) > compoundScore(both, plainHeavy, 0), 'plain_words weight 3 favors B');
  assert.deepEqual(weakestPrinciples(both, brevityHeavy, 0, 1).map((p) => p.key), ['plain_words']);
}

// 2. judgePair with a scripted client
{
  const scripted = (pPref: number, pRej: number): JevClient => ({
    async judge(req): Promise<JevResponse> {
      const k = req.principles[0].key;
      return { judgements: [j(0, k, pPref), j(1, k, pRej)], scores: [], ranking: [], model: 'scripted', latency_ms: 0 };
    },
  });
  const spec: UnitEvalSpec = { context: '', preferred: 'a', rejected: 'b', principle_key: 'brevity', threshold: 0.5 };
  const r = await judgePair(scripted(0.6, 0.2), spec, pref('brevity'));
  assert.ok(Math.abs(r.probability - 0.75) < 1e-9 && r.passed, '0.6 / (0.6 + 0.2) = 0.75 passes');
  assert.equal((await judgePair(scripted(0.2, 0.6), spec, pref('brevity'))).passed, false);
  assert.equal((await judgePair(scripted(0.6, 0.2), { ...spec, threshold: 0.8 }, pref('brevity'))).passed, false, 'threshold applies');
}

// 3. FakeJev: deterministic, and sensitive to examples
{
  const jev = new FakeJev();
  // The user's edit: they prefer the warmer, longer sentence, which plain brevity rejects.
  const before = 'Founders write specs.';
  const after = 'Solo founders who still write every spec by hand, late at night.';
  const spec: UnitEvalSpec = { context: 'Who is the ideal user?', preferred: after, rejected: before, principle_key: 'brevity', threshold: 0.5 };

  const bare = pref('brevity');
  const r0 = await judgePair(jev, spec, bare);
  assert.equal(r0.passed, false, 'without the example, brevity prefers the shorter sentence');
  const once = () => jev.judge({ context: 'x', candidates: [after, before], principles: [bare] }).then(({ judgements, scores, ranking }) => ({ judgements, scores, ranking }));
  assert.deepEqual(await once(), await once(), 'deterministic');

  const taught: Principle = { ...bare, examples: [{ before, after }] };
  const r1 = await judgePair(jev, spec, taught);
  assert.ok(r1.probability > r0.probability, `the example raises P(preferred): ${r0.probability.toFixed(3)} -> ${r1.probability.toFixed(3)}`);
  assert.equal(r1.passed, true, 'with the edit as an example, the unit eval passes');

  // Banned words are learned from what the user removed.
  const banned: Principle = { ...hard('no_banned_words'), examples: [] };
  const text = 'We streamline intake for research sites.';
  const p0 = jev.probability(banned, text, '');
  const p1 = jev.probability({ ...banned, examples: [{ before: 'We streamline intake.', after: 'We speed up intake.' }] }, text, '');
  assert.ok(p0 > 0.9 && p1 < 0.1, `"streamline" becomes banned after the user removed it (${p0} -> ${p1})`);
}

// 4. mirrors_user_terms: coverage of the evidence terms, plus a bonus for keeping a figure
{
  const jev = new FakeJev();
  const ctx = 'Question: q\nThis sentence says: it is slow\nEvidence (the user\'s own words):\n> it takes me 1–2 hours of phone calls to fill one night shift';
  const m = pref('mirrors_user_terms');
  const concise = jev.probability(m, 'It is slow.', ctx);
  const words = jev.probability(m, 'Filling one night shift takes hours of phone calls.', ctx);
  const figure = jev.probability(m, 'Filling one night shift takes 1-2 hours of phone calls.', ctx);
  assert.ok(concise < words && words < figure, `evidence terms, then a kept figure, raise mirrors (${concise} < ${words} < ${figure})`);
}

console.log('test-jev: all passed');
