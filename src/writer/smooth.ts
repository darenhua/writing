import { Agent } from '@mastra/core/agent';
import { ADVISOR_MODEL } from '../mastra/agent/advisor';
import { geminiProviderOptions, modelList } from '../mastra/agent/model';
import type { EffectivePlaybook, GenerationResult, JevClient } from '../shared/learning';
import { writerMode } from './draft';
import { joinSentences, type FieldLayout } from './plan';

// The smoother (PRIMARY-SPEC step 6): joins the accepted sentences into prose.
// llm mode makes one WRITER_SMOOTH_MODEL call (default ADVISOR_MODEL, "Neon")
// under its own short timeout, and keeps the prose only if every accepted
// sentence survives verbatim (the editor and the signals match edits against
// those exact sentences) and the prose passes the hard rules. Otherwise, and in
// fake mode, the joined sentences are the prose. smoothed=false means the
// smoothed prose was rejected and the bullet version was saved.

const SMOOTH_MODEL = process.env.WRITER_SMOOTH_MODEL || ADVISOR_MODEL;

const smoother = new Agent({
  id: 'sentence-smoother',
  name: 'Smoother',
  instructions:
    'You join accepted sentences into one short passage. Keep every sentence word for word, in order. You may only add line breaks between them. Return the passage and nothing else.',
  model: () =>
    modelList(SMOOTH_MODEL, undefined, { retries: 0, fallbackRetries: 0, firstOutputTimeoutMs: Number(process.env.WRITER_SMOOTH_TIMEOUT_MS) || 15_000 }) as any,
});

/** Hard-rule check on finished text. Jev takes 2..N candidates, so the reference text rides along. */
async function passesHardRules(text: string, reference: string, playbook: EffectivePlaybook, jev: JevClient): Promise<boolean> {
  const hard = playbook.content.principles.filter((p) => p.kind === 'hard_rule');
  if (!hard.length) return true;
  const res = await jev.judge({ context: 'Final check of a finished field.', candidates: [text, reference], principles: hard });
  return res.judgements.filter((j) => j.candidate_index === 0).every((j) => j.passed);
}

export async function smooth(
  bullets: GenerationResult['bullets'],
  playbook: EffectivePlaybook,
  jev: JevClient,
  layout?: FieldLayout,
): Promise<{ prose: string; smoothed: boolean }> {
  const sentences = bullets.flatMap((b) => b.points.map((p) => p.sentence));
  const joined = layout ? joinSentences(sentences, layout) : sentences.join(' ');
  if (writerMode() !== 'llm' || sentences.length < 2 || layout?.kind === 'list') {
    // Nothing to smooth: the joined sentences are the prose. Still run the final check.
    const ok = await passesHardRules(joined, joined, playbook, jev).catch(() => true);
    return { prose: joined, smoothed: ok };
  }
  try {
    const out: any = await smoother.generate(sentences.map((s) => `- ${s}`).join('\n'), {
      maxSteps: 1,
      providerOptions: geminiProviderOptions('minimal'),
    } as any);
    const prose = String(out.text ?? '').trim();
    const verbatim = prose && sentences.every((s) => prose.includes(s));
    if (verbatim && (await passesHardRules(prose, joined, playbook, jev))) return { prose, smoothed: true };
  } catch {
    // fall through to the bullet version
  }
  return { prose: joined, smoothed: false };
}
