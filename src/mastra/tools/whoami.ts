import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { dashboardLink, resolveUser } from '../identity';

export const usernameArg = z
  .string()
  .optional()
  .describe('Only needed when the MCP config does not send an X-Username header. Ask the user for it.');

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
