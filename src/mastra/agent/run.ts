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

const AUTONOMOUS_NOTE = `This run is autonomous: the user's Claude sent the context above once and is not waiting for questions.
Do not call ask_user_agent. Work only from that context: write all five fields (say plainly what the context doesn't establish),
consult the advisor once, then load present-clarification and call complete.`;

/** Renders the research log as the agent's prompt for its next turn. */
function renderPrompt(c: Clarification, log: ResearchLog, nudge = ''): string {
  if (log.research.mode === 'autonomous') {
    return `Clarification: "${c.title}"

${renderResearchLog(c, log)}

${AUTONOMOUS_NOTE}${nudge ? `\n${nudge}` : ''}`;
  }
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

async function fail(userId: number, research: Research, clarificationId: number, error: string): Promise<TurnResult> {
  await appendEvent(research.id, { actor: 'system', kind: 'text', content: error });
  await setResearchStatus(research.id, 'failed');
  await updateClarification(userId, clarificationId, { status: 'failed' });
  return { status: 'failed', error };
}

/** One model run over the current log: streams the agent's steps into the trace. */
async function generate(userId: number, c: Clarification, log: ResearchLog, nudge = ''): Promise<void> {
  const requestContext = new RequestContext();
  requestContext.set(CTX.userId, userId);
  requestContext.set(CTX.clarificationId, c.id);
  requestContext.set(CTX.researchId, log.research.id);
  // Streamed (not generate) so the first-output timeout (model.ts) can catch a request
  // that Vertex has queued (see model.ts) after seconds instead of after the whole response.
  const output: any = await clarifier.stream(renderPrompt(c, log, nudge), {
    requestContext,
    maxSteps: MAX_STEPS,
    // Asking or completing ends the turn: stop right after that step instead of spending
    // another model call on a closing remark.
    stopWhen: [({ steps }: any) => steps.length >= MAX_STEPS, ({ steps }: any) => endsTurn(steps.at(-1))],
    // Gemini (AI Studio or Vertex) only returns thought summaries when asked; they become
    // "reasoning" trace events. Other providers ignore these keys.
    providerOptions: loopProviderOptions(),
    onStepFinish: (step: any) => logStep(log.research.id, step),
  });
  await output.getFullOutput();
  if (output.error) throw output.error;
}

/**
 * Runs one turn of the master agent on a research run and reports what it
 * wants next. The caller has claimed the run (claimResearch). The whole
 * conversation lives in the database, so each turn is stateless.
 *
 * In an autonomous run nobody answers questions: the agent must finish in this
 * turn. If it stops early it gets one nudge to finish, then the run fails.
 */
export async function runTurn(userId: number, research: Research): Promise<TurnResult> {
  const c = await findClarification(userId, research.clarification_id);
  let log = await getResearchLog(research.id);
  if (!c || !log) return { status: 'failed', error: 'Research not found.' };

  await updateClarification(userId, c.id, { status: 'researching' });
  const before = log.events.length ? log.events[log.events.length - 1].seq : 0;
  const autonomous = log.research.mode === 'autonomous';

  for (let attempt = 0; attempt < (autonomous ? 2 : 1); attempt++) {
    try {
      const fresh = await findClarification(userId, c.id);
      await generate(
        userId,
        fresh ?? c,
        log,
        attempt ? 'You stopped before calling complete. Write any missing fields now and call complete.' : '',
      );
    } catch (err) {
      return fail(userId, research, c.id, `The research agent failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    log = (await getResearchLog(research.id))!;
    const fresh = await findClarification(userId, c.id);
    if (log.research.status === 'done' && fresh?.report) {
      return { status: 'complete', report: fresh.report, fields: Object.fromEntries(FIELDS.map((f) => [f, fresh[f]])) as any };
    }
  }
  if (autonomous) return fail(userId, research, c.id, 'The research agent stopped without completing the clarification.');

  const after = log;
  let questions = after.events
    .filter((e) => e.seq > before && e.kind === 'question')
    .map((e) => ({ id: e.id, question: e.content, field: e.field }));
  if (!questions.length) {
    // The agent ended its turn without asking or finishing. Treat its last text as the question.
    const last = [...after.events].reverse().find((e) => e.seq > before && e.actor === 'agent' && e.kind === 'text');
    if (!last) return fail(userId, research, c.id, 'The research agent stopped without asking or finishing.');
    const q = await appendEvent(research.id, { actor: 'agent', kind: 'question', content: last.content });
    questions = [{ id: q.id, question: q.content, field: null }];
  }
  await setResearchStatus(research.id, 'waiting');
  await updateClarification(userId, c.id, { status: 'needs_answers' });
  return { status: 'needs_answers', questions, round: rounds(after), max_rounds: MAX_ROUNDS };
}
