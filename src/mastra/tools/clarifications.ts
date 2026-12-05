import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { startClarification } from '../clarify-service';
import { FIELDS, findClarification, listClarifications } from '../db';
import { dashboardLink, resolveUser } from '../identity';
import { usernameArg } from './whoami';

// MCP tools. Over MCP a clarification is fire-and-forget: clarify_project hands
// the research agent the context once and returns at once; the agent works
// without asking questions and the result appears on the user's dashboard.
// The back-and-forth version (questions answered from the user's real chat)
// runs through the writing plugin's clarifier subagent and the CLI instead.

export const clarifyProject = createTool({
  id: 'clarify_project',
  description: `Starts a clarification of the user's project (ideal user, user objective, problem, solution, subproblems) in the background and returns immediately. It does NOT return the result.

Pass everything relevant from this conversation in \`context\`: what the project is, who it's for and why, in the user's own words where you can quote them; what they decided, what they dropped or changed their mind about (later decisions win), and what is still open. Don't embellish or fill gaps; say what wasn't discussed.

After calling it, tell the user the clarification is being written and give them \`story_url\`, where it will appear in a few minutes. Then carry on with the conversation. Don't wait for it, don't poll, and don't call get_clarification in a loop.`,
  inputSchema: z.object({
    username: usernameArg,
    title: z.string().min(1).max(120).describe('Working name of the project.'),
    context: z
      .string()
      .min(1)
      .max(20_000)
      .describe("Everything relevant from the conversation, as described above. Quote the user's own words where you can."),
  }),
  execute: async ({ username, title, context }, ctx) => {
    const user = await resolveUser(ctx, username);
    // Fire and forget: the run continues after this returns.
    const started = await startClarification(user, { title, brief: context, mode: 'autonomous' });
    return {
      story_id: started.story_id,
      status: 'started',
      story_url: dashboardLink(user.username, `/stories/${started.story_id}`),
      message: 'The clarification is being written in the background. Give the user story_url and continue; do not wait or poll.',
    };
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
      dashboard_url: dashboardLink(user.username, `/stories/${c.id}`),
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
        url: dashboardLink(user.username, `/stories/${c.id}`),
      })),
    };
  },
});
