// Owns LlmJev: an LLM stand-in for the Jev judge (JEV_MODE=llm), until the real Jev
// HTTP API lands. One structured-output call judges every principle × candidate.
// Model: JEV_MODEL (default vertex/gemini-3.8-flash) through resolveModel, so it uses
// the repo's Vertex setup (GOOGLE_VERTEX_* env). Timeout: JEV_TIMEOUT_MS.
import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import type { JevClient, JevJudgement, JevRequest, JevResponse, Principle } from '../shared/learning';
import { modelList } from '../mastra/agent/model';
import { buildResponse, clampProbability } from './score';

export const JEV_MODEL = process.env.JEV_MODEL || 'vertex/gemini-3.8-flash';

const INSTRUCTIONS = `You are Jev, a strict judge of single sentences. You answer typed questions about candidate sentences, one per principle per candidate.

For every candidate and every principle, return:
- answer: for a "choice" question, "best" for the one candidate that best follows the principle and "other" for the rest; for a "yes_no" question, "yes" if the candidate VIOLATES the principle, else "no".
- probability: the probability, 0..1, that the candidate PASSES the principle (for yes_no: does NOT violate it). Be calibrated; use the whole range.

The principle's examples show what this user means: the "after" text is what they want, the "before" text is what they rejected. Judge each candidate on its own against each principle; do not reward length or effort.`;

const schema = z.object({
  judgements: z.array(
    z.object({
      candidate_index: z.number().int(),
      principle_key: z.string(),
      answer: z.string(),
      probability: z.number(),
    }),
  ),
});

function renderPrinciple(p: Principle): string {
  const ex = p.examples
    .slice(0, 6)
    .map((e) => `    - before: ${JSON.stringify(e.before)}\n      after:  ${JSON.stringify(e.after)}${e.note ? `\n      note: ${e.note}` : ''}`)
    .join('\n');
  return `- key: ${p.key} (${p.kind}, ${p.question.type} question)\n  statement: ${p.statement}\n  question: ${p.question.instructions}${ex ? `\n  examples:\n${ex}` : ''}`;
}

export function renderPrompt(req: JevRequest): string {
  return [
    `## Context\n${req.context}`,
    `## Principles\n${req.principles.map(renderPrinciple).join('\n')}`,
    `## Candidates\n${req.candidates.map((c, i) => `[${i}] ${c}`).join('\n')}`,
    `Return ${req.candidates.length * req.principles.length} judgements: every candidate index 0..${req.candidates.length - 1} × every principle key.`,
  ].join('\n\n');
}

export class LlmJev implements JevClient {
  readonly #agent: Agent;
  readonly model: string;

  constructor(opts: { model?: string; timeoutMs?: number } = {}) {
    this.model = opts.model ?? JEV_MODEL;
    const timeout = opts.timeoutMs ?? (Number(process.env.JEV_TIMEOUT_MS) || 30_000);
    this.#agent = new Agent({
      id: 'jev',
      name: 'Jev',
      instructions: INSTRUCTIONS,
      model: modelList(this.model, undefined, { retries: 1, fallbackRetries: 0, firstOutputTimeoutMs: timeout }) as any,
    });
  }

  async judge(req: JevRequest): Promise<JevResponse> {
    const t0 = Date.now();
    const res = await this.#agent.generate(renderPrompt(req), { structuredOutput: { schema } });
    const raw = (res.object as z.infer<typeof schema> | undefined)?.judgements ?? [];
    const got = new Map(raw.map((j) => [`${j.candidate_index}:${j.principle_key}`, j]));
    // Every candidate × principle gets a judgement; anything the model skipped is 0.5.
    const judgements: JevJudgement[] = [];
    for (const p of req.principles) {
      req.candidates.forEach((_, i) => {
        const j = got.get(`${i}:${p.key}`);
        const probability = clampProbability(j?.probability);
        judgements.push({ candidate_index: i, principle_key: p.key, answer: j?.answer ?? 'unknown', probability, passed: probability >= p.threshold });
      });
    }
    return buildResponse(judgements, req.principles, req.candidates.length, `llm-jev:${this.model.replace(/^vertex\//, '')}`, t0);
  }
}
