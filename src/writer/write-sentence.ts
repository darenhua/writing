import { compoundScore, weakestPrinciples } from '../jev';
import { CLIMB, type ClimbIteration, type ClimbVariant, type EffectivePlaybook, type JevClient, type Principle, type SentenceSlot, type SentenceResult } from '../shared/learning';

// The oracle loop for one sentence slot (PRIMARY-SPEC "The oracle loop"):
// up to CLIMB.iterations rounds of "the writer drafts variants → Jev scores them
// all against the user's principles → keep the best". Iteration 1 drafts from
// different angles; later iterations revise the best so far, aimed at its
// weakest principles. Choice probabilities are relative to the set judged
// together, so from iteration 2 on the incumbent is re-judged beside the new
// variants (it appears with angle "kept"). Iteration 2 also judges the
// clarifier's sentence as written (angle "draft"). No database access: generate.ts
// persists the result.

export type DraftFn = (input: {
  slot: SentenceSlot;
  writerSection: string;
  principles: Principle[];
  /** From iteration 2: the best so far, its weakest principles and the angle it came from (revisions keep it). */
  best?: { text: string; weakest: Principle[]; angle?: string };
  n: number;
}) => Promise<{ text: string; angle?: string }[]>;

/** One Jev call's metadata, which SentenceResult does not carry but the judgements table needs. */
export type JudgeCall = { slot_index: number; attempt: number; model: string; latency_ms: number; best_score: number; passed: boolean; probabilities: Record<string, number> };

export type WriteSentenceDeps = {
  jev: JevClient;
  draft: DraftFn;
  /** Wall-clock ms after which no new iteration starts (the best so far is returned). */
  deadline?: number;
  onJudged?: (call: JudgeCall) => void;
};

export const KEPT_ANGLE = 'kept';
export const DRAFT_ANGLE = 'draft';

export function renderJevContext(slot: SentenceSlot): string {
  const ev = slot.evidence.length ? `\nEvidence (the user's own words):\n${slot.evidence.map((e) => `> ${e}`).join('\n')}` : '';
  const sib = slot.siblings.length ? `\nOther sentences in this field cover: ${slot.siblings.join(' | ')}` : '';
  return `Question: ${slot.question}\nThis sentence says: ${slot.point}${ev}${sib}`;
}

const allPassed = (v: ClimbVariant) => v.judgements.length > 0 && v.judgements.every((j) => j.passed);

/** Best index: highest score; ties go to the shorter text, then the earlier index (deterministic). */
function pickBest(variants: ClimbVariant[]): number {
  let best = 0;
  for (let i = 1; i < variants.length; i++) {
    const a = variants[i];
    const b = variants[best];
    if (a.score > b.score + 1e-9 || (Math.abs(a.score - b.score) <= 1e-9 && a.text.length < b.text.length)) best = i;
  }
  return best;
}

export async function writeSentence(slot: SentenceSlot, playbook: EffectivePlaybook, deps: WriteSentenceDeps): Promise<SentenceResult> {
  const principles = playbook.content.principles;
  const writerSection = playbook.content.sections.writer ?? '';
  const context = renderJevContext(slot);
  const iterations: ClimbIteration[] = [];
  let best: ClimbVariant | null = null;
  let bestAngle: string | undefined; // the winning angle, carried through "kept" re-judges

  for (let attempt = 1; attempt <= CLIMB.iterations; attempt++) {
    if (attempt > 1 && deps.deadline && Date.now() > deps.deadline) break;
    const weakest = best ? weakestPrinciples(best.judgements, principles, 0) : [];
    const drafted = await deps.draft({
      slot,
      writerSection,
      principles,
      best: best ? { text: best.text, weakest, angle: bestAngle } : undefined,
      n: CLIMB.variantsPerIteration,
    });
    // Drop empties and repeats (of each other and of the incumbent).
    const seen = new Set(best ? [best.text] : []);
    const fresh = drafted.filter((d) => {
      const t = d.text.trim();
      if (!t || seen.has(t)) return false;
      seen.add(t);
      return true;
    }).map((d) => ({ text: d.text.trim(), angle: d.angle }));
    // The clarifier's own sentence is judged in iteration 2, beside the incumbent, so the
    // climb never returns something Jev likes less than what the clarifier wrote (and
    // iteration 1 is all the writer's). It also fills in when the writer drafted too little.
    const point = slot.point.trim();
    if (point && !seen.has(point) && (attempt === 2 || (best ? 1 : 0) + fresh.length < 2)) fresh.unshift({ text: point, angle: DRAFT_ANGLE });
    if (!fresh.length) break;

    const texts = [...(best ? [best.text] : []), ...fresh.map((f) => f.text)];
    const angles = [...(best ? [KEPT_ANGLE] : []), ...fresh.map((f) => f.angle)];
    const res = await deps.jev.judge({ context, candidates: texts, principles });
    const variants: ClimbVariant[] = texts.map((text, i) => {
      const judgements = res.judgements.filter((j) => j.candidate_index === i);
      return { text, angle: angles[i], score: compoundScore(res.judgements, principles, i), judgements };
    });
    const bestIndex = pickBest(variants);
    // Store judgements with candidate_index relative to its own variant (0), so a
    // variant can be re-scored on its own later (weakestPrinciples(best.judgements, _, 0)).
    for (const v of variants) v.judgements = v.judgements.map((j) => ({ ...j, candidate_index: 0 }));
    iterations.push({ attempt, variants, best_index: bestIndex });

    const winner = variants[bestIndex];
    const improved = !best || winner.text !== best.text;
    if (winner.angle !== KEPT_ANGLE) bestAngle = winner.angle;
    best = winner;
    deps.onJudged?.({
      slot_index: slot.slot_index,
      attempt,
      model: res.model,
      latency_ms: res.latency_ms,
      best_score: winner.score,
      passed: allPassed(winner),
      probabilities: Object.fromEntries(winner.judgements.map((j) => [j.principle_key, Math.round(j.probability * 1000) / 1000])),
    });
    // Early stop: everything clears its threshold, or the incumbent held.
    if (allPassed(winner) || !improved) break;
  }

  if (!best) {
    // The writer drafted nothing usable: keep the clarifier's own point.
    return { slot_index: slot.slot_index, text: slot.point, score: 0, flagged: true, iterations };
  }
  return { slot_index: slot.slot_index, text: best.text, score: best.score, flagged: !allPassed(best), iterations };
}
