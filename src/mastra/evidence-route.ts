import { registerApiRoute } from '@mastra/core/server';
import { z } from 'zod';
import { addEvidence, findResearchByToken } from './db';

// POST /evidence: the writing-chat CLI uploads verbatim snapshots of messages
// from the user's Claude Code conversation. The research run's evidence token
// (returned by the MCP tools) authorizes the upload, so the CLI needs no
// username. Text is stored exactly as sent.

const body = z.object({
  token: z.string().min(1),
  messages: z
    .array(
      z.object({
        session_id: z.string().min(1).max(100),
        message_uuid: z.string().min(1).max(100),
        message_role: z.enum(['user', 'assistant']),
        message_timestamp: z.string().max(40).nullish(),
        content: z.string().min(1).max(50_000),
      }),
    )
    .min(1)
    .max(50),
});

export const evidenceRoute = registerApiRoute('/evidence', {
  method: 'POST',
  handler: async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid body', issues: parsed.error.issues.slice(0, 5) }, 400);
    const research = await findResearchByToken(parsed.data.token);
    if (!research) return c.json({ error: 'Unknown evidence token' }, 401);
    if (research.status === 'done') return c.json({ error: 'This research run is complete' }, 409);
    const rows = await addEvidence(research.id, parsed.data.messages);
    return c.json({ research_id: research.id, evidence: rows.map((r) => ({ id: r.id, message_uuid: r.message_uuid })) });
  },
});
