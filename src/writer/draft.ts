import { Agent } from '@mastra/core/agent';
import { MASTER_MODEL, geminiProviderOptions, modelList } from '../mastra/agent/model';
import { BANNED_WORDS } from '../playbook/base';
import type { Principle } from '../shared/learning';
import type { DraftFn } from './write-sentence';

// The writer (System Two): drafts sentence variants for one slot. Two modes:
//  - llm: one MASTER_MODEL call per iteration that returns n variants as JSON.
//  - fake (WRITER_MODE=fake, or no Vertex credentials): deterministic rewrites
//    of the clarifier's point with small rule tables (wordy phrases, long words,
//    openers, banned words). Iteration 1 tries a padded angle and two one-fix
//    angles; each revision fixes only one of the best's weakest principles, so
//    a draft with several problems climbs step by step under FakeJev, and two
//    runs are byte-identical.

export type WriterMode = 'llm' | 'fake' | 'off';

export function writerMode(): WriterMode {
  const m = process.env.WRITER_MODE;
  if (m === 'llm' || m === 'fake' || m === 'off') return m;
  return process.env.GOOGLE_VERTEX_API_KEY || process.env.GOOGLE_VERTEX_PROJECT ? 'llm' : 'fake';
}

export function drafterModel(): string {
  return writerMode() === 'llm' ? MASTER_MODEL : 'fake-writer';
}

export function getDrafter(): DraftFn {
  return writerMode() === 'llm' ? llmDraft : fakeDraft;
}

// ---- fake --------------------------------------------------------------------

// plain → jargon. The padded angle "jargonizes" the user's words; fixing
// plain_words or mirrors_user_terms maps them back, restoring the user's terms.
const JARGON: [string, string][] = [
  ['use', 'utilize'],
  ['uses', 'utilizes'],
  ['help', 'facilitate'],
  ['helps', 'facilitates'],
  ['people', 'end-users'],
  ['show', 'surface'],
  ['shows', 'surfaces'],
  ['find', 'identify'],
  ['start', 'commence'],
  ['explain', 'articulate'],
  ['build', 'architect'],
  ['built', 'architected'],
  ['simple', 'streamlined'],
];
/** Long or abstract word → everyday word (the plain_words rewrite). */
const PLAIN: [string, string][] = [
  ...JARGON.map(([a, b]) => [b, a] as [string, string]),
  ['participants', 'people'],
  ['individuals', 'people'],
  ['superseded', 'replaced'],
  ['approximately', 'about'],
  ['demonstrate', 'show'],
  ['additional', 'more'],
  ['numerous', 'many'],
  ['functionality', 'features'],
  ['considerable', 'large'],
  ['frequently', 'often'],
  ['subsequently', 'then'],
  ['automatically', 'by itself'],
  ['responsible for', 'in charge of'],
  ['typically', 'usually'],
  ['medical-surgical', 'med-surg'],
  ['short-staffed', 'short'],
  ['broadcast', 'blast'],
  ['information', 'facts'],
  ['understanding', 'grasp'],
  ['communicate', 'say'],
];
/** Wordy phrase → short phrase (the brevity rewrite). */
const WORDY: [RegExp, string][] = [
  [/\b(is|are) able to\b/gi, 'can'],
  [/\b(is|are) not able to\b/gi, 'cannot'],
  [/\bin order to\b/gi, 'to'],
  [/\bfind out about\b/gi, 'learn'],
  [/\ba lot of\b/gi, 'many'],
  [/\bat this point in time\b/gi, 'now'],
  [/\bdue to the fact that\b/gi, 'because'],
  [/\bthat have been\b/gi, 'that were'],
  [/\ba considerable amount of time\b/gi, 'hours'],
  [/\bthat is sent out to\b/gi, 'to'],
  [/\bwho is qualified for\b/gi, 'qualified for'],
  [/\b(really|basically|essentially|actually|very|just|typically|subsequently) /gi, ''],
  [/,? which is (really )?important/gi, ''],
];
const FILLERS = ['In essence, ', 'In short, ', 'Basically, ', 'At the end of the day, '];
const TAILS = [' in a seamless and robust way', ' at scale', ' going forward'];
const LEADS = ['It is worth noting that ', 'There is the fact that ', 'In practice, '];
const BANNED = [...new Set([...BANNED_WORDS, 'robust', 'delve', 'utilize', 'unlock'])];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower1 = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const endDot = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const stripDot = (s: string) => s.replace(/[.!?]+$/, '');
const tidy = (s: string) => endDot(cap(s.replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').replace(/^,\s*/, '').trim()));
const swapWords = (text: string, pairs: [string, string][]) =>
  pairs.reduce((t, [from, to]) => t.replace(new RegExp(`\\b${from}\\b`, 'g'), to).replace(new RegExp(`\\b${cap(from)}\\b`, 'g'), cap(to)), text);

const jargonize = (t: string) => swapWords(t, JARGON);
const dejargon = (t: string) => swapWords(t, JARGON.map(([a, b]) => [b, a]));
const plainWords = (t: string) => swapWords(t, PLAIN);
/** brevity: wordy phrases, filler adverbs and trailing padding go; the opening is leads_with_subject's job. */
const compress = (t: string) => {
  let s = stripDot(t);
  for (const [re, to] of WORDY) s = s.replace(re, to);
  for (const tail of TAILS) s = s.replace(tail, '');
  return tidy(s);
};
/** leads_with_subject: drop throat-clearing openers; move a leading "Because/When/If …," clause to the end. */
const leadWithSubject = (t: string) => {
  let s = t.replace(/^in order to\b/i, 'To');
  for (let again = true; again; ) {
    again = false;
    for (const f of [...LEADS, ...FILLERS]) {
      if (s.toLowerCase().startsWith(f.toLowerCase())) {
        s = cap(s.slice(f.length));
        again = true;
      }
    }
  }
  const m = /^(Because|When|While|If|Since|After|Before|Although|To|Due to the fact that) ([^,]+), (.+?)[.!?]?$/i.exec(s);
  if (m) s = `${cap(m[3])} ${m[1].toLowerCase()} ${m[2]}`;
  return tidy(s);
};
const dropBanned = (t: string) =>
  tidy(BANNED.reduce((s, w) => s.replace(new RegExp(`\\s*\\b(and |in a )?${w}( and)?( way)?\\b`, 'gi'), ''), dejargon(t)));

/** One rewrite per principle key; unknown keys fall back to compress. */
const FIXES: Record<string, (t: string) => string> = {
  brevity: compress,
  plain_words: plainWords,
  mirrors_user_terms: dejargon,
  leads_with_subject: leadWithSubject,
  no_banned_words: dropBanned,
};
const fix = (key: string, t: string) => tidy((FIXES[key] ?? compress)(t));

const pick = <T,>(xs: T[], seed: number) => xs[seed % xs.length];
const seedOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** concise: the point with qualifiers cut ("which …" clauses, "The solution is", wordy phrases). */
const concise = (t: string) =>
  compress(
    stripDot(t)
      .replace(/^(the (solution|problem|objective|goal|idea) is (essentially |basically |to )?)/i, '')
      .replace(/,\s*which\b.*$/i, ''),
  );

/**
 * concrete: a part of an evidence quote the point leaves out, preferring one with a figure,
 * then one that shares words with the point. Sibling slots rotate through the candidates
 * so one field doesn't repeat the same detail.
 */
function concreteDetail(point: string, evidence: string[], slotIndex: number): string | null {
  const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const have = new Set(words(point));
  const parts = [...new Set(evidence
    .flatMap((q) => q.split(/[,;:]|\s+(?:and|but|so)\s+|\s[–-]\s/))
    .map((p) => p.trim().replace(/^(i'm|i am|we're|we are|i|we|my|our)\s+/i, ''))
    .filter((p) => p.split(/\s+/).length >= 2 && words(p).some((w) => !have.has(w) && w.length > 1)))];
  const specific = (p: string) => (/\d/.test(p) ? 2 : /\b(every|each|all|never|always|within|hours?|minutes?)\b/i.test(p) ? 1 : 0);
  const overlap = (p: string) => words(p).filter((w) => have.has(w) && w.length > 3).length;
  const ranked = parts.filter((p) => specific(p) > 0).sort((a, b) => specific(b) - specific(a) || overlap(b) - overlap(a));
  return ranked.length ? ranked[slotIndex % ranked.length] : null;
}

const baseAngle = (angle: string | undefined) => (angle ?? '').split(' · ')[0] || 'draft';

export const fakeDraft: DraftFn = async ({ slot, best, n }) => {
  const point = stripDot(slot.point.trim());
  const seed = seedOf(point);
  if (!best) {
    // Rough angles on the clarifier's point (writeSentence adds the point itself in
    // iteration 2). The padded one always carries a banned word: a visible reject. Two
    // carry taste — concise (qualifiers cut) and concrete (adds a figure from the
    // evidence) — so users whose playbooks weigh brevity vs. mirroring end on different
    // sentences. All of them open weakly, so every draft climbs at least once, and the
    // revisions keep the winning angle's content.
    const detail = concreteDetail(point, slot.evidence, slot.slot_index);
    const variants = [
      { angle: 'padded', text: `${pick(FILLERS.slice(0, 2), seed)}${lower1(jargonize(point))}${TAILS[0]}, which is really important.` },
      { angle: 'concise', text: tidy(`In short, ${lower1(concise(point))}`) },
      ...(detail ? [{ angle: 'concrete', text: tidy(`In practice, ${lower1(stripDot(point))} (${detail})`) }] : []),
      { angle: 'plain words', text: tidy(`${pick(LEADS, seed)}${lower1(plainWords(point))}${pick(TAILS.slice(1), seed)}`) },
    ];
    return variants;
  }
  // Revise the best (keeping its angle's content): each variant fixes ONE of its weakest
  // principles, so a sentence with several problems takes several iterations.
  const angle = baseAngle(best.angle);
  const keys = best.weakest.map((p) => p.key);
  const [k1, k2] = [keys[0] ?? 'brevity', keys[1] ?? 'plain_words'];
  const variants = [
    { angle: `${angle} · fix ${k1}`, text: fix(k1, best.text) },
    { angle: `${angle} · fix ${k2}`, text: fix(k2, best.text) },
    { angle: `${angle} · tighten`, text: fix('brevity', best.text) },
  ];
  return variants.slice(0, Math.max(1, n));
};

// ---- llm ---------------------------------------------------------------------

const WRITER_INSTRUCTIONS = `You write one sentence of a project clarification at a time, in the user's own terms.
You get the sentence's point, the user's evidence quotes and the user's writing principles. Return only JSON:
{"variants":[{"angle":"<2-4 words>","text":"<one sentence>"}]}
Each variant is one sentence that says the point and nothing the evidence doesn't support.`;

const timeoutMs = () => Number(process.env.WRITER_MODEL_TIMEOUT_MS) || 20_000;
const writer = new Agent({
  id: 'sentence-writer',
  name: 'Sentence writer',
  instructions: WRITER_INSTRUCTIONS,
  model: () => modelList(MASTER_MODEL, undefined, { retries: 1, fallbackRetries: 0, firstOutputTimeoutMs: timeoutMs() }) as any,
});

const describe = (ps: Principle[]) => ps.map((p) => `- ${p.key}: ${p.statement}`).join('\n');

export function parseVariants(text: string): { text: string; angle?: string }[] {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[0]);
    return (parsed.variants ?? [])
      .filter((v: any) => typeof v?.text === 'string' && v.text.trim())
      .map((v: any) => ({ text: String(v.text).trim(), angle: typeof v.angle === 'string' ? v.angle : undefined }));
  } catch {
    return [];
  }
}

export const llmDraft: DraftFn = async ({ slot, writerSection, principles, best, n }) => {
  const task = best
    ? `Revise this sentence, the best so far:\n"${best.text}"\nIt is weakest on:\n${describe(best.weakest)}\nWrite ${n} revisions that fix those while keeping what works.`
    : `Write ${n} variants, each from a different angle.`;
  const prompt = `${writerSection ? `## How this user wants writing\n${writerSection}\n\n` : ''}## Principles\n${describe(principles)}

## Sentence
Question: ${slot.question}
Point: ${slot.point}
${slot.evidence.length ? `Evidence:\n${slot.evidence.map((e) => `> ${e}`).join('\n')}\n` : ''}${slot.siblings.length ? `Other sentences cover (don't repeat): ${slot.siblings.join(' | ')}\n` : ''}
${task}`;
  const out: any = await writer.generate(prompt, { maxSteps: 1, providerOptions: geminiProviderOptions('minimal') } as any);
  return parseVariants(out.text ?? '').slice(0, n);
};
