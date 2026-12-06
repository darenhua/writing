// The dev-box side of a reflection batch. Talks to the API only (bearer token),
// never to a database; its whole state is .reflect/<batch>/ (see src/evals/batch.ts).
// Usage: npm run reflect -- <command>
//   pull                       claim queued batches, write .reflect/<id>/snapshot.json; prints new ids
//   pending                    print local batches not yet submitted or abandoned
//   eval <batch> [--round N]   baseline vs candidate.json on the batch suite; appends rounds.json
//   submit <batch>             POST the merge (refused locally unless the last round merges)
//   abandon <batch> [--reason "…"]   (submit/abandon take --dry-run: print the body, send nothing)
// Env: WRITING_API_URL (default http://127.0.0.1:$PORT, PORT default 4111),
//      INTERNAL_SERVICE_TOKEN, REFLECT_DIR (default <repo>/.reflect), JEV_MODE.
// Exit: 0 ok (a refused gate is ok), 1 error, 3 auth (401/403), 4 config (no token, API 503).

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { evaluateBatch, inputsSha, readBatchDir, readJson, type BatchRound } from '../src/evals/batch';
import { changedPrincipleKeys, decideGate } from '../src/evals/gate';
import { renderComparison, renderGate } from '../src/evals/report';
import { SuiteError } from '../src/evals/suite';
import { getJev } from '../src/jev';
import { diffContent } from '../src/playbook/merge';
import { flushTracking, track } from '../src/observe/posthog';
import { GATE, type ReflectionResult, type ReflectionSnapshot } from '../src/shared/learning';

process.env.WRITING_ENVIRONMENT ||= 'reflector';

const ROOT = resolve(process.env.REFLECT_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', '.reflect'));
const API = (process.env.WRITING_API_URL || `http://127.0.0.1:${Number(process.env.PORT) || 4111}`).replace(/\/$/, '');

class ExitError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { round: { type: 'string' }, reason: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, concurrency: { type: 'string', default: '4' }, help: { type: 'boolean', default: false } },
});
const [command, batchArg] = positionals;

async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  if (!token) throw new ExitError('INTERNAL_SERVICE_TOKEN is not set', 4);
  let res: Response;
  try {
    res = await fetch(`${API}/api/v1/internal/reflection${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ExitError(`${method} ${path}: ${err instanceof Error ? err.message : String(err)} (is the API up at ${API}?)`, 1);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new ExitError(`${method} ${path}: ${res.status} (INTERNAL_SERVICE_TOKEN rejected)`, 3);
  if (res.status === 503) throw new ExitError(`${method} ${path}: 503 (the API has no INTERNAL_SERVICE_TOKEN configured)`, 4);
  if (!res.ok) throw new ExitError(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`, 1);
  return (text ? JSON.parse(text) : null) as T;
}

/** The routes' envelopes aren't in learning-api.ts: accept a bare body or one wrapped under `key`. */
const unwrap = <T>(body: unknown, key: string): T => (body && typeof body === 'object' && key in body ? (body as Record<string, T>)[key] : (body as T));

const batchDir = (id: string | number) => join(ROOT, String(id));
const isOpenLocally = (id: string) => existsSync(join(batchDir(id), 'snapshot.json')) && !existsSync(join(batchDir(id), 'submitted'));

function requireBatch(): string {
  if (!batchArg || !/^\d+$/.test(batchArg)) throw new ExitError(`usage: npm run reflect -- ${command} <batch_id>`, 1);
  if (!existsSync(join(batchDir(batchArg), 'snapshot.json'))) throw new ExitError(`no snapshot for batch ${batchArg} in ${ROOT} (run pull first)`, 1);
  if (existsSync(join(batchDir(batchArg), 'submitted'))) throw new ExitError(`batch ${batchArg} was already submitted or abandoned`, 1);
  return batchArg;
}

function writePrivate(path: string, data: unknown) {
  writeFileSync(path, typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The text under a "## Rationale" heading, up to the next heading of level 1-2. */
const rationaleSection = (md: string) => md.match(/^##\s+Rationale\s*$([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/im)?.[1].trim() ?? '';

const readText = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '');

// ---- commands ----

async function pull() {
  const queued = unwrap<{ id: number; username?: string }[]>(await api('GET', '/queued'), 'batches') ?? [];
  mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  for (const b of queued) {
    if (existsSync(join(batchDir(b.id), 'snapshot.json'))) continue;
    const snapshot = unwrap<ReflectionSnapshot>(await api('POST', `/${b.id}/pull`), 'snapshot');
    mkdirSync(batchDir(b.id), { recursive: true, mode: 0o700 });
    writePrivate(join(batchDir(b.id), 'snapshot.json'), snapshot);
    console.error(
      `pulled batch ${b.id} for ${snapshot.user.username}: ${snapshot.signals.edits.length} edit(s), ${snapshot.signals.swaps.length} swap(s), ${snapshot.unit_evals.length} eval(s), base v${snapshot.base_version.version}`,
    );
    console.log(b.id);
  }
  if (!queued.length) console.error('no queued batches');
}

function pending() {
  if (!existsSync(ROOT)) return;
  for (const id of readdirSync(ROOT).filter((d) => /^\d+$/.test(d) && isOpenLocally(d)).sort((a, b) => Number(a) - Number(b))) console.log(id);
}

async function evalRound() {
  const id = requireBatch();
  const files = readBatchDir(batchDir(id));
  if (!files.candidate) throw new ExitError(`${join(files.dir, 'candidate.json')} is missing`, 1);
  const round = values.round ? Number(values.round) : files.rounds.length + 1;
  if (!Number.isInteger(round) || round < 1 || round > GATE.maxRounds) throw new ExitError(`round ${values.round ?? round} is outside 1..${GATE.maxRounds}; submit or abandon`, 1);

  if (!files.rounds.length) await api('POST', `/${id}/running`).catch((err) => console.error(`warning: could not mark batch ${id} running: ${err.message}`));

  const sha = inputsSha(files.dir);
  const result = await evaluateBatch(getJev(), files, { concurrency: Number(values.concurrency) });
  const gate = result.gate!;
  console.log(`Batch ${id} · ${files.snapshot.user.username} · round ${round}/${GATE.maxRounds} · ${result.baseline.report.results.length} evals (${files.newEvals.length} new)`);
  if (result.changedKeys.length) console.log(`Retuned principles: ${result.changedKeys.join(', ')}`);
  console.log('');
  console.log(renderComparison(result.baseline, result.candidate!, result.order));
  console.log('');
  console.log(renderGate(gate));

  const entry: BatchRound = { round, candidate: gate.candidate, baseline: gate.baseline, gate: { merge: gate.merge, reasons: gate.reasons }, inputs_sha: sha, at: new Date().toISOString() };
  writePrivate(join(files.dir, 'rounds.json'), [...files.rounds.filter((r) => r.round !== round), entry].sort((a, b) => a.round - b.round));

  const byPrinciple: Record<string, number> = {};
  for (const [k, v] of Object.entries(gate.candidate.by_principle)) byPrinciple[k] = v.total ? v.passed / v.total : 0;
  track(files.snapshot.user.username, 'eval_run_completed', {
    batch_id: files.snapshot.batch_id,
    round,
    pass_rate: gate.candidate.pass_rate,
    baseline_pass_rate: gate.baseline.pass_rate,
    merge: gate.merge,
    by_principle: byPrinciple,
  });
}

function baseResult(files: ReturnType<typeof readBatchDir>): Omit<ReflectionResult, 'outcome' | 'candidate_content' | 'diff_md' | 'summary_md' | 'rationale'> {
  return {
    batch_id: files.snapshot.batch_id,
    base_version_id: files.snapshot.base_version.id,
    inferences: files.inferences ?? [],
    new_unit_evals: files.newEvals,
    revised_unit_evals: files.revised,
    // B7 zod-validates the body: send exactly { round, candidate, baseline }.
    rounds: files.rounds.map(({ round, candidate, baseline }) => ({ round, candidate, baseline })),
  };
}

/** POST :id/merge, or print the body with --dry-run. A batch the server already closed is closed here too. */
async function close(id: string, result: ReflectionResult): Promise<{ status: string; version?: number } | null> {
  if (values['dry-run']) {
    console.log(JSON.stringify(result, null, 2));
    return null;
  }
  let res: { status: string; version?: number };
  try {
    res = await api('POST', `/${id}/merge`, result);
  } catch (err) {
    if (err instanceof ExitError && / 409 .*already (merged|abandoned)/.test(err.message)) {
      writePrivate(join(batchDir(id), 'submitted'), { status: 'closed-on-server' });
      console.log(`batch ${id} was already closed on the server; marked closed locally`);
      return null;
    }
    throw err;
  }
  writePrivate(join(batchDir(id), 'submitted'), res ?? {});
  return res;
}

async function submit() {
  const id = requireBatch();
  const files = readBatchDir(batchDir(id));
  const last = files.rounds[files.rounds.length - 1];
  if (!files.candidate) throw new ExitError('candidate.json is missing', 1);
  if (!files.inferences) throw new ExitError('inferences.json is missing', 1);
  if (!last) throw new ExitError(`no eval rounds yet: npm run reflect -- eval ${id}`, 1);
  if (last.inputs_sha !== inputsSha(files.dir)) throw new ExitError(`files changed since round ${last.round}: run eval again before submitting`, 1);
  // Re-decide from the stored reports, exactly as the server will.
  const gate = decideGate(last.candidate, last.baseline, changedPrincipleKeys(files.snapshot.base_version.content, files.candidate));
  if (!gate.merge) throw new ExitError(`round ${last.round} does not pass the gate:\n${renderGate(gate)}\nrevise and eval again, or abandon`, 1);

  const pass = (r: typeof last.candidate) => `${Math.round(r.pass_rate * 100)}%`;
  const summary =
    readText(join(files.dir, 'summary.md')) ||
    `Batch ${id}: ${files.inferences.length} inference(s), ${files.newEvals.length} new eval(s); pass rate ${pass(last.baseline)} → ${pass(last.candidate)} after ${files.rounds.length} round(s).`;
  const result: ReflectionResult = {
    ...baseResult(files),
    outcome: 'merge',
    summary_md: summary,
    candidate_content: files.candidate,
    diff_md: diffContent(files.snapshot.base_version.content, files.candidate),
    rationale: readText(join(files.dir, 'rationale.md')) || rationaleSection(summary) || summary,
  };
  const res = await close(id, result);
  if (res) console.log(res.status === 'merged' ? `batch ${id} merged as v${res.version}` : `batch ${id}: server returned ${JSON.stringify(res)}`);
}

/**
 * Abandon must work when the skill left broken files: it needs only snapshot.json.
 * Inferences and evals that parse are sent (the server keeps inferences either way);
 * if the server rejects the body (400), it retries with them empty.
 */
async function abandon() {
  const id = requireBatch();
  const dir = batchDir(id);
  const snapshot = readJson<ReflectionSnapshot>(join(dir, 'snapshot.json'));
  const tryArray = <T>(file: string): T[] => {
    try {
      const v = existsSync(join(dir, file)) ? readJson<unknown>(join(dir, file)) : [];
      return Array.isArray(v) ? (v as T[]) : [];
    } catch {
      return [];
    }
  };
  const rounds = tryArray<BatchRound>('rounds.json');
  const reason = values.reason || `Batch ${id} abandoned after ${rounds.length} round(s).`;
  const result: ReflectionResult = {
    batch_id: snapshot.batch_id,
    base_version_id: snapshot.base_version.id,
    outcome: 'abandon',
    summary_md: reason,
    inferences: tryArray('inferences.json'),
    new_unit_evals: tryArray('new-evals.json'),
    revised_unit_evals: tryArray('revised-evals.json'),
    candidate_content: null,
    diff_md: '',
    rationale: reason,
    rounds: rounds.map(({ round, candidate, baseline }) => ({ round, candidate, baseline })),
  };
  let res: Awaited<ReturnType<typeof close>>;
  try {
    res = await close(id, result);
  } catch (err) {
    if (!(err instanceof ExitError && /: 400 /.test(err.message))) throw err;
    console.error(`server rejected the abandon body (${err.message.slice(0, 200)}); retrying without inferences, evals and rounds`);
    res = await close(id, { ...result, inferences: [], new_unit_evals: [], revised_unit_evals: [], rounds: [] });
  }
  if (res) console.log(`batch ${id}: ${res.status}`);
}

// The usage text is this file's header comment.
const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n');
const USAGE = header
  .slice(0, header.findIndex((l) => !l.startsWith('//')))
  .map((l) => l.replace(/^\/\/ ?/, ''))
  .join('\n');

try {
  if (values.help || !command) console.log(USAGE);
  else if (command === 'pull') await pull();
  else if (command === 'pending') pending();
  else if (command === 'eval') await evalRound();
  else if (command === 'submit') await submit();
  else if (command === 'abandon') await abandon();
  else throw new ExitError(`unknown command ${command}\n\n${USAGE}`, 1);
  await flushTracking();
} catch (err) {
  await flushTracking().catch(() => {});
  if (err instanceof SuiteError) {
    console.error(`round not recorded: ${err.message}`);
    process.exit(1);
  }
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(err instanceof ExitError ? err.code : 1);
}
