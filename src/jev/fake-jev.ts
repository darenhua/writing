// Owns FakeJev: a deterministic, offline stand-in for the Jev judge (JEV_MODE=fake),
// used by the demo and the tests. Same input, same output; no model, no network.
//
// HOW IT JUDGES. Each (candidate, principle) gets a logit, and the pass probability is
// sigmoid(logit). The logit is the sum of two parts:
//
//   1. A built-in heuristic per principle key (unknown keys start at 0, i.e. p = 0.5):
//        brevity            shorter is better (about 18 words is neutral)
//        plain_words        penalizes long words (10+ letters) and a small jargon list
//        leads_with_subject penalizes openers like "In order to", "When", "There is", "-ing"
//        mirrors_user_terms rewards coverage of the evidence terms (the context's "> " quote
//                           lines), plus a bonus for keeping a figure (a digit) from the context
//        no_banned_words    hard rule: fails if the candidate contains a banned word
//
//   2. An EXAMPLE SHIFT, read from the principle's `examples` (before/after pairs). For each
//      example, FakeJev measures how similar the candidate is to the "after" text versus the
//      "before" text (content-word overlap, length ratio, mean word length) and pushes the
//      logit toward candidates that look like "after":
//        shift = EXAMPLE_GAIN · Σ(sim(c, after) − sim(c, before)) / (n + 1)
//      More consistent examples give a stronger shift. For no_banned_words, examples also
//      teach banned words: a content word in "before" that the user removed in "after" is
//      banned from then on.
//
// WHY. This is what makes the demo learn visibly. When the reflector adds an edit as an
// example, a unit eval built from that same edit (preferred = after, rejected = before)
// starts passing; when it changes a threshold, `passed` changes; when it changes a weight,
// the compound scores and the ranking change (see score.ts). The principle's question
// wording is ignored here; only LlmJev reads it.
import type { JevClient, JevJudgement, JevRequest, JevResponse, Principle, PrincipleExample } from '../shared/learning';
import { buildResponse } from './score';

export const EXAMPLE_GAIN = 6;

const STOP = new Set(
  'a an the and or but of to in on for with at by from as is are was were be been it its this that these those we you they i he she our your their his her them us not no do does did has have had will would can could should may might so if then than into over about'.split(
    ' ',
  ),
);
const JARGON = new Set(
  'leverage leveraging utilize utilization synergy synergies paradigm robust seamless seamlessly holistic scalable stakeholder stakeholders optimize optimization facilitate operationalize ideate actionable bandwidth ecosystem empower enablement'.split(
    ' ',
  ),
);
const DEFAULT_BANNED = ['delve', 'leverage', 'utilize', 'synergy', 'seamless', 'game-changer', 'cutting-edge', 'revolutionize', 'unlock'];
const WEAK_OPENERS = new Set(['in', 'to', 'by', 'when', 'while', 'although', 'though', 'because', 'if', 'as', 'there', 'it', 'with', 'for', 'after', 'before', 'since']);

const words = (s: string) => s.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
const content = (s: string) => new Set(words(s).filter((w) => !STOP.has(w) && w.length > 2));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const round = (p: number) => Math.round(p * 1e4) / 1e4;

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

function meanWordLen(ws: string[]): number {
  return ws.length ? ws.reduce((n, w) => n + w.length, 0) / ws.length : 0;
}

/** Style similarity of two texts, 0..1. */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  const lex = jaccard(content(a), content(b));
  const len = Math.max(wa.length, wb.length) ? Math.min(wa.length, wb.length) / Math.max(wa.length, wb.length) : 1;
  const wlen = 1 - Math.min(1, Math.abs(meanWordLen(wa) - meanWordLen(wb)) / 4);
  return 0.5 * lex + 0.3 * len + 0.2 * wlen;
}

/** The example shift, in logits. 0 without examples. */
export function exampleShift(candidate: string, examples: PrincipleExample[]): number {
  if (!examples.length) return 0;
  let sum = 0;
  for (const ex of examples) sum += similarity(candidate, ex.after) - similarity(candidate, ex.before);
  return (EXAMPLE_GAIN * sum) / (examples.length + 1);
}

/** Banned words: defaults, quoted words in the statement or question, and words examples removed. */
export function bannedWords(p: Principle): Set<string> {
  const out = new Set(DEFAULT_BANNED);
  for (const text of [p.statement, p.question.instructions]) {
    for (const m of text.matchAll(/["“']([a-z][a-z-]*)["”']/gi)) out.add(m[1].toLowerCase());
  }
  for (const ex of p.examples) {
    const after = new Set(words(ex.after));
    for (const w of content(ex.before)) if (!after.has(w) && w.length >= 4) out.add(w);
  }
  return out;
}

/** mirrors_user_terms tuning, in logits. */
export const MIRROR = { base: 0.5, coverageGain: 2.5, figureBonus: 0.5 };

/**
 * Content words of the user's evidence: the "> " quote lines of the context (see
 * renderJevContext in src/writer/write-sentence.ts), or the whole context when it has none.
 */
export function evidenceTerms(context: string): Set<string> {
  const quotes = context
    .split('\n')
    .filter((l) => l.startsWith('> '))
    .map((l) => l.slice(2));
  return content(quotes.length ? quotes.join(' ') : context);
}

/** Figures: digit runs, ranges such as 1–2 normalized to 1-2, decimals and percents. */
export function figuresIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)?(?:\s*[–—-]\s*\d+(?:[.,]\d+)?)?%?/g) ?? []).map((f) => f.replace(/\s*[–—-]\s*/, '-'));
}

function heuristic(key: string, candidate: string, context: string): number {
  const ws = words(candidate);
  switch (key) {
    case 'brevity':
      return (18 - ws.length) / 6;
    case 'plain_words': {
      if (!ws.length) return 0;
      const hard = ws.filter((w) => w.length >= 10 || JARGON.has(w)).length / ws.length;
      return 2 - 12 * hard;
    }
    case 'leads_with_subject': {
      const first = ws[0] ?? '';
      return WEAK_OPENERS.has(first) || first.endsWith('ing') ? -1.5 : 1.5;
    }
    case 'mirrors_user_terms': {
      // Coverage of the user's evidence terms (not of the candidate's own words, which would
      // favor short candidates), plus a bonus for keeping a figure the user gave.
      const ev = evidenceTerms(context);
      if (!ev.size) return 0;
      const mine = content(candidate);
      let shared = 0;
      for (const w of ev) if (mine.has(w)) shared++;
      const figures = figuresIn(context);
      const keepsFigure = figuresIn(candidate).some((f) => figures.includes(f));
      return MIRROR.base + MIRROR.coverageGain * (shared / ev.size) + (keepsFigure ? MIRROR.figureBonus : 0);
    }
    default:
      return 0;
  }
}

export class FakeJev implements JevClient {
  async judge(req: JevRequest): Promise<JevResponse> {
    const t0 = Date.now();
    const judgements: JevJudgement[] = [];
    for (const p of req.principles) {
      const probs = req.candidates.map((c) => this.probability(p, c, req.context));
      const best = probs.indexOf(Math.max(...probs));
      probs.forEach((probability, i) => {
        const passed = probability >= p.threshold;
        const answer = p.question.type === 'yes_no' ? (passed ? 'no' : 'yes') : i === best ? 'best' : 'other';
        judgements.push({ candidate_index: i, principle_key: p.key, answer, probability, passed });
      });
    }
    return buildResponse(judgements, req.principles, req.candidates.length, 'fake-jev', t0);
  }

  probability(p: Principle, candidate: string, context: string): number {
    if (p.key === 'no_banned_words' || (p.kind === 'hard_rule' && /banned|never use|avoid the words?/i.test(p.statement))) {
      const banned = bannedWords(p);
      const text = candidate.toLowerCase();
      const hit = words(text).some((w) => banned.has(w)) || [...banned].some((b) => b.includes('-') && text.includes(b));
      return hit ? 0.03 : 0.97;
    }
    return round(sigmoid(heuristic(p.key, candidate, context) + exampleShift(candidate, p.examples)));
  }
}
