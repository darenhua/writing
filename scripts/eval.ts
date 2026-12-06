// Runs a unit-eval suite and prints ONE comparison table: a row per principle,
// baseline vs candidate pass/total, Δ points, p50/p95 Jev latency; then the gate.
// Usage:
//   npm run eval -- --user <name> [--candidate content.json]   local DB: the user's active suite
//                                                              on the active version (vs a candidate)
//   npm run eval -- --batch .reflect/<id>                      a pulled batch dir, no DB, nothing recorded
//   --concurrency 4   Jev calls in flight. JEV_MODE=fake|llm|http picks the judge (see src/jev).
// --user reads POSTGRES_URL through the domain layer and refuses a non-loopback database.

import { parseArgs } from 'node:util';
import { evaluateBatch, readBatchDir, readJson } from '../src/evals/batch';
import { changedPrincipleKeys, decideGate } from '../src/evals/gate';
import { renderComparison, renderGate, type SuiteRun } from '../src/evals/report';
import { runSuiteTimed, SuiteError } from '../src/evals/suite';
import { getJev } from '../src/jev';
import type { PlaybookContent } from '../src/shared/learning';
import { assertLoopback } from './test-db';

const { values } = parseArgs({
  options: {
    user: { type: 'string' },
    candidate: { type: 'string' },
    batch: { type: 'string' },
    concurrency: { type: 'string', default: '4' },
    help: { type: 'boolean', default: false },
  },
});
const concurrency = Math.max(1, Number(values.concurrency) || 4);

if (values.help || (!values.user && !values.batch)) {
  console.log('Usage: npm run eval -- --user <name> [--candidate content.json] | --batch <dir>  [--concurrency 4]');
  process.exit(values.help ? 0 : 1);
}

try {
  if (values.batch) await evalBatch(values.batch);
  else await evalUser(values.user!, values.candidate);
} catch (err) {
  console.error(err instanceof SuiteError ? `suite not scored: ${err.message}` : err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}

async function evalBatch(dir: string) {
  const files = readBatchDir(dir);
  const r = await evaluateBatch(getJev(), files, { concurrency });
  console.log(`Batch ${files.snapshot.batch_id} · ${files.snapshot.user.username} · ${r.baseline.report.results.length} evals (${files.newEvals.length} new) · ${files.rounds.length} round(s) recorded`);
  if (r.changedKeys.length) console.log(`Retuned principles: ${r.changedKeys.join(', ')}`);
  console.log('');
  console.log(renderComparison(r.baseline, r.candidate ?? undefined, r.order));
  if (r.gate) console.log(`\n${renderGate(r.gate)}`);
}

async function evalUser(username: string, candidatePath?: string) {
  assertLoopback(process.env.POSTGRES_URL ?? '');
  // Domain imports are dynamic so --batch runs without a database.
  const { getOrCreateUser, getEffectivePlaybook, getEvalsView, closeDatabase } = await import('../src/domain');
  try {
    // getOrCreateUser is the only lookup by name; on a loopback DB a typo just adds an empty user.
    const user = await getOrCreateUser(username);
    const active = await getEffectivePlaybook(user.id);
    const evals = (await getEvalsView(user.id)).evals.filter((e) => e.status === 'active').map((e) => ({ id: e.id, spec: e.spec }));
    const jev = getJev();

    const baseline: SuiteRun = { label: `v${active.version}`, ...(await runSuiteTimed(jev, active.content, evals, { concurrency })) };
    let candidate: SuiteRun | undefined;
    let content: PlaybookContent | undefined;
    if (candidatePath) {
      const raw = readJson<PlaybookContent | { content: PlaybookContent }>(candidatePath);
      content = 'principles' in raw ? raw : raw.content;
      candidate = { label: 'candidate', ...(await runSuiteTimed(jev, content, evals, { concurrency })) };
    }

    console.log(`${username} · active v${active.version} · ${evals.length} active evals`);
    console.log('');
    console.log(renderComparison(baseline, candidate, (content ?? active.content).principles.map((p) => p.key)));
    if (candidate && content) {
      const changed = changedPrincipleKeys(active.content, content);
      if (changed.length) console.log(`\nRetuned principles: ${changed.join(', ')}`);
      console.log(`\n${renderGate(decideGate(candidate.report, baseline.report, changed))}`);
    }
  } finally {
    await closeDatabase();
  }
}
