// Shared names and types for per-user playbooks, the Jev sentence judge, user
// signals, reflection batches and unit evals. Plain types and constants, no
// dependencies: the database schema, the backend, the dev-box reflector and the
// web bundle all import this file. Change it only with every caller in view.

export const VERSION_STATUSES = ['active', 'candidate', 'retired'] as const;
export const VERSION_CREATORS = ['seed', 'reflector', 'user'] as const;
export const PLAYBOOK_ROLES = ['intent_reader', 'writer', 'slides', 'tone'] as const;
export const PRINCIPLE_KINDS = ['preference', 'hard_rule'] as const;
export const BATCH_STATUSES = ['queued', 'pulled', 'running', 'merged', 'abandoned'] as const;
export const PROPOSAL_STATUSES = ['pending', 'shipped', 'rejected'] as const;
export const EVAL_SOURCES = ['edit', 'mirror_choice', 'authored'] as const;
export const UNIT_EVAL_STATUSES = ['active', 'quarantined'] as const;

export type VersionStatus = (typeof VERSION_STATUSES)[number];
export type PlaybookRole = (typeof PLAYBOOK_ROLES)[number];
export type PrincipleKind = (typeof PRINCIPLE_KINDS)[number];
export type BatchStatus = (typeof BATCH_STATUSES)[number];
export type EvalSource = (typeof EVAL_SOURCES)[number];

/** Hill-climb limits (PRIMARY-SPEC "oracle loop"). */
export const CLIMB = { iterations: 3, variantsPerIteration: 3, maxQuestionsPerCall: 50 } as const;
/** Merge gate (PRIMARY-SPEC "merge or abandon"). */
export const GATE = { maxPrincipleDropPts: 5, maxRounds: 5, minEvalsToRetunePrinciple: 5 } as const;

// ---- Playbook content -----------------------------------------------------------

/** The typed question Jev asks for one principle. */
export type JevQuestion = {
  /** choice: "which candidate best follows X?" (a preference); yes_no: "does candidate violate X?" (a hard rule, yes = violates). */
  type: 'choice' | 'yes_no';
  instructions: string;
};

export type PrincipleExample = { before: string; after: string; edit_id?: number | null; note?: string };

export type Principle = {
  key: string; // snake_case, e.g. brevity
  statement: string; // one line, shown to the writer and in the UI
  kind: PrincipleKind;
  question: JevQuestion;
  /** Pass bar for this principle's probability, 0..1. */
  threshold: number;
  /** Weight in the compound score. Hard rules are gates, weight ignored. */
  weight: number;
  examples: PrincipleExample[];
  /** Set on a user's principle that replaces the base principle with the same key. */
  overrides?: boolean;
};

export type PlaybookContent = {
  sections: Partial<Record<PlaybookRole, string>>; // markdown per role
  principles: Principle[];
};

/** A user's effective playbook: base merged with the user's overlay, pinned to one version. */
export type EffectivePlaybook = {
  user_id: number;
  version_id: number; // the user's active playbook_versions.id
  version: number;
  content: PlaybookContent; // already merged with base
};

// ---- Jev --------------------------------------------------------------------------

export type JevRequest = {
  context: string; // what the sentence is for: field, point, evidence quotes
  candidates: string[]; // 2..N texts, judged together
  principles: Principle[];
};

/** Jev's typed answer for one candidate under one principle. */
export type JevJudgement = {
  candidate_index: number;
  principle_key: string;
  answer: string; // 'yes' | 'no' | a short choice label
  /** Probability the candidate PASSES the principle (for hard rules: does not violate). */
  probability: number;
  passed: boolean; // probability >= principle.threshold
};

export type JevResponse = {
  judgements: JevJudgement[];
  /** compound score per candidate, same order as the request (see src/jev/score.ts) */
  scores: number[];
  ranking: number[]; // candidate indexes, best first
  model: string; // e.g. 'llm-jev:gemini-3.8-flash', 'fake-jev', 'jev-http:v1'
  latency_ms: number;
};

export interface JevClient {
  judge(req: JevRequest): Promise<JevResponse>;
}

// ---- Writer -----------------------------------------------------------------------

export type SentenceSlot = {
  slot_index: number;
  question: string; // the report question this point answers, e.g. "Who is the ideal user?"
  point: string; // the intent of this one sentence
  evidence: string[]; // verbatim quotes
  siblings: string[]; // sibling points' intent, so sentences don't repeat
};

export type ClimbVariant = { text: string; angle?: string; score: number; judgements: JevJudgement[] };
export type ClimbIteration = { attempt: number; variants: ClimbVariant[]; best_index: number };

export type SentenceResult = {
  slot_index: number;
  text: string;
  score: number;
  flagged: boolean; // a principle still under threshold after the last iteration
  iterations: ClimbIteration[];
};

export type GenerationResult = {
  generation_id: number;
  field: string;
  playbook_version_id: number;
  sentences: SentenceResult[];
  bullets: { question: string; points: { point: string; sentence: string }[] }[];
  prose: string;
  smoothed: boolean; // false when the smoothed prose failed a hard rule and bullets were saved
};

// ---- Unit evals ---------------------------------------------------------------------

/** Pairwise: under principle_key, Jev should prefer `preferred` over `rejected` for this context. */
export type UnitEvalSpec = {
  context: string;
  preferred: string;
  rejected: string;
  principle_key: string;
  /** Pass when P(preferred beats rejected) >= threshold. Default 0.5. */
  threshold: number;
  note?: string;
};

export type UnitEvalOutcome = { unit_eval_id: number | null; principle_key: string; passed: boolean; probability: number };

export type SuiteReport = {
  pass_rate: number;
  by_principle: Record<string, { passed: number; total: number }>;
  results: UnitEvalOutcome[];
};

export type GateDecision = {
  merge: boolean;
  reasons: string[]; // human-readable, one per failed or passed condition
  candidate: SuiteReport;
  baseline: SuiteReport;
};

// ---- Reflection snapshot (what the dev box pulls) --------------------------------------

export type SignalEdit = { id: number; field: string; context: string | null; before_text: string; after_text: string; sentence_index: number; created_at: string };
export type SignalSwap = { id: number; generation_id: number; context: string; shown_text: string; picked_text: string; created_at: string };

export type ReflectionSnapshot = {
  batch_id: number;
  user: { id: number; username: string };
  base_version: { id: number; version: number; content: PlaybookContent }; // user's active version (overlay merged)
  base_playbook: PlaybookContent; // the shared base, read-only context
  unit_evals: { id: number; principle_key: string; spec: UnitEvalSpec; status: string; source: string }[];
  signals: { edits: SignalEdit[]; swaps: SignalSwap[] };
};

/** What the dev box sends back to merge (or abandon) a batch. */
export type ReflectionResult = {
  batch_id: number;
  base_version_id: number; // compare-and-swap: refused if the user's active version moved
  outcome: 'merge' | 'abandon';
  summary_md: string;
  inferences: {
    signal: { kind: 'edit' | 'mirror_choice'; id: number };
    why_before_worse: string;
    why_after_better: string;
    principle_keys: string[];
    new_principle_proposal?: Principle | null;
    confidence: number;
  }[];
  new_unit_evals: { principle_key: string; spec: UnitEvalSpec; source: EvalSource; source_id: number | null; inference_index?: number }[];
  revised_unit_evals: { id: number; status: 'active' | 'quarantined'; reason: string; spec?: UnitEvalSpec }[];
  candidate_content: PlaybookContent | null; // the user's new overlay+merged content; null when abandoning
  diff_md: string;
  rationale: string;
  rounds: { round: number; candidate: SuiteReport; baseline: SuiteReport }[];
};

// ---- RL loop view ---------------------------------------------------------------------

/** The stages of the loop drawn on /evals. Each is clickable and opens a table of its rows. */
export const LOOP_STAGES = [
  { key: 'policy', label: 'Playbook (policy)', table: 'playbook_versions' },
  { key: 'rollout', label: 'Writer rollouts', table: 'generations' },
  { key: 'reward', label: 'Jev reward', table: 'judgements' },
  { key: 'feedback', label: 'User diffs', table: 'edits' },
  { key: 'update', label: 'Reflector', table: 'reflection_batches' },
  { key: 'gate', label: 'Unit evals', table: 'unit_evals' },
] as const;
export type LoopStageKey = (typeof LOOP_STAGES)[number]['key'];
