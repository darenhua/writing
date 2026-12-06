// Per-user deterministic dummy data for the RL loop page: playbook, loop,
// stage tables, generations (hill-climbs), batches and evals, in exactly the
// learning-api.ts shapes. Two hand-written worlds share one sleep-tracking
// project ("Driftwell"):
//   daren: wants brevity and plain words
//   alex:  wants concrete numbers and their own terms mirrored back
// Any other username hashes to one of the two.
//
// Nothing here is typed in twice. Sentences are authored once; a small fake Jev
// (`probe`) scores them per principle, the compound score mirrors
// src/jev/score.ts, the climb's winners, the unit evals and every stage table
// are derived from that, so the numbers can't contradict each other.

import { CLIMB, GATE, LOOP_STAGES, type ClimbIteration, type ClimbVariant, type JevJudgement, type LoopStageKey, type Principle, type PrincipleKind, type SuiteReport, type UnitEvalSpec, type VersionStatus } from '../../../src/shared/learning';
import type { BatchDetail, EvalsView, GenerationDetail, JobsView, JobStatus, LearningJob, LoopStageSummary, LoopView, PlaybookView, ReflectQueued, StageTable } from '../../../src/shared/learning-api';
import type { LoopSource } from './source';

// ---------- user resolution ----------

let fixtureUser: string | null = null;
let pendingUser: Promise<string> | null = null;

/** Pin the fixture user (B8's data layer or the admin switcher may call this). */
export function setFixtureUser(name: string | null) {
  fixtureUser = name;
  pendingUser = null;
}

/** `?user=`, then GET /api/v1/me, then 'daren'. Cached. */
async function currentUser(): Promise<string> {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('user') : null;
  if (q) return q;
  if (fixtureUser) return fixtureUser;
  pendingUser ??= (async () => {
    try {
      const res = await fetch('/api/v1/me', { credentials: 'same-origin' });
      if (res.ok) {
        const body = (await res.json()) as { user?: { username?: string } };
        if (body.user?.username) return body.user.username;
      }
    } catch {
      /* offline harness: fall through */
    }
    return 'daren';
  })();
  return pendingUser;
}

// ---------- tiny deterministic helpers ----------

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const clamp = (v: number, lo = 0.02, hi = 0.98) => Math.min(hi, Math.max(lo, v));
/** ±0.03 of stable noise per (text, principle), so bars don't look computed. */
const jitter = (text: string, key: string) => ((hash(text + '|' + key) % 61) - 30) / 1000;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const ts = (day: number, hh: number, mm: number) =>
  `2026-${day > 30 ? '12' : '11'}-${String(day > 30 ? day - 30 : day).padStart(2, '0')} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+00`;

// ---------- the fake Jev ----------

const JARGON = [
  'leverag', 'utiliz', 'holistic', 'empower', 'optimiz', 'platform', 'seamless', 'solution', 'intelligence', 'actionable',
  'subsequent', 'implement', 'visibility', 'causal', 'outcome', 'consistently', 'restorative', 'minimiz', 'compromised',
  'environment', 'diurnal', 'nocturnal', 'passive', 'sensing', 'fragmented', 'suboptimal', 'consumer', 'biohack', 'tech-savvy',
  'adequate', 'optimal', 'professional', 'significant', 'engagement', 'conventional', 'guidance', 'personalized',
  'recommendation', 'application', 'generates', 'primary', 'achieve', 'established', 'multi-occupant', 'introduces',
  'monitor', 'insights', 'facilitat', 'demanding', 'industries', 'uncertain', 'periods',
];
const HYPE = ['revolutionary', 'ai-powered', 'best-in-class', 'guaranteed', 'world-class'];

type Probe = (text: string, onPoint: number, w: World) => number;

const PROBES: Record<string, Probe> = {
  brevity: (t, _o, w) => 1 / (1 + Math.exp((words(t) - w.brevityCenter) / 2.6)),
  plain_words: (t) => {
    const lower = t.toLowerCase();
    const hits = JARGON.filter((j) => lower.includes(j)).length;
    return 0.93 - 0.22 * hits;
  },
  on_point: (_t, o) => o,
  no_unsupported_claims: (t) => (HYPE.some((h) => t.toLowerCase().includes(h)) ? 0.12 : 0.95),
  concrete_numbers: (t) => {
    const n = (t.match(/\b\d[\d.,–-]*\b/g) ?? []).length;
    return n === 0 ? 0.14 : n === 1 ? 0.74 : 0.9;
  },
  mirror_terms: (t, _o, w) => {
    const lower = t.toLowerCase();
    const n = w.userTerms.filter((u) => lower.includes(u)).length;
    return 0.18 + 0.3 * n;
  },
};

function judge(text: string, idx: number, onPoint: number, w: World): JevJudgement[] {
  return w.principles.map((p) => {
    const probability = round3(clamp(PROBES[p.key]!(text, onPoint, w) + jitter(text, p.key)));
    const passed = probability >= p.threshold;
    return {
      candidate_index: idx,
      principle_key: p.key,
      answer: p.question.type === 'yes_no' ? (passed ? 'no' : 'yes') : passed ? 'best' : 'weaker',
      probability,
      passed,
    };
  });
}

/** Mirrors compoundScore in src/jev/score.ts (weighted geometric mean, hard rules gate to 0). */
function compound(js: JevJudgement[], principles: Principle[]): number {
  let sum = 0;
  let weights = 0;
  for (const p of principles) {
    const j = js.find((x) => x.principle_key === p.key);
    if (!j) continue;
    if (p.kind === 'hard_rule') {
      if (!j.passed) return 0;
      continue;
    }
    sum += p.weight * Math.log(Math.max(j.probability, 1e-4));
    weights += p.weight;
  }
  return round3(weights > 0 ? Math.exp(sum / weights) : 1);
}

function weakest(js: JevJudgement[], principles: Principle[], n = 2): string[] {
  const margin = (p: Principle) => {
    const j = js.find((x) => x.principle_key === p.key)!;
    return p.kind === 'hard_rule' ? (j.passed ? 10 : -10) : j.probability - p.threshold;
  };
  return [...principles].sort((a, b) => margin(a) - margin(b) || b.weight - a.weight).slice(0, n).map((p) => p.key);
}

// ---------- principles ----------

const pr = (key: string, kind: PrincipleKind, statement: string, question: string, threshold: number, weight: number, overrides = false): Principle => ({
  key,
  statement,
  kind,
  question: { type: kind === 'hard_rule' ? 'yes_no' : 'choice', instructions: question },
  threshold,
  weight,
  examples: [],
  ...(overrides ? { overrides: true } : {}),
});

const BASE = {
  brevity: pr('brevity', 'preference', 'Say it in as few words as the meaning allows.', 'Which candidate is more concise?', 0.5, 1),
  plain_words: pr('plain_words', 'preference', 'Use everyday words over jargon.', 'Which candidate uses the plainest words?', 0.6, 1),
  on_point: pr('on_point', 'preference', 'Say the one point this sentence is for, nothing else.', 'Which candidate states the point most directly?', 0.6, 1),
  no_unsupported_claims: pr('no_unsupported_claims', 'hard_rule', 'Never claim more than the evidence shows.', 'Does the candidate claim something the evidence does not support?', 0.5, 1),
};

// ---------- worlds ----------

/** One authored variant: [text, on-point probability (default 0.86), angle for iteration 1]. */
type V = [text: string, onPoint?: number, angle?: string];
type SlotSpec = { question: string; point: string; iters: V[][] };
type GenSpec = { id: number; field: string; version: number; at: string; slots: SlotSpec[] };
type SignalSpec = { kind: 'edit' | 'mirror_choice'; id: number; field: string; before: string; after: string; at: string; batch: number | null };
type InferenceSpec = { signal: number; worse: string; better: string; keys: string[]; confidence: number };
type RoundSpec = { by: Record<string, [passed: number, total: number, baseline: number]> };
type BatchSpec = {
  id: number;
  status: 'merged' | 'abandoned' | 'running' | 'queued';
  base: number;
  merged: number | null;
  requested: string;
  finished: string | null;
  summary: string | null;
  inferences: InferenceSpec[];
  newEvals: { key: string; preferred: string; rejected: string; context: string; note?: string }[];
  rounds: RoundSpec[];
  diff: string | null;
  rationale: string | null;
};

type World = {
  name: string;
  brevityCenter: number;
  userTerms: string[];
  principles: Principle[];
  versions: { version: number; status: VersionStatus; by: string; at: string; batch: number | null; pass: number; evals: number; score: number; sentences: number }[];
  generations: GenSpec[];
  signals: SignalSpec[];
  batches: BatchSpec[];
};

const DAREN: World = {
  name: 'daren',
  brevityCenter: 12,
  userTerms: [],
  principles: [
    { ...BASE.brevity, question: { type: 'choice', instructions: 'Which candidate says it in the fewest words without losing meaning?' }, threshold: 0.7, weight: 3, overrides: true,
      examples: [
        { before: 'Driftwell offers comprehensive sleep analysis and personalized coaching features.', after: 'Driftwell tracks your sleep and tells you one thing to fix.', note: 'swap #12, batch 3' },
        { before: 'We built a tool that is able to help people to find out about their sleep patterns.', after: 'It shows people their sleep patterns.', edit_id: 31 },
      ] },
    { ...BASE.plain_words, threshold: 0.7, weight: 2, overrides: true,
      examples: [
        { before: 'Users can utilize the app to monitor sleep.', after: 'People use the app to track sleep.', edit_id: 22 },
        { before: 'Driftwell leverages passive sensing to deliver actionable insights.', after: 'Driftwell uses your phone to tell you what to change.', edit_id: 32 },
      ] },
    { ...BASE.on_point, weight: 1.5, overrides: true },
    BASE.no_unsupported_claims,
  ],
  versions: [
    { version: 1, status: 'retired', by: 'seed', at: ts(18, 9, 0), batch: null, pass: 0.54, evals: 12, score: 0.52, sentences: 14 },
    { version: 2, status: 'retired', by: 'reflector', at: ts(22, 16, 40), batch: 3, pass: 0.62, evals: 13, score: 0.61, sentences: 22 },
    { version: 3, status: 'retired', by: 'reflector', at: ts(27, 11, 5), batch: 5, pass: 0.75, evals: 20, score: 0.7, sentences: 31 },
    { version: 4, status: 'active', by: 'reflector', at: ts(33, 15, 12), batch: 7, pass: 0.91, evals: 22, score: 0.81, sentences: 18 },
  ],
  generations: [
    { id: 401, field: 'solution', version: 4, at: ts(34, 10, 2), slots: [
      { question: 'What does Driftwell do?', point: 'Driftwell shows people their sleep patterns from the phone they own, no wearable.', iters: [
        [['We built a tool that is able to help people to find out about their sleep patterns by leveraging the sensors in the phone they already own.', 0.82, 'how it works'],
         ['Driftwell is a revolutionary sleep-intelligence platform that empowers users to optimize their nightly rest.', 0.55, 'the outcome'],
         ['Driftwell uses the microphone and motion sensors in your phone to track your sleep stages without requiring a wearable device.', 0.9, 'the feature']],
        [['Driftwell tracks your sleep with the sensors in your phone, so you do not need a wearable.', 0.9],
         ['It tracks sleep stages using the phone microphone and accelerometer, no wearable required.', 0.88],
         ['Driftwell shows people their sleep patterns using only their phone.', 0.9]],
        [['It shows people their sleep patterns.', 0.42],
         ['It shows your sleep patterns using just your phone.', 0.93],
         ['Your phone shows you how you sleep. No wearable.', 0.76]],
      ] },
      { question: 'What does Driftwell do?', point: 'Each morning it gives one change to try that night.', iters: [
        [['Every morning, the application generates a personalized, actionable recommendation that users can implement during the subsequent evening.', 0.85, 'formal'],
         ['Each morning it suggests one thing to change that night.', 0.9, 'plain'],
         ['It provides insights and tips to help improve your sleep over time.', 0.5, 'broad']],
        [['Each morning it gives you one thing to try tonight.', 0.93],
         ['Every morning: one change to try tonight.', 0.86]],
      ] },
    ] },
    { id: 402, field: 'problem', version: 4, at: ts(34, 10, 3), slots: [
      { question: 'What problem does it solve?', point: 'Sleep trackers need a wearable, and most people stop charging it.', iters: [
        [['Existing sleep-tracking solutions require users to purchase and consistently wear a dedicated device, which leads to significant drop-off in engagement over time.', 0.84, 'market'],
         ['Most sleep trackers need a watch or ring, and people stop wearing them.', 0.88, 'the user'],
         ['The sleep tracking market is fragmented and suboptimal for the average consumer.', 0.38, 'industry']],
        [['Sleep trackers need a watch or ring, and most people stop charging it.', 0.9],
         ['Trackers need a wearable, and people quit wearing it within weeks.', 0.84],
         ['Most people stop using sleep trackers because the device is a hassle to wear and charge.', 0.86]],
        [['Most people stop charging their sleep tracker.', 0.9],
         ['Wearables die in a drawer.', 0.35],
         ['People quit sleep trackers because the wearable is a chore.', 0.85]],
      ] },
      { question: 'What problem does it solve?', point: 'People do not know which habit is hurting their sleep.', iters: [
        [['Users lack visibility into the causal relationships between their daily behaviors and their sleep quality outcomes.', 0.55, 'formal'],
         ['People can’t tell which habit is costing them sleep.', 0.5, 'plain'],
         ['Sleep data alone doesn’t tell people what to change.', 0.52, 'data']],
        [['People can’t tell which habit hurts their sleep.', 0.55],
         ['People see a sleep score but not what caused it.', 0.57]],
        [['A score says you slept badly, not why.', 0.58],
         ['People see bad nights but not the cause.', 0.56]],
      ] },
    ] },
    { id: 403, field: 'ideal_user', version: 4, at: ts(34, 10, 3), slots: [
      { question: 'Who is the ideal user?', point: 'Adults 25 to 40 who sleep badly and won’t wear a device to bed.', iters: [
        [['Our ideal user is a working professional between the ages of 25 and 40 who experiences poor sleep quality and is reluctant to wear a device overnight.', 0.9, 'persona'],
         ['Tech-savvy millennials who want to biohack their sleep.', 0.42, 'segment'],
         ['Adults who sleep badly but won’t wear a tracker to bed.', 0.8, 'behavior']],
        [['Working adults, 25 to 40, who sleep badly and won’t wear a tracker.', 0.9],
         ['People who sleep badly and hate wearing things to bed.', 0.72],
         ['Adults 25–40 who sleep poorly and refuse to wear a device at night.', 0.88]],
        [['Adults 25 to 40 who sleep badly and won’t wear a tracker.', 0.93],
         ['Poor sleepers, 25 to 40, who won’t wear a tracker.', 0.94],
         ['Busy adults who sleep badly and skip wearables.', 0.58]],
      ] },
    ] },
    { id: 391, field: 'user_objective', version: 3, at: ts(29, 14, 20), slots: [
      { question: 'What does the user want?', point: 'Wake up rested without changing their whole routine.', iters: [
        [['The user’s primary objective is to achieve consistently restorative sleep while minimizing disruption to their established daily routine.', 0.88, 'formal'],
         ['They want to wake up rested without overhauling their routine.', 0.9, 'plain'],
         ['Better sleep, easily.', 0.4, 'slogan']],
        [['They want to wake up rested and keep their routine.', 0.88],
         ['They want to wake up rested without a whole new routine.', 0.9]],
        [['They want to wake up rested and keep their usual routine.', 0.9],
         ['Rested mornings, same routine.', 0.3]],
      ] },
    ] },
    { id: 392, field: 'subproblems', version: 3, at: ts(29, 14, 21), slots: [
      { question: 'What gets in the way?', point: 'Phone-only tracking is noisy when a partner or pet shares the bed.', iters: [
        [['Accuracy may be compromised in multi-occupant sleeping environments where movement from partners or pets introduces signal noise.', 0.86, 'technical'],
         ['Phone tracking gets noisy when a partner or pet shares the bed.', 0.9, 'plain']],
        [['A partner or pet in the bed confuses the phone tracking.', 0.88],
         ['Tracking gets noisy when someone else shares the bed with you.', 0.82]],
        [['A partner or pet in the bed confuses the tracking.', 0.9],
         ['Shared beds add noise.', 0.35]],
      ] },
    ] },
  ],
  signals: [
    { kind: 'mirror_choice', id: 12, field: 'solution', before: 'Driftwell offers comprehensive sleep analysis and personalized coaching features.', after: 'Driftwell tracks your sleep and tells you one thing to fix.', at: ts(21, 18, 2), batch: 3 },
    { kind: 'edit', id: 22, field: 'solution', before: 'Users can utilize the app to monitor sleep.', after: 'People use the app to track sleep.', at: ts(26, 9, 41), batch: 5 },
    { kind: 'edit', id: 27, field: 'subproblems', before: 'Phone tracking gets noisy when a partner or pet shares the bed.', after: 'Phone tracking gets noisy when a partner or pet shares the bed, because their movement looks like yours.', at: ts(30, 12, 15), batch: 6 },
    { kind: 'edit', id: 31, field: 'solution', before: 'We built a tool that is able to help people to find out about their sleep patterns.', after: 'It shows people their sleep patterns.', at: ts(32, 17, 4), batch: 7 },
    { kind: 'edit', id: 32, field: 'solution', before: 'Driftwell leverages passive sensing to deliver actionable insights.', after: 'Driftwell uses your phone to tell you what to change.', at: ts(32, 17, 6), batch: 7 },
    { kind: 'mirror_choice', id: 33, field: 'solution', before: 'It provides insights and tips to help improve your sleep over time.', after: 'Each morning it suggests one thing to change that night.', at: ts(32, 17, 9), batch: 7 },
    { kind: 'edit', id: 36, field: 'problem', before: 'Sleep trackers need a watch or ring, and most people stop charging it.', after: 'Most people stop charging their sleep tracker.', at: ts(34, 11, 30), batch: null },
    { kind: 'edit', id: 37, field: 'ideal_user', before: 'Working adults, 25 to 40, who sleep badly and won’t wear a tracker.', after: 'Poor sleepers, 25 to 40, who won’t wear a tracker.', at: ts(34, 11, 32), batch: null },
    { kind: 'mirror_choice', id: 38, field: 'problem', before: 'People see a sleep score but not what caused it.', after: 'A score says you slept badly, not why.', at: ts(34, 11, 35), batch: null },
  ],
  batches: [
    { id: 3, status: 'merged', base: 1, merged: 2, requested: ts(22, 15, 0), finished: ts(22, 16, 40),
      summary: 'One swap: the user picked the shorter, concrete mirror. Raised brevity’s weight from 1 to 2.',
      inferences: [{ signal: 12, worse: '“Comprehensive sleep analysis and personalized coaching features” lists features in brochure words.', better: 'Says the two things it does in nine plain words.', keys: ['brevity', 'plain_words'], confidence: 0.81 }],
      newEvals: [{ key: 'brevity', preferred: 'Driftwell tracks your sleep and tells you one thing to fix.', rejected: 'Driftwell offers comprehensive sleep analysis and personalized coaching features.', context: 'solution: what Driftwell does' }],
      rounds: [{ by: { brevity: [4, 6, 3], plain_words: [2, 4, 2], on_point: [2, 3, 2] } }],
      diff: ' principles.brevity.weight: 1 → 2\n+principles.brevity.examples[0]: "comprehensive sleep analysis…" → "tracks your sleep and tells you one thing to fix"',
      rationale: 'Brevity decided the swap; weighting it up makes Jev prefer the short mirror without touching the other principles.' },
    { id: 5, status: 'merged', base: 2, merged: 3, requested: ts(27, 10, 0), finished: ts(27, 11, 5),
      summary: 'One edit replaced “utilize … monitor” with “use … track”. Plain words now overrides the base with a higher bar.',
      inferences: [{ signal: 22, worse: '“Utilize” and “monitor” are formal stand-ins for “use” and “track”.', better: 'Same meaning in the words people say out loud.', keys: ['plain_words'], confidence: 0.9 }],
      newEvals: [{ key: 'plain_words', preferred: 'People use the app to track sleep.', rejected: 'Users can utilize the app to monitor sleep.', context: 'solution: how people use the app' }],
      rounds: [{ by: { brevity: [6, 8, 6], plain_words: [4, 6, 2], on_point: [3, 4, 3], no_unsupported_claims: [2, 2, 2] } }],
      diff: '+principles.plain_words.overrides: true\n principles.plain_words.threshold: 0.60 → 0.70\n principles.plain_words.weight: 1 → 2\n+principles.plain_words.examples[0]: "utilize the app to monitor" → "use the app to track"',
      rationale: 'The user rejects formal verbs even when the sentence is already short, so plain words needs its own weight.' },
    { id: 6, status: 'abandoned', base: 3, merged: null, requested: ts(30, 13, 0), finished: ts(30, 13, 48),
      summary: 'One edit added a reason to a sentence. The candidate lowered brevity’s weight to make room for causes, and brevity dropped more than 5 points in all three rounds. Abandoned; the signal returns to pending.',
      inferences: [{ signal: 27, worse: 'States the noise without saying why a partner causes it.', better: 'Adds the cause: their movement looks like yours.', keys: ['on_point', 'brevity'], confidence: 0.46 }],
      newEvals: [{ key: 'on_point', preferred: 'Phone tracking gets noisy when a partner or pet shares the bed, because their movement looks like yours.', rejected: 'Phone tracking gets noisy when a partner or pet shares the bed.', context: 'subproblems: shared beds' }],
      rounds: [
        { by: { brevity: [6, 10, 8], plain_words: [4, 5, 4], on_point: [4, 4, 2], no_unsupported_claims: [1, 1, 1] } },
        { by: { brevity: [7, 10, 8], plain_words: [4, 5, 4], on_point: [4, 4, 2], no_unsupported_claims: [1, 1, 1] } },
        { by: { brevity: [7, 10, 8], plain_words: [5, 5, 4], on_point: [4, 4, 2], no_unsupported_claims: [1, 1, 1] } },
      ],
      diff: ' principles.brevity.weight: 3 → 1.5\n principles.on_point.question:\n- Which candidate states the point most directly?\n+ Which candidate states the point and its cause?',
      rationale: 'One edit asked for a cause; lowering brevity was the cheapest way to let Jev prefer it.' },
    { id: 7, status: 'merged', base: 3, merged: 4, requested: ts(33, 14, 0), finished: ts(33, 15, 12),
      summary: 'Three signals, all toward shorter and plainer. Brevity’s question now asks for the fewest words without losing meaning; two examples added. Round 1 dropped plain words 8 points, round 2 fixed it. Merged as v4.',
      inferences: [
        { signal: 31, worse: 'Eleven words of setup (“We built a tool that is able to help…”) before the point.', better: 'Six words, same meaning; the subject does the verb.', keys: ['brevity'], confidence: 0.92 },
        { signal: 32, worse: '“Leverages”, “passive sensing” and “actionable insights” are vendor words.', better: 'Says what the phone does in words a tired person reads at 7 a.m.', keys: ['plain_words'], confidence: 0.88 },
        { signal: 33, worse: '“Insights and tips” is vague and open-ended.', better: 'One concrete action with a time: tonight.', keys: ['on_point', 'brevity'], confidence: 0.74 },
      ],
      newEvals: [
        { key: 'brevity', preferred: 'It shows people their sleep patterns.', rejected: 'We built a tool that is able to help people to find out about their sleep patterns.', context: 'solution: what Driftwell does', note: 'PRIMARY-SPEC brevity example' },
        { key: 'plain_words', preferred: 'Driftwell uses your phone to tell you what to change.', rejected: 'Driftwell leverages passive sensing to deliver actionable insights.', context: 'solution: how it helps' },
        { key: 'on_point', preferred: 'Each morning it suggests one thing to change that night.', rejected: 'It provides insights and tips to help improve your sleep over time.', context: 'solution: the morning suggestion' },
      ],
      rounds: [
        { by: { brevity: [6, 6, 2], plain_words: [10, 12, 11], on_point: [1, 2, 1], no_unsupported_claims: [2, 2, 2] } },
        { by: { brevity: [6, 6, 2], plain_words: [11, 12, 11], on_point: [1, 2, 1], no_unsupported_claims: [2, 2, 2] } },
      ],
      diff: ' principles.brevity.question:\n- Which candidate is more concise?\n+ Which candidate says it in the fewest words without losing meaning?\n principles.brevity.threshold: 0.65 → 0.70\n principles.brevity.weight: 2 → 3\n+principles.brevity.examples[1]: "We built a tool that is able to help people…" → "It shows people their sleep patterns."\n+principles.plain_words.examples[1]: "leverages passive sensing to deliver actionable insights" → "uses your phone to tell you what to change"',
      rationale: 'All three signals cut words or swap vendor words for plain ones. Rewording brevity’s question captures “without losing meaning”, so Jev stops preferring fragments.' },
  ],
};

const ALEX: World = {
  name: 'alex',
  brevityCenter: 22,
  userTerms: ['night-shift nurse', 'rota', 'sleep debt', 'wake-up', 'run of nights'],
  principles: [
    { ...pr('concrete_numbers', 'preference', 'Put a number on it when the evidence has one.', 'Which candidate gives the most specific figure the evidence supports?', 0.7, 3),
      examples: [
        { before: 'It helps nurses sleep more after night shifts.', after: 'It gets nurses 90 more minutes of sleep after a night shift.', edit_id: 63 },
        { before: 'Daytime sleep is interrupted frequently.', after: 'Daytime sleep after nights has 3 or 4 wake-ups.', edit_id: 64 },
      ] },
    pr('mirror_terms', 'preference', 'Use the user’s own words: night-shift nurses, rota, sleep debt, wake-ups.', 'Which candidate uses the words the user used?', 0.5, 2),
    BASE.on_point,
    BASE.brevity,
    BASE.no_unsupported_claims,
  ],
  versions: [
    { version: 1, status: 'retired', by: 'seed', at: ts(19, 10, 0), batch: null, pass: 0.5, evals: 13, score: 0.48, sentences: 12 },
    { version: 2, status: 'retired', by: 'reflector', at: ts(23, 13, 20), batch: 11, pass: 0.64, evals: 14, score: 0.57, sentences: 19 },
    { version: 3, status: 'retired', by: 'reflector', at: ts(28, 16, 2), batch: 12, pass: 0.72, evals: 18, score: 0.66, sentences: 27 },
    { version: 4, status: 'active', by: 'reflector', at: ts(33, 12, 45), batch: 15, pass: 0.81, evals: 21, score: 0.76, sentences: 16 },
  ],
  generations: [
    { id: 501, field: 'solution', version: 4, at: ts(34, 9, 12), slots: [
      { question: 'What does Driftwell do?', point: 'It plans sleep around the user’s rota and tracks sleep debt across the week.', iters: [
        [['Driftwell helps shift workers sleep better by adapting to their schedule.', 0.8, 'the outcome'],
         ['Driftwell is an AI-powered platform that seamlessly optimizes rest for healthcare professionals.', 0.55, 'the pitch'],
         ['Driftwell reads your rota and plans when to sleep before and after each shift.', 0.9, 'the mechanism']],
        [['Driftwell reads your rota and plans sleep around each shift, tracking your sleep debt.', 0.9],
         ['It reads the rota and plans 2 sleep blocks around every night shift.', 0.86],
         ['Driftwell tracks sleep debt across the week and plans naps around your shifts.', 0.88]],
        [['Driftwell reads your rota, plans 2 sleep blocks around each night shift, and tracks sleep debt over 7 days.', 0.93],
         ['It reads your rota and keeps sleep debt under 5 hours a week.', 0.82],
         ['Driftwell plans sleep around your rota and tracks weekly sleep debt.', 0.9]],
      ] },
      { question: 'What does Driftwell do?', point: 'It counts wake-ups each night from the phone’s sensors.', iters: [
        [['The app monitors nocturnal awakenings using passive sensing.', 0.8, 'technical'],
         ['It counts your wake-ups each night using the phone on your nightstand.', 0.9, 'plain'],
         ['It notices when your sleep is disturbed.', 0.6, 'soft']],
        [['It counts wake-ups each night, like the 4 a night the nurses told us about, from the phone alone.', 0.86],
         ['It counts every wake-up from the phone’s sensors, about 3 to 5 in a day sleep after a run of nights.', 0.9]],
      ] },
    ] },
    { id: 502, field: 'problem', version: 4, at: ts(34, 9, 13), slots: [
      { question: 'What problem does it solve?', point: 'Night-shift nurses build up sleep debt because sleep advice assumes a 9-to-5.', iters: [
        [['Shift workers often suffer from poor sleep because conventional sleep hygiene guidance is designed for people with regular schedules.', 0.84, 'general'],
         ['Sleep apps assume a 9-to-5, so night-shift nurses get advice they can’t follow.', 0.88, 'the user'],
         ['Healthcare workers face a sleep crisis.', 0.42, 'headline']],
        [['Night-shift nurses build up sleep debt because sleep apps assume a 9-to-5.', 0.55],
         ['Night-shift nurses on 3 nights a week build about 10 hours of sleep debt, and 9-to-5 sleep apps don’t help.', 0.94],
         ['Sleep apps tell night-shift nurses to sleep at 11 p.m., which their rota rules out.', 0.86]],
      ] },
      { question: 'What problem does it solve?', point: 'Nurses don’t know how much rest they need before a run of nights.', iters: [
        [['Nurses are uncertain about optimal pre-shift rest duration.', 0.82, 'formal'],
         ['Night-shift nurses don’t know how long to sleep before a run of nights.', 0.9, 'plain'],
         ['Nobody tells nurses how to prepare for night shifts.', 0.7, 'blame']],
        [['Night-shift nurses guess how much sleep they need before a run of nights on the rota.', 0.9],
         ['Before a run of nights, nurses guess how much to sleep.', 0.86]],
        [['Before a run of nights on the rota, night-shift nurses guess how much to sleep.', 0.92],
         ['Night-shift nurses guess their sleep before a run of nights.', 0.86]],
      ] },
    ] },
    { id: 503, field: 'ideal_user', version: 4, at: ts(34, 9, 13), slots: [
      { question: 'Who is the ideal user?', point: 'Night-shift nurses on rotating rotas, about 3 nights a week.', iters: [
        [['Healthcare professionals working irregular hours.', 0.6, 'broad'],
         ['Night-shift nurses who rotate between days and nights.', 0.85, 'role'],
         ['Shift workers in demanding industries who struggle with fatigue.', 0.5, 'segment']],
        [['Night-shift nurses on a rotating rota.', 0.86],
         ['Nurses who work 3 night shifts a week on a rotating rota.', 0.9],
         ['Hospital nurses rotating between day and night shifts.', 0.84]],
        [['Night-shift nurses who work 3 nights a week on a rotating rota.', 0.94],
         ['Night-shift nurses on a rota of 3 to 4 nights a week.', 0.9],
         ['Nurses doing 3 night shifts a week.', 0.84]],
      ] },
    ] },
    { id: 491, field: 'user_objective', version: 3, at: ts(30, 8, 50), slots: [
      { question: 'What does the user want?', point: 'Keep sleep debt under control across a run of nights.', iters: [
        [['To maintain adequate rest during periods of night work.', 0.8, 'formal'],
         ['They want to stop sleep debt piling up across a run of nights.', 0.9, 'their words'],
         ['To feel less tired.', 0.5, 'feeling']],
        [['They want sleep debt to stop piling up over a run of nights on the rota.', 0.9],
         ['They want sleep debt to stop piling up over a run of nights.', 0.88]],
      ] },
    ] },
    { id: 492, field: 'subproblems', version: 3, at: ts(30, 8, 51), slots: [
      { question: 'What gets in the way?', point: 'Daytime sleep after a night shift gets cut short by noise and light.', iters: [
        [['Diurnal sleep is frequently disrupted by environmental factors.', 0.78, 'technical'],
         ['Sleep after a night shift is cut short by daytime noise and light.', 0.9, 'plain']],
        [['After a night shift, daytime noise cuts sleep to about 4 hours.', 0.88],
         ['Daytime sleep after nights gets broken by wake-ups from noise and light.', 0.88]],
        [['After a night shift, noise and light cause 3 or 4 wake-ups and cut sleep to about 4 hours.', 0.93],
         ['Daytime sleep after a run of nights averages 4 hours with 3 wake-ups.', 0.88]],
      ] },
    ] },
  ],
  signals: [
    { kind: 'edit', id: 51, field: 'problem', before: 'Shift workers often suffer from poor sleep.', after: 'Night-shift nurses lose about 10 hours of sleep a week.', at: ts(22, 19, 5), batch: 11 },
    { kind: 'edit', id: 55, field: 'ideal_user', before: 'Healthcare workers with irregular schedules.', after: 'Night-shift nurses on a rotating rota.', at: ts(27, 20, 14), batch: 12 },
    { kind: 'mirror_choice', id: 56, field: 'problem', before: 'Their schedule makes sleep hard.', after: 'Their rota leaves them with sleep debt by the third night.', at: ts(27, 20, 18), batch: 12 },
    { kind: 'edit', id: 60, field: 'solution', before: 'Driftwell plans sleep around your rota and tracks weekly sleep debt.', after: 'Driftwell plans sleep around your rota.', at: ts(31, 9, 2), batch: 14 },
    { kind: 'edit', id: 63, field: 'solution', before: 'It helps nurses sleep more after night shifts.', after: 'It gets nurses 90 more minutes of sleep after a night shift.', at: ts(32, 21, 40), batch: 15 },
    { kind: 'edit', id: 64, field: 'subproblems', before: 'Daytime sleep is interrupted frequently.', after: 'Daytime sleep after nights has 3 or 4 wake-ups.', at: ts(32, 21, 44), batch: 15 },
    { kind: 'mirror_choice', id: 65, field: 'ideal_user', before: 'Nurses who work nights.', after: 'Night-shift nurses who work 3 nights a week on a rotating rota.', at: ts(32, 21, 47), batch: 15 },
    { kind: 'edit', id: 68, field: 'user_objective', before: 'They want to rest better between shifts.', after: 'They want to wake up from a day sleep with fewer than 2 wake-ups.', at: ts(34, 10, 20), batch: 16 },
    { kind: 'mirror_choice', id: 69, field: 'problem', before: 'Night-shift nurses lose 10 hours of sleep a week.', after: 'Night-shift nurses on 3 nights a week build about 10 hours of sleep debt, and 9-to-5 sleep apps don’t help.', at: ts(34, 10, 24), batch: 16 },
  ],
  batches: [
    { id: 11, status: 'merged', base: 1, merged: 2, requested: ts(23, 12, 30), finished: ts(23, 13, 20),
      summary: 'One edit replaced “often suffer” with a figure. Added a concrete-numbers principle to the user’s overlay.',
      inferences: [{ signal: 51, worse: '“Often suffer from poor sleep” gives no size to the problem.', better: '“About 10 hours a week” is the figure from the interview notes.', keys: ['concrete_numbers'], confidence: 0.9 }],
      newEvals: [{ key: 'concrete_numbers', preferred: 'Night-shift nurses lose about 10 hours of sleep a week.', rejected: 'Shift workers often suffer from poor sleep.', context: 'problem: how big it is' }],
      rounds: [{ by: { concrete_numbers: [2, 3, 0], on_point: [3, 4, 3], brevity: [4, 7, 4] } }],
      diff: '+principles.concrete_numbers: "Put a number on it when the evidence has one." (choice, threshold 0.70, weight 2)',
      rationale: 'No base principle asks for figures; the user wants one wherever the evidence has it.' },
    { id: 12, status: 'merged', base: 2, merged: 3, requested: ts(28, 15, 0), finished: ts(28, 16, 2),
      summary: 'An edit and a swap both used the user’s words (night-shift nurses, rota, sleep debt). Added mirror terms.',
      inferences: [
        { signal: 55, worse: '“Healthcare workers with irregular schedules” is our category, not theirs.', better: '“Night-shift nurses on a rotating rota” is how they describe themselves.', keys: ['mirror_terms'], confidence: 0.87 },
        { signal: 56, worse: '“Their schedule” is generic.', better: 'Uses “rota” and “sleep debt”, the user’s own terms, and says when it bites.', keys: ['mirror_terms', 'concrete_numbers'], confidence: 0.79 },
      ],
      newEvals: [
        { key: 'mirror_terms', preferred: 'Night-shift nurses on a rotating rota.', rejected: 'Healthcare workers with irregular schedules.', context: 'ideal_user: who' },
        { key: 'mirror_terms', preferred: 'Their rota leaves them with sleep debt by the third night.', rejected: 'Their schedule makes sleep hard.', context: 'problem: when it bites' },
      ],
      rounds: [{ by: { concrete_numbers: [3, 5, 3], mirror_terms: [2, 2, 0], on_point: [4, 5, 4], brevity: [4, 6, 4] } }],
      diff: '+principles.mirror_terms: "Use the user’s own words: night-shift nurses, rota, sleep debt, wake-ups." (choice, threshold 0.50, weight 2)',
      rationale: 'The user rewrites our category nouns into theirs every time.' },
    { id: 14, status: 'abandoned', base: 3, merged: null, requested: ts(31, 10, 0), finished: ts(31, 10, 51),
      summary: 'One edit shortened a sentence. The candidate raised brevity’s weight, and concrete numbers dropped 14 points in both rounds. Abandoned; the signal returns to pending.',
      inferences: [{ signal: 60, worse: 'Two clauses where one carried the point.', better: 'Shorter, but it also dropped “sleep debt”.', keys: ['brevity'], confidence: 0.41 }],
      newEvals: [{ key: 'brevity', preferred: 'Driftwell plans sleep around your rota.', rejected: 'Driftwell plans sleep around your rota and tracks weekly sleep debt.', context: 'solution: what it does' }],
      rounds: [
        { by: { concrete_numbers: [5, 7, 6], mirror_terms: [2, 3, 2], on_point: [3, 4, 3], brevity: [5, 5, 3] } },
        { by: { concrete_numbers: [5, 7, 6], mirror_terms: [2, 3, 2], on_point: [4, 4, 3], brevity: [5, 5, 3] } },
      ],
      diff: ' principles.brevity.weight: 1 → 2.5\n principles.brevity.threshold: 0.50 → 0.65',
      rationale: 'One edit cut words; weighting brevity up was the direct fix.' },
    { id: 15, status: 'merged', base: 3, merged: 4, requested: ts(33, 12, 0), finished: ts(33, 12, 45),
      summary: 'Three signals swapped vague amounts for figures and picked the mirror with the user’s terms. Concrete numbers’ weight rises to 3 and gets two examples. Merged as v4 in one round.',
      inferences: [
        { signal: 63, worse: '“Sleep more” has no amount.', better: '“90 more minutes” is the figure from the pilot.', keys: ['concrete_numbers'], confidence: 0.91 },
        { signal: 64, worse: '“Frequently” hides the count.', better: '“3 or 4 wake-ups” uses their word and their number.', keys: ['concrete_numbers', 'mirror_terms'], confidence: 0.89 },
        { signal: 65, worse: '“Nurses who work nights” loses the rota and the frequency.', better: 'Names the rota and how many nights.', keys: ['mirror_terms', 'concrete_numbers'], confidence: 0.83 },
      ],
      newEvals: [
        { key: 'concrete_numbers', preferred: 'It gets nurses 90 more minutes of sleep after a night shift.', rejected: 'It helps nurses sleep more after night shifts.', context: 'solution: the outcome' },
        { key: 'concrete_numbers', preferred: 'Daytime sleep after nights has 3 or 4 wake-ups.', rejected: 'Daytime sleep is interrupted frequently.', context: 'subproblems: daytime sleep' },
        { key: 'mirror_terms', preferred: 'Night-shift nurses who work 3 nights a week on a rotating rota.', rejected: 'Nurses who work nights.', context: 'ideal_user: who' },
      ],
      rounds: [{ by: { concrete_numbers: [8, 9, 6], mirror_terms: [5, 5, 4], on_point: [3, 4, 3], brevity: [1, 3, 1] } }],
      diff: ' principles.concrete_numbers.weight: 2 → 3\n+principles.concrete_numbers.examples[0]: "sleep more" → "90 more minutes of sleep"\n+principles.concrete_numbers.examples[1]: "interrupted frequently" → "3 or 4 wake-ups"\n principles.mirror_terms.statement: + "wake-ups"',
      rationale: 'Every signal adds a figure the evidence already had. Weighting concrete numbers up makes Jev prefer the counted version.' },
    { id: 16, status: 'running', base: 4, merged: null, requested: ts(34, 10, 30), finished: null, summary: null,
      inferences: [
        { signal: 68, worse: '“Rest better” has no target.', better: '“Fewer than 2 wake-ups” is a target they can check.', keys: ['concrete_numbers', 'mirror_terms'], confidence: 0.86 },
      ],
      newEvals: [], rounds: [], diff: null, rationale: null },
  ],
};

const WORLDS: Record<string, World> = { daren: DAREN, alex: ALEX };

function worldFor(user: string): World {
  const w = WORLDS[user.toLowerCase()] ?? (hash(user) % 2 ? ALEX : DAREN);
  return { ...w, name: user };
}

// ---------- derivations ----------

function buildGeneration(w: World, g: GenSpec): GenerationDetail {
  const slots = g.slots.map((s, slot_index) => {
    let best: { text: string; score: number; js: JevJudgement[] } | null = null;
    const iterations: ClimbIteration[] = s.iters.slice(0, CLIMB.iterations).map((vs, i) => {
      const aim = best ? `revise toward ${weakest(best.js, w.principles).join(', ')}` : undefined;
      const variants: ClimbVariant[] = vs.slice(0, CLIMB.variantsPerIteration).map(([text, onPoint = 0.86, angle], k) => {
        const judgements = judge(text, k, onPoint, w);
        return { text, angle: angle ?? aim, score: compound(judgements, w.principles), judgements };
      });
      let best_index = 0;
      variants.forEach((v, k) => (v.score > variants[best_index]!.score ? (best_index = k) : 0));
      const win = variants[best_index]!;
      if (!best || win.score > best.score) best = { text: win.text, score: win.score, js: win.judgements };
      return { attempt: i + 1, variants, best_index };
    });
    const final = best!;
    return {
      slot_index,
      question: s.question,
      point: s.point,
      final_text: final.text,
      final_score: final.score,
      flagged: final.js.some((j) => !j.passed),
      iterations,
    };
  });
  return {
    generation_id: g.id,
    field: g.field,
    playbook_version: g.version,
    writer_model: 'fake-writer',
    jev_model: 'fake-jev',
    created_at: g.at,
    principles: w.principles.map(({ key, kind, threshold, weight }) => ({ key, kind, threshold, weight })),
    slots,
    prose: slots.map((s) => s.final_text).join(' '),
    smoothed: true,
  };
}

function report(by: Record<string, [number, number, number]>, which: 'candidate' | 'baseline'): SuiteReport {
  const by_principle: SuiteReport['by_principle'] = {};
  const results: SuiteReport['results'] = [];
  let passed = 0;
  let total = 0;
  for (const [key, [cand, tot, base]] of Object.entries(by)) {
    const p = which === 'candidate' ? cand : base;
    by_principle[key] = { passed: p, total: tot };
    for (let i = 0; i < tot; i++) results.push({ unit_eval_id: null, principle_key: key, passed: i < p, probability: i < p ? 0.78 : 0.31 });
    passed += p;
    total += tot;
  }
  return { pass_rate: round2(total ? passed / total : 0), by_principle, results };
}

function gateFor(b: BatchSpec): BatchDetail['gate'] {
  const last = b.rounds.at(-1);
  if (!last || (b.status !== 'merged' && b.status !== 'abandoned')) return null;
  const candidate = report(last.by, 'candidate');
  const baseline = report(last.by, 'baseline');
  // Same wording and "ok   " / "FAIL " prefixes as decideGate in src/evals/gate.ts.
  const reasons: string[] = [];
  reasons.push(`${candidate.pass_rate >= baseline.pass_rate ? 'ok  ' : 'FAIL'} pass rate ${pct(candidate.pass_rate)} vs baseline ${pct(baseline.pass_rate)}`);
  const drops = Object.entries(last.by)
    .filter(([, [c, t, base]]) => ((base - c) / t) * 100 > GATE.maxPrincipleDropPts)
    .map(([key, [c, t, base]]) => `${key} ${pct(base / t)} → ${pct(c / t)}`);
  reasons.push(
    drops.length
      ? `FAIL principles dropped more than ${GATE.maxPrincipleDropPts} pts: ${drops.join(', ')}`
      : `ok   no principle dropped more than ${GATE.maxPrincipleDropPts} pts`,
  );
  reasons.push(`ok   ${b.newEvals.length} new eval(s) pass on the candidate`);
  return { merge: b.status === 'merged', reasons, candidate, baseline };
}

const isAbandoned = (w: World, batch: number | null) => batch !== null && w.batches.find((b) => b.id === batch)?.status === 'abandoned';
const pct = (v: number) => `${Math.round(v * 100)}%`;

function evalId(b: BatchSpec, i: number) {
  return b.id * 10 + i;
}

function buildBatch(w: World, b: BatchSpec): BatchDetail {
  const signals = w.signals.filter((s) => s.batch === b.id);
  return {
    batch_id: b.id,
    status: b.status,
    requested_at: b.requested,
    finished_at: b.finished,
    base_version: b.base,
    merged_version: b.merged,
    summary_md: b.summary,
    signals: signals.map(({ kind, id, before, after }) => ({ kind, id, before, after })),
    inferences: b.inferences.map((i) => ({ signal_id: i.signal, why_before_worse: i.worse, why_after_better: i.better, principle_keys: i.keys, confidence: i.confidence })),
    new_evals: b.newEvals.map((e, i) => ({ id: evalId(b, i), principle_key: e.key, spec: { context: e.context, preferred: e.preferred, rejected: e.rejected, principle_key: e.key, threshold: 0.5, ...(e.note ? { note: e.note } : {}) } })),
    rounds: b.rounds.map((r, i) => {
      const cand = report(r.by, 'candidate');
      const base = report(r.by, 'baseline');
      return {
        round: i + 1,
        pass_rate: cand.pass_rate,
        baseline_pass_rate: base.pass_rate,
        by_principle: Object.fromEntries(Object.entries(r.by).map(([k, [p, t, bl]]) => [k, { passed: p, total: t, baseline: bl }])),
      };
    }),
    proposal: b.diff ? { diff_md: b.diff, rationale: b.rationale ?? '', status: b.status === 'merged' ? 'shipped' : b.status === 'abandoned' ? 'rejected' : 'pending' } : null,
    gate: gateFor(b),
    revised_evals: revisedEvals(w, b),
  };
}

/** A finished batch re-checks the previous batch's evals: one stays, one is quarantined when the new playbook disagrees. */
function revisedEvals(w: World, b: BatchSpec): NonNullable<BatchDetail['revised_evals']> {
  if (b.status !== 'merged' && b.status !== 'abandoned') return [];
  const prev = w.batches.slice(0, w.batches.indexOf(b)).reverse().find((x) => x.status === 'merged' && x.newEvals.length);
  if (!prev) return [];
  return prev.newEvals.slice(0, 2).map((e, i) => ({
    id: evalId(prev, i),
    principle_key: e.key,
    status: i === 0 ? 'active' : 'quarantined',
    reason:
      i === 0
        ? `Still holds on v${b.merged ?? b.base}; threshold kept at 0.50.`
        : `The new playbook prefers the rejected side; held out of the gate until reviewed.`,
    spec: { context: e.context, preferred: e.preferred, rejected: e.rejected, principle_key: e.key, threshold: 0.5, ...(e.note ? { note: e.note } : {}) },
  }));
}

/** The user's unit-eval suite: every merged batch's new evals, plus one per climbed slot (winner over the worst first draft). */
function buildEvals(w: World): EvalsView {
  const active = w.versions.find((v) => v.status === 'active')!;
  const evals: EvalsView['evals'] = [];
  for (const b of w.batches) {
    if (b.status !== 'merged') continue;
    b.newEvals.forEach((e, i) => {
      const spec: UnitEvalSpec = { context: e.context, preferred: e.preferred, rejected: e.rejected, principle_key: e.key, threshold: 0.5, ...(e.note ? { note: e.note } : {}) };
      const probability = round3(clamp(0.7 + jitter(e.preferred, e.key) * 6));
      evals.push({ id: evalId(b, i), principle_key: e.key, source: b.id === w.batches[0]!.id ? 'mirror_choice' : 'edit', status: 'active', spec, last: { passed: probability >= 0.5, probability, version: active.version }, created_at: b.finished ?? b.requested });
    });
  }
  const targetCount = active.evals;
  const passTarget = Math.round(active.pass * targetCount);
  const gens = w.generations.map((g) => buildGeneration(w, g));
  let n = 0;
  outer: for (const g of gens) {
    for (const s of g.slots) {
      for (const p of w.principles) {
        if (evals.length >= targetCount) break outer;
        if (p.kind === 'hard_rule') continue;
        const first = s.iterations[0]!.variants;
        const worst = first.reduce((a, b) => (b.score < a.score ? b : a));
        if (worst.text === s.final_text) continue;
        const spec: UnitEvalSpec = { context: `${g.field}: ${s.point}`, preferred: s.final_text, rejected: worst.text, principle_key: p.key, threshold: 0.5 };
        evals.push({ id: 900 + hash(w.name) % 50 * 100 + n++, principle_key: p.key, source: 'authored', status: 'active', spec, last: null, created_at: g.created_at });
      }
    }
  }
  // Mark results so the suite's pass rate equals the active version's.
  const passedSoFar = evals.filter((e) => e.last?.passed).length;
  let toPass = Math.max(0, passTarget - passedSoFar);
  for (const e of evals) {
    if (e.last) continue;
    const passed = toPass-- > 0;
    const probability = round3(passed ? 0.62 + (hash(e.spec.preferred + e.principle_key) % 30) / 100 : 0.22 + (hash(e.spec.rejected) % 25) / 100);
    e.last = { passed, probability, version: active.version };
  }
  if (evals.length > 2) evals[evals.length - 1]!.status = 'quarantined';
  const by_principle: SuiteReport['by_principle'] = {};
  for (const e of evals) {
    const r = (by_principle[e.principle_key] ??= { passed: 0, total: 0 });
    r.total++;
    if (e.last?.passed) r.passed++;
  }
  const passed = evals.filter((e) => e.last?.passed).length;
  return {
    evals,
    last_run: {
      pass_rate: round2(passed / evals.length),
      by_principle,
      results: evals.map((e) => ({ unit_eval_id: e.id, principle_key: e.principle_key, passed: !!e.last?.passed, probability: e.last?.probability ?? 0 })),
    },
  };
}

function buildPlaybook(w: World): PlaybookView {
  const active = w.versions.find((v) => v.status === 'active')!;
  return {
    active: {
      version_id: 100 + active.version,
      version: active.version,
      content: {
        sections: {
          writer: w.brevityCenter === DAREN.brevityCenter
            ? 'Write the shortest sentence that keeps the meaning. Prefer words a tired reader knows.'
            : 'Use the numbers the evidence gives. Name people and things the way the user does.',
        },
        principles: w.principles,
      },
      created_by: active.by,
      created_at: active.at,
    },
    versions: w.versions.map((v) => ({ version_id: 100 + v.version, version: v.version, status: v.status, created_by: v.by, created_at: v.at, merged_in_batch_id: v.batch, pass_rate: v.pass })),
    base_version: 1,
  };
}

function buildLoop(w: World): LoopView {
  const active = w.versions.find((v) => v.status === 'active')!;
  const gens = w.generations.map((g) => buildGeneration(w, g));
  const allJudgements = gens.flatMap((g) => g.slots.flatMap((s) => s.iterations.flatMap((it) => it.variants.flatMap((v) => v.judgements))));
  const judgementCount = allJudgements.length;
  const judgedPass = allJudgements.filter((j) => j.passed).length / Math.max(1, judgementCount);
  const unreflected = w.signals.filter((s) => s.batch === null || isAbandoned(w, s.batch)).length;
  const open = w.batches.find((b) => b.status === 'running' || b.status === 'queued');
  const latest = w.batches.at(-1)!;
  const suite = buildEvals(w);
  const activeSlots = gens.filter((g) => g.playbook_version === active.version).flatMap((g) => g.slots);
  const meanScore = round2(activeSlots.reduce((a, s) => a + s.final_score, 0) / Math.max(1, activeSlots.length));
  const flagged = activeSlots.filter((s) => s.flagged).length;
  const head: Record<LoopStageKey, Omit<LoopStageSummary, 'key' | 'label'>> = {
    policy: { count: w.versions.length, headline: `v${active.version} active`, status: 'active' },
    rollout: { count: gens.length, headline: `v${active.version} mean score ${meanScore}${flagged ? `, ${flagged} flagged` : ''}`, status: flagged ? 'attention' : 'active' },
    reward: { count: judgementCount, headline: `${pct(judgedPass)} of judgements pass`, status: 'idle' },
    feedback: { count: unreflected, headline: unreflected ? `${unreflected} unreflected` : 'all reflected', status: unreflected && !open ? 'attention' : 'idle' },
    update: { count: w.batches.length, headline: open ? `batch ${open.id} ${open.status}` : `batch ${latest.id} ${latest.status}${latest.merged ? ` → v${latest.merged}` : ''}`, status: open ? 'active' : 'idle' },
    gate: { count: suite.evals.length, headline: `${pct(suite.last_run!.pass_rate)} pass`, status: 'active' },
  };
  return {
    user: w.name,
    stages: LOOP_STAGES.map((s) => ({ key: s.key, label: s.label, ...head[s.key] })),
    pass_rate_by_version: w.versions.map((v) => ({ version: v.version, pass_rate: v.pass, evals: v.evals })),
    score_by_version: w.versions.map((v) => {
      const slots = gens.filter((g) => g.playbook_version === v.version).flatMap((g) => g.slots);
      return slots.length
        ? { version: v.version, mean_score: round2(slots.reduce((a, s) => a + s.final_score, 0) / slots.length), sentences: slots.length }
        : { version: v.version, mean_score: v.score, sentences: v.sentences };
    }),
    latest_batch: buildBatch(w, latest),
  };
}

function buildStage(w: World, key: LoopStageKey, limit = 50): StageTable {
  const col = (k: string, label: string) => ({ key: k, label });
  switch (key) {
    case 'policy': {
      const pb = buildPlaybook(w);
      return {
        stage: key,
        columns: [col('version', 'Version'), col('status', 'Status'), col('created_by', 'Created by'), col('merged_in_batch_id', 'Batch'), col('pass_rate', 'Pass rate'), col('created_at', 'Created')],
        rows: [...pb.versions].reverse().map((v) => ({ ...v, version: `v${v.version}`, pass_rate: v.pass_rate === null ? null : pct(v.pass_rate) })),
        row_link: { kind: 'batch', id_key: 'merged_in_batch_id' },
      };
    }
    case 'rollout':
      return {
        stage: key,
        columns: [col('generation_id', 'Generation'), col('field', 'Field'), col('playbook_version', 'Playbook'), col('slots', 'Sentences'), col('mean_score', 'Mean score'), col('flagged', 'Flagged'), col('created_at', 'Created')],
        rows: w.generations.map((g) => {
          const d = buildGeneration(w, g);
          return { generation_id: g.id, field: g.field, playbook_version: `v${g.version}`, slots: d.slots.length, mean_score: round2(d.slots.reduce((a, s) => a + s.final_score, 0) / d.slots.length), flagged: d.slots.some((s) => s.flagged), created_at: g.at };
        }),
        row_link: { kind: 'generation', id_key: 'generation_id' },
      };
    case 'reward': {
      const rows: StageTable['rows'] = [];
      for (const g of w.generations) {
        const d = buildGeneration(w, g);
        for (const s of d.slots) {
          const it = s.iterations.at(-1)!;
          const v = it.variants[it.best_index]!;
          for (const j of v.judgements) rows.push({ generation_id: g.id, slot: s.slot_index, attempt: it.attempt, candidate: v.text, principle: j.principle_key, probability: j.probability, passed: j.passed });
        }
      }
      return {
        stage: key,
        columns: [col('generation_id', 'Generation'), col('slot', 'Slot'), col('attempt', 'Attempt'), col('principle', 'Principle'), col('probability', 'P(pass)'), col('passed', 'Passed'), col('candidate', 'Candidate')],
        rows: rows.slice(0, limit),
        row_link: { kind: 'generation', id_key: 'generation_id' },
      };
    }
    case 'feedback':
      return {
        stage: key,
        columns: [col('id', 'Signal'), col('kind', 'Kind'), col('field', 'Field'), col('before', 'Before'), col('after', 'After'), col('batch_id', 'Batch'), col('created_at', 'Created')],
        rows: [...w.signals].reverse().map((s) => ({ id: s.id, kind: s.kind, field: s.field, before: s.before, after: s.after, batch_id: isAbandoned(w, s.batch) ? null : s.batch, created_at: s.at })),
        row_link: { kind: 'batch', id_key: 'batch_id' },
      };
    case 'update':
      return {
        stage: key,
        columns: [col('batch_id', 'Batch'), col('status', 'Status'), col('base_version', 'Base'), col('merged_version', 'Merged'), col('signals', 'Signals'), col('rounds', 'Rounds'), col('requested_at', 'Requested')],
        rows: [...w.batches].reverse().map((b) => ({ batch_id: b.id, status: b.status, base_version: `v${b.base}`, merged_version: b.merged ? `v${b.merged}` : null, signals: w.signals.filter((s) => s.batch === b.id).length, rounds: b.rounds.length, requested_at: b.requested })),
        row_link: { kind: 'batch', id_key: 'batch_id' },
      };
    case 'gate': {
      const ev = buildEvals(w);
      return {
        stage: key,
        columns: [col('id', 'Eval'), col('principle_key', 'Principle'), col('source', 'Source'), col('status', 'Status'), col('passed', 'Passed'), col('probability', 'P(preferred)'), col('preferred', 'Preferred'), col('rejected', 'Rejected')],
        rows: ev.evals.slice(0, limit).map((e) => ({ id: e.id, principle_key: e.principle_key, source: e.source, status: e.status, passed: e.last?.passed ?? null, probability: e.last?.probability ?? null, preferred: e.spec.preferred, rejected: e.spec.rejected })),
      };
    }
  }
}


// ---------- learning jobs ----------
// One job per story. Waiting jobs count down from page load (due_at is fixed
// once per user, so polling never resets it); at due_at, or on startJob, a job
// runs for a few seconds, merges, and its story's rewrite lands a few seconds
// after that. A started job gets a synthetic batch id (900 + story id) that
// clones the world's newest merged batch.

const AUTO_START_MS = 5 * 60_000;
const RUN_MS = 8_000;
const REWRITE_MS = 6_000;

type JobSpec = { cid: number; title: string; adjustments: number; dueIn?: number; batch?: number };
type JobState = {
  cid: number;
  title: string;
  adjustments: number;
  status: JobStatus;
  due: number | null;
  created: number | string;
  batch: number | null;
  synthetic: boolean;
  startedAt: number | null;
  mergedAt: number | null;
  base: number | null; // set when a synthetic job starts: each merge stacks on the last
};

const JOB_SPECS: Record<string, JobSpec[]> = {
  daren: [
    { cid: 1, title: 'Driftwell: project clarification', adjustments: 3, dueIn: 150_000 },
    { cid: 2, title: 'Driftwell partner mode', adjustments: 2, dueIn: 245_000 },
    { cid: 3, title: 'Driftwell investor note', adjustments: 3, batch: 7 },
    { cid: 4, title: 'Driftwell FAQ', adjustments: 1, batch: 6 },
  ],
  alex: [
    { cid: 1, title: 'Driftwell for night-shift nurses', adjustments: 2, dueIn: 200_000 },
    { cid: 2, title: 'Rota planner onboarding', adjustments: 1, batch: 16 },
    { cid: 3, title: 'Hospital pilot pitch', adjustments: 3, batch: 15 },
    { cid: 4, title: 'Sleep debt explainer', adjustments: 1, batch: 14 },
  ],
};

const jobStates = new Map<string, JobState[]>();
// Pages are full loads (/evals → /evals/<id>), so the fake queue lives in sessionStorage.
const storeKey = (user: string) => `wr-fixture-jobs:${user}`;
const loadJobs = (user: string): JobState[] | null => {
  try {
    const raw = sessionStorage.getItem(storeKey(user));
    return raw ? (JSON.parse(raw) as JobState[]) : null;
  } catch {
    return null;
  }
};
const saveJobs = (user: string, states: JobState[]) => {
  try {
    sessionStorage.setItem(storeKey(user), JSON.stringify(states));
  } catch {
    /* private mode: state lasts this page load only */
  }
};

function jobsFor(w: World): JobState[] {
  let states = jobStates.get(w.name) ?? loadJobs(w.name) ?? undefined;
  if (!states) {
    const now = Date.now();
    const specs = JOB_SPECS[w.name] ?? (w.principles.some((p) => p.key === 'concrete_numbers') ? JOB_SPECS.alex! : JOB_SPECS.daren!);
    states = specs.map((j): JobState => {
      const b = j.batch ? w.batches.find((x) => x.id === j.batch) : undefined;
      if (b) return { cid: j.cid, title: j.title, adjustments: j.adjustments, status: b.status, due: null, created: b.requested, batch: b.id, synthetic: false, startedAt: null, mergedAt: null, base: null };
      const due = now + (j.dueIn ?? AUTO_START_MS);
      return { cid: j.cid, title: j.title, adjustments: j.adjustments, status: 'waiting', due, created: due - AUTO_START_MS, batch: null, synthetic: false, startedAt: null, mergedAt: null, base: null };
    });
  }
  jobStates.set(w.name, states);
  advanceJobs(states, activeVersion(w));
  saveJobs(w.name, states);
  return states;
}

function startState(j: JobState, now: number, states: JobState[], active: number) {
  j.base = active + states.filter((x) => x.synthetic && x !== j).length;
  j.status = 'running';
  j.batch = 900 + j.cid;
  j.synthetic = true;
  j.startedAt = now;
  j.created = now;
  j.due = null;
}

/** Moves the fake queue along: finish runs, auto-start due jobs, promote the queue. */
function advanceJobs(states: JobState[], active: number) {
  const now = Date.now();
  for (const j of states) {
    if (j.status === 'running' && j.startedAt !== null && now - j.startedAt >= RUN_MS) {
      j.status = 'merged';
      j.mergedAt = j.startedAt + RUN_MS;
    }
  }
  const busy = () => states.some((j) => j.status === 'running');
  for (const j of states) if (j.status === 'waiting' && j.due !== null && j.due <= now) j.status = 'queued';
  for (const j of states) if (j.status === 'queued' && !busy()) startState(j, now, states, active);
}

const newestMerged = (w: World) => [...w.batches].reverse().find((b) => b.status === 'merged')!;
const activeVersion = (w: World) => w.versions.at(-1)!.version;

/** The first draft of each slot, as if written by the base playbook: the "before" of a retest. */
function firstDraft(g: GenerationDetail, version: number): GenerationDetail {
  const slots = g.slots.map((s) => {
    const it = s.iterations[0]!;
    const v = it.variants[0]!;
    return { ...s, final_text: v.text, final_score: v.score, flagged: v.judgements.some((j) => !j.passed), iterations: [{ ...it, best_index: 0 }] };
  });
  return { ...g, generation_id: g.generation_id - 50, playbook_version: version, slots, prose: slots.map((s) => s.final_text).join(' ') };
}

function retestsFor(w: World, base: number, merged: number): NonNullable<BatchDetail['retests']> {
  const top = Math.max(...w.generations.map((g) => g.version));
  return w.generations
    .filter((g) => g.version === top)
    .slice(0, 2)
    .map((g) => {
      const after = { ...buildGeneration(w, g), playbook_version: merged };
      return { field: g.field, before: firstDraft(after, base), after };
    });
}

function jobBatch(w: World, j: JobState): BatchDetail {
  const now = Date.now();
  const src = buildBatch(w, newestMerged(w));
  const base = j.base ?? activeVersion(w);
  const story = { clarification_id: j.cid, story_title: j.title };
  if (j.status !== 'merged') {
    return { ...src, ...story, batch_id: j.batch!, status: j.status === 'queued' ? 'queued' : 'running', requested_at: new Date(j.startedAt ?? now).toISOString(), finished_at: null, base_version: base, merged_version: null, summary_md: null, inferences: [], new_evals: [], revised_evals: [], rounds: [], proposal: null, gate: null, retests: [] };
  }
  const landed = j.mergedAt !== null && now - j.mergedAt >= REWRITE_MS;
  return {
    ...src,
    ...story,
    batch_id: j.batch!,
    requested_at: new Date(j.startedAt!).toISOString(),
    finished_at: new Date(j.mergedAt!).toISOString(),
    base_version: base,
    merged_version: base + 1,
    retests: retestsFor(w, base, base + 1).map((r) => (landed ? r : { ...r, after: null })),
  };
}

function jobView(w: World, j: JobState): LearningJob {
  const iso = (v: number | string) => (typeof v === 'number' ? new Date(v).toISOString() : v);
  const b = j.batch === null ? null : j.synthetic ? jobBatch(w, j) : buildBatch(w, w.batches.find((x) => x.id === j.batch)!);
  const last = b?.rounds.at(-1);
  return {
    key: j.batch === null ? `story:${j.cid}` : `batch:${j.batch}`,
    clarification_id: j.cid,
    story_title: j.title,
    adjustments: j.adjustments,
    status: j.status,
    due_at: j.due === null ? null : iso(j.due),
    batch_id: j.batch,
    base_version: b?.base_version ?? null,
    merged_version: b?.merged_version ?? null,
    pass_rate: last && (j.status === 'merged' || j.status === 'abandoned') ? { before: last.baseline_pass_rate, after: last.pass_rate } : null,
    created_at: iso(j.created),
  };
}

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

// ---------- the exported source ----------

const notFound = (what: string) => new Error(`${what} not found`);

export const loopFixtures: LoopSource & { mode: 'fixtures'; users: readonly string[] } = {
  mode: 'fixtures',
  users: ['daren', 'alex'],
  async playbook() {
    return buildPlaybook(worldFor(await currentUser()));
  },
  async loop() {
    return buildLoop(worldFor(await currentUser()));
  },
  async stage(key: LoopStageKey) {
    return buildStage(worldFor(await currentUser()), key);
  },
  async generation(id: number) {
    const w = worldFor(await currentUser());
    const g = w.generations.find((x) => x.id === id);
    if (!g) throw notFound(`generation ${id}`);
    return buildGeneration(w, g);
  },
  async batch(id: number) {
    const w = worldFor(await currentUser());
    const job = jobsFor(w).find((j) => j.batch === id);
    if (job?.synthetic) return jobBatch(w, job);
    const b = w.batches.find((x) => x.id === id);
    if (!b) throw notFound(`batch ${id}`);
    const detail = buildBatch(w, b);
    if (!job) return detail;
    return { ...detail, clarification_id: job.cid, story_title: job.title, retests: b.status === 'merged' ? retestsFor(w, b.base, b.merged!) : [] };
  },
  async jobs(): Promise<JobsView> {
    const w = worldFor(await currentUser());
    const order: Record<JobStatus, number> = { running: 0, queued: 1, waiting: 2, merged: 3, abandoned: 3 };
    const jobs = jobsFor(w)
      .map((j) => jobView(w, j))
      .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'waiting' ? (a.due_at! < b.due_at! ? -1 : 1) : a.created_at < b.created_at ? 1 : -1));
    return { now: new Date().toISOString(), auto_start_ms: AUTO_START_MS, jobs };
  },
  async startJob(clarificationId: number): Promise<ReflectQueued> {
    const w = worldFor(await currentUser());
    const states = jobsFor(w);
    const j = states.find((x) => x.cid === clarificationId && x.status === 'waiting');
    if (!j) throw httpError(400, 'No unreflected edits for this story');
    if (states.some((x) => x.status === 'running' || x.status === 'queued')) throw httpError(409, 'A batch is already open');
    startState(j, Date.now(), states, activeVersion(w));
    saveJobs(w.name, states);
    return { batch_id: j.batch!, signal_count: j.adjustments };
  },
  async evals() {
    return buildEvals(worldFor(await currentUser()));
  },
};
