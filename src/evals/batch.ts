// A reflection batch's local working directory, .reflect/<batch>/, and the one
// evaluation it supports: the batch's suite on the baseline vs the candidate.
// Files (the /reflect skill writes the middle four; see ops/reflector/README.md):
//   snapshot.json        ReflectionSnapshot              written by `reflect pull`
//   inferences.json      ReflectionResult['inferences']
//   new-evals.json       ReflectionResult['new_unit_evals']
//   revised-evals.json   ReflectionResult['revised_unit_evals']   optional
//   candidate.json       PlaybookContent (full effective content)
//   summary.md, rationale.md                              optional
//   rounds.json          BatchRound[]                    written by `reflect eval`
//   submitted            marker                          written by submit/abandon
// No database and no network: the dev box holds only this directory.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GateDecision, JevClient, PlaybookContent, ReflectionResult, ReflectionSnapshot } from '../shared/learning';
import { changedPrincipleKeys, decideGate } from './gate';
import type { SuiteRun } from './report';
import { runSuiteTimed, type SuiteEval } from './suite';

/** One `reflect eval` round. `inputs_sha` pins the files it judged, so submit can't ship an unevaluated edit. */
export type BatchRound = {
  round: number;
  candidate: GateDecision['candidate'];
  baseline: GateDecision['baseline'];
  gate: { merge: boolean; reasons: string[] };
  inputs_sha: string;
  at: string;
};

export type BatchFiles = {
  dir: string;
  snapshot: ReflectionSnapshot;
  candidate: PlaybookContent | null;
  newEvals: ReflectionResult['new_unit_evals'];
  revised: ReflectionResult['revised_unit_evals'];
  inferences: ReflectionResult['inferences'] | null;
  rounds: BatchRound[];
};

export function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (err) {
    throw new Error(`${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const optional = <T>(path: string, fallback: T): T => (existsSync(path) ? readJson<T>(path) : fallback);

export function readBatchDir(dir: string): BatchFiles {
  const snapshotPath = join(dir, 'snapshot.json');
  if (!existsSync(snapshotPath)) throw new Error(`${snapshotPath} is missing (run \`npm run reflect -- pull\` first)`);
  const candidate = optional<PlaybookContent | null>(join(dir, 'candidate.json'), null);
  if (candidate && !Array.isArray(candidate.principles)) throw new Error(`${join(dir, 'candidate.json')} is not a PlaybookContent (no principles array)`);
  return {
    dir,
    snapshot: readJson<ReflectionSnapshot>(snapshotPath),
    candidate,
    newEvals: optional(join(dir, 'new-evals.json'), []),
    revised: optional(join(dir, 'revised-evals.json'), []),
    inferences: optional(join(dir, 'inferences.json'), null),
    rounds: optional(join(dir, 'rounds.json'), []),
  };
}

/** sha256 over the files a round judges (candidate, new and revised evals, snapshot). */
export function inputsSha(dir: string): string {
  const h = createHash('sha256');
  for (const f of ['snapshot.json', 'candidate.json', 'new-evals.json', 'revised-evals.json']) {
    const path = join(dir, f);
    h.update(`${f}\0${existsSync(path) ? readFileSync(path) : ''}\0`);
  }
  return h.digest('hex');
}

/** Active snapshot evals with this batch's revisions applied, then the batch's new evals (id null). */
export function batchSuite(files: Pick<BatchFiles, 'snapshot' | 'newEvals' | 'revised'>): SuiteEval[] {
  const revised = new Map(files.revised.map((r) => [r.id, r]));
  const existing: SuiteEval[] = [];
  for (const e of files.snapshot.unit_evals) {
    const rev = revised.get(e.id);
    const status = rev?.status ?? e.status;
    if (status !== 'active') continue;
    existing.push({ id: e.id, spec: rev?.spec ?? e.spec });
  }
  return [...existing, ...files.newEvals.map((e) => ({ id: null, spec: e.spec }))];
}

/** Baseline (the snapshot's active content) vs candidate on the identical suite. Throws SuiteError on a Jev error. */
export async function evaluateBatch(
  jev: JevClient,
  files: BatchFiles,
  opts?: { concurrency?: number },
): Promise<{ baseline: SuiteRun; candidate: SuiteRun | null; gate: GateDecision | null; changedKeys: string[]; order: string[] }> {
  const evals = batchSuite(files);
  const base = files.snapshot.base_version.content;
  const baseline = { label: `v${files.snapshot.base_version.version}`, ...(await runSuiteTimed(jev, base, evals, opts)) };
  const order = (files.candidate ?? base).principles.map((p) => p.key);
  if (!files.candidate) return { baseline, candidate: null, gate: null, changedKeys: [], order };
  const candidate = { label: 'candidate', ...(await runSuiteTimed(jev, files.candidate, evals, opts)) };
  const changedKeys = changedPrincipleKeys(base, files.candidate);
  return { baseline, candidate, gate: decideGate(candidate.report, baseline.report, changedKeys), changedKeys, order };
}
