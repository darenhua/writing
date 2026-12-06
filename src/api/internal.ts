import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { EVAL_SOURCES, PLAYBOOK_ROLES, PRINCIPLE_KINDS, type ReflectionResult, type ReflectionSnapshot } from '../shared/learning';
import { applyReflectionResult, retestStory, listQueuedBatches, markBatchRunning, pullSnapshot } from '../domain';
import { domainError, fail, readBody } from './learning';

// /api/v1/internal/reflection: the dev-box reflector's side (scripts/reflect.ts).
// It lists queued batches, pulls a batch's snapshot, marks it running, and
// posts a ReflectionResult to merge or abandon it. Every route needs
// `Authorization: Bearer $INTERNAL_SERVICE_TOKEN`; with no token configured
// the routes are off (503), so a fresh deploy never exposes them.

// ---- ReflectionResult, validated before it reaches applyReflectionResult ----

const prob = z.number().min(0).max(1);

const PrincipleSchema = z.object({
  key: z.string().min(1),
  statement: z.string(),
  kind: z.enum(PRINCIPLE_KINDS),
  question: z.object({ type: z.enum(['choice', 'yes_no']), instructions: z.string() }),
  threshold: prob,
  weight: z.number().min(0),
  examples: z.array(
    z.object({ before: z.string(), after: z.string(), edit_id: z.number().int().nullable().optional(), note: z.string().optional() }),
  ),
  overrides: z.boolean().optional(),
});

const PlaybookContentSchema = z.object({
  sections: z.partialRecord(z.enum(PLAYBOOK_ROLES), z.string()),
  principles: z.array(PrincipleSchema),
});

const UnitEvalSpecSchema = z.object({
  context: z.string(),
  preferred: z.string(),
  rejected: z.string(),
  principle_key: z.string().min(1),
  threshold: prob,
  note: z.string().optional(),
});

const SuiteReportSchema = z.object({
  pass_rate: prob,
  by_principle: z.record(z.string(), z.object({ passed: z.number().int().min(0), total: z.number().int().min(0) })),
  results: z.array(z.object({ unit_eval_id: z.number().int().nullable(), principle_key: z.string(), passed: z.boolean(), probability: prob })),
});

export const ReflectionResultSchema = z
  .object({
    batch_id: z.number().int().positive(),
    base_version_id: z.number().int().positive(),
    outcome: z.enum(['merge', 'abandon']),
    summary_md: z.string(),
    inferences: z.array(
      z.object({
        signal: z.object({ kind: z.enum(['edit', 'mirror_choice']), id: z.number().int().positive() }),
        why_before_worse: z.string(),
        why_after_better: z.string(),
        principle_keys: z.array(z.string()),
        new_principle_proposal: PrincipleSchema.nullable().optional(),
        confidence: prob,
      }),
    ),
    new_unit_evals: z.array(
      z.object({
        principle_key: z.string().min(1),
        spec: UnitEvalSpecSchema,
        source: z.enum(EVAL_SOURCES),
        source_id: z.number().int().nullable(),
        inference_index: z.number().int().min(0).optional(),
      }),
    ),
    revised_unit_evals: z.array(
      z.object({ id: z.number().int().positive(), status: z.enum(['active', 'quarantined']), reason: z.string(), spec: UnitEvalSpecSchema.optional() }),
    ),
    candidate_content: PlaybookContentSchema.nullable(),
    diff_md: z.string(),
    rationale: z.string(),
    rounds: z.array(z.object({ round: z.number().int().min(0), candidate: SuiteReportSchema, baseline: SuiteReportSchema })),
  });

// Compile-time check that the schema's output is assignable to the frozen wire type.
const _shape: (r: z.infer<typeof ReflectionResultSchema>) => ReflectionResult = (r) => r;
void _shape;

// ---- auth ----

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Bearer-token check in constant time: both sides are hashed first, so lengths never differ. */
async function requireToken(c: Context, next: () => Promise<void>) {
  const expected = process.env.INTERNAL_SERVICE_TOKEN;
  if (!expected) return fail(c, 503, 'Internal routes are disabled: INTERNAL_SERVICE_TOKEN is not set');
  const header = c.req.header('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!timingSafeEqual(digest(given), digest(expected)) || !given) return fail(c, 401, 'Bad service token');
  await next();
}

export function internalRoutes() {
  const api = new Hono();
  api.use('*', requireToken);
  api.onError((err, c) => domainError(c, err));

  api.get('/reflection/queued', async (c) => c.json({ batches: await listQueuedBatches() }));

  api.post('/reflection/:id{[0-9]+}/pull', async (c) => c.json((await pullSnapshot(Number(c.req.param('id')))) satisfies ReflectionSnapshot));

  api.post('/reflection/:id{[0-9]+}/running', async (c) => {
    await markBatchRunning(Number(c.req.param('id')));
    return c.json({ ok: true });
  });

  api.post('/reflection/:id{[0-9]+}/merge', async (c) => {
    const result = await readBody(c, ReflectionResultSchema);
    if (result instanceof Response) return result;
    if (result.batch_id !== Number(c.req.param('id'))) return fail(c, 400, 'batch_id in the body does not match the URL');
    const applied = await applyReflectionResult(result);
    // A merged learning job rewrites its story with the new playbook; the batch page shows the climbs.
    if (applied.status === 'merged') void retestStory(result.batch_id).catch((err) => console.error('[jobs] rewrite failed:', err));
    return c.json(applied);
  });

  // Without this, an unmatched path would fall through to v1's session check.
  api.all('*', (c) => fail(c, 404, 'Not found'));
  return api;
}
