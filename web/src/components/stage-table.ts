// <wr-stage-table>: the rows behind one loop stage, as a data table. Rows with
// a link target (generation, batch, version) are clickable.
//   data:   { table: StageTable; title: string; note?: string }
//   emits:  'row-open' { kind: 'generation' | 'batch' | 'version'; id: number }

import '@ui-sdk/web/scroll-area';
import '@ui-sdk/web/pagination';
import type { StageTable } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

export type StageTableData = { table: StageTable; title: string; note?: string };

const PAGE_SIZE = 12;
const LONG = new Set(['before', 'after', 'candidate', 'preferred', 'rejected']);
/** Boolean columns where true is the bad outcome (colored red). */
const BAD_WHEN_TRUE = new Set(['flagged']);
const NUMERIC = new Set(['slot', 'attempt', 'signals', 'rounds', 'probability', 'pass_rate']);
const TONE: Record<string, 'ok' | 'bad' | 'warn'> = {
  active: 'ok', merged: 'ok', shipped: 'ok', passing: 'ok',
  abandoned: 'bad', quarantined: 'bad', rejected: 'bad', failing: 'bad',
  running: 'warn', queued: 'warn', pulled: 'warn', candidate: 'warn',
};

const CHEVRON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function cell(key: string, v: string | number | boolean | null) {
  if (v === null || v === undefined || v === '') return `<span class="nil">—</span>`;
  if (typeof v === 'boolean') {
    const good = v !== BAD_WHEN_TRUE.has(key);
    return `<span class="pill ${good ? 't-ok' : 't-bad'}"><i aria-hidden="true"></i>${v ? 'yes' : 'no'}</span>`;
  }
  if (key === 'status') return `<span class="pill t-${TONE[String(v)] ?? 'idle'}"><i aria-hidden="true"></i>${esc(v)}</span>`;
  if (key === 'created_at' || key === 'requested_at') return `<span class="ts">${esc(String(v).slice(5, 16))}</span>`;
  if (key === 'probability' && typeof v === 'number') {
    const w = Math.max(0, Math.min(1, v)) * 100;
    return `<span class="prob"><span class="num">${v.toFixed(2)}</span><span class="bar" aria-hidden="true"><span style="width:${w.toFixed(0)}%"></span></span></span>`;
  }
  if (typeof v === 'number') return `<span class="num">${v}</span>`;
  return esc(v);
}

class StageTableEl extends WrElement<StageTableData> {
  #page = 1;
  #table: StageTable | null = null;

  protected css() {
    return `
      :host { display: block; }
      header.top { display: flex; align-items: baseline; gap: var(--_space-2) var(--_space-3); margin: 0 0 4px; }
      h2 { font-size: var(--_text-lg); font-weight: var(--_weight-semibold); letter-spacing: -.01em; margin: 0; }
      .count { font-size: var(--_text-sm); color: var(--_muted); background: var(--_soft); border: 1px solid var(--_line); border-radius: var(--_radius-pill); padding: 1px 8px; font-variant-numeric: tabular-nums; }
      p.note { margin: 0 0 var(--_space-3); color: var(--_muted); font-size: var(--_text-md); line-height: 1.45; max-width: 72ch; }

      .card { border: 1px solid var(--_line); border-radius: var(--_radius-lg); background: var(--_panel); overflow: hidden; box-shadow: var(--_shadow-sm); }
      ui-scroll-area { position: relative; display: block; max-height: 560px; }
      ui-scroll-area-viewport { width: 100%; max-height: 560px; }
      ui-scroll-area-viewport:focus-visible { box-shadow: inset 0 0 0 2px var(--_focus); }
      ui-scroll-area-scrollbar { display: flex; padding: 2px; opacity: 0; transition: opacity var(--_dur) var(--_ease); z-index: 3; }
      ui-scroll-area-scrollbar[data-visible] { opacity: 1; }
      ui-scroll-area-scrollbar[data-orientation="vertical"] { width: 10px; }
      ui-scroll-area-scrollbar[data-orientation="horizontal"] { height: 10px; }
      ui-scroll-area-thumb { flex: 1; border-radius: var(--_radius-pill); background: color-mix(in srgb, var(--_ink) 22%, transparent); }
      ui-scroll-area-thumb[data-dragging], ui-scroll-area-thumb:hover { background: color-mix(in srgb, var(--_ink) 38%, transparent); }
      ui-scroll-area[data-overflow-x]:not([data-at-x-end])::after { content: ''; position: absolute; inset: 0 0 0 auto; width: 24px; pointer-events: none; z-index: 2;
        background: linear-gradient(to left, color-mix(in srgb, var(--_ink) 7%, transparent), transparent); }

      table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: var(--_text-md); }
      th, td { border: 0; border-bottom: 1px solid var(--_line); padding: 9px var(--_space-3); text-align: left; vertical-align: top; }
      th { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--_soft) 94%, transparent); backdrop-filter: blur(4px);
        font-weight: var(--_weight-semibold); color: var(--_muted); font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); white-space: nowrap;
        border-bottom: 0; box-shadow: inset 0 -1px 0 var(--_line); }
      th.n, td.n { text-align: right; }
      tbody tr:last-child td { border-bottom: 0; }
      td.long { min-width: 240px; max-width: 400px; line-height: 1.45; }
      tbody td { transition: background-color var(--_dur-fast) var(--_ease); }
      tbody tr:hover td { background: color-mix(in srgb, var(--_soft) 80%, var(--_panel)); }
      tr.link { cursor: pointer; }
      tr.link:hover td { background: color-mix(in srgb, var(--_accent) 6%, var(--_panel)); }
      tr.link td:first-child { color: var(--_accent); font-weight: var(--_weight-semibold); position: relative; }
      tr.link td:first-child::before { content: ''; position: absolute; left: 0; top: 7px; bottom: 7px; width: 2px; border-radius: 2px; background: var(--_accent); opacity: 0; transition: opacity var(--_dur-fast) var(--_ease); }
      tr.link:hover td:first-child::before, tr.link:focus-visible td:first-child::before { opacity: 1; }
      tr.link:focus-visible { box-shadow: inset 0 0 0 2px var(--_focus); }
      th.go, td.go { width: 30px; padding-left: 0; text-align: right; color: var(--_idle); }
      td.go svg { transform: rotate(180deg); vertical-align: -2px; transition: transform var(--_dur-fast) var(--_ease); }
      tr.link:hover td.go, tr.link:focus-visible td.go { color: var(--_accent); }
      tr.link:hover td.go svg { transform: rotate(180deg) translateX(-2px); }

      .nil { color: var(--_idle); }
      .ts, .num { font-family: var(--_mono); font-size: var(--_text-sm); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .prob { display: inline-flex; align-items: center; gap: 8px; }
      .bar { width: 40px; height: 4px; border-radius: var(--_radius-pill); background: var(--_line); overflow: hidden; }
      .bar > span { display: block; height: 100%; border-radius: inherit; background: var(--_accent); }
      .pill { display: inline-flex; align-items: center; gap: 6px; font-size: var(--_text-sm); font-weight: var(--_weight-medium); line-height: 18px; padding: 0 8px 0 7px;
        border-radius: var(--_radius-pill); white-space: nowrap; color: var(--ink); background: var(--soft); }
      .pill i { width: 6px; height: 6px; border-radius: 50%; background: var(--dot); }
      .t-ok { --ink: var(--_status-ok-ink); --soft: var(--_status-ok-soft); --dot: var(--_ok); }
      .t-bad { --ink: var(--_status-fail-ink); --soft: var(--_status-fail-soft); --dot: var(--_bad); }
      .t-warn { --ink: var(--_status-attention-ink); --soft: var(--_status-attention-soft); --dot: var(--_warn); }
      .t-idle { --ink: var(--_muted); --soft: var(--_status-idle-soft); --dot: var(--_idle); }

      footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 10px 7px 14px;
        border-top: 1px solid var(--_line); background: var(--_soft); font-size: var(--_text-sm); color: var(--_muted); }
      .range { font-variant-numeric: tabular-nums; }
      ui-pagination-list { display: flex; align-items: center; gap: 2px; }
      ui-pagination button { min-width: 28px; height: 28px; padding: 0 6px; border: 1px solid transparent; border-radius: var(--_radius-sm); background: transparent;
        color: var(--_ink); font: inherit; font-size: var(--_text-sm); font-variant-numeric: tabular-nums; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
      ui-pagination button:hover { background: var(--_panel); border-color: var(--_line); }
      ui-pagination button[aria-current="page"] { background: var(--_panel); border-color: color-mix(in srgb, var(--_accent) 50%, var(--_line)); color: var(--_accent); font-weight: var(--_weight-semibold); }
      ui-pagination button[aria-disabled="true"] { color: var(--_idle); cursor: default; background: transparent; border-color: transparent; }
      ui-pagination-next svg { transform: rotate(180deg); }
      ui-pagination-ellipsis { display: inline-flex; min-width: 22px; justify-content: center; color: var(--_idle); }

      .empty { padding: var(--_space-8) var(--_space-4); color: var(--_muted); text-align: center; font-size: var(--_text-md); }
    `;
  }

  protected html({ table, title, note }: StageTableData) {
    if (table !== this.#table) {
      this.#table = table;
      this.#page = 1;
    }
    const n = table.rows.length;
    const link = !!table.row_link;
    const head =
      table.columns.map((c) => `<th scope="col" class="${NUMERIC.has(c.key) ? 'n' : ''}">${esc(c.label)}</th>`).join('') +
      (link ? '<th class="go"><span class="sr-only">Open</span></th>' : '');
    const body = n
      ? `<ui-scroll-area type="hover">
          <ui-scroll-area-viewport role="region" aria-label="${esc(title)} rows" tabindex="0">
            <ui-scroll-area-content>
              <table><thead><tr>${head}</tr></thead><tbody>${this.rowsHtml(table)}</tbody></table>
            </ui-scroll-area-content>
          </ui-scroll-area-viewport>
          <ui-scroll-area-scrollbar orientation="vertical"><ui-scroll-area-thumb></ui-scroll-area-thumb></ui-scroll-area-scrollbar>
          <ui-scroll-area-scrollbar orientation="horizontal"><ui-scroll-area-thumb></ui-scroll-area-thumb></ui-scroll-area-scrollbar>
          <ui-scroll-area-corner></ui-scroll-area-corner>
        </ui-scroll-area>
        ${n > PAGE_SIZE ? this.footerHtml(n, title) : ''}`
      : `<div class="empty">No rows yet.</div>`;
    return `<header class="top"><h2>${esc(title)}</h2><span class="count">${n} ${n === 1 ? 'row' : 'rows'}</span></header>
      ${note ? `<p class="note">${esc(note)}</p>` : ''}
      <div class="card">${body}</div>`;
  }

  private rowsHtml(table: StageTable) {
    const link = table.row_link;
    const start = (this.#page - 1) * PAGE_SIZE;
    return table.rows
      .slice(start, start + PAGE_SIZE)
      .map((r, j) => {
        const i = start + j;
        const id = link ? r[link.id_key] : null;
        const clickable = link && id !== null && id !== undefined && id !== '';
        const tds = table.columns
          .map((c) => `<td class="${LONG.has(c.key) ? 'long' : NUMERIC.has(c.key) ? 'n' : ''}">${cell(c.key, r[c.key] ?? null)}</td>`)
          .join('');
        const go = link ? `<td class="go">${clickable ? CHEVRON : ''}</td>` : '';
        return `<tr data-i="${i}" class="${clickable ? 'link' : ''}" ${clickable ? 'tabindex="0"' : ''}>${tds}${go}</tr>`;
      })
      .join('');
  }

  private rangeText(n: number) {
    const a = (this.#page - 1) * PAGE_SIZE + 1;
    return `${a}–${Math.min(n, a + PAGE_SIZE - 1)} of ${n}`;
  }

  private footerHtml(n: number, title: string) {
    return `<footer>
      <span class="range">${this.rangeText(n)}</span>
      <ui-pagination aria-label="${esc(title)} pages" total="${n}" page-size="${PAGE_SIZE}" default-page="${this.#page}" siblings="1">
        <ui-pagination-list>
          <ui-pagination-item><ui-pagination-previous><button type="button">${CHEVRON}<span class="sr-only">Previous page</span></button></ui-pagination-previous></ui-pagination-item>
          <template><ui-pagination-item><ui-pagination-link><button type="button"></button></ui-pagination-link></ui-pagination-item></template>
          <template data-ellipsis><ui-pagination-item><ui-pagination-ellipsis>…</ui-pagination-ellipsis></ui-pagination-item></template>
          <ui-pagination-item><ui-pagination-next><button type="button"><span class="sr-only">Next page</span>${CHEVRON}</button></ui-pagination-next></ui-pagination-item>
        </ui-pagination-list>
      </ui-pagination>
    </footer>`;
  }

  protected wire({ table }: StageTableData) {
    this.wireRows(table);
    this.root.querySelector('ui-pagination')?.addEventListener('pagechange', (e) => {
      const page = (e as CustomEvent<{ value: number }>).detail.value;
      if (page === this.#page) return;
      this.#page = page;
      this.root.querySelector('tbody')!.innerHTML = this.rowsHtml(table);
      this.root.querySelector('.range')!.textContent = this.rangeText(table.rows.length);
      this.root.querySelector('ui-scroll-area-viewport')?.scrollTo({ top: 0 });
      this.wireRows(table);
    });
  }

  private wireRows(table: StageTable) {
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
