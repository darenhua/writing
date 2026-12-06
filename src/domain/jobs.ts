// Learning jobs: one per confirmed story (status 'complete') with sentence edits
// no batch has claimed. A job is a reflection batch scoped to that story's
// signals (requestReflection with clarificationId). A waiting job starts by
// itself AUTO_START_MS after its newest edit (startDueJobs, on a server timer);
// the user can start it early. After a job merges, the story's fields are
// rewritten with the merged playbook (retestStory), so its batch page can show
// the new hill-climbs beside the old ones.

import { spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { ready } from './db/client';
import { clarifications, generations, reflectionBatches, playbookVersions } from './db/schema';
import { getGenerationDetail } from './generations';
import { BatchOpenError, NoSignalsError, requestReflection } from './signals';
import { generateField } from '../writer/generate';
import type { BatchDetail, JobsView, LearningJob, ReflectQueued } from '../shared/learning-api';

export const AUTO_START_MS = Number(process.env.REFLECT_JOB_DELAY_MS) || 10 * 60_000;

export class JobStoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobStoryError';
  }
}

type WaitingRow = { clarification_id: number; title: string; n: number; last: string };

/** Confirmed stories with unclaimed edits, with the newest edit's time. */
async function waitingStories(userId: number | null): Promise<(WaitingRow & { user_id: number })[]> {
  const db = await ready();
  return db.execute<WaitingRow & { user_id: number }>(sql`
    SELECT c.id AS clarification_id, c.user_id, c.title, count(e.id)::int AS n, max(e.created_at)::text AS last
    FROM clarifications c JOIN edits e ON e.clarification_id = c.id AND e.batch_id IS NULL
    WHERE c.status = 'complete' ${userId == null ? sql`` : sql`AND c.user_id = ${userId}`}
    GROUP BY c.id, c.user_id, c.title`);
}

const dueAt = (last: string) => new Date(new Date(last).getTime() + AUTO_START_MS).toISOString();

export async function getJobsView(userId: number): Promise<JobsView> {
  const db = await ready();
  const waiting = (await waitingStories(userId)).map(
    (w): LearningJob => ({
      key: `story:${w.clarification_id}`,
      clarification_id: w.clarification_id,
      story_title: w.title,
      adjustments: Number(w.n),
      status: 'waiting',
      due_at: dueAt(w.last),
      batch_id: null,
      base_version: null,
      merged_version: null,
      pass_rate: null,
      created_at: new Date(w.last).toISOString(),
    }),
  );
  waiting.sort((a, b) => a.due_at!.localeCompare(b.due_at!));

  const started = await db.execute<{
    id: number;
    status: string;
    clarification_id: number;
    title: string;
    requested_at: string;
    base: number | null;
    merged: number | null;
    n: number;
    pass_rate: number | null;
    baseline: number | null;
  }>(sql`
    SELECT b.id, b.status, b.clarification_id, c.title, b.requested_at::text,
      bv.version AS base, mv.version AS merged,
      -- an abandoned batch unclaims its signals; its inferences still count them
      GREATEST((SELECT count(*) FROM edits WHERE batch_id = b.id) + (SELECT count(*) FROM mirror_choices WHERE batch_id = b.id),
               (SELECT count(*) FROM inferences WHERE batch_id = b.id))::int AS n,
      r.pass_rate, r.baseline_pass_rate AS baseline
    FROM reflection_batches b
    JOIN clarifications c ON c.id = b.clarification_id
    LEFT JOIN playbook_versions bv ON bv.id = b.base_version_id
    LEFT JOIN playbook_versions mv ON mv.merged_in_batch_id = b.id
    LEFT JOIN LATERAL (SELECT pass_rate, baseline_pass_rate FROM eval_runs WHERE batch_id = b.id ORDER BY round DESC, id DESC LIMIT 1) r ON true
    WHERE b.user_id = ${userId}
    ORDER BY b.id DESC LIMIT 20`);

  const jobs = started.map(
    (b): LearningJob => ({
      key: `batch:${b.id}`,
      clarification_id: b.clarification_id,
      story_title: b.title,
      adjustments: Number(b.n),
      status: b.status === 'pulled' ? 'running' : (b.status as LearningJob['status']),
      due_at: null,
      batch_id: b.id,
      base_version: b.base,
      merged_version: b.merged,
      pass_rate: b.pass_rate != null && b.baseline != null && (b.status === 'merged' || b.status === 'abandoned') ? { before: b.baseline, after: b.pass_rate } : null,
      created_at: new Date(b.requested_at).toISOString(),
    }),
  );
  return { now: new Date().toISOString(), auto_start_ms: AUTO_START_MS, jobs: [...waiting, ...jobs] };
}

export async function startJob(userId: number, clarificationId: number): Promise<ReflectQueued> {
  const db = await ready();
  const [story] = await db
    .select({ status: clarifications.status })
    .from(clarifications)
    .where(and(eq(clarifications.id, clarificationId), eq(clarifications.user_id, userId)));
  if (!story) throw new JobStoryError(`No story ${clarificationId}.`);
  if (story.status !== 'complete') throw new JobStoryError('Only a confirmed story can be learned from.');
  const queued = await requestReflection(userId, { clarificationId });
  kickLocalRunner();
  return queued;
}

/** Starts every job whose countdown ran out, one per user (a user has at most one open batch). */
export async function startDueJobs(): Promise<number> {
  const now = Date.now();
  const due = (await waitingStories(null)).filter((w) => new Date(dueAt(w.last)).getTime() <= now);
  due.sort((a, b) => a.last.localeCompare(b.last));
  const seen = new Set<number>();
  let started = 0;
  for (const w of due) {
    if (seen.has(w.user_id)) continue;
    seen.add(w.user_id);
    try {
      await startJob(w.user_id, w.clarification_id);
      started++;
    } catch (err) {
      if (err instanceof BatchOpenError || err instanceof NoSignalsError) continue; // waits for the open batch
      console.error(`[jobs] auto-start failed for story ${w.clarification_id}:`, (err as Error).message);
    }
  }
  return started;
}

// ---- Local runner -----------------------------------------------------------------

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * With REFLECT_LOCAL_RUNNER=1, runs one reflector cycle (ops/reflector/run.sh:
 * pull queued batches, headless `claude -p "/reflect <id>"`, submit) in the
 * background on this machine. Without it, the dev box's 5-minute timer picks the
 * batch up. run.sh holds a lock, so overlapping kicks are harmless.
 */
export function kickLocalRunner(): void {
  if (process.env.REFLECT_LOCAL_RUNNER !== '1') return;
  const state = join(REPO, '.reflect', 'state');
  mkdirSync(state, { recursive: true });
  const log = openSync(join(REPO, '.reflect', 'runner.log'), 'a');
  const child = spawn('bash', [join(REPO, 'ops', 'reflector', 'run.sh')], {
    cwd: REPO,
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, WRITING_API_URL: `http://127.0.0.1:${Number(process.env.PORT) || 4111}`, REFLECT_STATE_DIR: state },
  });
  child.unref();
}

// ---- Rewrite after merge ----------------------------------------------------------

/** Rewrites each of the story's written fields with the merged playbook. Fire-and-forget after a merge. */
export async function retestStory(batchId: number): Promise<void> {
  const db = await ready();
  const [b] = await db.select().from(reflectionBatches).where(eq(reflectionBatches.id, batchId));
  if (!b?.clarification_id || b.status !== 'merged') return;
  for (const before of await beforeGenerations(b.clarification_id, b.requested_at)) {
    const evidence = evidenceOf(before.plan);
    try {
      await generateField({
        userId: b.user_id,
        clarificationId: b.clarification_id,
        field: before.field,
        draft: before.final_text ?? '',
        evidence,
        budgetMs: 90_000,
      });
    } catch (err) {
      console.error(`[jobs] rewrite of ${before.field} for batch ${batchId} failed:`, (err as Error).message);
    }
  }
}

/** The newest generation per field of the story written before the batch was requested. */
async function beforeGenerations(clarificationId: number, before: string) {
  const db = await ready();
  const rows = await db
    .select()
    .from(generations)
    .where(and(eq(generations.clarification_id, clarificationId), lt(generations.created_at, before)))
    .orderBy(desc(generations.id));
  const byField = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byField.has(r.field) && r.final_text) byField.set(r.field, r);
  return [...byField.values()];
}

function evidenceOf(plan: unknown): string[] {
  const slots = (plan as { slots?: { evidence?: unknown }[] } | null)?.slots ?? [];
  return [...new Set(slots.flatMap((s) => (Array.isArray(s.evidence) ? s.evidence.filter((q): q is string => typeof q === 'string') : [])))];
}

/** The story-scoped part of a batch page: its story and the before/after rewrites. */
export async function batchStoryScope(
  userId: number,
  batch: { id: number; clarification_id: number | null; requested_at: string; finished_at: string | null },
): Promise<Pick<BatchDetail, 'clarification_id' | 'story_title' | 'retests'>> {
  if (!batch.clarification_id) return { clarification_id: null, story_title: null, retests: [] };
  const db = await ready();
  const [story] = await db.select({ title: clarifications.title }).from(clarifications).where(eq(clarifications.id, batch.clarification_id));
  const [merged] = await db.select({ id: playbookVersions.id }).from(playbookVersions).where(eq(playbookVersions.merged_in_batch_id, batch.id));
  const retests: NonNullable<BatchDetail['retests']> = [];
  if (merged && batch.finished_at) {
    for (const before of await beforeGenerations(batch.clarification_id, batch.requested_at)) {
      const [after] = await db
        .select({ id: generations.id })
        .from(generations)
        .where(
          and(
            eq(generations.clarification_id, batch.clarification_id),
            eq(generations.field, before.field),
            eq(generations.playbook_version_id, merged.id),
            gt(generations.created_at, batch.finished_at),
          ),
        )
        .orderBy(desc(generations.id))
        .limit(1);
      retests.push({
        field: before.field,
        before: await getGenerationDetail(userId, before.id),
        after: after ? await getGenerationDetail(userId, after.id) : null,
      });
    }
  }
  return { clarification_id: batch.clarification_id, story_title: story?.title ?? null, retests };
}
