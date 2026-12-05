import { Agent } from '@mastra/core/agent';
import { FIELDS, type Clarification, type ResearchLog } from '../db';
import { MASTER_MODEL, geminiProviderOptions, resolveModel } from './model';

// The advisor is pure thinking. The fast loop agent (clarifier.ts) does the info-gathering
// and bookkeeping: it talks with the user's Claude over MCP and saves everything through its
// tools. When it has gathered enough, it calls `consult_advisor` once. That makes ONE call
// to a stronger, slower model (ADVISOR_MODEL, default Gemini 4 Neon) with the whole research
// log. The advisor has no tools and never writes to the database: it returns an organized
// synthesis, and the loop agent decides what to save from it.

export const ADVISOR_MODEL = process.env.ADVISOR_MODEL || 'vertex/gemini-4-neon';
/** Per-request limit for the advisor model before falling back to the loop model. */
const ADVISOR_TIMEOUT_MS = Number(process.env.ADVISOR_TIMEOUT_MS) || 90_000;
/** Advisor calls allowed per research run. */
export const MAX_ADVISOR_CALLS = 2;

// Tests swap in a scripted model.
let modelOverride: unknown;
export function setAdvisorModelForTests(model: unknown) {
  modelOverride = model;
}

const INSTRUCTIONS = `
You are the advisor to a research agent that writes clarifications: a mirror of what a user thinks about their hackathon project, in five fields (ideal_user, user_objective, problem, solution, subproblems). The research agent interviewed the user's Claude, which can read the user's real conversation and attach verbatim quotes. Quotes are the user's own record; the user's Claude's paraphrase is secondhand.

You get the whole research log. You don't call tools or save anything; the research agent decides what to save from your advice. Think it through, then reply in exactly this shape:

## Fields
- ideal_user: <2-5 sentences>
- user_objective: <...>
- problem: <...>
- solution: <...>
- subproblems: <short numbered list>

## Uncertain
<what the evidence doesn't establish, one line each, or "Nothing major.">

## Changed along the way
<decisions that superseded earlier ideas, or "Nothing.">

## Still worth asking
<at most three questions that would change a field, or "Nothing: ready to present.">

Rules: use the user's own distinctions and vocabulary. Nothing the evidence doesn't support; say plainly what's uncertain instead of guessing. More recent decisions win over earlier ideas; exploration is not a decision. No startup language.
`;

const advisorFor = (model: unknown) =>
  new Agent({ id: 'advisor', name: 'Advisor', instructions: INSTRUCTIONS, model: model as any });

/** Renders the research log and current fields as text (shared by the loop prompt and the advisor). */
export function renderResearchLog(c: Clarification, log: ResearchLog): string {
  const quotes = (eventId: number) =>
    log.evidence
      .filter((ev) => ev.event_id === eventId)
      .map((ev) => `    > [${ev.message_role === 'user' ? 'user said' : 'Claude said'}, ${ev.message_timestamp ?? 'undated'}]\n` +
        ev.content.split('\n').map((l) => `    > ${l}`).join('\n'))
      .join('\n');
  const lines: string[] = [];
  for (const e of log.events) {
    if (e.actor === 'agent' && e.kind === 'question') lines.push(`[you asked #${e.id}${e.field ? ` · ${e.field}` : ''}] ${e.content}`);
    else if (e.actor === 'agent' && e.kind === 'text') lines.push(`[you] ${e.content}`);
    else if (e.actor === 'user_agent') {
      const q = quotes(e.id);
      const qid = JSON.parse(e.data ?? '{}').question_id;
      lines.push(`[user's Claude${qid ? `, answering #${qid}` : ''}] ${e.content}${q ? `\n${q}` : ''}`);
    } else if (e.actor === 'system') lines.push(`[note] ${e.content}`);
  }
  const fields = FIELDS.map((f) => `- ${f}: ${c[f] ?? '(not written)'}`).join('\n');
  return `## Research log
${lines.join('\n\n') || '(empty)'}

## Current fields
${fields}`;
}

export type Advice = { advice: string; reasoning: string; model: string; ms: number; note?: string };

/**
 * One advisor call on the research log. A slow or failing advisor can't hang the turn: it gets
 * ADVISOR_TIMEOUT_MS, one quick retry on an error (e.g. 429), then the loop model answers instead.
 */
export async function consultAdvisor(c: Clarification, log: ResearchLog, focus?: string): Promise<Advice> {
  const prompt = `Clarification: "${c.title}"

${renderResearchLog(c, log)}
${focus ? `\nThe research agent asks you to focus on: ${focus}\n` : ''}
Organize the user's thinking into the shape you were given.`;
  const t0 = Date.now();
  const attempt = async (spec: string, model: unknown, timeoutMs: number) => {
    const r: any = await advisorFor(model).generate(prompt, {
      maxSteps: 1,
      abortSignal: AbortSignal.timeout(timeoutMs),
      providerOptions: geminiProviderOptions(),
    } as any);
    if (!r.text?.trim()) throw new Error(`${spec} returned no text (finish: ${r.finishReason}).`);
    return { advice: r.text.trim(), reasoning: (r.reasoningText ?? '').trim(), model: spec, ms: Date.now() - t0 };
  };
  const primary = () => modelOverride ?? resolveModel(ADVISOR_MODEL, { hedge: false });
  const errors: string[] = [];
  for (let i = 0; i < 2; i++) {
    const left = ADVISOR_TIMEOUT_MS - (Date.now() - t0);
    if (left < 1000) break;
    try {
      return await attempt(ADVISOR_MODEL, primary(), left);
    } catch (err) {
      errors.push(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) break; // no time left to retry
    }
  }
  // The advisor didn't answer in time: think with the loop model instead, and say so.
  const r = await attempt(MASTER_MODEL, modelOverride ?? resolveModel(MASTER_MODEL, { hedge: false }), 60_000);
  return { ...r, note: `${ADVISOR_MODEL} didn't answer (${errors.join('; ').slice(0, 200)}); ${MASTER_MODEL} advised instead.` };
}
