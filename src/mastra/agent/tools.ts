import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { FIELDS, countRounds, findClarification, getResearch, getResearchLog, listClarifications, setResearchStatus, updateClarification } from '../../domain';
import { findPinnedPlaybookVersionId } from '../../domain/generations';
import { getEffectivePlaybook, getVersion } from '../../domain/playbooks';
import type { EffectivePlaybook } from '../../shared/learning';
import { writerMode } from '../../writer/draft';
import { generateField } from '../../writer/generate';
import { MAX_ADVISOR_CALLS, consultAdvisor } from './advisor';

/** Rounds of questions before the agent must finish with what it has. */
export const MAX_ROUNDS = Number(process.env.MAX_RESEARCH_ROUNDS) || 6;

// The master agent's database tools. Which user, clarification and research
// run they act on comes from the server-set request context, never from the
// model's arguments, so the agent can't touch another user's rows.

export const CTX = {
  userId: 'writing:userId',
  clarificationId: 'writing:clarificationId',
  researchId: 'writing:researchId',
  /** Promise<EffectivePlaybook>: the playbook the writer uses, pinned once and shared by parallel write_field calls. */
  playbook: 'writing:playbook',
} as const;

function ids(context: any) {
  const rc = context?.requestContext;
  const userId = Number(rc?.get(CTX.userId));
  const clarificationId = Number(rc?.get(CTX.clarificationId));
  const researchId = Number(rc?.get(CTX.researchId));
  if (!userId || !clarificationId || !researchId) throw new Error('Missing research context.');
  return { userId, clarificationId, researchId };
}

const fieldEnum = z.enum(FIELDS);

export const readClarification = createTool({
  id: 'read_clarification',
  description: 'Reads the current title and the five fields of the clarification you are researching.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const { userId, clarificationId } = ids(context);
    const c = await findClarification(userId, clarificationId);
    if (!c) throw new Error('Clarification not found.');
    return Object.fromEntries([['title', c.title], ...FIELDS.map((f) => [f, c[f] ?? null])]);
  },
});

export const writeField = createTool({
  id: 'write_field',
  description:
    'Saves one of the five fields. Call it as soon as you have a draft and again to revise. `why` is a one-line note on the evidence behind it, shown in the trace.',
  inputSchema: z.object({
    field: fieldEnum,
    value: z.string().min(1).describe('The field text, in the user\'s terms. Say what is uncertain.'),
    why: z.string().describe('One line: which answers or quotes this is based on.'),
  }),
  execute: async ({ field, value }, context) => {
    const { userId, clarificationId, researchId } = ids(context);
    if (writerMode() === 'off') {
      await updateClarification(userId, clarificationId, { [field]: value });
      return { saved: field };
    }
    // The writer hill-climbs each sentence of the draft against the user's playbook (src/writer).
    // Any failure or a blown WRITER_BUDGET_MS saves the clarifier's draft as written.
    try {
      const playbook = pinnedPlaybook(context, userId, researchId);
      const evidence = await fieldEvidence(researchId, field);
      const g = await generateField({ userId, clarificationId, researchId, field, draft: value, evidence, playbook: await playbook });
      await updateClarification(userId, clarificationId, { [field]: g.prose });
      // Numbers only: this goes into the trace and back to the model.
      const mean = g.sentences.reduce((a, s) => a + s.score, 0) / Math.max(1, g.sentences.length);
      return {
        saved: field,
        writer: {
          generation_id: g.generation_id,
          sentences: g.sentences.length,
          iterations: g.sentences.reduce((a, s) => a + s.iterations.length, 0),
          mean_score: Math.round(mean * 100) / 100,
          flagged: g.sentences.filter((s) => s.flagged).length,
          smoothed: g.smoothed,
        },
      };
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      console.warn(`[write_field] writer skipped for ${field}, saving the draft: ${e.name}: ${e.message.slice(0, 200)}`);
      await updateClarification(userId, clarificationId, { [field]: value });
      return { saved: field, writer: { skipped: err instanceof Error && err.name === 'WriterTimeoutError' ? 'timeout' : 'error' } };
    }
  },
});

/**
 * The playbook for this research run, cached in the request context under CTX.playbook. The
 * promise is stored before any await, so parallel write_field calls share one lookup (and
 * can't race to create the user's first playbook version). The context lives for one turn, so
 * across turns the version is pinned through the run's first generation.
 */
function pinnedPlaybook(context: any, userId: number, researchId: number): Promise<EffectivePlaybook> {
  const rc = context?.requestContext;
  const cached = rc?.get(CTX.playbook) as Promise<EffectivePlaybook> | undefined;
  if (cached) return cached;
  const p = (async (): Promise<EffectivePlaybook> => {
    const versionId = await findPinnedPlaybookVersionId(userId, researchId);
    if (versionId) {
      const v = await getVersion(versionId);
      return { user_id: userId, version_id: v.id, version: v.version, content: v.content };
    }
    return getEffectivePlaybook(userId);
  })();
  p.catch(() => rc?.delete?.(CTX.playbook)); // a failed lookup is retried by the next call
  rc?.set(CTX.playbook, p);
  return p;
}

/** Up to six of the run's evidence quotes, those under this field's events first. */
async function fieldEvidence(researchId: number, field: string): Promise<string[]> {
  const log = await getResearchLog(researchId);
  if (!log) return [];
  const fieldEvents = new Set(log.events.filter((e) => e.field === field).map((e) => e.id));
  const quotes = [...new Set([
    ...log.evidence.filter((e) => e.event_id != null && fieldEvents.has(e.event_id)).map((e) => e.content),
    ...log.evidence.map((e) => e.content),
  ])];
  return quotes.slice(0, 6).map((q) => (q.length > 300 ? `${q.slice(0, 300)}…` : q));
}

export const setTitle = createTool({
  id: 'set_title',
  description: 'Renames the clarification to the project\'s actual name once you know it.',
  inputSchema: z.object({ title: z.string().min(1).max(120) }),
  execute: async ({ title }, context) => {
    const { userId, clarificationId } = ids(context);
    await updateClarification(userId, clarificationId, { title });
    return { saved: 'title' };
  },
});

export const askUserAgent = createTool({
  id: 'ask_user_agent',
  description:
    "Sends questions to the user's Claude, which can read the user's real conversation and attach quotes from it. After calling this, end your turn: the answers arrive in the next turn.",
  inputSchema: z.object({
    questions: z
      .array(z.object({ question: z.string().min(1), field: fieldEnum.optional().describe('The field this question is for, if one.') }))
      .min(1)
      .max(6),
  }),
  execute: async ({ questions }, context) => {
    const { researchId } = ids(context);
    if ((await getResearch(researchId))?.mode === 'autonomous') {
      throw new Error('This run is autonomous: nobody is answering questions. Write the fields from the context you have, then complete.');
    }
    // The trace logs this call only after it returns, so earlier rounds are what's counted.
    if ((await countRounds(researchId)) >= MAX_ROUNDS) {
      throw new Error(`No questions left: all ${MAX_ROUNDS} rounds are used. Write the missing fields, marking what is uncertain, then call complete.`);
    }
    await setResearchStatus(researchId, 'waiting');
    return { sent: questions.length, note: 'End your turn now. Answers come back in the next turn.' };
  },
});

export const complete = createTool({
  id: 'complete',
  description:
    'Finishes the clarification with the report shown to the user, written with the present-clarification skill. All five fields must be saved first.',
  inputSchema: z.object({ report: z.string().min(1).describe('The markdown report.') }),
  execute: async ({ report }, context) => {
    const { userId, clarificationId, researchId } = ids(context);
    const c = await findClarification(userId, clarificationId);
    const missing = FIELDS.filter((f) => !c?.[f]);
    if (missing.length) throw new Error(`Save these fields first: ${missing.join(', ')}.`);
    await updateClarification(userId, clarificationId, { report, status: 'complete' });
    await setResearchStatus(researchId, 'done');
    return { done: true };
  },
});

export const consultAdvisorTool = createTool({
  id: 'consult_advisor',
  description:
    'Sends the whole research log to the advisor, a stronger model that only thinks: it returns an organized synthesis (draft fields, what is uncertain, what changed, what is still worth asking). It saves nothing; you decide what to save. Call it once, on its own, when research is sufficient and before your final write_field calls and complete. Slow (up to a minute or two).',
  inputSchema: z.object({
    focus: z.string().optional().describe('Optional: what you most want the advisor to think about.'),
  }),
  execute: async ({ focus }, context) => {
    const { userId, clarificationId, researchId } = ids(context);
    const [c, log] = await Promise.all([findClarification(userId, clarificationId), getResearchLog(researchId)]);
    if (!c || !log) throw new Error('Clarification not found.');
    // The trace logs this call only after it returns, so earlier calls are what's counted.
    const used = log.events.filter((e) => e.kind === 'tool_call' && e.content === 'consult_advisor').length;
    if (used >= MAX_ADVISOR_CALLS) {
      throw new Error(`The advisor was already consulted ${used} times in this research. Use its earlier advice in the log.`);
    }
    const { advice, reasoning, model, ms, note } = await consultAdvisor(c, log, focus);
    return { advice, advisor_reasoning: reasoning || undefined, model, ms, note };
  },
});

export const listPastClarifications = createTool({
  id: 'list_past_clarifications',
  description:
    "Lists this user's earlier clarifications (title and fields), as notes on what you concluded before. Don't copy from them without fresh evidence.",
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const { userId, clarificationId } = ids(context);
    const items = await listClarifications(userId);
    return items
      .filter((c) => c.id !== clarificationId)
      .slice(0, 5)
      .map((c) => ({ id: c.id, title: c.title, status: c.status, ...Object.fromEntries(FIELDS.map((f) => [f, c[f]])) }));
  },
});

export const agentTools = {
  read_clarification: readClarification,
  write_field: writeField,
  set_title: setTitle,
  ask_user_agent: askUserAgent,
  complete,
  consult_advisor: consultAdvisorTool,
  list_past_clarifications: listPastClarifications,
};
