import { runTurn, type Question } from './agent/run';
import {
  FIELDS,
  appendEvent,
  attachEvidence,
  claimResearch,
  countRounds,
  createClarification,
  createResearch,
  findClarification,
  findResearch,
  getResearchLog,
  setResearchStatus,
  updateClarification,
  type Field,
  type Research,
  type ResearchMode,
  type User,
} from './db';
import { dashboardLink, publicUrl } from './identity';
import { MAX_ROUNDS } from './agent/tools';

// The one place that starts research, takes answers and reports status. The
// HTTP API (CLI), the MCP tool and the tests all call it.
//
// Every agent turn runs in the background: start and reply return at once, and
// callers either check status (the CLI waits by polling) or don't (MCP).

/** Turns running in this process. A run marked running but missing here was cut off by a restart. */
const active = new Map<number, Promise<void>>();

function runInBackground(userId: number, research: Research): Promise<void> {
  const done = runTurn(userId, research)
    .then(() => undefined)
    .catch(async (err) => {
      // runTurn records its own failures; this only catches bugs around it.
      await appendEvent(research.id, { actor: 'system', kind: 'text', content: `Turn crashed: ${String(err)}` }).catch(() => {});
      await setResearchStatus(research.id, 'failed').catch(() => {});
    })
    .finally(() => active.delete(research.id));
  active.set(research.id, done);
  return done;
}

export class ClarifyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export type Started = { story_id: number; research_id: number; done: Promise<void> };

export async function startClarification(
  user: User,
  input: { title: string; brief: string; mode: ResearchMode },
): Promise<Started> {
  const story = await createClarification(user.id, input.title.trim().slice(0, 120) || 'Untitled project');
  const research = await createResearch(story.id, { mode: input.mode });
  await appendEvent(research.id, { actor: 'user_agent', kind: 'answer', content: input.brief });
  await claimResearch(research.id);
  return { story_id: story.id, research_id: research.id, done: runInBackground(user.id, research) };
}

export async function replyToResearch(
  user: User,
  researchId: number,
  answers: Array<{ question_id: number; answer: string; evidence_ids?: number[] }>,
): Promise<{ research_id: number; done: Promise<void> }> {
  const research = await findResearch(user.id, researchId);
  if (!research) throw new ClarifyError(`No research ${researchId} for ${user.username}.`, 404);
  if (research.mode === 'autonomous') throw new ClarifyError('This research run is autonomous: it takes no answers.', 409);
  if (research.status !== 'waiting') {
    throw new ClarifyError(`Research ${researchId} is ${research.status}, not waiting for answers.`, 409);
  }
  if (!(await claimResearch(research.id))) throw new ClarifyError('A turn is already running for this research.', 409);
  for (const a of answers) {
    const event = await appendEvent(research.id, {
      actor: 'user_agent',
      kind: 'answer',
      content: a.answer,
      data: { question_id: a.question_id },
    });
    if (a.evidence_ids?.length) await attachEvidence(research.id, event.id, a.evidence_ids);
  }
  return { research_id: research.id, done: runInBackground(user.id, research) };
}

export type Status = {
  story_id: number;
  research_id: number;
  mode: ResearchMode;
  status: 'running' | 'needs_answers' | 'complete' | 'failed';
  story_url: string;
  questions?: Question[];
  round?: number;
  max_rounds?: number;
  evidence_upload?: { url: string; token: string };
  report?: string;
  fields?: Record<Field, string | null>;
  error?: string;
};

export async function researchStatus(user: User, researchId: number): Promise<Status> {
  let research = await findResearch(user.id, researchId);
  if (!research) throw new ClarifyError(`No research ${researchId} for ${user.username}.`, 404);
  if (research.status === 'running' && !active.has(research.id)) {
    // Marked running, but no turn is running in this process: a restart cut it off.
    await appendEvent(research.id, { actor: 'system', kind: 'text', content: 'The turn was interrupted by a server restart.' });
    await setResearchStatus(research.id, 'failed');
    await updateClarification(user.id, research.clarification_id, { status: 'failed' });
    research = (await findResearch(user.id, researchId))!;
  }
  const story = (await findClarification(user.id, research.clarification_id))!;
  const base = {
    story_id: story.id,
    research_id: research.id,
    mode: research.mode,
    story_url: dashboardLink(user.username, `/stories/${story.id}`),
  };
  switch (research.status) {
    case 'running':
      return { ...base, status: 'running' };
    case 'done':
      return {
        ...base,
        status: 'complete',
        report: story.report ?? '',
        fields: Object.fromEntries(FIELDS.map((f) => [f, story[f]])) as Record<Field, string | null>,
      };
    case 'failed': {
      const log = await getResearchLog(research.id);
      const note = [...(log?.events ?? [])].reverse().find((e) => e.actor === 'system');
      return { ...base, status: 'failed', error: note?.content ?? 'The research run failed.' };
    }
    case 'waiting': {
      const log = (await getResearchLog(research.id))!;
      // The open questions: those asked after the last answer.
      const lastAnswer = [...log.events].reverse().find((e) => e.actor === 'user_agent');
      const questions = log.events
        .filter((e) => e.kind === 'question' && (!lastAnswer || e.seq > lastAnswer.seq))
        .map((e) => ({ id: e.id, question: e.content, field: e.field }));
      return {
        ...base,
        status: 'needs_answers',
        questions,
        round: await countRounds(research.id),
        max_rounds: MAX_ROUNDS,
        evidence_upload: { url: `${publicUrl()}/evidence`, token: research.evidence_token },
      };
    }
  }
}
