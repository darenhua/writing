import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { dashboardLink, dashboardPath, evidenceUrl } from '../config';
import {
  DomainError,
  FIELDS,
  POLL_AFTER_MS,
  findClarification,
  listClarifications,
  replyToResearch as recordReply,
  startClarification as openClarification,
  waitForResearch as waitForOutcome,
  type Research,
  type ResearchOutcome,
} from '../domain';
import { resolveUser } from './identity';

// Tools for the user's Claude Code subagent. They are task-shaped: each one
// returns what the subagent needs next, never raw rows. A clarification is a
// conversation with the server's research agent:
//
//   start_clarification ─▶ { status: 'running' }      (returns at once; the agent's turn is queued)
//   wait_for_research   ─▶ needs_answers | complete | failed | still_running (call again)
//   reply_to_research   ─▶ { status: 'running' }      (returns at once), then wait_for_research again
//
// The agent's turns run in the backend's worker, not in these requests, so no
// MCP call holds a connection open for a multi-minute model loop.

/** wait_for_research holds the request at most this long, well under client timeouts. */
export const MAX_WAIT_SECONDS = 25;

export const usernameArg = z
  .string()
  .optional()
  .describe('Only needed when the MCP config does not send an X-Username header. Ask the user for it.');

const domainErrors = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    // The message is written for the calling model; drop the class.
    if (e instanceof DomainError) throw new Error(e.message);
    throw e;
  }
};

function base(username: string, research: Research) {
  return {
    clarification_id: research.clarification_id,
    research_id: research.id,
    dashboard_url: dashboardLink(username, dashboardPath(research.clarification_id)),
  };
}

function queued(username: string, research: Research) {
  return {
    ...base(username, research),
    status: 'running' as const,
    poll_after_ms: POLL_AFTER_MS,
    next: 'The research agent is working. Call wait_for_research with this research_id to get its questions or report.',
  };
}

function present(username: string, research: Research, outcome: ResearchOutcome) {
  const b = base(username, research);
  switch (outcome.status) {
    case 'running':
      return { ...b, status: 'still_running' as const, poll_after_ms: 0, next: 'Still working. Call wait_for_research again.' };
    case 'needs_answers':
      return {
        ...b,
        ...outcome,
        evidence_upload: { url: evidenceUrl(), token: research.evidence_token },
        next: "Answer every question from the user's conversation. Upload supporting messages with `writing-chat attach`, then call reply_to_research with one answer per question id and its evidence_ids.",
      };
    case 'complete':
      return { ...b, ...outcome, next: 'Done. Return the report and dashboard_url to the main conversation.' };
    case 'failed':
      return { ...b, ...outcome };
  }
}

export const whoami = createTool({
  id: 'whoami',
  description:
    'Shows which account this MCP session acts as, creating it on first use, and a link that signs the user in to their dashboard.',
  inputSchema: z.object({ username: usernameArg }),
  outputSchema: z.object({
    user_id: z.number(),
    username: z.string(),
    created_at: z.string(),
    source: z.enum(['header', 'argument']),
    dashboard_url: z.string(),
  }),
  execute: async ({ username }, context) => {
    const user = await resolveUser(context, username);
    return {
      user_id: user.id,
      username: user.username,
      created_at: user.created_at,
      source: user.source,
      dashboard_url: dashboardLink(user.username),
    };
  },
});

export const startClarification = createTool({
  id: 'start_clarification',
  description:
    "Opens a clarification of the user's project with the server's research agent. Send a short brief of what the project is, from the user's conversation. Returns at once with status running; then call wait_for_research for the agent's first questions.",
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
    return queued(user.username, await openClarification(user.id, title, brief));
  },
});

export const waitForResearch = createTool({
  id: 'wait_for_research',
  description: `Waits up to wait_seconds (at most ${MAX_WAIT_SECONDS}) for the research agent's turn to finish. Returns its questions (status needs_answers), the finished report (complete), or failed. If the agent is still working it returns still_running: call it again.`,
  inputSchema: z.object({
    username: usernameArg,
    research_id: z.number(),
    wait_seconds: z.number().min(0).max(MAX_WAIT_SECONDS).optional().describe(`How long to wait. Default 20.`),
  }),
  execute: async ({ username, research_id, wait_seconds }, context) => {
    const user = await resolveUser(context, username);
    const signal: AbortSignal | undefined = (context as any)?.mcp?.extra?.signal;
    const { research, outcome } = await domainErrors(() =>
      waitForOutcome(user.id, research_id, (wait_seconds ?? 20) * 1000, { signal }),
    );
    return present(user.username, research, outcome);
  },
});

export const replyToResearch = createTool({
  id: 'reply_to_research',
  description:
    "Answers the research agent's questions. Give one answer per question id. Attach evidence_ids from `writing-chat attach` to show the user's own words. Returns at once with status running; then call wait_for_research for the next questions or the report.",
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
    return queued(user.username, await domainErrors(() => recordReply(user.id, research_id, answers)));
  },
});

export const getClarification = createTool({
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
      dashboard_url: dashboardLink(user.username, dashboardPath(c.id)),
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
        url: dashboardLink(user.username, dashboardPath(c.id)),
      })),
    };
  },
});
