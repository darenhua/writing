// Renders suite results as ONE comparison table for the terminal: a row per
// principle (plus new evals and the total), baseline vs candidate pass/total,
// the change in points, and p50/p95 Jev latency. Then the gate decision, one
// reason per line. Plain text, no colors, so it reads the same in a journal.

import type { GateDecision, SuiteReport } from '../shared/learning';
import type { SuiteTiming } from './suite';

export type SuiteRun = { label: string; report: SuiteReport; timing: SuiteTiming };

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

export function renderComparison(baseline: SuiteRun, candidate?: SuiteRun, order: string[] = []): string {
  const runs = candidate ? [baseline, candidate] : [baseline];
  const keys = [...new Set([...order, ...runs.flatMap((r) => Object.keys(r.report.by_principle))])].filter((k) =>
    runs.some((r) => r.report.by_principle[k]),
  );

  const header = ['Principle', ...runs.map((r) => r.label)];
  if (candidate) header.push('Δ pts');
  header.push(...runs.map((r) => `${r.label} p50/p95 ms`));

  const row = (name: string, counts: ({ passed: number; total: number } | undefined)[], lat: number[][]) => {
    const cells = [name, ...counts.map(cell)];
    if (candidate) cells.push(delta(counts[0], counts[1]));
    cells.push(...lat.map(latency));
    return cells;
  };

  const rows = keys.map((k) => row(k, runs.map((r) => r.report.by_principle[k]), runs.map((r) => r.timing.latency_ms[k] ?? [])));
  const freshCounts = runs.map((r) => count(r.report.results.filter((x) => x.unit_eval_id === null)));
  if (freshCounts.some((c) => c.total)) rows.push(row('(new evals)', freshCounts, runs.map(() => [])));
  rows.push(row('TOTAL', runs.map((r) => count(r.report.results)), runs.map((r) => Object.values(r.timing.latency_ms).flat())));

  return table([header, ...rows]);
}

export function renderGate(gate: GateDecision): string {
  return [`GATE: ${gate.merge ? 'MERGE' : 'REFUSE'}`, ...gate.reasons.map((r) => `  ${r}`)].join('\n');
}

function count(results: { passed: boolean }[]) {
  return { passed: results.filter((r) => r.passed).length, total: results.length };
}

function cell(c: { passed: number; total: number } | undefined): string {
  if (!c || c.total === 0) return '-';
  return `${c.passed}/${c.total} ${String(Math.round((100 * c.passed) / c.total)).padStart(3)}%`;
}

function delta(a?: { passed: number; total: number }, b?: { passed: number; total: number }): string {
  if (!a?.total || !b?.total) return '-';
  const d = Math.round(100 * (b.passed / b.total - a.passed / a.total));
  return d === 0 ? '0' : d > 0 ? `+${d}` : String(d);
}

function latency(values: number[]): string {
  const p50 = percentile(values, 50);
  return p50 === null ? '-' : `${p50}/${percentile(values, 95)}`;
}

function table(rows: string[][]): string {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  const rule = widths.map((w) => '-'.repeat(w)).join('  ');
  return [line(rows[0]), rule, ...rows.slice(1, -1).map(line), rule, line(rows[rows.length - 1])].join('\n');
}
