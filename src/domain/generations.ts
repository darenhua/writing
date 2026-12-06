import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { GenerationDetail, SentencesView, FieldSentences } from '../shared/learning-api';
import type { ClimbIteration, ClimbVariant, JevJudgement, PlaybookContent } from '../shared/learning';
import { FIELDS } from '../shared/vocabulary';
import type { ClimbedField } from '../writer/generate';
import { inTransaction, ready, type Executor } from './db/client';
import { candidates, clarifications, generations, judgements, playbookVersions } from './db/schema';

// Writer rollouts: one generations row per field write, every variant the climb
// drafted (candidates, one row per slot × attempt × variant, re-judged
// incumbents included with angle "kept") and every Jev judgement. Exactly one
// candidate per (generation, slot) is chosen: the accepted sentence, whose text
// appears verbatim in the saved prose (signals.ts matches edits against it, and
// a swap flips it). Reads rebuild the climb view and the editor's sentences.

type StoredPlan = Pick<ClimbedField, 'question' | 'layout' | 'slots' | 'bullets' | 'jev_model'>;

export async function saveGeneration(
  args: {
    userId: number;
    clarificationId: number | null;
    researchId: number | null;
    field: string;
    contextHash: string;
    playbookVersionId: number;
    writerModel: string;
    climbed: ClimbedField;
  },
  tx?: Executor,
): Promise<number> {
  const { climbed } = args;
  const latency = new Map(climbed.calls.map((c) => [`${c.slot_index}:${c.attempt}`, c]));

  // Lay out every row before the transaction opens; inside it only `t` is used.
  type Row = { slot_index: number; attempt: number; text: string; angle: string | null; compound_score: number | null; rank: number; chosen: boolean; flagged: boolean; judgements: JevJudgement[] };
  const rows: Row[] = [];
  for (const s of climbed.sentences) {
    let chosenSet = false;
    const take = (text: string, angle: string | null | undefined) => {
      const yes = !chosenSet && text === s.text && angle !== 'kept';
      if (yes) chosenSet = true;
      return yes;
    };
    for (const it of s.iterations) {
      const order = rankOrder(it);
      it.variants.forEach((v, vi) => {
        const chosen = take(v.text, v.angle);
        rows.push({
          slot_index: s.slot_index,
          attempt: it.attempt,
          text: v.text,
          angle: v.angle ?? null,
          compound_score: v.score,
          rank: order.indexOf(vi) + 1,
          chosen,
          flagged: chosen && s.flagged,
          judgements: v.judgements,
        });
      });
    }
    if (!chosenSet) {
      // No climb (or the accepted text only appeared as "kept"): record the accepted sentence itself.
      rows.push({ slot_index: s.slot_index, attempt: Math.max(1, s.iterations.length), text: s.text, angle: null, compound_score: s.score, rank: 1, chosen: true, flagged: s.flagged, judgements: [] });
    }
  }
  const plan: StoredPlan = { question: climbed.question, layout: climbed.layout, slots: climbed.slots, bullets: climbed.bullets, jev_model: climbed.jev_model };

  return inTransaction(tx, async (t) => {
    const [gen] = await t
      .insert(generations)
      .values({
        user_id: args.userId,
        clarification_id: args.clarificationId,
        research_id: args.researchId,
        field: args.field,
        context_hash: args.contextHash,
        playbook_version_id: args.playbookVersionId,
        writer_model: args.writerModel,
        plan,
        final_text: climbed.prose,
        smoothed: climbed.smoothed,
      })
      .returning({ id: generations.id });
    if (!rows.length) return gen.id;
    const inserted = await t
      .insert(candidates)
      .values(rows.map(({ judgements: _j, ...r }) => ({ ...r, generation_id: gen.id })))
      .returning({ id: candidates.id });
    const jRows = rows.flatMap((r, i) => {
      const call = latency.get(`${r.slot_index}:${r.attempt}`);
      return r.judgements.map((j) => ({
        candidate_id: inserted[i].id,
        principle_key: j.principle_key,
        answer: j.answer,
        probability: j.probability,
        passed: j.passed,
        jev_model_version: call?.model ?? climbed.jev_model,
        latency_ms: Math.round(call?.latency_ms ?? 0),
      }));
    });
    if (jRows.length) await t.insert(judgements).values(jRows);
    return gen.id;
  });
}

/** Variant indexes best first: the climb's pick, then by score. */
function rankOrder(it: ClimbIteration): number[] {
  const rest = it.variants.map((_, i) => i).filter((i) => i !== it.best_index);
  rest.sort((a, b) => it.variants[b].score - it.variants[a].score || a - b);
  return [it.best_index, ...rest];
}

async function loadCandidates(db: Executor, generationIds: number[]) {
  if (!generationIds.length) return { cands: [], judgementsByCandidate: new Map<number, (typeof judgements.$inferSelect)[]>() };
  const cands = await db
    .select()
    .from(candidates)
    .where(inArray(candidates.generation_id, generationIds))
    .orderBy(asc(candidates.slot_index), asc(candidates.attempt), asc(candidates.id));
  const js = cands.length ? await db.select().from(judgements).where(inArray(judgements.candidate_id, cands.map((c) => c.id))).orderBy(asc(judgements.id)) : [];
  const judgementsByCandidate = new Map<number, (typeof judgements.$inferSelect)[]>();
  for (const j of js) judgementsByCandidate.set(j.candidate_id, [...(judgementsByCandidate.get(j.candidate_id) ?? []), j]);
  return { cands, judgementsByCandidate };
}

export async function getGenerationDetail(userId: number, id: number): Promise<GenerationDetail | null> {
  const db = await ready();
  const [row] = await db
    .select({ gen: generations, version: playbookVersions.version, content: playbookVersions.content })
    .from(generations)
    .innerJoin(playbookVersions, eq(playbookVersions.id, generations.playbook_version_id))
    .where(and(eq(generations.id, id), eq(generations.user_id, userId)));
  if (!row) return null;
  const { gen } = row;
  const plan = (gen.plan ?? {}) as Partial<StoredPlan>;
  const content = row.content as PlaybookContent;
  const { cands, judgementsByCandidate } = await loadCandidates(db, [gen.id]);

  const slotIndexes = [...new Set([...(plan.slots ?? []).map((s) => s.slot_index), ...cands.map((c) => c.slot_index)])].sort((a, b) => a - b);
  const slots = slotIndexes.map((slotIndex) => {
    const mine = cands.filter((c) => c.slot_index === slotIndex);
    const attempts = [...new Set(mine.map((c) => c.attempt))].sort((a, b) => a - b);
    const iterations: ClimbIteration[] = attempts
      .map((attempt) => {
        const cs = mine.filter((c) => c.attempt === attempt);
        const variants: ClimbVariant[] = cs.map((c, vi) => ({
          text: c.text,
          angle: c.angle ?? undefined,
          score: c.compound_score ?? 0,
          judgements: (judgementsByCandidate.get(c.id) ?? []).map((j) => ({
            candidate_index: vi,
            principle_key: j.principle_key,
            answer: j.answer,
            probability: j.probability,
            passed: j.passed,
          })),
        }));
        const best = cs.findIndex((c) => c.rank === 1);
        return { attempt, variants, best_index: best >= 0 ? best : 0 };
      })
      // An attempt holding only the fallback row (no judgements) is not a climb step.
      .filter((it) => it.variants.some((v) => v.judgements.length));
    const chosen = mine.find((c) => c.chosen);
    const planned = plan.slots?.find((s) => s.slot_index === slotIndex);
    return {
      slot_index: slotIndex,
      question: planned?.question ?? plan.question ?? '',
      point: planned?.point ?? '',
      final_text: chosen?.text ?? '',
      final_score: chosen?.compound_score ?? 0,
      flagged: chosen?.flagged ?? false,
      iterations,
    };
  });

  const firstJudgement = cands.map((c) => judgementsByCandidate.get(c.id)?.[0]).find(Boolean);
  return {
    generation_id: gen.id,
    field: gen.field,
    playbook_version: row.version,
    writer_model: gen.writer_model,
    jev_model: plan.jev_model ?? firstJudgement?.jev_model_version ?? 'unknown',
    created_at: gen.created_at,
    principles: content.principles.map((p) => ({ key: p.key, kind: p.kind, threshold: p.threshold, weight: p.weight })),
    slots,
    prose: gen.final_text ?? '',
    smoothed: gen.smoothed,
  };
}

/** Per field, the latest writer rollout's accepted sentences and their top variants (for the editor). */
export async function getSentencesView(userId: number, clarificationId: number): Promise<SentencesView> {
  const db = await ready();
  const [c] = await db
    .select()
    .from(clarifications)
    .where(and(eq(clarifications.id, clarificationId), eq(clarifications.user_id, userId)));
  if (!c) return { clarification_id: clarificationId, fields: [] };
  const gens = await db
    .select({ id: generations.id, field: generations.field, final_text: generations.final_text, version: playbookVersions.version })
    .from(generations)
    .innerJoin(playbookVersions, eq(playbookVersions.id, generations.playbook_version_id))
    .where(and(eq(generations.clarification_id, clarificationId), eq(generations.user_id, userId)))
    .orderBy(desc(generations.id));
  const latest = new Map<string, (typeof gens)[number]>();
  for (const g of gens) if (!latest.has(g.field)) latest.set(g.field, g);
  const { cands } = await loadCandidates(db, [...latest.values()].map((g) => g.id));

  const fields: FieldSentences[] = [];
  for (const field of FIELDS) {
    const text = c[field];
    const g = latest.get(field);
    if (!g) {
      if (text) fields.push({ field, generation_id: null, playbook_version: null, prose: text, sentences: [] });
      continue;
    }
    const mine = cands.filter((x) => x.generation_id === g.id);
    const slotIndexes = [...new Set(mine.map((x) => x.slot_index))].sort((a, b) => a - b);
    const sentences = slotIndexes.map((slotIndex) => {
      const slot = mine.filter((x) => x.slot_index === slotIndex);
      const chosen = slot.find((x) => x.chosen) ?? slot[0];
      const byText = new Map<string, (typeof slot)[number]>();
      // Distinct texts, keeping the first row (a "kept" re-judge repeats an earlier variant).
      for (const x of slot) {
        const prev = byText.get(x.text);
        if (!prev || (x.chosen && !prev.chosen)) byText.set(x.text, x);
      }
      const variants = [...byText.values()]
        .sort((a, b) => (b.compound_score ?? 0) - (a.compound_score ?? 0) || a.id - b.id)
        .slice(0, 3)
        .map((x) => ({ candidate_id: x.id, text: x.text, score: x.compound_score ?? 0 }));
      return { slot_index: slotIndex, text: chosen.text, score: chosen.compound_score ?? 0, flagged: chosen.flagged, variants };
    });
    fields.push({ field, generation_id: g.id, playbook_version: g.version, prose: text ?? g.final_text ?? '', sentences });
  }
  return { clarification_id: clarificationId, fields };
}

/** The playbook version this research run's first writer rollout used, so a run keeps one version across turns. */
export async function findPinnedPlaybookVersionId(userId: number, researchId: number): Promise<number | null> {
  const db = await ready();
  const [g] = await db
    .select({ v: generations.playbook_version_id })
    .from(generations)
    .where(and(eq(generations.user_id, userId), eq(generations.research_id, researchId)))
    .orderBy(asc(generations.id))
    .limit(1);
  return g?.v ?? null;
}
