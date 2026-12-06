// Owns the pairwise unit eval: does Jev prefer the user's version (preferred)
// over the version they rejected, under one principle? The suite runner and the
// merge gate call this once per unit eval.
import type { JevClient, Principle, UnitEvalSpec } from '../shared/learning';

/**
 * P(preferred beats rejected) = p_pref / (p_pref + p_rej) under that one principle (0.5 when
 * both are 0). Passed when the probability reaches spec.threshold (default 0.5).
 */
export async function judgePair(
  jev: JevClient,
  spec: UnitEvalSpec,
  principle: Principle,
): Promise<{ passed: boolean; probability: number }> {
  const res = await jev.judge({ context: spec.context, candidates: [spec.preferred, spec.rejected], principles: [principle] });
  const p = (i: number) => res.judgements.find((j) => j.candidate_index === i && j.principle_key === principle.key)?.probability ?? 0.5;
  const pPref = p(0);
  const pRej = p(1);
  const probability = pPref + pRej > 0 ? pPref / (pPref + pRej) : 0.5;
  const threshold = Number.isFinite(spec.threshold) ? spec.threshold : 0.5;
  return { passed: probability >= threshold, probability };
}
