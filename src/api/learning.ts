import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { LOOP_STAGES, type LoopStageKey } from '../shared/learning';
import type {
  BatchDetail,
  EditRecorded,
  EvalsView,
  GenerationDetail,
  LoopView,
  PlaybookView,
  ReflectQueued,
  SentencesView,
  SignalsView,
  StageTable,
  JobsView,
} from '../shared/learning-api';
import {
  BatchOpenError,
  BatchOwnershipError,
  BatchStateError,
  DomainError,
  NoSignalsError,
  PlaybookConflictError,
  PlaybookNotFoundError,
  SignalInputError,
  findClarification,
  getBatchDetail,
  getEvalsView,
  getGenerationDetail,
  getLoopView,
  getPlaybookView,
  getSentencesView,
  getSignalsView,
  getStageTable,
  getUserById,
  recordFieldEdit,
  recordSwap,
  requestReflection,
  rollbackTo,
  type User,
  JobStoryError,
  getJobsView,
  kickLocalRunner,
  startJob,
} from '../domain';
import { ready } from '../domain/db/client';
import { users } from '../domain/db/schema';
import { SESSION_COOKIE, readSession } from './session';

// /api/v1/learning: the signed-in user's playbook, writer sentences, edit and
// swap signals, reflection requests and the RL loop views. Response shapes are
// exactly those in src/shared/learning-api.ts; request bodies are checked with
// the zod schemas below. GET routes take ?user=<name> for ADMIN_USERNAMES, so
// an admin can look at another user's loop; writes always act as the session.

type Env = { Variables: { me: User } };

export const EditRequestSchema = z.object({
  clarification_id: z.number().int().positive(),
  field: z.string().min(1),
  before: z.string(),
  after: z.string(),
});
export const SwapRequestSchema = z.object({
  generation_id: z.number().int().positive(),
  slot_index: z.number().int().min(0),
  picked_candidate_id: z.number().int().positive(),
});
export const RollbackRequestSchema = z.object({ to_version_id: z.number().int().positive() });

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;
export const fail = (c: Context, status: ErrorStatus, error: string, issues?: unknown[]) => c.json(issues ? { error, issues } : { error }, status);

export async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S> | Response> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : fail(c, 400, 'Invalid body', parsed.error.issues.slice(0, 5));
}

/**
 * Maps the domain's typed errors to HTTP statuses; anything else is logged and
 * becomes a 500 like the app's own handler. Only domain error classes are
 * mapped, so a database error can't turn into a 404. Matching by name as well as class
 * keeps this right if a module defines its own copy of an error.
 */
export function domainError(c: Context, err: unknown): Response {
  const name = err instanceof Error ? err.name || err.constructor.name : '';
  const is = (cls: unknown, n: string) => (typeof cls === 'function' && err instanceof cls) || name === n || (err as any)?.constructor?.name === n;
  const message = err instanceof Error ? err.message : String(err);
  if (is(NoSignalsError, 'NoSignalsError')) return fail(c, 400, message || 'No unreflected signals');
  if (is(BatchOpenError, 'BatchOpenError')) return fail(c, 409, message || 'A reflection batch is already open');
  if (is(PlaybookConflictError, 'PlaybookConflictError')) return fail(c, 409, message || 'The active playbook version moved');
  // The shared domain error (clarify.ts), mapped the way src/api/cli.ts maps it.
  if (err instanceof DomainError) return fail(c, err.code === 'not_found' ? 404 : 409, message);
  if (is(PlaybookNotFoundError, 'PlaybookNotFoundError') || is(undefined, 'NotFoundError')) return fail(c, 404, message || 'Not found');
  // After the NotFoundError check: BatchNotFoundError extends BatchStateError.
  if (is(BatchStateError, 'BatchStateError')) return fail(c, 409, message);
  if (is(JobStoryError, 'JobStoryError')) return fail(c, 400, message);
  if (is(SignalInputError, 'SignalInputError') || is(BatchOwnershipError, 'BatchOwnershipError')) return fail(c, 400, message);
  console.error(`${c.req.method} ${c.req.path}:`, err);
  return c.json({ error: 'Internal error' }, 500);
}

const adminNames = () =>
  new Set(
    (process.env.ADMIN_USERNAMES ?? 'daren')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

async function findUserByName(username: string): Promise<User | null> {
  const db = await ready();
  return (await db.select().from(users).where(sql`lower(${users.username}) = lower(${username})`))[0] ?? null;
}

/** The user a GET route reads: the session user, or ?user=<name> when the session user is an admin. */
async function subject(c: Context<Env>): Promise<User | Response> {
  const me = c.get('me');
  const asked = c.req.query('user')?.trim();
  if (!asked || asked.toLowerCase() === me.username.toLowerCase()) return me;
  if (!adminNames().has(me.username.toLowerCase())) return fail(c, 403, '?user= is for admins only');
  return (await findUserByName(asked)) ?? fail(c, 404, `No user named ${asked}`);
}

const idParam = (c: Context, key = 'id') => Number(c.req.param(key));

const STAGE_KEYS = LOOP_STAGES.map((s) => s.key) as string[];

export function learningRoutes() {
  const api = new Hono<Env>();

  api.use('*', async (c, next) => {
    const id = readSession(getCookie(c, SESSION_COOKIE));
    const me = id ? await getUserById(id) : null;
    if (!me) return fail(c, 401, 'Not signed in');
    c.set('me', me);
    await next();
  });

  // Typed domain errors become 400/404/409; the rest are a logged 500.
  api.onError((err, c) => domainError(c, err));

  // ---- playbook ----

  api.get('/playbook', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    return c.json((await getPlaybookView(u.id)) satisfies PlaybookView);
  });

  api.post('/playbook/rollback', async (c) => {
    const req = await readBody(c, RollbackRequestSchema);
    if (req instanceof Response) return req;
    const me = c.get('me');
    await rollbackTo(me.id, req.to_version_id);
    return c.json((await getPlaybookView(me.id)) satisfies PlaybookView);
  });

  // ---- writer output ----

  api.get('/clarifications/:id{[0-9]+}/sentences', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    const id = idParam(c);
    if (!(await findClarification(u.id, id))) return fail(c, 404, 'No such clarification');
    return c.json((await getSentencesView(u.id, id)) satisfies SentencesView);
  });

  api.get('/generations/:id{[0-9]+}', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    const found = await getGenerationDetail(u.id, idParam(c));
    return found ? c.json(found satisfies GenerationDetail) : fail(c, 404, 'No such generation');
  });

  // ---- signals ----

  api.post('/edits', async (c) => {
    const req = await readBody(c, EditRequestSchema);
    if (req instanceof Response) return req;
    const me = c.get('me');
    if (!(await findClarification(me.id, req.clarification_id))) return fail(c, 404, 'No such clarification');
    return c.json((await recordFieldEdit(me.id, req)) satisfies EditRecorded, 201);
  });

  api.post('/swaps', async (c) => {
    const req = await readBody(c, SwapRequestSchema);
    if (req instanceof Response) return req;
    const me = c.get('me');
    if (!(await getGenerationDetail(me.id, req.generation_id))) return fail(c, 404, 'No such generation');
    return c.json(await recordSwap(me.id, req), 201);
  });

  api.get('/signals', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    return c.json((await getSignalsView(u.id)) satisfies SignalsView);
  });

  api.post('/reflect', async (c) => {
    const queued = await requestReflection(c.get('me').id);
    kickLocalRunner();
    return c.json(queued satisfies ReflectQueued, 201);
  });

  // ---- learning jobs: one per confirmed story with edits ----

  api.get('/jobs', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    return c.json((await getJobsView(u.id)) satisfies JobsView);
  });

  api.post('/jobs/:clarification_id{[0-9]+}/start', async (c) =>
    c.json((await startJob(c.get('me').id, Number(c.req.param('clarification_id')))) satisfies ReflectQueued, 201),
  );

  // ---- loop views ----

  api.get('/loop', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    return c.json((await getLoopView(u.id)) satisfies LoopView);
  });

  api.get('/loop/:stage', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    const stage = c.req.param('stage');
    if (!STAGE_KEYS.includes(stage)) return fail(c, 404, `No loop stage ${stage}`);
    const raw = c.req.query('limit');
    const limit = raw === undefined ? undefined : Number(raw);
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 500)) return fail(c, 400, 'limit must be 1..500');
    return c.json((await getStageTable(u.id, stage as LoopStageKey, limit)) satisfies StageTable);
  });

  api.get('/batches/:id{[0-9]+}', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    const found = await getBatchDetail(u.id, idParam(c));
    return found ? c.json(found satisfies BatchDetail) : fail(c, 404, 'No such batch');
  });

  api.get('/evals', async (c) => {
    const u = await subject(c);
    if (u instanceof Response) return u;
    return c.json((await getEvalsView(u.id)) satisfies EvalsView);
  });

  // Without this, an unmatched path would fall through to v1's routes.
  api.all('*', (c) => fail(c, 404, 'Not found'));
  return api;
}
