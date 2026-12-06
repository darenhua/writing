// Wire types for the learning endpoints under /api/v1. The web bundle reads
// these; the backend (src/api/learning.ts) returns exactly these shapes. Until
// the backend lands, web/src/learning/fixtures.ts returns the same shapes from
// hardcoded per-user data (?data=fixtures or no backend route => fixtures).

import type {
  BatchStatus,
  ClimbIteration,
  GateDecision,
  LoopStageKey,
  PlaybookContent,
  SuiteReport,
  UnitEvalSpec,
  VersionStatus,
} from './learning';

// GET /api/v1/learning/playbook → the signed-in user's effective playbook + version history
export type PlaybookView = {
  active: { version_id: number; version: number; content: PlaybookContent; created_by: string; created_at: string };
  versions: { version_id: number; version: number; status: VersionStatus; created_by: string; created_at: string; merged_in_batch_id: number | null; pass_rate: number | null }[];
  base_version: number;
};

// GET /api/v1/learning/clarifications/:id/sentences → per field, the sentences the writer produced, with variants
export type FieldSentences = {
  field: string;
  generation_id: number | null; // null when the field was written by hand / before the writer existed
  playbook_version: number | null;
  prose: string;
  sentences: { slot_index: number; text: string; score: number; flagged: boolean; variants: { candidate_id: number; text: string; score: number }[] }[];
};
export type SentencesView = { clarification_id: number; fields: FieldSentences[] };

// POST /api/v1/learning/edits  body: { clarification_id, field, before, after }
// → the sentence-level diffs that were recorded (one edit = one changed sentence)
export type EditRequest = { clarification_id: number; field: string; before: string; after: string };
export type EditRecorded = { edits: { id: number; sentence_index: number; before_text: string; after_text: string }[]; unreflected: number };

// POST /api/v1/learning/swaps  body: { generation_id, slot_index, picked_candidate_id }
export type SwapRequest = { generation_id: number; slot_index: number; picked_candidate_id: number };

// GET  /api/v1/learning/signals → count + recent signals with the reflector's inferred "why" once reflected
// POST /api/v1/learning/reflect → queues a batch (409 when one is open, 400 when no signals)
export type SignalsView = {
  unreflected: number;
  open_batch: { id: number; status: BatchStatus; requested_at: string } | null;
  recent: {
    kind: 'edit' | 'mirror_choice';
    id: number;
    field: string;
    before: string;
    after: string;
    created_at: string;
    batch_id: number | null;
    why: { worse: string; better: string; principle_keys: string[] } | null;
  }[];
};
export type ReflectQueued = { batch_id: number; signal_count: number };

// GET /api/v1/learning/loop → the RL loop overview drawn on /dashboard/evals
export type LoopStageSummary = {
  key: LoopStageKey;
  label: string;
  count: number; // rows in this stage for the user
  headline: string; // e.g. "v4 active", "83% pass", "3 unreflected"
  status: 'idle' | 'active' | 'attention';
};
export type LoopView = {
  user: string;
  stages: LoopStageSummary[];
  /** Points for the "reward over versions" sparkline: pass rate of the unit-eval suite per playbook version. */
  pass_rate_by_version: { version: number; pass_rate: number; evals: number }[];
  /** Mean final Jev score of accepted sentences per version (the policy getting better). */
  score_by_version: { version: number; mean_score: number; sentences: number }[];
  latest_batch: BatchDetail | null;
};

// GET /api/v1/learning/loop/:stage?limit=50 → the rows behind one stage, as a table
export type StageTable = {
  stage: LoopStageKey;
  columns: { key: string; label: string }[];
  rows: Record<string, string | number | boolean | null>[];
  /** Optional per-row link target: generation rows open the climb view, batch rows open the batch view. */
  row_link?: { kind: 'generation' | 'batch' | 'version'; id_key: string };
};

// GET /api/v1/learning/generations/:id → one writer rollout: every slot's hill-climb
export type GenerationDetail = {
  generation_id: number;
  field: string;
  playbook_version: number;
  writer_model: string;
  jev_model: string;
  created_at: string;
  principles: { key: string; kind: 'preference' | 'hard_rule'; threshold: number; weight: number }[];
  slots: { slot_index: number; question: string; point: string; final_text: string; final_score: number; flagged: boolean; iterations: ClimbIteration[] }[];
  prose: string;
  smoothed: boolean;
};

// GET /api/v1/learning/batches/:id → one reflection batch: signals → inferences → evals → rounds → outcome
export type BatchDetail = {
  batch_id: number;
  status: BatchStatus;
  requested_at: string;
  finished_at: string | null;
  base_version: number;
  merged_version: number | null;
  summary_md: string | null;
  signals: { kind: 'edit' | 'mirror_choice'; id: number; before: string; after: string }[];
  inferences: { signal_id: number; why_before_worse: string; why_after_better: string; principle_keys: string[]; confidence: number }[];
  new_evals: { id: number; principle_key: string; spec: UnitEvalSpec }[];
  /** Existing evals this batch changed: quarantined, restored, or rewritten (spec is the current one). */
  revised_evals?: { id: number; principle_key: string; status: string; reason: string | null; spec: UnitEvalSpec }[];
  rounds: { round: number; pass_rate: number; baseline_pass_rate: number; by_principle: Record<string, { passed: number; total: number; baseline?: number }> }[];
  proposal: { diff_md: string; rationale: string; status: string } | null;
  gate: GateDecision | null;
  /** Set when the batch is a learning job for one story (see LearningJob). */
  clarification_id?: number | null;
  story_title?: string | null;
  /** After a merge the story's fields are rewritten with the merged playbook: before = the
   *  newest generation on the base version, after = the rewrite. Empty until the rewrite lands. */
  retests?: { field: string; before: GenerationDetail | null; after: GenerationDetail | null }[];
};

// GET /api/v1/learning/evals → the user's unit-eval suite with the latest result per eval
export type EvalsView = {
  evals: { id: number; principle_key: string; source: string; status: string; spec: UnitEvalSpec; last: { passed: boolean; probability: number; version: number } | null; created_at: string }[];
  last_run: SuiteReport | null;
};

// POST /api/v1/learning/playbook/rollback body: { to_version_id } → PlaybookView
export type RollbackRequest = { to_version_id: number };

// GET /api/v1/learning/jobs → one learning job per confirmed story (status 'complete') with
// sentence edits. A waiting job starts by itself at due_at; the user can start it early.
// POST /api/v1/learning/jobs/:clarification_id/start → ReflectQueued (409 when a batch is open,
// 400 when the story has no unreflected edits)
export type JobStatus = 'waiting' | 'queued' | 'running' | 'merged' | 'abandoned';
export type LearningJob = {
  key: string; // 'story:<clarification_id>' while waiting, 'batch:<batch_id>' once started
  clarification_id: number;
  story_title: string;
  adjustments: number; // edits (+ variant swaps) this job learns from
  status: JobStatus;
  due_at: string | null; // when a waiting job starts by itself
  batch_id: number | null;
  base_version: number | null;
  merged_version: number | null;
  pass_rate: { before: number; after: number } | null; // the final eval round, once finished
  created_at: string; // newest edit (waiting) or the batch request time
};
export type JobsView = { now: string; auto_start_ms: number; jobs: LearningJob[] };
