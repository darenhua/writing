// Pure playbook content operations: merging a user's overlay onto the base, and
// the markdown diff between two contents that proposals and the UI show. No I/O.

import { diffLines } from 'diff';
import { PLAYBOOK_ROLES, type PlaybookContent, type Principle } from '../shared/learning';

/** Principle without the `overrides` marker, as stable JSON (keys sorted). */
function canonical(p: Principle): string {
  const { overrides: _ignored, ...rest } = p;
  return stableJson(rest);
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${stableJson(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * The effective content: base sections and principles, with the overlay's
 * winning. A section the overlay sets replaces the base section for that role.
 * An overlay principle replaces the base principle with the same key, in the
 * base's position, and is marked `overrides` when it differs from it; overlay
 * keys the base lacks follow in overlay order. The overlay cannot remove a base
 * principle, so base hard rules always apply. Idempotent:
 * merge(base, merge(base, x)) equals merge(base, x).
 */
export function mergeContent(base: PlaybookContent, overlay: PlaybookContent): PlaybookContent {
  const sections: PlaybookContent['sections'] = { ...base.sections };
  for (const role of PLAYBOOK_ROLES) {
    const body = overlay.sections[role];
    if (body !== undefined) sections[role] = body;
  }

  const overlayByKey = new Map(overlay.principles.map((p) => [p.key, p]));
  const baseKeys = new Set(base.principles.map((p) => p.key));
  const principles: Principle[] = base.principles.map((b) => {
    const o = overlayByKey.get(b.key);
    if (!o) return clonePrinciple(b, false);
    return clonePrinciple(o, canonical(o) !== canonical(b));
  });
  for (const o of overlay.principles) {
    if (!baseKeys.has(o.key)) principles.push(clonePrinciple(o, false));
  }
  return { sections, principles };
}

function clonePrinciple(p: Principle, overrides: boolean): Principle {
  const { overrides: _ignored, ...rest } = p;
  const copy: Principle = { ...rest, question: { ...p.question }, examples: p.examples.map((e) => ({ ...e })) };
  if (overrides) copy.overrides = true;
  return copy;
}

/** One principle as markdown lines, fields in a fixed order, so diffs line up. */
function renderPrinciple(p: Principle): string {
  const lines = [
    `- **${p.key}** (${p.kind}, ${p.question.type}): ${p.statement}`,
    `  - question: ${p.question.instructions}`,
    `  - threshold: ${p.threshold}, weight: ${p.weight}`,
    ...p.examples.map((e) => `  - example: "${e.before}" → "${e.after}"${e.note ? ` (${e.note})` : ''}`),
  ];
  return lines.join('\n') + '\n';
}

function lineDiff(a: string, b: string): string {
  const out: string[] = [];
  for (const part of diffLines(a, b)) {
    const mark = part.added ? '+' : part.removed ? '-' : ' ';
    for (const line of part.value.replace(/\n$/, '').split('\n')) out.push(`${mark} ${line}`);
  }
  return ['```diff', ...out, '```'].join('\n');
}

/**
 * Markdown describing how b differs from a: added, removed and changed
 * principles (changed ones as a line diff), then changed sections. Returns
 * "No changes." when the two are equivalent.
 */
export function diffContent(a: PlaybookContent, b: PlaybookContent): string {
  const out: string[] = [];
  const aByKey = new Map(a.principles.map((p) => [p.key, p]));
  const bByKey = new Map(b.principles.map((p) => [p.key, p]));

  const added = b.principles.filter((p) => !aByKey.has(p.key));
  const removed = a.principles.filter((p) => !bByKey.has(p.key));
  const changed = b.principles.filter((p) => aByKey.has(p.key) && canonical(aByKey.get(p.key)!) !== canonical(p));

  if (added.length || removed.length || changed.length) {
    out.push('## Principles');
    for (const p of added) out.push(`### Added: ${p.key}`, renderPrinciple(p).trimEnd());
    for (const p of removed) out.push(`### Removed: ${p.key}`, renderPrinciple(p).trimEnd());
    for (const p of changed) out.push(`### Changed: ${p.key}`, lineDiff(renderPrinciple(aByKey.get(p.key)!), renderPrinciple(p)));
  }

  const sectionDiffs: string[] = [];
  for (const role of PLAYBOOK_ROLES) {
    const sa = a.sections[role] ?? '';
    const sb = b.sections[role] ?? '';
    if (sa === sb) continue;
    sectionDiffs.push(`### ${role}`, lineDiff(sa.endsWith('\n') ? sa : sa + '\n', sb.endsWith('\n') ? sb : sb + '\n'));
  }
  if (sectionDiffs.length) out.push('## Sections', ...sectionDiffs);

  return out.length ? out.join('\n\n') : 'No changes.';
}
