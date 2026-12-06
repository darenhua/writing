import type { ClarificationDetail, ClarificationList, MeResponse } from '../../../src/shared/api';
import type {
  EditRecorded,
  EditRequest,
  FieldSentences,
  GenerationDetail,
  ReflectQueued,
  SentencesView,
  SignalsView,
  SwapRequest,
} from '../../../src/shared/learning-api';
import { diffSentences, splitSentences } from '../../../src/playbook/sentences';
import { FIELDS, type Field } from '../../../src/shared/vocabulary';
import { loopFixtures, setFixtureUser } from '../loop/fixtures-loop';

// Per-user dummy data for the editor side of the learning loop: the signed-in
// account, its clarification, the writer's sentences with variants, the signal
// list, and the mutations (edits, swaps, reflect). It is seeded from the same
// per-user world as the loop page (web/src/loop/fixtures-loop.ts, read through
// its public methods), so a sentence on the story page is the final sentence
// of a hill-climb on /evals, and a signal links to a batch that exists there.
// daren's taste is brevity, alex's is concrete numbers and his own terms.
// Mutations persist in localStorage per user; an open batch advances queued →
// running → merged on its own so the demo moves. ?reset clears saved state.

// The backend's own splitter and sentence diff, so fixture edits split exactly like live ones.
export { diffSentences, splitSentences };

// ---------- tastes: the fake judge for sentences the user wrote ----------

type TasteKey = 'brevity' | 'concrete';
type Taste = { score: (s: string) => number; principles: string[]; worse: (b: string, a: string) => string; better: string };

const FILLER = /\b(it is worth noting|essentially|in terms of|at the end of the day|leverag\w*|utiliz\w*|empower\w*|basically|in order to|able to)\b/i;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const clamp = (v: number) => Math.max(0.05, Math.min(0.97, v));
const round = (v: number) => Math.round(v * 100) / 100;

const TASTES: Record<TasteKey, Taste> = {
  brevity: {
    score: (s) => clamp(1.06 - words(s) * 0.034 - (FILLER.test(s) ? 0.15 : 0)),
    principles: ['brevity', 'plain_words'],
    worse: (b, a) => `${words(b)} words where ${words(a)} carry the meaning.`,
    better: 'Says the same thing in fewer, plainer words.',
  },
  concrete: {
    score: (s) =>
      clamp(0.42 + (/\d/.test(s) ? 0.26 : 0) + (/\s[A-Z][a-z]/.test(s) ? 0.1 : 0) + Math.min(words(s), 16) * 0.012 - (FILLER.test(s) ? 0.22 : 0)),
    principles: ['concrete_numbers', 'mirror_terms'],
    worse: () => 'Vague: no number, tool or time the reader can check.',
    better: 'Names the count, the tool or the time the user actually said.',
  },
};

/** The reflector's fake "why" for one signal; a pick against the user's usual taste reads as a counterexample. */
function inferWhy(t: Taste, before: string, after: string) {
  if (t.score(after) >= t.score(before)) return { worse: t.worse(before, after), better: t.better, principle_keys: t.principles };
  return {
    worse: `Scored higher on ${t.principles[0]}, yet the user chose the other version.`,
    better: 'Keeps a detail this user wanted here: a counterexample that tempers the principle.',
    principle_keys: t.principles.slice(0, 1),
  };
}

// ---------- the seed, read from the loop fixtures ----------

type Recent = SignalsView['recent'][number];
type Cand = { candidate_id: number; text: string; score: number };
type SeedSlot = { slot_index: number; final: Cand; cands: Cand[]; flagged: boolean };
type SeedField = { generation_id: number; playbook_version: number; slots: SeedSlot[] };
type Seed = {
  title: string;
  taste: Taste;
  fields: Partial<Record<Field, SeedField>>;
  byGeneration: Map<number, Field>;
  signals: Recent[];
  open: SignalsView['open_batch'];
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Every distinct candidate of a slot's climb, best first; the final sentence is one of them. */
function slotFromClimb(generationId: number, s: GenerationDetail['slots'][number]): SeedSlot {
  const seen = new Map<string, Cand>();
  for (const it of s.iterations) {
    it.variants.forEach((v, k) => {
      const c = { candidate_id: generationId * 100 + it.attempt * 10 + k, text: v.text, score: round(v.score) };
      const prev = seen.get(v.text);
      if (!prev || prev.score < c.score) seen.set(v.text, c);
    });
  }
  const final = seen.get(s.final_text) ?? { candidate_id: generationId * 100 + 99, text: s.final_text, score: round(s.final_score) };
  seen.set(final.text, final);
  return { slot_index: s.slot_index, final, cands: [...seen.values()].sort((a, b) => b.score - a.score), flagged: s.flagged };
}

const seeds = new Map<string, Promise<Seed>>();

function seedFor(user: string): Promise<Seed> {
  let p = seeds.get(user);
  if (!p) {
    p = buildSeed(user);
    seeds.set(user, p);
  }
  return p;
}

async function buildSeed(user: string): Promise<Seed> {
  setFixtureUser(user);
  const [playbook, rollout, feedback, update] = await Promise.all([
    loopFixtures.playbook(),
    loopFixtures.stage('rollout'),
    loopFixtures.stage('feedback'),
    loopFixtures.stage('update'),
  ]);
  const top = [...playbook.active.content.principles].sort((a, b) => b.weight - a.weight)[0]?.key ?? '';
  const taste = TASTES[/concrete|number|mirror/.test(top) ? 'concrete' : 'brevity'];

  // The newest generation per field is what the story page shows.
  const latest = new Map<Field, number>();
  for (const r of rollout.rows) {
    const f = r.field as Field;
    const id = Number(r.generation_id);
    if ((FIELDS as readonly string[]).includes(f) && id > (latest.get(f) ?? -1)) latest.set(f, id);
  }
  const fields: Seed['fields'] = {};
  const byGeneration = new Map<number, Field>();
  const gens = await Promise.all([...latest.values()].map((id) => loopFixtures.generation(id)));
  for (const g of gens) {
    const f = g.field as Field;
    byGeneration.set(g.generation_id, f);
    fields[f] = { generation_id: g.generation_id, playbook_version: g.playbook_version, slots: g.slots.map((s) => slotFromClimb(g.generation_id, s)) };
  }
  const named = gens.flatMap((g) => g.slots.map((s) => /What does (.+?) do\?/.exec(s.question)?.[1])).find(Boolean);

  // Signals, with the reflector's inferences from their batches.
  const batchIds = [...new Set(feedback.rows.map((r) => r.batch_id).filter((b): b is number => typeof b === 'number'))];
  const batches = await Promise.all(batchIds.map((id) => loopFixtures.batch(id).catch(() => null)));
  const inference = (signalId: number) =>
    batches.flatMap((b) => b?.inferences ?? []).find((i) => i.signal_id === signalId) ?? null;
  const signals = feedback.rows.map((r): Recent => {
    const inf = inference(Number(r.id));
    return {
      kind: r.kind === 'mirror_choice' ? 'mirror_choice' : 'edit',
      id: Number(r.id),
      field: String(r.field),
      before: String(r.before ?? ''),
      after: String(r.after ?? ''),
      created_at: String(r.created_at),
      batch_id: typeof r.batch_id === 'number' ? r.batch_id : null,
      why: inf
        ? { worse: inf.why_before_worse, better: inf.why_after_better, principle_keys: inf.principle_keys }
        : batches.some((b) => b?.batch_id === r.batch_id && b.status === 'merged')
          ? inferWhy(taste, String(r.before ?? ''), String(r.after ?? ''))
          : null,
    };
  });
  const openRow = update.rows.find((r) => r.status === 'running' || r.status === 'queued');
  const open = openRow
    ? { id: Number(openRow.batch_id), status: openRow.status as 'running' | 'queued', requested_at: String(openRow.requested_at) }
    : null;
  return { title: named ? `${named}: project clarification` : `${user}'s project`, taste, fields, byGeneration, signals, open };
}

// ---------- saved state ----------

type State = {
  /** Field text after the user's saved edits. */
  fieldText: Partial<Record<Field, string>>;
  /** generation_id:slot_index → picked candidate id. */
  picks: Record<string, number>;
  /** Signals created in this browser, newest first. */
  added: Recent[];
  open_batch: { id: number; requested_at: string; at: number; signal_ids: number[] } | null;
  merged: Record<number, number>; // signal id → the batch that merged it here
  nextId: number;
  nextBatch: number;
  /** When this browser first saw the user: a seeded running batch merges 20 s later. */
  born: number;
};

const storageKey = (user: string) => `wr-fixtures:${user}`;
const resetDone = new Set<string>();

function load(user: string): State {
  if (!resetDone.has(user)) {
    resetDone.add(user);
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('reset')) localStorage.removeItem(storageKey(user));
  }
  try {
    const raw = localStorage.getItem(storageKey(user));
    if (raw) return JSON.parse(raw) as State;
  } catch {
    // fall through to a fresh state
  }
  const fresh: State = { fieldText: {}, picks: {}, added: [], open_batch: null, merged: {}, nextId: 9000, nextBatch: 0, born: Date.now() };
  save(user, fresh);
  return fresh;
}

function save(user: string, s: State) {
  try {
    localStorage.setItem(storageKey(user), JSON.stringify(s));
  } catch {
    // private mode: state lasts for this page only
  }
}

const pgNow = () => new Date().toISOString().replace('T', ' ').replace('Z', '+00');
const CREATED = '2026-12-01 14:05:00.000+00';
const UPDATED = '2026-12-04 10:03:00.000+00';
const CLARIFICATION_ID = 1;

// ---------- public fixture API ----------

export function makeEditorFixtures(username: string) {
  const user = username.toLowerCase();
  const userId = (hash(user) % 900) + 100;

  function fieldSentences(seed: Seed, s: State, f: Field): FieldSentences {
    const sf = seed.fields[f];
    if (!sf) {
      const text = s.fieldText[f] ?? '';
      return { field: f, generation_id: null, playbook_version: null, prose: text, sentences: [] };
    }
    const slots = sf.slots.map((slot) => {
      const pickedId = s.picks[`${sf.generation_id}:${slot.slot_index}`];
      const chosen = slot.cands.find((c) => c.candidate_id === pickedId) ?? slot.final;
      return { slot, chosen, others: slot.cands.filter((c) => c !== chosen).slice(0, 3) };
    });
    const edited = s.fieldText[f];
    if (edited != null) {
      // After an edit, the sentences are the user's text, scored by the fake judge.
      return {
        field: f,
        generation_id: sf.generation_id,
        playbook_version: sf.playbook_version,
        prose: edited,
        sentences: splitSentences(edited).map((text, i) => {
          const score = round(seed.taste.score(text));
          const at = slots[i];
          const variants = at ? [at.chosen, ...at.others].filter((c) => c.text !== text).slice(0, 3) : [];
          return { slot_index: i, text, score, flagged: score < 0.5, variants };
        }),
      };
    }
    return {
      field: f,
      generation_id: sf.generation_id,
      playbook_version: sf.playbook_version,
      prose: slots.map((x) => x.chosen.text).join(' '),
      sentences: slots.map(({ slot, chosen, others }) => ({
        slot_index: slot.slot_index,
        text: chosen.text,
        score: chosen.score,
        flagged: chosen === slot.final ? slot.flagged : chosen.score < 0.5,
        variants: others,
      })),
    };
  }

  /** Advances this browser's open batch: queued, running after 4 s, merged after 12 s. */
  function tick(s: State) {
    const ob = s.open_batch;
    if (ob && Date.now() - ob.at > 12_000) {
      for (const id of ob.signal_ids) s.merged[id] = ob.id;
      s.open_batch = null;
      save(user, s);
    }
  }

  function signalsView(seed: Seed, s: State): SignalsView {
    tick(s);
    const seededDone = !!seed.open && Date.now() - s.born > 20_000;
    const all = [...s.added, ...seed.signals].map((x): Recent => {
      if (s.merged[x.id] != null || (seededDone && x.batch_id === seed.open!.id)) {
        return { ...x, batch_id: s.merged[x.id] ?? x.batch_id, why: x.why ?? inferWhy(seed.taste, x.before, x.after) };
      }
      if (s.open_batch?.signal_ids.includes(x.id)) return { ...x, batch_id: s.open_batch.id };
      return x;
    });
    const ob = s.open_batch;
    const open_batch = ob
      ? { id: ob.id, status: Date.now() - ob.at > 4000 ? ('running' as const) : ('queued' as const), requested_at: ob.requested_at }
      : seededDone
        ? null
        : seed.open;
    return { unreflected: all.filter((x) => x.batch_id == null).length, open_batch, recent: all.slice(0, 12) };
  }

  const ctx = async () => ({ seed: await seedFor(user), s: load(user) });

  return {
    me(): MeResponse {
      return { user: { id: userId, username: user, created_at: CREATED } };
    },
    async clarifications(): Promise<ClarificationList> {
      const seed = await seedFor(user);
      return { clarifications: [{ id: CLARIFICATION_ID, title: seed.title, status: 'complete', created_at: CREATED, updated_at: UPDATED }] };
    },
    async clarification(id: number): Promise<ClarificationDetail> {
      const { seed, s } = await ctx();
      const fields = Object.fromEntries(FIELDS.map((f) => [f, fieldSentences(seed, s, f).prose || null])) as Record<Field, string | null>;
      return { clarification: { id, title: seed.title, status: 'complete', created_at: CREATED, updated_at: UPDATED, fields, report: null }, runs: [] };
    },
    async sentences(clarificationId: number): Promise<SentencesView> {
      const { seed, s } = await ctx();
      return { clarification_id: clarificationId, fields: FIELDS.map((f) => fieldSentences(seed, s, f)) };
    },
    async signals(): Promise<SignalsView> {
      const { seed, s } = await ctx();
      return signalsView(seed, s);
    },
    async recordEdit(req: EditRequest): Promise<EditRecorded> {
      const { seed, s } = await ctx();
      const edits = diffSentences(req.before, req.after).map((d) => ({ id: s.nextId++, ...d }));
      const now = pgNow();
      s.added.unshift(
        ...edits.map((e): Recent => ({ kind: 'edit', id: e.id, field: req.field, before: e.before_text, after: e.after_text, created_at: now, batch_id: null, why: null })),
      );
      if ((FIELDS as readonly string[]).includes(req.field)) s.fieldText[req.field as Field] = req.after;
      save(user, s);
      return { edits, unreflected: signalsView(seed, s).unreflected };
    },
    async swap(req: SwapRequest): Promise<{ ok: true; unreflected: number }> {
      const { seed, s } = await ctx();
      const f = seed.byGeneration.get(req.generation_id);
      if (!f) throw new FixtureError(404, `No generation ${req.generation_id}`);
      const current = fieldSentences(seed, s, f).sentences.find((x) => x.slot_index === req.slot_index);
      const picked = current?.variants.find((v) => v.candidate_id === req.picked_candidate_id);
      if (!current || !picked) throw new FixtureError(400, 'That variant is not offered for this sentence');
      if (s.fieldText[f] != null) {
        // Swapping inside an edited field rewrites that sentence of the text.
        const parts = splitSentences(s.fieldText[f]!);
        parts[req.slot_index] = picked.text;
        s.fieldText[f] = parts.join(' ');
      } else {
        s.picks[`${req.generation_id}:${req.slot_index}`] = req.picked_candidate_id;
      }
      s.added.unshift({ kind: 'mirror_choice', id: s.nextId++, field: f, before: current.text, after: picked.text, created_at: pgNow(), batch_id: null, why: null });
      save(user, s);
      return { ok: true, unreflected: signalsView(seed, s).unreflected };
    },
    async reflect(): Promise<ReflectQueued> {
      const { seed, s } = await ctx();
      const view = signalsView(seed, s);
      if (view.open_batch) throw new FixtureError(409, `Batch ${view.open_batch.id} is still ${view.open_batch.status}`);
      const ids = view.recent.filter((x) => x.batch_id == null).map((x) => x.id);
      if (!ids.length) throw new FixtureError(400, 'No new signals to reflect on');
      const id = 100 + ++s.nextBatch;
      s.open_batch = { id, requested_at: pgNow(), at: Date.now(), signal_ids: ids };
      save(user, s);
      return { batch_id: id, signal_count: ids.length };
    },
  };
}

/** Thrown by fixture mutations with the status the real route would return. */
export class FixtureError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
