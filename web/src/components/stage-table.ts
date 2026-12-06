// <wr-stage-table>: the rows behind one loop stage, as a data table. Rows with
// a link target (generation, batch, version) are clickable.
//   data:   { table: StageTable; title: string; note?: string }
//   emits:  'row-open' { kind: 'generation' | 'batch' | 'version'; id: number }

import type { StageTable } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

export type StageTableData = { table: StageTable; title: string; note?: string };

const LONG = new Set(['before', 'after', 'candidate', 'preferred', 'rejected']);
/** Boolean columns where true is the bad outcome (colored red). */
const BAD_WHEN_TRUE = new Set(['flagged']);

function cell(key: string, v: string | number | boolean | null) {
  if (v === null || v === undefined) return `<span class="nil">—</span>`;
  if (typeof v === 'boolean') return `<span class="${v !== BAD_WHEN_TRUE.has(key) ? 'yes' : 'no'}">${v ? 'yes' : 'no'}</span>`;
  if (key === 'status') return `<span class="status s-${esc(v)}">${esc(v)}</span>`;
  if (key === 'created_at' || key === 'requested_at') return `<span class="ts">${esc(String(v).slice(5, 16))}</span>`;
  if (key === 'probability' && typeof v === 'number') return `<span class="num">${v.toFixed(2)}</span>`;
  return esc(v);
}

class StageTableEl extends WrElement<StageTableData> {
  protected css() {
    return `
      :host { display: block; }
      h2 { font-size: 17px; margin: 0 0 4px; }
      p.note { margin: 0 0 10px; color: var(--_muted); font-size: 13px; }
      .scroll { overflow-x: auto; border: 1px solid var(--_line); border-radius: 10px; background: var(--_panel); }
      table { border-collapse: collapse; width: 100%; font-size: 13px; }
      th, td { border: 0; border-bottom: 1px solid var(--_line); padding: 7px 10px; text-align: left; vertical-align: top; }
      th { background: var(--_soft); font-weight: 600; color: var(--_muted); font-size: 12px; text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; }
      tr:last-child td { border-bottom: 0; }
      td.long { min-width: 220px; max-width: 380px; }
      tr.link { cursor: pointer; }
      tr.link:hover td { background: var(--_soft); }
      tr.link td:first-child { color: var(--_accent); font-weight: 600; }
      .nil { color: var(--_idle); }
      .yes { color: var(--_ok); font-weight: 600; }
      .no { color: var(--_bad); font-weight: 600; }
      .ts, .num { font-family: var(--_mono); font-size: 12px; white-space: nowrap; }
      .status { font-size: 12px; padding: 1px 7px; border-radius: 999px; background: var(--_soft); white-space: nowrap; }
      .s-active, .s-merged, .s-shipped { color: var(--_ok); }
      .s-abandoned, .s-quarantined, .s-rejected { color: var(--_bad); }
      .s-running, .s-queued, .s-pulled, .s-candidate { color: var(--_warn); }
      .empty { padding: 18px; color: var(--_muted); }
    `;
  }

  protected html({ table, title, note }: StageTableData) {
    const link = table.row_link;
    const head = table.columns.map((c) => `<th>${esc(c.label)}</th>`).join('');
    const body = table.rows
      .map((r, i) => {
        const id = link ? r[link.id_key] : null;
        const clickable = link && id !== null && id !== undefined && id !== '';
        const tds = table.columns.map((c) => `<td class="${LONG.has(c.key) ? 'long' : ''}">${cell(c.key, r[c.key] ?? null)}</td>`).join('');
        return `<tr data-i="${i}" class="${clickable ? 'link' : ''}" ${clickable ? 'tabindex="0"' : ''}>${tds}</tr>`;
      })
      .join('');
    return `<h2>${esc(title)}</h2>
      ${note ? `<p class="note">${esc(note)}</p>` : ''}
      <div class="scroll">${
        table.rows.length ? `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>` : `<div class="empty">No rows yet.</div>`
      }</div>`;
  }

  protected wire({ table }: StageTableData) {
    const link = table.row_link;
    if (!link) return;
    this.root.querySelectorAll<HTMLTableRowElement>('tr.link').forEach((tr) => {
      const open = () => {
        const id = Number(table.rows[Number(tr.dataset.i)]![link.id_key]);
        if (Number.isFinite(id)) this.emit('row-open', { kind: link.kind, id });
      };
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', (e) => e.key === 'Enter' && open());
    });
  }
}

define('wr-stage-table', StageTableEl);
