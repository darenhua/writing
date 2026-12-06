import { createHash } from 'node:crypto';
import { getJev } from '../jev';
import { getEffectivePlaybook } from '../domain/playbooks';
import { saveGeneration } from '../domain/generations';
import { getUserById } from '../domain/users';
import { track } from '../observe/posthog';
import type { EffectivePlaybook, GenerationResult, JevClient, SentenceResult } from '../shared/learning';
import { drafterModel, getDrafter } from './draft';
import { planField, type FieldLayout } from './plan';
import { smooth } from './smooth';
import { writeSentence, type DraftFn, type JudgeCall } from './write-sentence';

// One field through the writer: plan the clarifier's draft into sentence slots,
// hill-climb every slot in parallel (WRITER_CONCURRENCY at a time, process-wide), build the
// bullet tree, smooth it, then persist every variant and judgement and emit the
// PostHog events. The whole thing runs inside WRITER_BUDGET_MS: no iteration
// starts after 60% of it, and past the budget generateField throws
// WriterTimeoutError without saving or tracking anything, so write_field saves
// the raw draft instead. climbField is the database-free core (the demo uses it).

export class WriterTimeoutError extends Error {
  name = 'WriterTimeoutError';
}

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
export const writerBudgetMs = () => num(process.env.WRITER_BUDGET_MS, 45_000);
export const writerConcurrency = () => num(process.env.WRITER_CONCURRENCY, 3);

/**
 * At most WRITER_CONCURRENCY slot climbs in flight across the whole process: the clarifier
 * fires several write_field calls at once, and they share one model tier.
 */
let inFlight = 0;
const waiting: (() => void)[] = [];
async function withSlot<R>(fn: () => Promise<R>): Promise<R> {
  if (inFlight >= writerConcurrency()) await new Promise<void>((resolve) => waiting.push(resolve));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

export type ClimbedField = {
  question: string;
  layout: FieldLayout;
  slots: { slot_index: number; question: string; point: string; evidence: string[] }[];
  sentences: SentenceResult[];
  bullets: GenerationResult['bullets'];
  prose: string;
  smoothed: boolean;
  calls: JudgeCall[];
  jev_model: string;
};

export async function climbField(args: {
  field: string;
  draft: string;
  evidence: string[];
  playbook: EffectivePlaybook;
  jev?: JevClient;
  drafter?: DraftFn;
  budgetMs?: number;
}): Promise<ClimbedField> {
  const jev = args.jev ?? getJev();
  const drafter = args.drafter ?? getDrafter();
  const budget = args.budgetMs ?? writerBudgetMs();
  const t0 = Date.now();
  const plan = planField(args.field, args.draft, args.evidence);
  const calls: JudgeCall[] = [];

  const sentences = await Promise.all(
    plan.slots.map((slot) =>
      withSlot(() => writeSentence(slot, args.playbook, { jev, draft: drafter, deadline: t0 + budget * 0.6, onJudged: (c) => calls.push(c) })),
    ),
  );
  const bullets: GenerationResult['bullets'] = [
    { question: plan.question, points: plan.slots.map((s, i) => ({ point: s.point, sentence: sentences[i].text })) },
  ];
  const { prose, smoothed } = await smooth(bullets, args.playbook, jev, plan.layout);
  calls.sort((a, b) => a.slot_index - b.slot_index || a.attempt - b.attempt);
  return {
    question: plan.question,
    layout: plan.layout,
    slots: plan.slots.map((s) => ({ slot_index: s.slot_index, question: s.question, point: s.point, evidence: s.evidence })),
    sentences,
    bullets,
    prose,
    smoothed,
    calls,
    jev_model: calls[0]?.model ?? 'unknown',
  };
}

export async function generateField(args: {
  userId: number;
  clarificationId: number | null;
  researchId?: number | null;
  field: string;
  draft: string;
  evidence: string[];
  /** The playbook pinned for this research run; loaded with getEffectivePlaybook when absent. */
  playbook?: EffectivePlaybook;
  budgetMs?: number;
}): Promise<GenerationResult> {
  const budget = args.budgetMs ?? writerBudgetMs();
  // Exactly one of these wins: the timer (the caller saves the raw draft) or the save.
  let timedOut = false;
  let saving = false;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (saving) return; // the save started in time; let it finish
      timedOut = true;
      reject(new WriterTimeoutError(`The writer ran past its ${budget} ms budget.`));
    }, budget);
  });

  const work = (async () => {
    const [playbook, user] = await Promise.all([args.playbook ?? getEffectivePlaybook(args.userId), getUserById(args.userId)]);
    const climbed = await climbField({ field: args.field, draft: args.draft, evidence: args.evidence, playbook, budgetMs: budget });
    // A climb that finished after the budget must not save or track: the raw draft was saved instead.
    if (timedOut) throw new WriterTimeoutError('late');
    saving = true;
    const generationId = await saveGeneration({
      userId: args.userId,
      clarificationId: args.clarificationId,
      researchId: args.researchId ?? null,
      field: args.field,
      contextHash: createHash('sha256').update(JSON.stringify([args.field, args.draft, args.evidence])).digest('hex').slice(0, 32),
      playbookVersionId: playbook.version_id,
      writerModel: drafterModel(),
      climbed,
    });
    const username = user?.username ?? String(args.userId);
    for (const c of climbed.calls) {
      track(username, 'jev_judgement', {
        generation_id: generationId,
        slot: c.slot_index,
        iteration: c.attempt,
        compound_score: round(c.best_score),
        passed: c.passed,
        latency_ms: c.latency_ms,
        playbook_version: playbook.version,
        probabilities: c.probabilities,
      });
    }
    for (const s of climbed.sentences) {
      track(username, 'sentence_accepted', {
        generation_id: generationId,
        slot: s.slot_index,
        iterations_used: s.iterations.length,
        final_score: round(s.score),
        flagged: s.flagged,
        playbook_version: playbook.version,
      });
    }
    return {
      generation_id: generationId,
      field: args.field,
      playbook_version_id: playbook.version_id,
      sentences: climbed.sentences,
      bullets: climbed.bullets,
      prose: climbed.prose,
      smoothed: climbed.smoothed,
    } satisfies GenerationResult;
  })();

  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    work.catch(() => {}); // a late failure after the race is already handled
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;
