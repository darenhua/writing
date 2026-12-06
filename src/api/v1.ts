import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { z } from 'zod';
import {
  ApiError,
  ClarificationDetail,
  ClarificationList,
  EvidenceUpload,
  EvidenceUploaded,
  MeResponse,
  ResearchDetail,
  ResearchList,
  UsernameRequest,
} from '../shared/api';
import { FIELDS } from '../shared/vocabulary';
import {
  USERNAME_PATTERN,
  USERNAME_RULE,
  addEvidence,
  findResearchByToken,
  getClarificationDetail,
  getOrCreateUser,
  findClarification,
  findResearch,
  getResearchLog,
  getUserById,
  listClarifications,
  listResearch,
  type Clarification,
  type ResearchLog,
  type User,
} from '../domain';
import { SESSION_COOKIE, readSession, sessionValue } from './session';

// /api/v1: the REST API the web frontend uses (the writing-chat CLI has its own
// routes in cli.ts, and uploads evidence here). JSON in
// and out, checked against src/shared/api.ts. Signed-in routes read the
// session cookie; /evidence is authorized by a research run's evidence token.

type Env = { Variables: { user: User } };

/** Validates a response against its wire schema, so a field never leaks by accident. */
const send = <S extends z.ZodType>(c: Context, schema: S, data: z.input<S>, status: 200 | 201 = 200) => c.json(schema.parse(data) as object, status);
const fail = (c: Context, status: 400 | 401 | 404 | 409, error: string, issues?: unknown[]) =>
  c.json(ApiError.parse({ error, issues }), status);

async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S> | Response> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : fail(c, 400, 'Invalid body', parsed.error.issues.slice(0, 5));
}

// Sign-in links only redirect within the dashboard, never to another site.
const safeNext = (next: unknown) =>
  typeof next === 'string' && /^\/(dashboard|stories|research)(\/[\w/-]*)?$/.test(next) ? next : '/stories';

function signIn(c: Context, user: User) {
  setCookie(c, SESSION_COOKIE, sessionValue(user.id), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 90,
    secure: c.req.url.startsWith('https://') || c.req.header('x-forwarded-proto') === 'https',
  });
}

const summary = (c: Clarification) => ({ id: c.id, title: c.title, status: c.status, created_at: c.created_at, updated_at: c.updated_at });

function parseData(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

const run = (log: ResearchLog) => ({
  id: log.research.id,
  field: log.research.field,
  status: log.research.status,
  mode: log.research.mode,
  created_at: log.research.created_at,
  events: log.events.map((e) => ({ ...e, data: parseData(e.data) })),
  evidence: log.evidence,
});

export function v1Routes() {
  const api = new Hono<Env>();

  // ---- session ----

  api.post('/login', async (c) => {
    const req = await body(c, UsernameRequest);
    if (req instanceof Response) return req;
    if (!USERNAME_PATTERN.test(req.username)) return fail(c, 400, USERNAME_RULE);
    const user = await getOrCreateUser(req.username);
    signIn(c, user);
    return send(c, MeResponse, { user });
  });

  // The one-click sign-in link from the MCP tools: /api/v1/login?username=<name>&next=/dashboard/...
  api.get('/login', async (c) => {
    const username = c.req.query('username')?.trim() ?? '';
    const next = safeNext(c.req.query('next'));
    if (!USERNAME_PATTERN.test(username)) return c.redirect(`/login?next=${encodeURIComponent(next)}`, 303);
    signIn(c, await getOrCreateUser(username));
    return c.redirect(next, 303);
  });

  api.post('/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  // ---- evidence (token, not session) ----

  // The writing-chat CLI uploads verbatim snapshots of messages from the
  // user's Claude Code conversation. Text is stored exactly as sent.
  api.post('/evidence', async (c) => {
    const req = await body(c, EvidenceUpload);
    if (req instanceof Response) return req;
    const research = await findResearchByToken(req.token);
    if (!research) return fail(c, 401, 'Unknown evidence token');
    if (research.status === 'done') return fail(c, 409, 'This research run is complete');
    const rows = await addEvidence(research.id, req.messages);
    return send(c, EvidenceUploaded, { research_id: research.id, evidence: rows.map((r) => ({ id: r.id, message_uuid: r.message_uuid })) });
  });

  // ---- signed in ----

  api.use('*', async (c, next) => {
    const id = readSession(getCookie(c, SESSION_COOKIE));
    const user = id ? await getUserById(id) : null;
    if (!user) return fail(c, 401, 'Not signed in');
    c.set('user', user);
    await next();
  });

  api.get('/me', (c) => send(c, MeResponse, { user: c.get('user') }));

  api.get('/clarifications', async (c) => {
    const items = await listClarifications(c.get('user').id);
    return send(c, ClarificationList, { clarifications: items.map(summary) });
  });

  api.get('/clarifications/:id{[0-9]+}', async (c) => {
    const found = await getClarificationDetail(c.get('user').id, Number(c.req.param('id')));
    if (!found) return fail(c, 404, 'No such clarification');
    const cl = found.clarification;
    return send(c, ClarificationDetail, {
      clarification: { ...summary(cl), fields: Object.fromEntries(FIELDS.map((f) => [f, cl[f]])) as any, report: cl.report },
      runs: found.logs.map(run),
    });
  });

  api.get('/research', async (c) => {
    const runs = await listResearch(c.get('user').id);
    return send(c, ResearchList, { runs });
  });

  api.get('/research/:id{[0-9]+}', async (c) => {
    const userId = c.get('user').id;
    // findResearch only returns runs on this user's own clarifications.
    const found = await findResearch(userId, Number(c.req.param('id')));
    const log = found ? await getResearchLog(found.id) : null;
    const story = found ? await findClarification(userId, found.clarification_id) : null;
    if (!log || !story) return fail(c, 404, 'No such research run');
    return send(c, ResearchDetail, { story: summary(story), run: run(log) });
  });

  return api;
}
