// Owns the arithmetic on Jev judgements: the compound score of one candidate,
// its weakest principles (what the next hill-climb variants aim at), and the
// assembly of a JevResponse (scores + ranking) shared by every JevClient.
// Pure functions, no I/O.
import type { JevJudgement, JevResponse, Principle } from '../shared/learning';

const FLOOR = 1e-4;

/**
 * Compound score of one candidate, 0..1.
 * - Any failed hard_rule judgement gives 0 (a gate, its weight is ignored).
 * - Otherwise exp(Σ weight·ln(max(p, 1e-4)) / Σ weight) over the preferences: a weighted
 *   geometric mean of the pass probabilities, so one very weak principle drags the score down
 *   and a heavier principle counts for more.
 * - Principles without a judgement are skipped; no preferences at all gives 1.
 */
export function compoundScore(js: JevJudgement[], principles: Principle[], candidateIndex: number): number {
  const mine = byKey(js, candidateIndex);
  let sum = 0;
  let weights = 0;
  for (const p of principles) {
    const j = mine.get(p.key);
    if (!j) continue;
    if (p.kind === 'hard_rule') {
      if (!j.passed) return 0;
      continue;
    }
    const w = Math.max(0, p.weight);
    sum += w * Math.log(Math.max(j.probability, FLOOR));
    weights += w;
  }
  return weights > 0 ? Math.exp(sum / weights) : 1;
}

/**
 * The candidate's n weakest principles, worst first: failed hard rules, then preferences by
 * margin under their threshold (probability − threshold), ties broken by heavier weight first.
 */
export function weakestPrinciples(js: JevJudgement[], principles: Principle[], candidateIndex: number, n = 2): Principle[] {
  const mine = byKey(js, candidateIndex);
  const rank = (p: Principle) => {
    const j = mine.get(p.key);
    const margin = (j?.probability ?? 0.5) - p.threshold;
    return p.kind === 'hard_rule' ? (j && !j.passed ? -10 : 10) : margin;
  };
  return principles
    .filter((p) => mine.has(p.key))
    .sort((a, b) => rank(a) - rank(b) || b.weight - a.weight)
    .slice(0, n);
}

/** Scores and ranks every candidate; the common tail of each JevClient's judge(). */
export function buildResponse(
  judgements: JevJudgement[],
  principles: Principle[],
  candidateCount: number,
  model: string,
  startedAt: number,
): JevResponse {
  const scores = Array.from({ length: candidateCount }, (_, i) => compoundScore(judgements, principles, i));
  const ranking = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b);
  return { judgements, scores, ranking, model, latency_ms: Date.now() - startedAt };
}

/** Clamp to [0, 1]; non-numbers become 0.5. */
export function clampProbability(p: unknown): number {
  const n = typeof p === 'number' && Number.isFinite(p) ? p : 0.5;
  return Math.min(1, Math.max(0, n));
}

function byKey(js: JevJudgement[], candidateIndex: number): Map<string, JevJudgement> {
  const m = new Map<string, JevJudgement>();
  for (const j of js) if (j.candidate_index === candidateIndex) m.set(j.principle_key, j);
  return m;
}
