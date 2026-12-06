// The unit-eval suite runner: every pairwise eval judged by Jev under one
// playbook's principles, folded into a SuiteReport. Used by `npm run eval`, by
// `npm run reflect -- eval` on the dev box, and by the demo loop. No database:
// callers hand in the content and the evals.

import { judgePair } from '../jev/pairwise';
import type { JevClient, JevRequest, PlaybookContent, SuiteReport, UnitEvalOutcome, UnitEvalSpec } from '../shared/learning';

export type SuiteEval = { id: number | null; spec: UnitEvalSpec };

/** Jev wall-clock per call, grouped by principle key (beside the frozen SuiteReport). */
export type SuiteTiming = { latency_ms: Record<string, number[]> };

/** One eval Jev could not judge. Errored is not failed: a round with errors says nothing. */
export class SuiteError extends Error {
  constructor(
    readonly failures: { index: number; principle_key: string; error: string }[],
    readonly total: number,
  ) {
    super(`${failures.length}/${total} Jev call(s) errored; first (${failures[0]?.principle_key}): ${failures[0]?.error}`);
  }
}

/** Results with unit_eval_id null are NEW evals from this batch. Throws SuiteError when any Jev call fails. */
export async function runSuite(jev: JevClient, content: PlaybookContent, evals: SuiteEval[], opts?: { concurrency?: number }): Promise<SuiteReport> {
  return (await runSuiteTimed(jev, content, evals, opts)).report;
}

export async function runSuiteTimed(
  jev: JevClient,
  content: PlaybookContent,
  evals: SuiteEval[],
  opts?: { concurrency?: number },
): Promise<{ report: SuiteReport; timing: SuiteTiming }> {
  const timing: SuiteTiming = { latency_ms: {} };
  const timed: JevClient = {
    async judge(req: JevRequest) {
      const started = performance.now();
      try {
        return await jev.judge(req);
      } finally {
        const key = req.principles[0]?.key ?? '?';
        (timing.latency_ms[key] ??= []).push(Math.round(performance.now() - started));
      }
    },
  };
  const principles = new Map(content.principles.map((p) => [p.key, p]));
  const results: UnitEvalOutcome[] = new Array(evals.length);
  const failures: SuiteError['failures'] = [];

  let next = 0;
  const worker = async () => {
    for (let i = next++; i < evals.length; i = next++) {
      const { id, spec } = evals[i];
      const principle = principles.get(spec.principle_key);
      if (!principle) {
        // The candidate dropped a principle that still has evals: they fail, they don't vanish.
        results[i] = { unit_eval_id: id, principle_key: spec.principle_key, passed: false, probability: 0 };
        continue;
      }
      try {
        const { passed, probability } = await judgePair(timed, spec, principle);
        results[i] = { unit_eval_id: id, principle_key: spec.principle_key, passed, probability };
      } catch (err) {
        failures.push({ index: i, principle_key: spec.principle_key, error: err instanceof Error ? err.message : String(err) });
      }
    }
  };
  const concurrency = Math.max(1, Math.min(opts?.concurrency ?? 4, evals.length || 1));
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (failures.length) throw new SuiteError(failures, evals.length);

  const by_principle: SuiteReport['by_principle'] = {};
  for (const r of results) {
    const row = (by_principle[r.principle_key] ??= { passed: 0, total: 0 });
    row.total += 1;
    if (r.passed) row.passed += 1;
  }
  const passed = results.filter((r) => r.passed).length;
  // An empty suite reports 0 (the table shows 0/0); the gate compares counts, not this rate.
  return { report: { pass_rate: results.length ? passed / results.length : 0, by_principle, results }, timing };
}
