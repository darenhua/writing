// Seeds the learning-loop demo: two users with opposite tastes, each with the same
// clarification, a writer generation per field (fake Jev + fake drafter unless the
// env says otherwise) and several sentence edits in that user's taste, left
// unreflected so the dashboard shows a Reflect button with a count.
//
//   daren: brevity and plain words. Cuts filler, hedges and long words.
//   alex:  concrete numbers and the user's own terms. Adds the figure or the
//          phrase from the evidence the sentence left out.
//
// The building blocks are exported for scripts/demo-loop.ts. Writes to POSTGRES_URL
// and refuses anything but a loopback database.
// Usage: npm run seed:learning   (creates a new clarification per user each run)
import { pathToFileURL } from 'node:url';
import type { GenerationResult } from '../src/shared/learning';

process.env.JEV_MODE ??= 'fake';
process.env.WRITER_MODE ??= 'fake';

// ---- The demo project: one clarification both users share --------------------------

export const DEMO_TITLE = 'ShiftSwap: covering hospital night shifts';

export type DemoField = { field: 'ideal_user' | 'problem' | 'solution' | 'user_objective'; draft: string; evidence: string[] };

/** The clarifier's drafts (what write_field receives) and the evidence quotes behind them. */
export const DEMO_FIELDS: DemoField[] = [
  {
    field: 'ideal_user',
    draft:
      'Charge nurses on medical-surgical wards in mid-sized hospitals who are responsible for building the weekly rota by hand. They are the people who have to find cover when a nurse calls in sick.',
    evidence: ["I'm the charge nurse on a 32-bed med-surg ward", 'I build the rota every Sunday night in a spreadsheet'],
  },
  {
    field: 'problem',
    draft:
      'When somebody calls in sick, the charge nurse has to phone colleagues one at a time in order to find someone who is able to cover the shift. This process typically takes a considerable amount of time and frequently fails, which leaves the ward short-staffed.',
    evidence: ['it takes me 1–2 hours of phone calls to fill one night shift', 'about one in three sick calls never gets covered'],
  },
  {
    field: 'solution',
    draft:
      'The solution is essentially a text message broadcast that is sent out to every nurse who is qualified for the shift. The first nurse who accepts the offer is given the shift, and the rota is subsequently updated automatically.',
    evidence: ['most of my nurses would take an extra shift if I just texted them', 'the rota should update itself when someone says yes'],
  },
  {
    field: 'user_objective',
    draft: 'The objective is to be able to fill a sick call for a night shift quickly, without needing to phone down a list of people.',
    evidence: ['I want tonight covered within 30 minutes', 'no more phoning down the list at 6pm'],
  },
];

// ---- Tastes: how each demo user edits a sentence ----------------------------------------

const FILLER: [RegExp, string | ((m: string, ...g: string[]) => string)][] = [
  [/\bin order to\b/gi, 'to'],
  [/\bis able to\b/gi, 'can'],
  [/\bare able to\b/gi, 'can'],
  [/\bbe able to\b/gi, ''],
  [/\bwithout needing to\b/gi, 'without having to'],
  [/\b(essentially|basically|actually|really|very|typically|subsequently|frequently|significantly)\s+/gi, ''],
  [/\ba considerable amount of time\b/gi, 'hours'],
  [/\bthat is sent out to\b/gi, 'to'],
  [/\bthat is sent to\b/gi, 'to'],
  [/\bwho are responsible for building\b/gi, 'who build'],
  [/\bwho is qualified for\b/gi, 'qualified for'],
  [/\bis given\b/gi, 'gets'],
  [/\bThe (solution|objective|goal) is (to )?/g, ''],
  [/\bThis process\b/g, 'It'],
  [/\bsomebody\b/gi, 'someone'],
  [/\bapproximately\b/gi, 'about'],
  [/\butili[sz]e\b/gi, 'use'],
  [/\bindividuals\b/gi, 'people'],
  [/\bfacilitate\b/gi, 'help'],
  [/\bdemonstrate\b/gi, 'show'],
  [/\badditional\b/gi, 'more'],
  [/\bcolleagues\b/gi, 'nurses'],
  [/\bend-stakeholders\b/gi, 'people'],
  [/\ba wide range of\b/gi, 'many'],
  [/\ba large number of\b/gi, 'many'],
  [/\bon a (daily|weekly|monthly) basis\b/gi, (_m: string, p: string) => ({ daily: 'daily', weekly: 'weekly', monthly: 'monthly' })[p.toLowerCase()] ?? p],
  [/\bwhich means that\b/gi, 'so'],
  [/\bfind out about\b/gi, 'see'],
  [/\bhelp people to\b/gi, 'help people'],
  [/\bonly after it has happened\b/gi, 'too late'],
  [/\bthat is not relevant\b/gi, 'that does not fit'],
  [/\bso that\b/gi, 'so'],
  [/\bwho are in charge of building\b/gi, 'who build'],
  [/\bwho have to\b/gi, 'who'],
  [/\bA text message broadcast\b/g, 'A group text'],
  [/\bis updated automatically\b/gi, 'updates itself'],
  [/\bidentify\b/gi, 'find'],
  [/\bon medical-surgical wards in mid-sized hospitals\b/gi, 'on med-surg wards'],
];

function tidy(s: string): string {
  let t = s.replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** daren: cut filler and hedges, use plain words, drop a trailing clause on long sentences. */
export function darenEdit(sentence: string): string {
  let t = sentence;
  for (const [re, to] of FILLER) t = t.replace(re, to as string);
  const words = t.split(/\s+/).length;
  if (words > 16) t = t.replace(/,\s*(which|and|so|because)\b[^.]*\./i, '.');
  return tidy(t);
}

const NUMBERED = /\d|one in|half|every/i;

/**
 * alex: swap generic words for the user's own terms, and carry the concrete figure from
 * the evidence that the sentence left out.
 */
export function alexEdit(sentence: string, evidence: string[]): string {
  let t = sentence
    .replace(/\bquickly\b/gi, 'within 30 minutes')
    .replace(/\bcolleagues\b/gi, 'nurses on the list')
    .replace(/\ba considerable amount of time\b/gi, '1–2 hours of phone calls')
    .replace(/\bfrequently fails\b/gi, 'fails for about one in three sick calls')
    .replace(/\bmid-sized hospitals\b/gi, 'mid-sized hospitals (32-bed med-surg wards)')
    .replace(/\bby hand\b/gi, 'by hand in a spreadsheet every Sunday night')
    .replace(/\bthe end-stakeholders who have to identify cover\b/gi, 'the charge nurses who find cover')
    .replace(/\ba list of end-stakeholders\b/gi, 'the list at 6pm')
    .replace(/\bthe rota is (subsequently )?updated automatically\b/gi, 'the rota updates itself when someone says yes')
    .replace(/\bthe people who have to find cover\b/gi, 'the charge nurses who find cover')
    .replace(/\btakes hours\b/gi, 'takes 1–2 hours of phone calls')
    .replace(/\ba text message broadcast( that is sent out)?( to every nurse)?\b/gi, (_m: string, _s?: string, to?: string) => `one group text, the way charge nurses already text,${to ?? ''}`);
  const missing = evidence.find((q) => NUMBERED.test(q) && !q.split(/\s+/).some((w) => /\d/.test(w) && t.includes(w)));
  if (t === sentence && missing) {
    const figure = missing.match(/(\d[\d–-]*\s+[a-z-]+(?:\s+[a-z]+)?|one in three [a-z ]+|within \d+ minutes)/i)?.[0];
    if (figure) t = t.replace(/\.$/, `: ${figure}.`);
  }
  return tidy(t);
}

/**
 * `proof` is what the offline demo can show for this taste: `prose` (the user's sentences
 * change after the merge) or `evals` (the merged version passes strictly more of the user's
 * unit evals). Under FakeJev a short concrete sentence wins for every taste, so a
 * detail-loving user's prose may not move offline; the real judge is needed for that.
 */
export type Taste = { username: string; describe: string; proof: 'prose' | 'evals'; edit: (sentence: string, f: DemoField) => string };

export const TASTES: Taste[] = [
  { username: 'daren', describe: 'brevity / plain words', proof: 'prose', edit: (s) => darenEdit(s) },
  { username: 'alex', describe: 'concrete numbers / mirrors user terms', proof: 'evals', edit: (s, f) => alexEdit(s, f.evidence) },
];

// ---- Building blocks --------------------------------------------------------------------

export type SeededUser = { username: string; userId: number; clarificationId: number };

/** The user, their playbook (v1 = base on first call) and a fresh clarification with the drafts. */
export async function seedUser(username: string): Promise<SeededUser> {
  const { getOrCreateUser } = await import('../src/domain/users');
  const { createClarification, updateClarification } = await import('../src/domain/clarifications');
  const { ensureUserPlaybook } = await import('../src/domain/playbooks');
  const user = await getOrCreateUser(username);
  await ensureUserPlaybook(user.id);
  const c = await createClarification(user.id, DEMO_TITLE);
  await updateClarification(user.id, c.id, Object.fromEntries(DEMO_FIELDS.map((f) => [f.field, f.draft])));
  return { username, userId: user.id, clarificationId: c.id };
}

/** Runs the writer on one field and saves its prose to the clarification, as write_field does. */
export async function writeField(u: SeededUser, f: DemoField): Promise<GenerationResult> {
  const { generateField } = await import('../src/writer/generate');
  const { updateClarification } = await import('../src/domain/clarifications');
  const gen = await generateField({ userId: u.userId, clarificationId: u.clarificationId, field: f.field, draft: f.draft, evidence: f.evidence });
  await updateClarification(u.userId, u.clarificationId, { [f.field]: gen.prose });
  return gen;
}

/** The field text after this user's edits: each sentence of the prose run through their taste. */
export async function editedText(taste: Taste, f: DemoField, prose: string): Promise<string> {
  const { splitSentences } = await import('../src/playbook/sentences');
  let out = prose;
  for (const s of splitSentences(prose)) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    const edited = taste.edit(trimmed, f);
    if (edited !== trimmed) out = out.replace(trimmed, edited);
  }
  return out;
}

/** Saves the user's edit of one field: one EditRequest, recorded as sentence-level diffs. */
export async function applyEdits(u: SeededUser, taste: Taste, f: DemoField, prose: string) {
  const { recordFieldEdit } = await import('../src/domain/signals');
  const after = await editedText(taste, f, prose);
  if (after === prose) return { after, recorded: { edits: [], unreflected: 0 } };
  const recorded = await recordFieldEdit(u.userId, { clarification_id: u.clarificationId, field: f.field, before: prose, after });
  return { after, recorded };
}

/** The whole seed: both users, every field written and edited. Signals stay unreflected. */
export async function seedLearningDemo(log: (s: string) => void = console.log) {
  const out: { user: SeededUser; edits: number; unreflected: number }[] = [];
  for (const taste of TASTES) {
    const u = await seedUser(taste.username);
    let edits = 0;
    let unreflected = 0;
    for (const f of DEMO_FIELDS) {
      const gen = await writeField(u, f);
      const { recorded } = await applyEdits(u, taste, f, gen.prose);
      edits += recorded.edits.length;
      unreflected = recorded.unreflected || unreflected;
    }
    log(`${taste.username.padEnd(6)} (${taste.describe}): clarification ${u.clarificationId}, ${edits} sentence edits, ${unreflected} unreflected`);
    out.push({ user: u, edits, unreflected });
  }
  return out;
}

// ---- CLI ----------------------------------------------------------------------------------

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { assertLoopback } = await import('./test-db');
  assertLoopback(process.env.POSTGRES_URL ?? '');
  const { closeDatabase } = await import('../src/domain/db/client');
  const { flushTracking } = await import('../src/observe/posthog');
  try {
    console.log(`Seeding the learning demo (JEV_MODE=${process.env.JEV_MODE}, WRITER_MODE=${process.env.WRITER_MODE})`);
    await seedLearningDemo();
    console.log('Done. Open the dashboard as daren or alex and press Reflect, or run npm run demo:loop.');
  } finally {
    await flushTracking();
    await closeDatabase();
  }
}
