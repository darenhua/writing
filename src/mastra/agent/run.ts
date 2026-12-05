import { RequestContext } from '@mastra/core/request-context';
import {
  FIELDS,
  appendEvent,
  findClarification,
  getResearchLog,
  setResearchStatus,
  updateClarification,
  type Clarification,
  type Field,
  type Research,
  type ResearchLog,
} from '../db';
import { renderResearchLog } from './advisor';
import { clarifier } from './clarifier';
import { loopProviderOptions } from './model';
import { CTX, MAX_ROUNDS } from './tools';

export { MAX_ROUNDS };


export type Question = { id: number; question: string; field: Field | null };
export type TurnResult =
  | { status: 'needs_answers'; questions: Question[]; round: number; max_rounds: number }
  | { status: 'complete'; report: string; fields: Record<Field, string | null> }
  | { status: 'failed'; error: string };

const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

function rounds(log: ResearchLog): number {
  // A round is one ask_user_agent call.
  return log.events.filter((e) => e.kind === 'tool_call' && JSON.parse(e.data ?? '{}').name === 'ask_user_agent').length;
}

/** Renders the research log as the agent's prompt for its next turn. */
function renderPrompt(c: Clarification, log: ResearchLog): string {
  const done = rounds(log);
  const budget =
    done >= MAX_ROUNDS
      ? `You have used all ${MAX_ROUNDS} rounds of questions. Do not ask more. Consult the advisor if you haven't, write any missing fields, marking what is uncertain, then complete.`
      : `Rounds of questions used: ${done} of ${MAX_ROUNDS}.`;
  return `Clarification: "${c.title}"

${renderResearchLog(c, log)}

${budget}
Continue the research.`;
}

const MAX_STEPS = 30;
const TURN_ENDING_TOOLS = new Set(['ask_user_agent', 'complete']);
function endsTurn(step: any): boolean {
  return (step?.toolCalls ?? []).some((c: any) => TURN_ENDING_TOOLS.has(c.payload?.toolName ?? c.toolName));
}

/** Writes one agent step to the trace: reasoning, text, then each tool call with its result. */
async function logStep(researchId: number, step: any) {
  const reasoning = step.reasoningText ?? (Array.isArray(step.reasoning) ? step.reasoning.map((r: any) => r.text ?? '').join('') : '');
  if (reasoning?.trim()) await appendEvent(researchId, { actor: 'agent', kind: 'reasoning', content: reasoning.trim() });
  if (step.text?.trim()) await appendEvent(researchId, { actor: 'agent', kind: 'text', content: step.text.trim() });
  const results = new Map<string, any>((step.toolResults ?? []).map((r: any) => [r.payload?.toolCallId, r.payload]));
  for (const call of step.toolCalls ?? []) {
    const { toolCallId, toolName, args } = call.payload ?? {};
    const field = isField(args?.field) ? args.field : null;
    await appendEvent(researchId, { actor: 'agent', kind: 'tool_call', field, content: toolName, data: { name: toolName, args } });
    if (toolName === 'ask_user_agent') {
      for (const q of args?.questions ?? []) {
        await appendEvent(researchId, { actor: 'agent', kind: 'question', field: isField(q.field) ? q.field : null, content: q.question });
      }
    }
    const r = results.get(toolCallId);
    if (r) {
      await appendEvent(researchId, {
        actor: 'agent',
        kind: 'tool_result',
        field,
        content: r.isError ? 'error' : 'ok',
        data: { name: toolName, result: r.result, isError: !!r.isError },
      });
    }
  }
}

/**
 * Runs one turn of the master agent on a research run and reports what it
 * wants next. The whole conversation lives in the database, so each turn is
 * stateless.
 */
export async function runTurn(userId: number, research: Research): Promise<TurnResult> {
  const c = await findClarification(userId, research.clarification_id);
  const log = await getResearchLog(research.id);
  if (!c || !log) return { status: 'failed', error: 'Research not found.' };

  await setResearchStatus(research.id, 'running');
  await updateClarification(userId, c.id, { status: 'researching' });
  const before = log.events.length ? log.events[log.events.length - 1].seq : 0;

  const requestContext = new RequestContext();
  requestContext.set(CTX.userId, userId);
  requestContext.set(CTX.clarificationId, c.id);
  requestContext.set(CTX.researchId, research.id);

  try {
    // Streamed (not generate) so the model layer sees the first chunk and can hedge a request
    // that Vertex has queued (see model.ts) after seconds instead of after the whole response.
    const output: any = await clarifier.stream(renderPrompt(c, log), {
      requestContext,
      maxSteps: MAX_STEPS,
      // Asking or completing ends the turn: stop right after that step instead of spending
      // another model call on a closing remark.
      stopWhen: [({ steps }: any) => steps.length >= MAX_STEPS, ({ steps }: any) => endsTurn(steps.at(-1))],
      // Gemini (AI Studio or Vertex) only returns thought summaries when asked; they become
      // "reasoning" trace events. Other providers ignore these keys.
      providerOptions: loopProviderOptions(),
      onStepFinish: (step: any) => logStep(research.id, step),
    });
    await output.getFullOutput();
    if (output.error) throw output.error;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await appendEvent(research.id, { actor: 'system', kind: 'text', content: `The research agent failed: ${error}` });
    await setResearchStatus(research.id, 'failed');
    await updateClarification(userId, c.id, { status: 'failed' });
    return { status: 'failed', error };
  }

  const after = (await getResearchLog(research.id))!;
  const fresh = await findClarification(userId, c.id);
  if (after.research.status === 'done' && fresh?.report) {
    return { status: 'complete', report: fresh.report, fields: Object.fromEntries(FIELDS.map((f) => [f, fresh[f]])) as any };
  }

  let questions = after.events
    .filter((e) => e.seq > before && e.kind === 'question')
    .map((e) => ({ id: e.id, question: e.content, field: e.field }));
  if (!questions.length) {
    // The agent ended its turn without asking or finishing. Treat its last text as the question.
    const last = [...after.events].reverse().find((e) => e.seq > before && e.actor === 'agent' && e.kind === 'text');
    if (!last) {
      await appendEvent(research.id, { actor: 'system', kind: 'text', content: 'The research agent stopped without asking or finishing.' });
      await setResearchStatus(research.id, 'failed');
      await updateClarification(userId, c.id, { status: 'failed' });
      return { status: 'failed', error: 'The research agent stopped without asking or finishing.' };
    }
    const q = await appendEvent(research.id, { actor: 'agent', kind: 'question', content: last.content });
    questions = [{ id: q.id, question: q.content, field: null }];
  }
  await setResearchStatus(research.id, 'waiting');
  await updateClarification(userId, c.id, { status: 'needs_answers' });
  return { status: 'needs_answers', questions, round: rounds(after), max_rounds: MAX_ROUNDS };
}
