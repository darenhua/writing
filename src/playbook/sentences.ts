import { diffArrays } from 'diff';

// Sentence splitting and sentence-level diffs for user edits. Pure: the field
// editor's save (src/domain/signals.ts) turns one before/after pair of a field
// into one edit row per changed sentence with these.

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

/** The field's sentences, trimmed, empties dropped (so trailing whitespace never reads as a change). */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const { segment } of segmenter.segment(text ?? '')) {
    const s = segment.trim();
    if (s) out.push(s);
  }
  return out;
}

export type SentenceDiff = { sentence_index: number; before_text: string; after_text: string };

/**
 * One entry per changed sentence. Sentences are aligned with diffArrays; each
 * removed run is paired with the added run right after it, position by
 * position. When the runs are uneven, the extra sentences pair with '' (a pure
 * deletion or insertion). sentence_index is the position in `after` (for a pure
 * deletion, the position where the sentence used to sit in `after`'s order).
 */
export function diffSentences(before: string, after: string): SentenceDiff[] {
  const changes = diffArrays(splitSentences(before), splitSentences(after));
  const out: SentenceDiff[] = [];
  let afterIndex = 0;
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    if (!c.added && !c.removed) {
      afterIndex += c.value.length;
      continue;
    }
    let removed: string[] = [];
    let added: string[] = [];
    if (c.removed) {
      removed = c.value;
      if (changes[i + 1]?.added) added = changes[++i].value;
    } else {
      added = c.value;
      if (changes[i + 1]?.removed) removed = changes[++i].value;
    }
    const n = Math.max(removed.length, added.length);
    for (let k = 0; k < n; k++) {
      out.push({ sentence_index: afterIndex + Math.min(k, added.length), before_text: removed[k] ?? '', after_text: added[k] ?? '' });
    }
    afterIndex += added.length;
  }
  return out;
}
