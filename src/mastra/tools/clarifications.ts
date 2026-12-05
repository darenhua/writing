import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { runTurn, type TurnResult } from '../agent/run';
import {
  FIELDS,
  appendEvent,
  attachEvidence,
  createClarification,
  createResearch,
  findClarification,
  findResearch,
  listClarifications,
  type Research,
} from '../db';
import { dashboardLink, publicUrl, resolveUser } from '../identity';
import { usernameArg } from './whoami';

// Tools for the user's Claude Code subagent. A clarification is a conversation
// between that subagent and the server's research agent: start_clarification
// opens it, then reply_to_research answers each round of questions until the
// agent returns status "complete" with the report.

async function respond(username: string, research: Research, turn: TurnResult) {
  const url = dashboardLink(username, `/dashboard/clarifications/${research.clarification_id}`);
  const base = { clarification_id: research.clarification_id, research_id: research.id, dashboard_url: url };
  if (turn.status === 'needs_answers') {
    return {
      ...base,
      ...turn,
      evidence_upload: { url: `${publicUrl()}/evidence`, token: research.evidence_token },
      next:
        'Answer every question from the user\'s conversation. Upload supporting messages with `writing-chat attach`, then call reply_to_research with one answer per question id and its evidence_ids.',
    };
  }
  return { ...base, ...turn };
}

export const startClarification = createTool({
  id: 'start_clarification',
  description:
    "Opens a clarification of the user's project with the server's research agent. Send a short brief of what the project is, from the user's conversation. Returns the agent's first questions (status needs_answers), or the finished report.",
  inputSchema: z.object({
    username: usernameArg,
    title: z.string().min(1).max(120).describe('Working name of the project.'),
    brief: z
      .string()
      .min(1)
      .describe("What the project is, who it's for and why, in a few sentences, from the user's conversation. Don't embellish."),
  }),
  execute: async ({ username, title, brief }, context) => {
    const user = await resolveUser(context, username);
    const c = await createClarification(user.id, title);
    const research = await createResearch(c.id);
    await appendEvent(research.id, { actor: 'user_agent', kind: 'answer', content: brief });
    return respond(user.username, research, await runTurn(user.id, research));
  },
});

export const replyToResearch = createTool({
  id: 'reply_to_research',
  description:
    "Answers the research agent's questions. Give one answer per question id. Attach evidence_ids from `writing-chat attach` to show the user's own words. Returns the next questions or the finished report.",
  inputSchema: z.object({
    username: usernameArg,
    research_id: z.number(),
    answers: z
      .array(
        z.object({
          question_id: z.number().describe('The id of the question being answered.'),
          answer: z
            .string()
            .min(1)
            .describe("What the conversation shows. Say plainly if it doesn't cover this. Don't guess for the user."),
          evidence_ids: z.array(z.number()).optional().describe('Evidence uploaded for this answer.'),
        }),
      )
      .min(1),
  }),
  execute: async ({ username, research_id, answers }, context) => {
    const user = await resolveUser(context, username);
    const research = await findResearch(user.id, research_id);
    if (!research) throw new Error(`No research ${research_id} for ${user.username}.`);
    if (research.status === 'done') throw new Error('This clarification is already complete. Start a new one to revise it.');
    if (research.status === 'running') throw new Error('The research agent is still working on the last reply.');
    for (const a of answers) {
      const event = await appendEvent(research.id, {
        actor: 'user_agent',
        kind: 'answer',
        content: a.answer,
        data: { question_id: a.question_id },
      });
      if (a.evidence_ids?.length) await attachEvidence(research.id, event.id, a.evidence_ids);
    }
    return respond(user.username, research, await runTurn(user.id, research));
  },
});

export const getClarificationTool = createTool({
  id: 'get_clarification',
  description: "Returns one of the user's clarifications: status, the five fields and the report.",
  inputSchema: z.object({ username: usernameArg, clarification_id: z.number() }),
  execute: async ({ username, clarification_id }, context) => {
    const user = await resolveUser(context, username);
    const c = await findClarification(user.id, clarification_id);
    if (!c) throw new Error(`No clarification ${clarification_id} for ${user.username}.`);
    return {
      id: c.id,
      title: c.title,
      status: c.status,
      ...Object.fromEntries(FIELDS.map((f) => [f, c[f]])),
      report: c.report,
      dashboard_url: dashboardLink(user.username, `/dashboard/clarifications/${c.id}`),
    };
  },
});

export const listClarificationsTool = createTool({
  id: 'list_clarifications',
  description: "Lists the user's saved clarifications, newest first, with a dashboard link for each.",
  inputSchema: z.object({ username: usernameArg }),
  execute: async ({ username }, context) => {
    const user = await resolveUser(context, username);
    const items = await listClarifications(user.id);
    return {
      username: user.username,
      dashboard_url: dashboardLink(user.username),
      clarifications: items.map((c) => ({
        id: c.id,
        title: c.title,
        status: c.status,
        updated_at: c.updated_at,
        url: dashboardLink(user.username, `/dashboard/clarifications/${c.id}`),
      })),
    };
  },
});
