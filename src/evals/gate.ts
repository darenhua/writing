// The merge gate (PRIMARY-SPEC "merge or abandon"). Pure: it reads two suite
// reports run on the same evals and decides whether the candidate playbook may
// replace the baseline. The dev box prints this decision after every round, and
// the server re-decides from the last round before it merges, so every rule
// lives here and nowhere else.

import { GATE, type GateDecision, type PlaybookContent, type SuiteReport } from '../shared/learning';

/**
 * Merge iff all hold:
 *   - candidate.pass_rate >= baseline.pass_rate
 *   - no principle drops by more than GATE.maxPrincipleDropPts points
 *   - every new eval (unit_eval_id null) passes on the candidate
 *   - each principle in `changedKeys` (question, threshold or weight changed, or
 *     newly added; see changedPrincipleKeys) has >= GATE.minEvalsToRetunePrinciple evals
 * Rates are compared as integer counts so 3/4 vs 7/10 isn't refused by float noise.
 */
export function decideGate(candidate: SuiteReport, baseline: SuiteReport, changedKeys: string[] = []): GateDecision {
  const reasons: string[] = [];
  let merge = true;
  const fail = (reason: string) => {
    merge = false;
    reasons.push(`FAIL ${reason}`);
  };
  const ok = (reason: string) => reasons.push(`ok   ${reason}`);

  // 1. Overall pass rate, compared by cross-multiplying counts.
  const c = totals(candidate);
  const b = totals(baseline);
  // An empty baseline can't be beaten; an empty candidate against a real baseline ran nothing.
  const notWorse = b.total === 0 ? true : c.total === 0 ? false : c.passed * b.total >= b.passed * c.total;
  (notWorse ? ok : fail)(`pass rate ${pct(c)} vs baseline ${pct(b)}`);

  // 2. No principle drops by more than maxPrincipleDropPts points.
  //    drop_pts = 100 * (bp/bt - cp/ct) > max  <=>  100 * (bp*ct - cp*bt) > max * bt * ct
  const drops: string[] = [];
  for (const [key, base] of Object.entries(baseline.by_principle)) {
    if (base.total === 0) continue;
    const cand = candidate.by_principle[key] ?? { passed: 0, total: 0 };
    const dropped =
      cand.total === 0 ? base.passed > 0 : 100 * (base.passed * cand.total - cand.passed * base.total) > GATE.maxPrincipleDropPts * base.total * cand.total;
    if (dropped) drops.push(`${key} ${pct(base)} → ${pct(cand)}`);
  }
  if (drops.length) fail(`principles dropped more than ${GATE.maxPrincipleDropPts} pts: ${drops.join(', ')}`);
  else ok(`no principle dropped more than ${GATE.maxPrincipleDropPts} pts`);

  // 3. Every new eval passes on the candidate.
  const fresh = candidate.results.filter((r) => r.unit_eval_id === null);
  const freshFailed = fresh.filter((r) => !r.passed);
  if (freshFailed.length) {
    const keys = [...new Set(freshFailed.map((r) => r.principle_key))].join(', ');
    fail(`${freshFailed.length}/${fresh.length} new evals fail on the candidate (${keys})`);
  } else ok(`${fresh.length} new eval(s) pass on the candidate`);

  // 4. A retuned principle needs enough evals behind it.
  const thin = [...new Set(changedKeys)]
    .map((key) => ({ key, n: candidate.by_principle[key]?.total ?? 0 }))
    .filter(({ n }) => n < GATE.minEvalsToRetunePrinciple);
  if (thin.length)
    fail(`retuned principles need >= ${GATE.minEvalsToRetunePrinciple} evals: ${thin.map(({ key, n }) => `${key} has ${n}`).join(', ')}`);
  else if (changedKeys.length) ok(`retuned principles have >= ${GATE.minEvalsToRetunePrinciple} evals each (${changedKeys.join(', ')})`);

  return { merge, reasons, candidate, baseline };
}

/**
 * Keys whose question, threshold or weight differ between two contents, plus
 * keys new in the candidate. Examples and statement may change freely. A key
 * removed from the candidate is not listed: its evals fail in the suite instead.
 * Pass the result as decideGate's third argument (the server must too).
 */
export function changedPrincipleKeys(baseline: PlaybookContent, candidate: PlaybookContent): string[] {
  const before = new Map(baseline.principles.map((p) => [p.key, p]));
  const changed: string[] = [];
  for (const p of candidate.principles) {
    const old = before.get(p.key);
    if (
      !old ||
      old.threshold !== p.threshold ||
      old.weight !== p.weight ||
      old.question.type !== p.question.type ||
      old.question.instructions.trim() !== p.question.instructions.trim()
    )
      changed.push(p.key);
  }
  return changed;
}

function totals(report: SuiteReport): { passed: number; total: number } {
  return { passed: report.results.filter((r) => r.passed).length, total: report.results.length };
}

function pct({ passed, total }: { passed: number; total: number }): string {
  return total === 0 ? '0/0' : `${passed}/${total} (${Math.round((100 * passed) / total)}%)`;
}
