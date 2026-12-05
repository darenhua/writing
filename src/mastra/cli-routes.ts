import { registerApiRoute } from '@mastra/core/server';
import type { Context } from 'hono';
import { z } from 'zod';
import { ClarifyError, replyToResearch, researchStatus, startClarification } from './clarify-service';
import { getOrCreateUser, type User } from './db';
import { USERNAME_HEADER, USERNAME_PATTERN, USERNAME_RULE, dashboardLink } from './identity';

// The HTTP API for the writing CLI (plugin/bin/writing-chat), which the
// plugin's clarifier subagent uses to hold the back-and-forth with the research
// agent. Separate from the MCP endpoint; both identify the user by the same
// X-Username header. Turns run in the background: POSTs return 202 and the CLI
// polls GET /v1/research/:id until the run is no longer running.

async function withUser(c: Context, fn: (user: User) => Promise<Response>): Promise<Response> {
  const username = c.req.header(USERNAME_HEADER)?.trim();
  if (!username) return c.json({ error: 'Send your username in the X-Username header.' }, 401);
  if (!USERNAME_PATTERN.test(username)) return c.json({ error: USERNAME_RULE }, 400);
  try {
    return await fn(await getOrCreateUser(username));
  } catch (err) {
    if (err instanceof ClarifyError) return c.json({ error: err.message }, err.status);
    throw err;
  }
}

const startBody = z.object({ title: z.string().min(1).max(120), brief: z.string().min(1).max(20_000) });
const replyBody = z.object({
  answers: z
    .array(
      z.object({
        question_id: z.number().int(),
        answer: z.string().min(1).max(20_000),
        evidence_ids: z.array(z.number().int()).max(20).optional(),
      }),
    )
    .min(1)
    .max(20),
});

const researchId = (c: Context) => (/^\d+$/.test(c.req.param('id') ?? '') ? Number(c.req.param('id')) : 0);

export const cliRoutes = [
  registerApiRoute('/v1/whoami', {
    method: 'GET',
    handler: (c) =>
      withUser(c, async (user) =>
        c.json({ user_id: user.id, username: user.username, created_at: user.created_at, dashboard_url: dashboardLink(user.username) }),
      ),
  }),
  registerApiRoute('/v1/clarifications', {
    method: 'POST',
    handler: (c) =>
      withUser(c, async (user) => {
        const body = startBody.safeParse(await c.req.json().catch(() => null));
        if (!body.success) return c.json({ error: 'Send { title, brief }.', issues: body.error.issues.slice(0, 5) }, 400);
        const started = await startClarification(user, { ...body.data, mode: 'interactive' });
        return c.json({ story_id: started.story_id, research_id: started.research_id, status: 'running' }, 202);
      }),
  }),
  registerApiRoute('/v1/research/:id', {
    method: 'GET',
    handler: (c) => withUser(c, async (user) => c.json(await researchStatus(user, researchId(c)))),
  }),
  registerApiRoute('/v1/research/:id/answers', {
    method: 'POST',
    handler: (c) =>
      withUser(c, async (user) => {
        const body = replyBody.safeParse(await c.req.json().catch(() => null));
        if (!body.success) {
          return c.json({ error: 'Send { answers: [{ question_id, answer, evidence_ids? }] }.', issues: body.error.issues.slice(0, 5) }, 400);
        }
        const r = await replyToResearch(user, researchId(c), body.data.answers);
        return c.json({ research_id: r.research_id, status: 'running' }, 202);
      }),
  }),
];
