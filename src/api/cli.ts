import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { dashboardLink, dashboardPath, evidenceUrl, researchPath } from '../config';
import {
  DomainError,
  USERNAME_PATTERN,
  USERNAME_RULE,
  getOrCreateUser,
  replyToResearch,
  startClarification,
  waitForResearch,
  type Research,
  type ResearchOutcome,
  type User,
} from '../domain';
import { USERNAME_HEADER } from '../mcp/identity';

// /api/v1/cli: the HTTP API for the writing-chat CLI (plugin/bin/writing-chat),
// which the plugin's clarifier subagent uses to hold the back-and-forth with the
// research agent. It identifies the user by the same X-Username header as the
// MCP endpoint (username-only accounts), not by the dashboard's session cookie.
//
// Turns run in the backend's worker: POSTs return 202 at once, and GET
// /research/:id?wait=<s> holds the request up to 25 s for the turn to finish.

/** The longest a status request waits for a turn, well under proxy and Bash timeouts. */
export const MAX_WAIT_SECONDS = 25;

type Env = { Variables: { user: User } };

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

const idParam = (c: Context) => (/^\d+$/.test(c.req.param('id') ?? '') ? Number(c.req.param('id')) : 0);

/** What the CLI prints for a research run: where it stands and what to do next. */
function status(user: User, research: Research, outcome: ResearchOutcome) {
  const base = {
    story_id: research.clarification_id,
    research_id: research.id,
    mode: research.mode,
    story_url: dashboardLink(user.username, dashboardPath(research.clarification_id)),
    trace_url: dashboardLink(user.username, researchPath(research.id)),
  };
  switch (outcome.status) {
    case 'running':
      return { ...base, status: 'running' as const };
    case 'needs_answers':
      return { ...base, ...outcome, evidence_upload: { url: evidenceUrl(), token: research.evidence_token } };
    case 'complete':
    case 'failed':
      return { ...base, ...outcome };
  }
}

export function cliRoutes() {
  const cli = new Hono<Env>();

  cli.use('*', async (c, next) => {
    const username = c.req.header(USERNAME_HEADER)?.trim();
    if (!username) return c.json({ error: 'Send your username in the X-Username header.' }, 401);
    if (!USERNAME_PATTERN.test(username)) return c.json({ error: USERNAME_RULE }, 400);
    c.set('user', await getOrCreateUser(username));
    await next();
  });

  // Domain errors are written for the caller: 404 for another user's or a missing run, 409 for a run in the wrong state.
  cli.onError((err, c) => {
    if (err instanceof DomainError) return c.json({ error: err.message }, err.code === 'not_found' ? 404 : 409);
    console.error(`${c.req.method} ${c.req.path}:`, err);
    return c.json({ error: 'Internal error' }, 500);
  });

  cli.get('/whoami', (c) => {
    const user = c.get('user');
    return c.json({ user_id: user.id, username: user.username, created_at: user.created_at, dashboard_url: dashboardLink(user.username) });
  });

  cli.post('/clarifications', async (c) => {
    const body = startBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Send { title, brief }.', issues: body.error.issues.slice(0, 5) }, 400);
    const research = await startClarification(c.get('user').id, body.data.title, body.data.brief, 'interactive');
    return c.json({ story_id: research.clarification_id, research_id: research.id, status: 'running' }, 202);
  });

  cli.get('/research/:id', async (c) => {
    const user = c.get('user');
    const waitS = Math.min(Math.max(Number(c.req.query('wait') ?? 0) || 0, 0), MAX_WAIT_SECONDS);
    const { research, outcome } = await waitForResearch(user.id, idParam(c), waitS * 1000, { signal: c.req.raw.signal });
    return c.json(status(user, research, outcome));
  });

  cli.post('/research/:id/answers', async (c) => {
    const body = replyBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: 'Send { answers: [{ question_id, answer, evidence_ids? }] }.', issues: body.error.issues.slice(0, 5) }, 400);
    }
    const research = await replyToResearch(c.get('user').id, idParam(c), body.data.answers);
    return c.json({ research_id: research.id, status: 'running' }, 202);
  });

  return cli;
}
