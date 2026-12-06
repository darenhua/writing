import type { SentenceSlot } from '../shared/learning';

// The writer's plan: turns the clarifier's draft of one field into sentence
// slots, one point per sentence. Lists keep their lines: each list item is one
// slot, and the layout says how to join the accepted sentences back (see
// joinSentences), so "1. Find the decisions\n2. Drop superseded ideas" stays a
// numbered list after the climb.

/** The report question each field answers; every slot of a field hangs under it. */
export const FIELD_QUESTIONS: Record<string, string> = {
  ideal_user: 'Who is the ideal user?',
  user_objective: 'What does the user want to achieve?',
  problem: 'What problem stands in the way?',
  solution: 'What is the solution?',
  subproblems: 'What are the subproblems?',
};

export type FieldLayout = {
  kind: 'prose' | 'list';
  /** For lists: the marker of each slot's item ("1.", "-"); for prose: paragraph index per slot. */
  markers: string[];
  paragraphs: number[];
};

export type FieldPlan = { question: string; slots: SentenceSlot[]; layout: FieldLayout };

const LIST_ITEM = /^\s*((?:\d+[.)])|[-*•])\s+(.*)$/;
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function splitIntoSentences(text: string): string[] {
  return [...segmenter.segment(text)].map((s) => s.segment.trim()).filter(Boolean);
}

export function planField(field: string, value: string, evidence: string[]): FieldPlan {
  const question = FIELD_QUESTIONS[field] ?? `What should the ${field.replace(/_/g, ' ')} say?`;
  const lines = value.split('\n').map((l) => l.trim()).filter(Boolean);
  const listLines = lines.filter((l) => LIST_ITEM.test(l));
  const isList = lines.length > 1 && listLines.length >= Math.ceil(lines.length / 2);

  const points: string[] = [];
  const markers: string[] = [];
  const paragraphs: number[] = [];
  if (isList) {
    // One slot per item: an item is one point even when it runs to two sentences.
    for (const line of lines) {
      const m = LIST_ITEM.exec(line);
      points.push((m ? m[2] : line).trim());
      markers.push(m ? m[1] : '-');
      paragraphs.push(0);
    }
  } else {
    value
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
      .filter(Boolean)
      .forEach((para, pi) => {
        for (const s of splitIntoSentences(para)) {
          points.push(s);
          paragraphs.push(pi);
        }
      });
  }
  if (!points.length) points.push(value.trim()), paragraphs.push(0);

  const slots: SentenceSlot[] = points.map((point, i) => ({
    slot_index: i,
    question,
    point,
    evidence,
    siblings: points.filter((_, j) => j !== i),
  }));
  return { question, slots, layout: { kind: isList ? 'list' : 'prose', markers, paragraphs } };
}

/** Splits the clarifier's draft into one point per sentence (PLAN B4 contract). */
export function planSlots(field: string, value: string, evidence: string[]): SentenceSlot[] {
  return planField(field, value, evidence).slots;
}

/** Joins accepted sentences back into the field's shape: list items on their lines, prose by paragraph. */
export function joinSentences(sentences: string[], layout: FieldLayout): string {
  if (layout.kind === 'list') {
    let n = 0;
    return sentences
      .map((s, i) => {
        const m = layout.markers[i] ?? '-';
        const marker = /^\d/.test(m) ? `${++n}${m.endsWith(')') ? ')' : '.'}` : m;
        return `${marker} ${s}`;
      })
      .join('\n');
  }
  const paras: string[][] = [];
  sentences.forEach((s, i) => {
    const p = layout.paragraphs[i] ?? 0;
    (paras[p] ??= []).push(s);
  });
  return paras.filter(Boolean).map((p) => p.join(' ')).join('\n\n');
}
