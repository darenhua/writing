// Seeds a fully fleshed-out learning dashboard for ONE user from real domain code
// paths (fake Jev + fake writer), so every row is internally consistent: three
// clarifications written by the writer climb, sentence edits in the user's taste
// (brevity, plain words), variant swaps, four reflection batches (three merged
// v1→v4, one refused by the gate and abandoned), a growing unit-eval suite with
// eval runs per round, and a few fresh unreflected edits for the Reflect button.
// Timestamps are moved back over the last four days so the sparklines look real.
//
// Idempotent per user: if the user already has learning rows it prints what is
// there and changes nothing; --reset first deletes ONLY that user's learning rows
// and clarifications (never other users, never the base playbook).
// Needs only POSTGRES_URL (loopback). No Vertex, no API server.
// Usage: npm run seed:showcase -- --user daren [--reset]
import { parseArgs } from 'node:util';
import type { GenerationResult, ReflectionResult } from '../src/shared/learning';
import { assertLoopback } from './test-db';

process.env.JEV_MODE = 'fake';
process.env.WRITER_MODE = 'fake';

const { values } = parseArgs({ options: { user: { type: 'string', default: 'daren' }, reset: { type: 'boolean', default: false } } });
const USERNAME = values.user!;
assertLoopback(process.env.POSTGRES_URL ?? '');

const seed = await import('./seed-learning-demo');
const { scriptedReflector } = await import('./demo-loop');
const { connection, closeDatabase } = await import('../src/domain/db/client');
const { getOrCreateUser } = await import('../src/domain/users');
const { createClarification, updateClarification } = await import('../src/domain/clarifications');
const { ensureUserPlaybook, getEffectivePlaybook, listVersions } = await import('../src/domain/playbooks');
const { generateField } = await import('../src/writer/generate');
const { recordFieldEdit, recordSwap, requestReflection, getSignalsView } = await import('../src/domain/signals');
const { pullSnapshot, markBatchRunning, applyReflectionResult } = await import('../src/domain/reflection');
const { getLoopView } = await import('../src/domain/loop-view');
const { evaluateBatch } = await import('../src/evals/batch');
const { diffContent } = await import('../src/playbook/merge');
const { getJev } = await import('../src/jev');
const { flushTracking } = await import('../src/observe/posthog');

class Done extends Error {}

type Field = 'ideal_user' | 'user_objective' | 'problem' | 'solution';
type Project = { title: string; fields: { field: Field; draft: string; evidence: string[] }[] };

// ---- The projects -------------------------------------------------------------------------

const SLEEP: Project = {
  title: 'Sleepwise: sleep patterns for shift workers',
  fields: [
    {
      field: 'ideal_user',
      draft:
        'Shift workers in hospitals and warehouses who basically rotate between day and night shifts on a weekly basis. They are the individuals who really struggle to keep a regular sleep schedule.',
      evidence: ['I switch from days to nights every Monday', 'my sleep is all over the place on changeover weeks'],
    },
    {
      field: 'problem',
      draft:
        'Shift workers are not able to see how their rota affects their sleep, which means that they typically find out about a bad week only after it has happened. Existing sleep apps essentially assume a fixed bedtime and frequently give advice that is not relevant.',
      evidence: ['every app tells me to go to bed at 10pm', 'I only notice a bad week when I nearly fall asleep driving home'],
    },
    {
      field: 'solution',
      draft:
        'We built a tool that is able to help people to find out about their sleep patterns by reading the rota they already have. It subsequently suggests a sleep window for each shift in order to make changeover weeks easier.',
      evidence: ['just tell me when to sleep before a night shift', 'I can export my rota as a calendar'],
    },
    {
      field: 'user_objective',
      draft: 'The objective is to be able to plan sleep around the rota in advance, so that changeover weeks are significantly less exhausting.',
      evidence: ['I want to know on Sunday how to sleep for the week'],
    },
  ],
};

const SHIFTSWAP: Project = { title: seed.DEMO_TITLE, fields: seed.DEMO_FIELDS };

const LEDGER: Project = {
  title: 'Ledgerly: receipts for freelance bookkeepers',
  fields: [
    {
      field: 'ideal_user',
      draft:
        'Freelance bookkeepers who are responsible for building the monthly accounts for a large number of small clients. They are the people who actually chase receipts at the end of every month.',
      evidence: ['I do the books for 23 small businesses', 'month end is just me chasing receipts'],
    },
    {
      field: 'problem',
      draft:
        'Clients send receipts in a wide range of formats, which means that the bookkeeper has to utilize several tools in order to collect them. This process typically takes a considerable amount of time and frequently fails, which leaves the accounts late.',
      evidence: ['receipts come by email, WhatsApp and paper', 'I lose two days a month to chasing'],
    },
    {
      field: 'solution',
      draft:
        'The solution is essentially a single inbox that is able to accept receipts from every channel the client already uses. Each receipt is subsequently matched to the bank line automatically.',
      evidence: ['let them forward whatever they have', 'match it to the bank feed for me'],
    },
  ],
};

// ---- Helpers ---------------------------------------------------------------------------------

const { sql } = connection();
const daren = seed.TASTES.find((t) => t.username === 'daren')!;
const DAY = 86_400_000;
const at = (daysAgo: number, hour: number) => {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(hour, Math.floor(Math.random() * 50), 0, 0);
  return d;
};

/**
 * Moves every row this user created since `since` (real clock) back so the step
 * appears to have happened at `when`, keeping the order within the step.
 */
async function backdate(userId: number, since: Date, when: Date) {
  const shiftMs = Date.now() - when.getTime();
  if (shiftMs <= 0) return;
  const iv = `${Math.round(shiftMs / 1000)} seconds`;
  const s = since.toISOString();
  await sql.begin(async (tx) => {
    const byUser = async (table: string, cols: string[]) => {
      for (const c of cols) await tx.unsafe(`UPDATE ${table} SET ${c} = ${c} - $1::interval WHERE user_id = $2 AND ${c} >= $3`, [iv, userId, s]);
    };
    await byUser('clarifications', ['created_at', 'updated_at']);
    await byUser('generations', ['created_at']);
    await byUser('edits', ['created_at']);
    await byUser('mirror_choices', ['created_at']);
    await byUser('reflection_batches', ['requested_at', 'pulled_at', 'finished_at']);
    await byUser('unit_evals', ['created_at']);
    await byUser('playbook_proposals', ['created_at', 'decided_at']);
    await byUser('eval_runs', ['started_at', 'finished_at']);
    await tx.unsafe(
      `UPDATE inferences SET created_at = created_at - $1::interval WHERE created_at >= $3 AND batch_id IN (SELECT id FROM reflection_batches WHERE user_id = $2)`,
      [iv, userId, s],
    );
    await tx.unsafe(
      `UPDATE playbook_versions SET created_at = created_at - $1::interval WHERE created_at >= $3 AND playbook_id IN (SELECT id FROM playbooks WHERE user_id = $2)`,
      [iv, userId, s],
    );
  });
}

/** Deletes only this user's learning rows and clarifications, children first. */
async function resetUser(userId: number) {
  await sql.begin(async (tx) => {
    const q = (text: string) => tx.unsafe(text, [userId]);
    await q('DELETE FROM eval_runs WHERE user_id = $1');
    await q('DELETE FROM playbook_proposals WHERE user_id = $1');
    await q('DELETE FROM unit_evals WHERE user_id = $1');
    await q('DELETE FROM edits WHERE user_id = $1');
    await q('DELETE FROM mirror_choices WHERE user_id = $1');
    await q('DELETE FROM reflection_batches WHERE user_id = $1');
    await q('DELETE FROM generations WHERE user_id = $1');
    await q('DELETE FROM playbooks WHERE user_id = $1');
    await q('DELETE FROM clarifications WHERE user_id = $1');
  });
}

async function hasLearningRows(userId: number): Promise<boolean> {
  const [r] = await sql`SELECT
    (SELECT count(*) FROM clarifications WHERE user_id = ${userId})::int
    + (SELECT count(*) FROM generations WHERE user_id = ${userId})::int
    + (SELECT count(*) FROM reflection_batches WHERE user_id = ${userId})::int
    + (SELECT count(*) FROM playbooks WHERE user_id = ${userId})::int AS n`;
  return Number(r.n) > 0;
}

type Written = { field: Field; evidence: string[]; draft: string; gen: GenerationResult };

async function writeField(userId: number, clarificationId: number, f: Project['fields'][number]): Promise<Written> {
  const gen = await generateField({ userId, clarificationId, field: f.field, draft: f.draft, evidence: f.evidence });
  await updateClarification(userId, clarificationId, { [f.field]: gen.prose });
  return { field: f.field, evidence: f.evidence, draft: f.draft, gen };
}

async function newClarification(userId: number, p: Project) {
  const c = await createClarification(userId, p.title);
  await updateClarification(userId, c.id, { status: 'complete', ...Object.fromEntries(p.fields.map((f) => [f.field, f.draft])) });
  return c.id;
}

let editCount = 0;
let swapCount = 0;

/** The user edits a field in their taste; `limit` caps how many sentences they touch. */
async function editField(userId: number, clarificationId: number, w: Written, limit = 9) {
  const { splitSentences } = await import('../src/playbook/sentences');
  const [{ value: current }] = await sql`SELECT ${sql(w.field)} AS value FROM clarifications WHERE id = ${clarificationId}`;
  const before = String(current ?? w.gen.prose);
  let after = before;
  let touched = 0;
  for (const s of splitSentences(before)) {
    const t = s.trim();
    if (!t || touched >= limit) continue;
    const e = daren.edit(t, { field: w.field, draft: w.draft, evidence: w.evidence });
    if (e !== t) {
      after = after.replace(t, e);
      touched++;
    }
  }
  if (after === before) return 0;
  const r = await recordFieldEdit(userId, { clarification_id: clarificationId, field: w.field, before, after });
  editCount += r.edits.length;
  return r.edits.length;
}

/**
 * The user swaps in another variant the writer considered: the shortest one shorter than
 * the pick (daren's taste), else the runner-up. Searches every slot of the given fields.
 */
async function swapVariant(userId: number, ws: Written[]) {
  const ids = ws.map((w) => w.gen.generation_id);
  const rows = await sql`SELECT id, generation_id, slot_index, text, chosen, coalesce(compound_score, 0) AS score
    FROM candidates WHERE generation_id IN ${sql(ids)}`;
  const slots = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.generation_id}:${r.slot_index}`;
    slots.set(k, [...(slots.get(k) ?? []), r] as unknown as typeof rows);
  }
  let pick: { gen: number; slot: number; id: number; rank: number } | null = null;
  for (const group of slots.values()) {
    const chosen = group.find((r) => r.chosen);
    if (!chosen) continue;
    for (const r of group) {
      if (r.chosen || r.text === chosen.text || Number(r.score) <= 0) continue;
      const shorter = String(r.text).length < String(chosen.text).length;
      const rank = (shorter ? 10 : 0) + Number(r.score);
      if (!pick || rank > pick.rank) pick = { gen: Number(r.generation_id), slot: Number(r.slot_index), id: Number(r.id), rank };
    }
  }
  if (!pick) return false;
  await recordSwap(userId, { generation_id: pick.gen, slot_index: pick.slot, picked_candidate_id: pick.id });
  swapCount++;
  return true;
}

/** Reflect → pull → scripted reflector, revised over rounds → merge or abandon. */
async function reflect(userId: number, plan: { overreachRounds: number; rounds: number }) {
  const q = await requestReflection(userId);
  const snapshot = await pullSnapshot(q.batch_id);
  await markBatchRunning(q.batch_id);
  const jev = getJev();
  const rounds: ReflectionResult['rounds'] = [];
  let last: { r: ReturnType<typeof scriptedReflector>; merge: boolean; reasons: string[] } | null = null;
  for (let round = 1; round <= plan.rounds; round++) {
    const r = scriptedReflector(snapshot, { overreach: round <= plan.overreachRounds });
    const ev = await evaluateBatch(jev, { dir: '', snapshot, candidate: r.candidate, newEvals: r.newEvals, revised: r.revised, inferences: r.inferences, rounds: [] });
    rounds.push({ round, candidate: ev.candidate!.report, baseline: ev.baseline.report });
    last = { r, merge: ev.gate!.merge, reasons: ev.gate!.reasons };
    if (last.merge) break;
  }
  const { r, merge, reasons } = last!;
  const result: ReflectionResult = {
    batch_id: snapshot.batch_id,
    base_version_id: snapshot.base_version.id,
    outcome: merge ? 'merge' : 'abandon',
    summary_md: merge ? r.summary : `${r.summary}\n\n## Why abandoned\n${reasons.filter((x) => x.startsWith('FAIL')).join('\n')}`,
    inferences: r.inferences,
    new_unit_evals: r.newEvals,
    revised_unit_evals: r.revised,
    candidate_content: merge ? r.candidate : null,
    diff_md: diffContent(snapshot.base_version.content, r.candidate),
    rationale: r.rationale,
    rounds,
  };
  const applied = await applyReflectionResult(result);
  return { batch: q.batch_id, signals: q.signal_count, rounds: rounds.length, newEvals: r.newEvals.length, status: applied.status, version: applied.version, reasons };
}

// ---- Main -------------------------------------------------------------------------------------

let exitCode = 0;
try {
  const user = await getOrCreateUser(USERNAME);
  const uid = user.id;
  if (values.reset) {
    await resetUser(uid);
    console.log(`Reset: deleted ${USERNAME}'s learning rows and clarifications.`);
  } else if (await hasLearningRows(uid)) {
    console.log(`${USERNAME} already has learning data; nothing changed. Re-run with --reset to rebuild the showcase.`);
    await printSummary(uid);
    throw new Done();
  }

  await ensureUserPlaybook(uid);
  const log: string[] = [];
  const step = async (label: string, when: Date, fn: () => Promise<string>) => {
    const since = new Date(Date.now() - 1000);
    const out = await fn();
    await backdate(uid, since, when);
    log.push(`${when.toLocaleString('sv-SE').slice(0, 16)}  ${label}: ${out}`);
  };
  const batchLine = (b: Awaited<ReturnType<typeof reflect>>) =>
    `batch ${b.batch}, ${b.signals} signals, ${b.newEvals} new evals, ${b.rounds} round(s) → ${b.status}${b.version ? ` v${b.version}` : ''}`;

  // Round 1, four days ago: Sleepwise, written under v1.
  const sleepId = await newClarification(uid, SLEEP);
  const sleep: Written[] = [];
  await step('Sleepwise written (v1)', at(4, 9), async () => {
    for (const f of SLEEP.fields) sleep.push(await writeField(uid, sleepId, f));
    return `${sleep.length} fields`;
  });
  await step('edits + swap', at(4, 11), async () => {
    let n = 0;
    for (const w of sleep) n += await editField(uid, sleepId, w);
    const s = await swapVariant(uid, sleep);
    return `${n} sentence edits${s ? ', 1 swap' : ''}`;
  });
  await step('Reflect', at(4, 17), async () => batchLine(await reflect(uid, { overreachRounds: 0, rounds: 1 })));

  // Round 2, three days ago: ShiftSwap under v2. Round 1 overreaches, round 2 merges.
  const shiftId = await newClarification(uid, SHIFTSWAP);
  const shift: Written[] = [];
  await step('ShiftSwap written (v2)', at(3, 10), async () => {
    for (const f of SHIFTSWAP.fields) shift.push(await writeField(uid, shiftId, f));
    return `${shift.length} fields`;
  });
  await step('edits + swap', at(3, 13), async () => {
    let n = 0;
    for (const w of shift) n += await editField(uid, shiftId, w);
    const s = await swapVariant(uid, shift);
    return `${n} sentence edits${s ? ', 1 swap' : ''}`;
  });
  await step('Reflect', at(3, 18), async () => batchLine(await reflect(uid, { overreachRounds: 1, rounds: 2 })));

  // Round 3, two days ago: Ledgerly under v3. The reflector overreaches every round: abandoned.
  const ledgerId = await newClarification(uid, LEDGER);
  const ledger: Written[] = [];
  await step('Ledgerly written (v3)', at(2, 9), async () => {
    for (const f of LEDGER.fields) ledger.push(await writeField(uid, ledgerId, f));
    return `${ledger.length} fields`;
  });
  await step('edits', at(2, 12), async () => {
    let n = 0;
    for (const w of ledger) n += await editField(uid, ledgerId, w, 1);
    return `${n} sentence edits`;
  });
  await step('Reflect', at(2, 16), async () => batchLine(await reflect(uid, { overreachRounds: 3, rounds: 3 })));

  // Round 4, yesterday: Sleepwise rewritten under v3, more edits; the abandoned signals come back.
  await step('Sleepwise problem + solution rewritten (v3)', at(1, 10), async () => {
    for (const k of [1, 2]) sleep[k] = await writeField(uid, sleepId, SLEEP.fields[k]);
    return '2 fields';
  });
  await step('edits', at(1, 14), async () => {
    let n = 0;
    for (const w of ledger) n += await editField(uid, ledgerId, w);
    for (const w of [sleep[1], sleep[2]]) n += await editField(uid, sleepId, w);
    return `${n} sentence edits`;
  });
  await step('Reflect', at(1, 18), async () => batchLine(await reflect(uid, { overreachRounds: 0, rounds: 1 })));

  // Today: Ledgerly rewritten under the newest version, a few fresh edits left unreflected.
  await step('Ledgerly problem + solution rewritten', at(0, Math.max(0, new Date().getHours() - 2)), async () => {
    for (const k of [1, 2]) ledger[k] = await writeField(uid, ledgerId, LEDGER.fields[k]);
    return '2 fields';
  });
  await step('fresh edits (unreflected)', at(0, Math.max(0, new Date().getHours() - 1)), async () => {
    let n = 0;
    for (const w of [ledger[1], ledger[2]]) n += await editField(uid, ledgerId, w, 2);
    if (n === 0) {
      // The newest playbook may already write what the user would: hand-edit one sentence.
      const w = ledger[2];
      const [{ value }] = await sql`SELECT ${sql(w.field)} AS value FROM clarifications WHERE id = ${ledgerId}`;
      const before = String(value);
      const after = before.replace(/\.\s*$/, '') + ' — no app for the client to install.';
      const r = await recordFieldEdit(uid, { clarification_id: ledgerId, field: w.field, before, after });
      n = r.edits.length;
      editCount += n;
    }
    return `${n} sentence edits`;
  });

  console.log(`Showcase for ${USERNAME} (JEV_MODE=fake, WRITER_MODE=fake)\n`);
  for (const l of log) console.log(`  ${l}`);
  console.log(`\n  ${editCount} sentence edits, ${swapCount} swaps in total`);
  await printSummary(uid);
} catch (err) {
  if (!(err instanceof Done)) {
    exitCode = 1;
    console.error('seed-showcase failed:', err instanceof Error ? (err.stack ?? err.message) : err);
  }
} finally {
  await flushTracking().catch(() => {});
  await closeDatabase().catch(() => {});
}
process.exit(exitCode);


async function printSummary(uid: number) {
  const pb = await getEffectivePlaybook(uid);
  const versions = await listVersions(uid);
  const signals = await getSignalsView(uid);
  const loop = await getLoopView(uid);
  const [counts] = await sql`SELECT
    (SELECT count(*) FROM clarifications WHERE user_id = ${uid})::int AS clarifications,
    (SELECT count(*) FROM generations WHERE user_id = ${uid})::int AS generations,
    (SELECT count(*) FROM unit_evals WHERE user_id = ${uid} AND status = 'active')::int AS evals,
    (SELECT count(*) FROM eval_runs WHERE user_id = ${uid})::int AS runs,
    (SELECT string_agg(id || ':' || status, ', ' ORDER BY id) FROM reflection_batches WHERE user_id = ${uid}) AS batches`;
  console.log(`\nSummary for ${USERNAME}`);
  console.log(`  playbook   active v${pb.version}; versions ${versions.map((v) => `v${v.version}(${v.status}${v.pass_rate != null ? ` ${Math.round(v.pass_rate * 100)}%` : ''})`).join(' ')}`);
  console.log(`  rows       ${counts.clarifications} clarifications, ${counts.generations} generations, ${counts.evals} active unit evals, ${counts.runs} eval runs`);
  console.log(`  batches    ${counts.batches ?? 'none'}`);
  console.log(`  reflect    ${signals.unreflected} unreflected signals${signals.open_batch ? `, open batch ${signals.open_batch.id}` : ''}`);
  console.log('  loop       ' + loop.stages.map((s) => `${s.key}=${s.count} (${s.headline})`).join(' | '));
  console.log(`  sparkline  pass rate by version: ${loop.pass_rate_by_version.map((p) => `v${p.version} ${Math.round(p.pass_rate * 100)}%`).join(', ') || '-'}`);
  console.log(`             mean score by version: ${loop.score_by_version.map((p) => `v${p.version} ${p.mean_score.toFixed(2)}`).join(', ') || '-'}`);
}
