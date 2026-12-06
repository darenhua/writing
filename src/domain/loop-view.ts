import { and, desc, eq, sql } from 'drizzle-orm';
import { ready } from './db/client';
import { evalResults, evalRuns, unitEvals, users } from './db/schema';
import { countUnreflected } from './signals';
import { getBatchDetail, latestBatchId } from './reflection';
import { LOOP_STAGES, type LoopStageKey, type SuiteReport, type UnitEvalOutcome } from '../shared/learning';
import type { EvalsView, LoopStageSummary, LoopView, StageTable } from '../shared/learning-api';

// Read models for the RL loop drawn on /dashboard/evals: one summary per stage
// (policy → rollout → reward → feedback → update → gate), the rows behind a
// stage as a table, and the user's unit-eval suite. Every query filters on the
// user id. Read-only.

type Cell = string | number | boolean | null;

const num = (v: unknown) => (v == null ? 0 : Number(v));
const pct = (r: number | null | undefined) => (r == null ? '—' : `${Math.round(r * 100)}%`);
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

async function counts(userId: number) {
  const db = await ready();
  const [row] = await db.execute<Record<string, unknown>>(sql`
    SELECT
      (SELECT count(*) FROM playbook_versions v JOIN playbooks p ON p.id = v.playbook_id WHERE p.user_id = ${userId}) AS versions,
      (SELECT max(v.version) FILTER (WHERE v.status = 'active') FROM playbook_versions v JOIN playbooks p ON p.id = v.playbook_id WHERE p.user_id = ${userId}) AS active_version,
      (SELECT count(*) FROM generations WHERE user_id = ${userId}) AS generations,
      (SELECT count(*) FROM generations WHERE user_id = ${userId} AND created_at > now() - interval '1 hour') AS recent_generations,
      (SELECT count(*) FROM judgements j JOIN candidates c ON c.id = j.candidate_id JOIN generations g ON g.id = c.generation_id WHERE g.user_id = ${userId}) AS judgements,
      (SELECT avg(c.compound_score) FROM candidates c JOIN generations g ON g.id = c.generation_id WHERE g.user_id = ${userId} AND c.chosen) AS mean_score,
      (SELECT count(*) FROM edits WHERE user_id = ${userId}) + (SELECT count(*) FROM mirror_choices WHERE user_id = ${userId}) AS signals,
      (SELECT count(*) FROM reflection_batches WHERE user_id = ${userId}) AS batches,
      (SELECT status FROM reflection_batches WHERE user_id = ${userId} ORDER BY id DESC LIMIT 1) AS latest_batch_status,
      (SELECT count(*) FROM unit_evals WHERE user_id = ${userId} AND status = 'active') AS active_evals,
      (SELECT pass_rate FROM eval_runs WHERE user_id = ${userId} AND playbook_version_id IS NOT NULL ORDER BY id DESC LIMIT 1) AS last_pass_rate`);
  return row;
}

export async function getLoopView(userId: number): Promise<LoopView> {
  const db = await ready();
  const [[user], c, unreflected, batchId] = await Promise.all([
    db.select({ username: users.username }).from(users).where(eq(users.id, userId)),
    counts(userId),
    countUnreflected(userId),
    latestBatchId(userId),
  ]);
  const batchStatus = c.latest_batch_status as string | null;
  const open = batchStatus === 'queued' || batchStatus === 'pulled' || batchStatus === 'running';
  const lastPass = c.last_pass_rate == null ? null : Number(c.last_pass_rate);

  const summary: Record<LoopStageKey, Omit<LoopStageSummary, 'key' | 'label'>> = {
    policy: { count: num(c.versions), headline: c.active_version == null ? 'no playbook yet' : `v${c.active_version} active`, status: open ? 'active' : 'idle' },
    rollout: { count: num(c.generations), headline: `${num(c.generations)} rollouts`, status: num(c.recent_generations) > 0 ? 'active' : 'idle' },
    reward: {
      count: num(c.judgements),
      headline: c.mean_score == null ? `${num(c.judgements)} judgements` : `mean score ${Number(c.mean_score).toFixed(2)}`,
      status: num(c.recent_generations) > 0 ? 'active' : 'idle',
    },
    feedback: { count: num(c.signals), headline: `${unreflected} unreflected`, status: unreflected > 0 && !open ? 'attention' : 'idle' },
    update: { count: num(c.batches), headline: batchStatus ? `latest ${batchStatus}` : 'no batches', status: open ? 'active' : 'idle' },
    gate: { count: num(c.active_evals), headline: lastPass == null ? `${num(c.active_evals)} evals` : `${pct(lastPass)} pass`, status: lastPass != null && lastPass < 1 ? 'attention' : 'idle' },
  };

  // Suite pass rate per version: a merged run's candidate is the new version, its baseline the batch's base version. Newest wins.
  const runs = await db.execute<{ id: number; pass_rate: number; baseline_pass_rate: number | null; by_principle: Record<string, { total: number }>; version: number | null; base_version: number }>(sql`
    SELECT r.id, r.pass_rate, r.baseline_pass_rate, r.by_principle, v.version, bv.version AS base_version
    FROM eval_runs r
    JOIN reflection_batches b ON b.id = r.batch_id
    JOIN playbook_versions bv ON bv.id = b.base_version_id
    LEFT JOIN playbook_versions v ON v.id = r.playbook_version_id
    WHERE r.user_id = ${userId} AND b.status = 'merged' AND r.playbook_version_id IS NOT NULL
    ORDER BY r.id`);
  const byVersion = new Map<number, { version: number; pass_rate: number; evals: number }>();
  for (const r of runs) {
    const evals = Object.values(r.by_principle ?? {}).reduce((s, p) => s + num(p.total), 0);
    if (r.baseline_pass_rate != null) byVersion.set(Number(r.base_version), { version: Number(r.base_version), pass_rate: Number(r.baseline_pass_rate), evals });
    if (r.version != null) byVersion.set(Number(r.version), { version: Number(r.version), pass_rate: Number(r.pass_rate), evals });
  }

  const scores = await db.execute<{ version: number; mean_score: number; sentences: number }>(sql`
    SELECT v.version, avg(c.compound_score) AS mean_score, count(*) AS sentences
    FROM candidates c
    JOIN generations g ON g.id = c.generation_id
    JOIN playbook_versions v ON v.id = g.playbook_version_id
    WHERE g.user_id = ${userId} AND c.chosen AND c.compound_score IS NOT NULL
    GROUP BY v.version ORDER BY v.version`);

  return {
    user: user?.username ?? '',
    stages: LOOP_STAGES.map((s) => ({ key: s.key, label: s.label, ...summary[s.key] })),
    pass_rate_by_version: [...byVersion.values()].sort((a, b) => a.version - b.version),
    score_by_version: [...scores].map((s) => ({ version: Number(s.version), mean_score: Number(s.mean_score), sentences: Number(s.sentences) })),
    latest_batch: batchId == null ? null : await getBatchDetail(userId, batchId),
  };
}

/** The rows behind one stage, newest first, for the clickable table. */
export async function getStageTable(userId: number, stage: LoopStageKey, limit = 50): Promise<StageTable> {
  const db = await ready();
  const lim = Math.max(1, Math.min(500, Math.floor(limit) || 50));
  const table = (columns: [string, string][], rows: Iterable<Record<string, unknown>>, row_link?: StageTable['row_link']): StageTable => ({
    stage,
    columns: columns.map(([key, label]) => ({ key, label })),
    rows: [...rows].map((r) => Object.fromEntries(columns.map(([k]) => [k, cell(r[k])]))),
    ...(row_link ? { row_link } : {}),
  });

  switch (stage) {
    case 'policy':
      return table(
        [['id', 'Version id'], ['version', 'Version'], ['status', 'Status'], ['created_by', 'Created by'], ['principles', 'Principles'], ['merged_in_batch_id', 'Batch'], ['pass_rate', 'Suite pass'], ['created_at', 'Created']],
        await db.execute(sql`
          SELECT v.id, v.version, v.status, v.created_by, jsonb_array_length(v.content->'principles') AS principles, v.merged_in_batch_id,
                 (SELECT r.pass_rate FROM eval_runs r WHERE r.playbook_version_id = v.id ORDER BY r.id DESC LIMIT 1) AS pass_rate, v.created_at
          FROM playbook_versions v JOIN playbooks p ON p.id = v.playbook_id
          WHERE p.user_id = ${userId} ORDER BY v.version DESC LIMIT ${lim}`),
        { kind: 'version', id_key: 'id' },
      );
    case 'rollout':
      return table(
        [['id', 'Generation'], ['field', 'Field'], ['clarification_id', 'Clarification'], ['version', 'Playbook'], ['writer_model', 'Writer'], ['slots', 'Sentences'], ['flagged', 'Flagged'], ['mean_score', 'Mean score'], ['smoothed', 'Smoothed'], ['created_at', 'Created']],
        await db.execute(sql`
          SELECT g.id, g.field, g.clarification_id, v.version, g.writer_model, g.smoothed, g.created_at,
                 count(c.id) FILTER (WHERE c.chosen) AS slots,
                 count(c.id) FILTER (WHERE c.chosen AND c.flagged) AS flagged,
                 round(avg(c.compound_score) FILTER (WHERE c.chosen)::numeric, 3) AS mean_score
          FROM generations g JOIN playbook_versions v ON v.id = g.playbook_version_id
          LEFT JOIN candidates c ON c.generation_id = g.id
          WHERE g.user_id = ${userId}
          GROUP BY g.id, v.version ORDER BY g.id DESC LIMIT ${lim}`),
        { kind: 'generation', id_key: 'id' },
      );
    case 'reward':
      return table(
        [['id', 'Judgement'], ['generation_id', 'Generation'], ['slot_index', 'Slot'], ['attempt', 'Attempt'], ['candidate_id', 'Candidate'], ['principle_key', 'Principle'], ['answer', 'Answer'], ['probability', 'P(pass)'], ['passed', 'Passed'], ['chosen', 'Chosen'], ['jev_model_version', 'Jev'], ['latency_ms', 'Latency ms']],
        await db.execute(sql`
          SELECT j.id, c.generation_id, c.slot_index, c.attempt, j.candidate_id, j.principle_key, j.answer, round(j.probability::numeric, 3) AS probability,
                 j.passed, c.chosen, j.jev_model_version, j.latency_ms
          FROM judgements j JOIN candidates c ON c.id = j.candidate_id JOIN generations g ON g.id = c.generation_id
          WHERE g.user_id = ${userId} ORDER BY j.id DESC LIMIT ${lim}`),
        { kind: 'generation', id_key: 'generation_id' },
      );
    case 'feedback':
      return table(
        [['kind', 'Kind'], ['id', 'Id'], ['field', 'Field'], ['before', 'Before'], ['after', 'After'], ['batch_id', 'Batch'], ['created_at', 'Created']],
        await db.execute(sql`
          SELECT * FROM (
            SELECT 'edit' AS kind, e.id, e.field, e.before_text AS before, e.after_text AS after, e.batch_id, e.created_at
            FROM edits e WHERE e.user_id = ${userId}
            UNION ALL
            SELECT 'mirror_choice', m.id, g.field, s.text, p.text, m.batch_id, m.created_at
            FROM mirror_choices m JOIN generations g ON g.id = m.generation_id
            JOIN candidates s ON s.id = m.shown_candidate_id JOIN candidates p ON p.id = m.picked_candidate_id
            WHERE m.user_id = ${userId}
          ) t ORDER BY created_at DESC LIMIT ${lim}`),
        { kind: 'batch', id_key: 'batch_id' },
      );
    case 'update':
      return table(
        [['id', 'Batch'], ['status', 'Status'], ['base_version', 'Base'], ['merged_version', 'Merged as'], ['signals', 'Signals'], ['inferences', 'Inferences'], ['new_evals', 'New evals'], ['rounds', 'Rounds'], ['pass_rate', 'Pass'], ['baseline_pass_rate', 'Baseline'], ['requested_at', 'Requested'], ['finished_at', 'Finished']],
        await db.execute(sql`
          SELECT b.id, b.status, bv.version AS base_version, b.requested_at, b.finished_at,
                 (SELECT v.version FROM playbook_versions v WHERE v.merged_in_batch_id = b.id LIMIT 1) AS merged_version,
                 (SELECT count(*) FROM edits WHERE batch_id = b.id) + (SELECT count(*) FROM mirror_choices WHERE batch_id = b.id)
                   + (SELECT count(*) FROM inferences i WHERE i.batch_id = b.id AND b.status = 'abandoned') AS signals,
                 (SELECT count(*) FROM inferences WHERE batch_id = b.id) AS inferences,
                 (SELECT count(*) FROM unit_evals WHERE created_in_batch_id = b.id) AS new_evals,
                 (SELECT max(round) FROM eval_runs WHERE batch_id = b.id) AS rounds,
                 (SELECT pass_rate FROM eval_runs WHERE batch_id = b.id ORDER BY round DESC, id DESC LIMIT 1) AS pass_rate,
                 (SELECT baseline_pass_rate FROM eval_runs WHERE batch_id = b.id ORDER BY round DESC, id DESC LIMIT 1) AS baseline_pass_rate
          FROM reflection_batches b JOIN playbook_versions bv ON bv.id = b.base_version_id
          WHERE b.user_id = ${userId} ORDER BY b.id DESC LIMIT ${lim}`),
        { kind: 'batch', id_key: 'id' },
      );
    case 'gate':
      return table(
        [['id', 'Eval'], ['principle_key', 'Principle'], ['source', 'Source'], ['status', 'Status'], ['preferred', 'Preferred'], ['rejected', 'Rejected'], ['threshold', 'Threshold'], ['last_passed', 'Last passed'], ['last_probability', 'Last P'], ['created_in_batch_id', 'Batch'], ['created_at', 'Created']],
        await db.execute(sql`
          SELECT u.id, u.principle_key, u.source, u.status, u.spec->>'preferred' AS preferred, u.spec->>'rejected' AS rejected,
                 (u.spec->>'threshold')::real AS threshold, u.created_in_batch_id, u.created_at,
                 lr.passed AS last_passed, round(lr.probability::numeric, 3) AS last_probability
          FROM unit_evals u
          LEFT JOIN LATERAL (SELECT er.passed, er.probability FROM eval_results er WHERE er.unit_eval_id = u.id ORDER BY er.id DESC LIMIT 1) lr ON true
          WHERE u.user_id = ${userId} ORDER BY u.id DESC LIMIT ${lim}`),
        { kind: 'batch', id_key: 'created_in_batch_id' },
      );
  }
}

function cell(v: unknown): Cell {
  if (v == null) return null;
  if (typeof v === 'boolean' || typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v); // count()/numeric come back as strings
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** The user's unit-eval suite with each eval's latest result against a saved version, plus the latest suite run. */
export async function getEvalsView(userId: number): Promise<EvalsView> {
  const db = await ready();
  const evals = await db.select().from(unitEvals).where(eq(unitEvals.user_id, userId)).orderBy(desc(unitEvals.id));
  const last = await db.execute<{ unit_eval_id: number; passed: boolean; probability: number; version: number }>(sql`
    SELECT DISTINCT ON (er.unit_eval_id) er.unit_eval_id, er.passed, er.probability, v.version
    FROM eval_results er
    JOIN eval_runs r ON r.id = er.eval_run_id
    JOIN playbook_versions v ON v.id = r.playbook_version_id
    WHERE r.user_id = ${userId} AND er.unit_eval_id IS NOT NULL
    ORDER BY er.unit_eval_id, er.id DESC`);
  const lastBy = new Map([...last].map((l) => [Number(l.unit_eval_id), l]));

  const [lastRun] = await db
    .select()
    .from(evalRuns)
    .where(and(eq(evalRuns.user_id, userId), sql`${evalRuns.playbook_version_id} IS NOT NULL`))
    .orderBy(desc(evalRuns.id))
    .limit(1);
  let last_run: SuiteReport | null = null;
  if (lastRun) {
    const rows = await db.select().from(evalResults).where(eq(evalResults.eval_run_id, lastRun.id));
    const keyOf = new Map(evals.map((e) => [e.id, e.principle_key]));
    const results: UnitEvalOutcome[] = rows.map((r) => ({
      unit_eval_id: r.unit_eval_id,
      principle_key: ((r.detail as { principle_key?: string } | null)?.principle_key ?? (r.unit_eval_id != null ? keyOf.get(r.unit_eval_id) : undefined)) || 'unknown',
      passed: r.passed,
      probability: r.probability,
    }));
    const by_principle: SuiteReport['by_principle'] = {};
    for (const [k, v] of Object.entries(lastRun.by_principle)) by_principle[k] = { passed: v.passed, total: v.total };
    last_run = { pass_rate: lastRun.pass_rate, by_principle, results };
  }

  return {
    evals: evals.map((e) => {
      const l = lastBy.get(e.id);
      return {
        id: e.id,
        principle_key: e.principle_key,
        source: e.source,
        status: e.status,
        spec: e.spec,
        last: l ? { passed: l.passed, probability: Number(l.probability), version: Number(l.version) } : null,
        created_at: iso(e.created_at)!,
      };
    }),
    last_run,
  };
}
