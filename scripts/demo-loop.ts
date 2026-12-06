// The hackathon proof: the whole learning loop, offline, for two users with
// opposite tastes, ending with their playbooks diverged and their sentences
// rewritten differently from the same draft.
//
//   seed → write fields → user edits as diffs → requestReflection → pullSnapshot
//   → scripted reflector (stands in for Claude's /reflect skill: inferences, unit
//     evals, candidate examples + weights, written to .reflect/<batch>/ in the same
//     files the skill writes) → baseline vs candidate suite → decideGate
//   → applyReflectionResult → re-run generateField on the same draft.
//
// Runs with JEV_MODE=fake and WRITER_MODE=fake (forced here unless already set).
// Writes to POSTGRES_URL (loopback only). Rerunnable: any open batch for the demo
// users is abandoned first, and each run adds one playbook version per user.
// Usage: npm run demo:loop [-- --fresh]   (--fresh: a throwaway database, dropped after)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GenerationResult, Principle, PlaybookContent, ReflectionResult, ReflectionSnapshot, UnitEvalSpec } from '../src/shared/learning';
import { assertLoopback, createTestDatabase } from './test-db';

process.env.JEV_MODE ??= 'fake';
process.env.WRITER_MODE ??= 'fake';
const FRESH = process.argv.includes('--fresh');

// ---- The scripted reflector (pure) -----------------------------------------------------
// The same job as .claude/skills/reflect, done by rules instead of judgement: read each
// diff, name the principles it is evidence for, turn it into pairwise evals, then draft a
// candidate with the diffs as examples and a weight raise where 5+ evals back it.

const STOP = new Set('a an the and or but of to in on for with at by from as is are was were be it its this that who which they their has have had will can not'.split(' '));
const words = (s: string) => s.toLowerCase().match(/[a-z0-9][a-z0-9'–-]*/g) ?? [];
const contentWords = (s: string) => words(s).filter((w) => !STOP.has(w));
const meanLen = (ws: string[]) => (ws.length ? ws.reduce((n, w) => n + w.length, 0) / ws.length : 0);
const hasDigits = (s: string) => /\d/.test(s);
const WEAK = /^(in|to|by|when|while|if|because|there|it|with)\b/i;

export type Reflected = {
  inferences: ReflectionResult['inferences'];
  newEvals: ReflectionResult['new_unit_evals'];
  revised: ReflectionResult['revised_unit_evals'];
  candidate: PlaybookContent;
  summary: string;
  rationale: string;
  changedKeys: string[];
};

/** Which principles one before → after diff is evidence for, with the reasons. */
export function readDiff(before: string, after: string): { keys: string[]; worse: string; better: string; confidence: number } {
  const wb = words(before);
  const wa = words(after);
  const keys: string[] = [];
  const worse: string[] = [];
  const better: string[] = [];
  const added = contentWords(after).filter((w) => !new Set(contentWords(before)).has(w));
  const numbersAdded = added.some(hasDigits) || (/\bone in\b/i.test(after) && !/\bone in\b/i.test(before));

  if (numbersAdded || (wa.length > wb.length && added.length >= 2)) {
    keys.push('mirrors_user_terms');
    worse.push('Speaks in general terms where the user had a concrete figure or phrase.');
    better.push(`Carries the user's own terms${numbersAdded ? ' and numbers' : ''}: "${added.slice(0, 4).join(' ')}".`);
  }
  if (wa.length < wb.length && added.length <= 2 && !numbersAdded) {
    keys.push('brevity');
    worse.push(`Takes ${wb.length} words.`);
    better.push(`Says the same in ${wa.length}.`);
  }
  if (meanLen(wa) < meanLen(wb) - 0.3 && !numbersAdded) {
    keys.push('plain_words');
    worse.push('Leans on long or padded words.');
    better.push('Uses shorter, plainer words.');
  }
  if (WEAK.test(before) && !WEAK.test(after)) {
    keys.push('leads_with_subject');
    worse.push('Opens with a lead-in before the subject.');
    better.push('Starts with the subject.');
  }
  const confidence = keys.length === 0 ? 0.3 : Math.min(0.95, 0.55 + 0.15 * keys.length);
  return { keys: keys.slice(0, 2), worse: worse[0] ?? 'Unclear: looks like a content change.', better: better[0] ?? 'Unclear.', confidence };
}

/**
 * `overreach` makes the reflector retune a principle the evidence cannot carry
 * (leads_with_subject, too few evals) so the gate refuses the batch, as a hasty
 * reflector would. The showcase uses it for its abandoned batch.
 */
export function scriptedReflector(snap: ReflectionSnapshot, opts: { overreach?: boolean } = {}): Reflected {
  const inferences: Reflected['inferences'] = [];
  const newEvals: Reflected['newEvals'] = [];
  const examplesByKey = new Map<string, { before: string; after: string; edit_id: number | null; note: string }[]>();

  const signals = [
    ...snap.signals.edits.map((e) => ({ kind: 'edit' as const, id: e.id, before: e.before_text, after: e.after_text, context: `${e.field}: ${e.context ?? ''}`.trim() })),
    ...snap.signals.swaps.map((s) => ({ kind: 'mirror_choice' as const, id: s.id, before: s.shown_text, after: s.picked_text, context: s.context })),
  ];
  for (const s of signals) {
    const pure = !s.before.trim() || !s.after.trim();
    const d = pure ? { keys: [], worse: 'Pure insertion or deletion: a content change.', better: 'n/a', confidence: 0.3 } : readDiff(s.before, s.after);
    const index = inferences.length;
    inferences.push({
      signal: { kind: s.kind, id: s.id },
      why_before_worse: d.worse,
      why_after_better: d.better,
      principle_keys: d.keys,
      new_principle_proposal: null,
      confidence: d.confidence,
    });
    if (d.confidence < 0.5) continue;
    const added = contentWords(s.after).filter((w) => !new Set(contentWords(s.before)).has(w));
    const known = (key: string) =>
      snap.unit_evals.some((e) => e.principle_key === key && e.spec.preferred === s.after && e.spec.rejected === s.before) ||
      newEvals.some((e) => e.principle_key === key && e.spec.preferred === s.after && e.spec.rejected === s.before);
    for (const key of d.keys) {
      if (known(key)) continue; // a rerun of the same edit teaches nothing new
      // The edit's context carries the field text and the slot's evidence quotes (B3).
      const context = s.context;
      const spec: UnitEvalSpec = { context, preferred: s.after, rejected: s.before, principle_key: key, threshold: 0.5, note: `${s.kind} ${s.id}` };
      newEvals.push({ principle_key: key, spec, source: s.kind, source_id: s.id, inference_index: index });
      const ex = examplesByKey.get(key) ?? [];
      ex.push({ before: s.before, after: s.after, edit_id: s.kind === 'edit' ? s.id : null, note: `${s.kind} ${s.id}` });
      examplesByKey.set(key, ex);
    }
  }

  // Contradictions: an active eval that prefers what this batch's user just rejected.
  const revised: Reflected['revised'] = [];
  for (const old of snap.unit_evals) {
    if (old.status !== 'active') continue;
    const clash = newEvals.find((n) => n.principle_key === old.principle_key && n.spec.rejected.trim() === old.spec.preferred.trim());
    if (clash) revised.push({ id: old.id, status: 'quarantined', reason: `Contradicted by ${clash.source} ${clash.source_id}: the user now rejects the text this eval prefers.` });
  }

  // Candidate: the user's active content + the diffs as examples (max 6 per principle),
  // and a weight raise on principles that will have >= 5 evals behind them.
  const candidate: PlaybookContent = structuredClone(snap.base_version.content);
  const quarantined = new Set(revised.map((r) => r.id));
  const evalCount = (key: string) =>
    snap.unit_evals.filter((e) => e.status === 'active' && !quarantined.has(e.id) && e.principle_key === key).length +
    newEvals.filter((e) => e.principle_key === key).length;
  const changes: string[] = [];
  const changedKeys: string[] = [];
  for (const p of candidate.principles as Principle[]) {
    const ex = examplesByKey.get(p.key);
    if (!ex?.length) continue;
    const fresh = ex.filter((e) => !p.examples.some((o) => o.before === e.before && o.after === e.after));
    if (!fresh.length) continue;
    p.examples = [...p.examples, ...fresh].slice(-6);
    let line = `${p.key}: +${fresh.length} example(s)`;
    const n = evalCount(p.key);
    if (p.kind === 'preference' && n >= 5 && fresh.length >= 3) {
      const from = p.weight;
      p.weight = Math.min(3, Math.round((p.weight + 1) * 100) / 100); // +1: FakeJev margins are ~0.01 at +0.5
      if (p.weight !== from) {
        line += `, weight ${from} → ${p.weight} (${n} evals)`;
        changedKeys.push(p.key);
      }
    }
    changes.push(line);
  }

  if (opts.overreach) {
    const p = candidate.principles.find((x) => x.key === 'leads_with_subject');
    if (p) {
      const from = { w: p.weight, t: p.threshold };
      p.weight = 2;
      p.threshold = 0.9;
      p.question = { ...p.question, instructions: `${p.question.instructions} Reject any sentence whose first word is not its subject.` };
      changedKeys.push(p.key);
      changes.push(`leads_with_subject: weight ${from.w} → 2, threshold ${from.t} → 0.9, stricter question (${evalCount(p.key)} evals)`);
    }
  }

  const top = [...examplesByKey.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, v]) => `${k} (${v.length})`);
  const summary = [
    `# Batch ${snap.batch_id} for ${snap.user.username}: scripted reflector`,
    '',
    `${signals.length} signals; evidence for ${top.join(', ') || 'nothing'}. ${newEvals.length} new evals, ${revised.length} quarantined.`,
    '',
    '## Changes',
    ...changes.map((c) => `- ${c}`),
  ].join('\n');
  const rationale = `The user's diffs point at ${top[0] ?? 'no principle'}. Adding them as examples teaches Jev this user's version of the principle; the weight raise only lands where 5+ evals back it.`;
  return { inferences, newEvals, revised, candidate, summary, rationale, changedKeys };
}

/** Writes the batch directory exactly as the /reflect skill would. */
export function writeBatchDir(dir: string, snap: ReflectionSnapshot, r: Reflected) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const json = (name: string, v: unknown) => writeFileSync(join(dir, name), `${JSON.stringify(v, null, 2)}\n`);
  json('snapshot.json', snap);
  json('inferences.json', r.inferences);
  json('new-evals.json', r.newEvals);
  json('revised-evals.json', r.revised);
  json('candidate.json', r.candidate);
  writeFileSync(join(dir, 'summary.md'), `${r.summary}\n`);
  writeFileSync(join(dir, 'rationale.md'), `${r.rationale}\n`);
}

// ---- Printing --------------------------------------------------------------------------------

const hr = (title: string) => console.log(`\n${'='.repeat(78)}\n${title}\n${'='.repeat(78)}`);
const pct = (p: number, t: number) => (t ? `${p}/${t} ${String(Math.round((100 * p) / t)).padStart(3)}%` : '-');
const sentencesOf = (g: GenerationResult) => g.sentences.map((s) => ({ text: s.text, score: s.score }));

type UserRun = {
  username: string;
  describe: string;
  proof: 'prose' | 'evals';
  before: { field: string; gen: GenerationResult }[];
  after: { field: string; gen: GenerationResult }[];
  fromVersion: number;
  toVersion: number | null;
  status: string;
  rounds: { round: number; candidate: ReflectionResult['rounds'][number]['candidate']; baseline: ReflectionResult['rounds'][number]['baseline'] }[];
  latency: number[];
  weights: Record<string, { from: number; to: number; examplesFrom: number; examplesTo: number }>;
  edits: number;
};

// ---- Main ---------------------------------------------------------------------------------------

async function main() {

let dropDb: (() => Promise<void>) | null = null;
if (FRESH) {
  const db = await createTestDatabase();
  process.env.POSTGRES_URL = db.url;
  dropDb = db.drop;
}
assertLoopback(process.env.POSTGRES_URL ?? '');

const seed = await import('./seed-learning-demo');
const { getSignalsView, requestReflection } = await import('../src/domain/signals');
const { pullSnapshot, markBatchRunning, applyReflectionResult } = await import('../src/domain/reflection');
const { getEffectivePlaybook } = await import('../src/domain/playbooks');
const { getOrCreateUser } = await import('../src/domain/users');
const { readBatchDir, evaluateBatch } = await import('../src/evals/batch');
const { renderComparison, renderGate, percentile } = await import('../src/evals/report');
const { diffContent } = await import('../src/playbook/merge');
const { getJev } = await import('../src/jev');
const { closeDatabase } = await import('../src/domain/db/client');
const { flushTracking } = await import('../src/observe/posthog');

/** A batch left open by a crashed run would block Reflect: abandon it. */
async function abandonOpenBatch(userId: number) {
  const open = (await getSignalsView(userId)).open_batch;
  if (!open) return;
  const pb = await getEffectivePlaybook(userId);
  await applyReflectionResult({
    batch_id: open.id,
    base_version_id: pb.version_id,
    outcome: 'abandon',
    summary_md: 'Abandoned by demo-loop: left open by an earlier run.',
    inferences: [],
    new_unit_evals: [],
    revised_unit_evals: [],
    candidate_content: null,
    diff_md: '',
    rationale: '',
    rounds: [],
  });
  console.log(`  (abandoned batch ${open.id} left open by an earlier run)`);
}

const runs: UserRun[] = [];
let exitCode = 0;
try {
  console.log(`Learning loop demo  JEV_MODE=${process.env.JEV_MODE}  WRITER_MODE=${process.env.WRITER_MODE}  db=${new URL(process.env.POSTGRES_URL!).pathname.slice(1)}`);
  const jev = getJev();

  for (const taste of seed.TASTES) {
    hr(`${taste.username}: ${taste.describe}`);
    const existing = await getOrCreateUser(taste.username);
    await abandonOpenBatch(existing.id);

    // 1. seed
    const u = await seed.seedUser(taste.username);
    const pb0 = await getEffectivePlaybook(u.userId);
    console.log(`1. seeded clarification ${u.clarificationId}; playbook v${pb0.version}`);

    // 2–3. write each field, then the user edits it (sentence diffs)
    const before: UserRun['before'] = [];
    let edits = 0;
    for (const f of seed.DEMO_FIELDS) {
      const gen = await seed.writeField(u, f);
      before.push({ field: f.field, gen });
      const { recorded } = await seed.applyEdits(u, taste, f, gen.prose);
      edits += recorded.edits.length;
      for (const e of recorded.edits) console.log(`   edit ${f.field}[${e.sentence_index}]\n     - ${e.before_text}\n     + ${e.after_text}`);
    }
    console.log(`2-3. wrote ${before.length} fields, recorded ${edits} sentence edits`);

    // 4–5. Reflect, then the dev box pulls the snapshot
    const q = await requestReflection(u.userId);
    const snap = await pullSnapshot(q.batch_id);
    await markBatchRunning(q.batch_id);
    console.log(`4-5. batch ${q.batch_id}: ${q.signal_count} signals, ${snap.unit_evals.length} existing evals, base v${snap.base_version.version}`);

    // 6. the scripted reflector writes .reflect/<batch>/
    const reflected = scriptedReflector(snap);
    // Under .reflect/demo/, not .reflect/<id>/: reflect.ts treats numbered dirs there as
    // pulled batches waiting for the dev-box reflector.
    const dir = join('.reflect', 'demo', `${FRESH ? 'fresh-' : ''}${q.batch_id}`);
    writeBatchDir(dir, snap, reflected);
    for (const inf of reflected.inferences) console.log(`   why ${inf.signal.kind} ${inf.signal.id} [${inf.principle_keys.join(', ') || '-'}] ${inf.why_after_better}`);
    console.log(`6. reflector: ${reflected.inferences.length} inferences, ${reflected.newEvals.length} new evals, ${reflected.revised.length} quarantined; ${dir}/`);

    // 7–8. baseline vs candidate on the same suite, then the gate
    const files = readBatchDir(dir);
    const ev = await evaluateBatch(jev, files);
    if (!ev.candidate || !ev.gate) throw new Error('evaluateBatch returned no candidate run');
    console.log(`7. suite (${ev.baseline.report.results.length} evals):\n${renderComparison(ev.baseline, ev.candidate, ev.order)}`);
    console.log(`8. ${renderGate(ev.gate).replace(/\n/g, '\n   ')}`);
    const rounds = [{ round: 1, candidate: ev.candidate.report, baseline: ev.baseline.report }];
    writeFileSync(join(dir, 'rounds.json'), `${JSON.stringify(rounds.map((r) => ({ ...r, gate: { merge: ev.gate!.merge, reasons: ev.gate!.reasons } })), null, 2)}\n`);

    // 9. merge (or abandon) in one transaction; the server re-decides the gate
    const result: ReflectionResult = {
      batch_id: snap.batch_id,
      base_version_id: snap.base_version.id,
      outcome: ev.gate.merge ? 'merge' : 'abandon',
      summary_md: reflected.summary,
      inferences: reflected.inferences,
      new_unit_evals: reflected.newEvals,
      revised_unit_evals: reflected.revised,
      candidate_content: ev.gate.merge ? reflected.candidate : null,
      diff_md: diffContent(snap.base_version.content, reflected.candidate),
      rationale: reflected.rationale,
      rounds,
    };
    const applied = await applyReflectionResult(result);
    writeFileSync(join(dir, 'submitted'), `${JSON.stringify(applied.status)}\n`);
    const pb1 = await getEffectivePlaybook(u.userId);
    console.log(`9. ${applied.status}: v${pb0.version} → v${pb1.version}`);

    // 10. the same drafts, rewritten under the new playbook
    const after: UserRun['after'] = [];
    for (const f of seed.DEMO_FIELDS) after.push({ field: f.field, gen: await seed.writeField(u, f) });

    const weights: UserRun['weights'] = {};
    for (const p of pb1.content.principles) {
      const old = pb0.content.principles.find((o) => o.key === p.key);
      weights[p.key] = { from: old?.weight ?? 0, to: p.weight, examplesFrom: old?.examples.length ?? 0, examplesTo: p.examples.length };
    }
    runs.push({
      username: taste.username,
      describe: taste.describe,
      proof: taste.proof,
      before,
      after,
      fromVersion: pb0.version,
      toVersion: applied.status === 'merged' ? pb1.version : null,
      status: applied.status,
      rounds,
      latency: [...Object.values(ev.baseline.timing.latency_ms).flat(), ...Object.values(ev.candidate.timing.latency_ms).flat()],
      weights,
      edits,
    });
  }

  // ---- The proof ----------------------------------------------------------------------------
  hr('BEFORE / AFTER: same draft, rewritten under each user\'s new playbook');
  for (const r of runs) {
    console.log(`\n${r.username} (${r.describe})  v${r.fromVersion} → ${r.toVersion ? `v${r.toVersion}` : `${r.status}, still v${r.fromVersion}`}`);
    for (let i = 0; i < r.before.length; i++) {
      const b = sentencesOf(r.before[i].gen);
      const a = sentencesOf(r.after[i].gen);
      console.log(`  ${r.before[i].field}`);
      for (let k = 0; k < Math.max(a.length, b.length); k++) {
        const same = b[k]?.text === a[k]?.text;
        console.log(`    before ${b[k] ? b[k].score.toFixed(2) : '    '}  ${b[k]?.text ?? ''}`);
        console.log(`    after  ${a[k] ? a[k].score.toFixed(2) : '    '}  ${a[k]?.text ?? ''}${same ? '   (unchanged)' : ''}`);
      }
    }
  }

  hr('PASS RATES: users × principles × baseline/candidate (round 1), Jev latency');
  const keys = [...new Set(runs.flatMap((r) => Object.keys(r.rounds[0].baseline.by_principle)))];
  const head = ['user', ...keys.flatMap((k) => [`${k} base`, 'cand']), 'ALL base', 'cand', 'p50 ms', 'p95 ms', 'version'];
  const rows = runs.map((r) => {
    const { baseline, candidate } = r.rounds[r.rounds.length - 1];
    const cells = [r.username];
    for (const k of keys) {
      const b = baseline.by_principle[k];
      const c = candidate.by_principle[k];
      cells.push(b ? pct(b.passed, b.total) : '-', c ? pct(c.passed, c.total) : '-');
    }
    const n = (rep: typeof baseline) => [rep.results.filter((x) => x.passed).length, rep.results.length] as const;
    cells.push(pct(...n(baseline)), pct(...n(candidate)), String(percentile(r.latency, 50) ?? '-'), String(percentile(r.latency, 95) ?? '-'));
    cells.push(r.toVersion ? `v${r.fromVersion}→v${r.toVersion}` : r.status);
    return cells;
  });
  const widths = head.map((_, i) => Math.max(head[i].length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  console.log([line(head), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n'));

  hr('PLAYBOOKS DIVERGE: principle weight (examples) per user');
  const pkeys = [...new Set(runs.flatMap((r) => Object.keys(r.weights)))];
  for (const k of pkeys) {
    const cells = runs.map((r) => {
      const w = r.weights[k];
      if (!w) return `${r.username}: -`;
      const wt = w.from === w.to ? `${w.to}` : `${w.from}→${w.to}`;
      const ex = w.examplesFrom === w.examplesTo ? `${w.examplesTo}` : `${w.examplesFrom}→${w.examplesTo}`;
      return `${r.username}: w ${wt} (ex ${ex})`.padEnd(30);
    });
    console.log(`  ${k.padEnd(20)} ${cells.join('  ')}`);
  }

  // ---- Checks: the demo must actually show learning ---------------------------------------------
  hr('CHECKS');
  const checks: [string, boolean][] = [];
  for (const r of runs) {
    checks.push([`${r.username}: made edits (${r.edits})`, r.edits > 0]);
    checks.push([`${r.username}: batch merged and bumped the version`, r.status === 'merged' && r.toVersion !== null]);
    if (r.proof === 'prose') {
      const changed = r.before.some((b, i) => b.gen.prose !== r.after[i].gen.prose);
      checks.push([`${r.username}: at least one sentence changed after the merge`, changed]);
    } else {
      const { baseline, candidate } = r.rounds[r.rounds.length - 1];
      const passed = (rep: typeof baseline) => rep.results.filter((x) => x.passed).length;
      checks.push([
        `${r.username}: merged version passes more of their unit evals (${passed(baseline)} → ${passed(candidate)} of ${candidate.results.length})`,
        passed(candidate) > passed(baseline),
      ]);
    }
  }
  if (runs.length === 2) {
    const [a, b] = runs;
    const differ = a.after.some((x, i) => x.gen.prose !== b.after[i].gen.prose);
    checks.push([`${a.username} and ${b.username} now write the same draft differently`, differ]);
    const wa = JSON.stringify(a.weights);
    const wb = JSON.stringify(b.weights);
    checks.push([`${a.username} and ${b.username} playbooks differ`, wa !== wb]);
  }
  for (const [label, ok] of checks) console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
  const evalProof = runs.filter((r) => r.proof === 'evals').map((r) => r.username);
  if (evalProof.length)
    console.log(
      `\n  NOTE: offline, FakeJev's heuristics make a short concrete sentence win for every taste, so ${evalProof.join(', ')}'s prose may not move` +
        `\n  after the merge. The demo claims only that their unit-eval suite improves; showing their sentences change needs the real LLM judge (JEV_MODE=llm).`,
    );
  if (checks.some(([, ok]) => !ok)) exitCode = 1;
} catch (err) {
  exitCode = 1;
  console.error('\ndemo-loop failed:', err instanceof Error ? (err.stack ?? err.message) : err);
} finally {
  await flushTracking().catch(() => {});
  await closeDatabase().catch(() => {});
  if (dropDb) await dropDb().catch(() => {});
}
process.exit(exitCode);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
