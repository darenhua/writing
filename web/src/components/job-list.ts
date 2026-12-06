// <wr-job-list>: one row per learning job (a story whose edits teach the
// playbook). The action on the right follows the job's status:
//   waiting            countdown to due_at; hover or focus offers "Start now"
//   queued / running   disabled "Improving writing…"
//   merged / abandoned "Details" → /evals/<batch_id>
// The countdown ticks in place once a second; a poll that brings the same
// jobs back only patches times, so hover and focus survive it.
//   data:   JobsView
//   emits:  'wr-job-start' { clarification_id, waitUntil(p) }  (bubbles, composed)
//           'wr-job-due'   { clarification_id }  when a countdown crosses zero

import '@ui-sdk/web/button';
import type { JobsView, LearningJob } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

/** Postgres text ("2026-12-05 10:00:00.123+00") or ISO, to epoch ms. */
export function parseTime(t: string | null | undefined): number {
  if (!t) return NaN;
  let s = t.trim().replace(' ', 'T');
  s = s.replace(/([+-]\d\d)$/, '$1:00').replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
  if (!/(Z|[+-]\d\d:\d\d)$/.test(s)) s += 'Z';
  return Date.parse(s);
}

/** Internal link that keeps ?data= and ?user=, so a fixtures demo stays one. */
export function keepQuery(path: string): string {
  const q = new URLSearchParams(location.search);
  const keep = ['data', 'user'].filter((k) => q.has(k)).map((k) => `${k}=${encodeURIComponent(q.get(k)!)}`);
  return keep.length ? `${path}${path.includes('?') ? '&' : '?'}${keep.join('&')}` : path;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const signature = (d: JobsView) => d.jobs.map((j) => [j.key, j.status, j.batch_id, j.adjustments, j.merged_version, j.story_title].join('|')).join('\n');

type Ticker = { key: string; cid: number; due: number; span: number; fired: boolean; btn: HTMLElement; ui: HTMLElement & { disabled: boolean }; time: HTMLElement; fill: HTMLElement };

class JobList extends WrElement<JobsView> {
  #sig: string | null = null;
  #offset = 0; // server clock minus local clock
  #timer: ReturnType<typeof setInterval> | null = null;
  #tickers: Ticker[] = [];

  protected update() {
    const d = this.data;
    if (d) this.#offset = (parseTime(d.now) || Date.now()) - Date.now();
    const sig = d ? signature(d) : null;
    if (d && sig === this.#sig && this.#tickers.length === d.jobs.filter((j) => j.status === 'waiting').length) {
      // Same rows: refresh due times in place and keep the DOM (hover, focus, pending).
      for (const t of this.#tickers) {
        const j = d.jobs.find((x) => x.key === t.key);
        if (j) Object.assign(t, this.#times(j, d));
      }
      this.#tick();
      return;
    }
    this.#sig = sig;
    super.update();
  }

  protected teardown() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#tickers = [];
  }

  #times(j: LearningJob, d: JobsView) {
    const due = parseTime(j.due_at);
    const span = due - parseTime(j.created_at);
    return { due, span: span > 0 ? span : d.auto_start_ms };
  }

  protected css() {
    return `
      :host { display: block; }
      ul { list-style: none; margin: 0; padding: 0; border: 1px solid var(--_line); border-radius: var(--_radius-md); background: var(--_panel); }
      li { display: flex; align-items: center; gap: var(--_space-4); padding: var(--_space-3) var(--_space-4); }
      li + li { border-top: 1px solid var(--_line); }
      .info { flex: 1; min-width: 0; display: grid; gap: 2px; }
      .title { font-weight: var(--_weight-semibold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .meta { display: flex; gap: var(--_space-2); font-size: var(--_text-sm); color: var(--_muted); }
      .st { font-family: var(--_mono); }
      .st.merged { color: var(--_status-ok-ink); }
      .st.abandoned { color: var(--_faint); }
      .empty { margin: 0; padding: var(--_space-3) var(--_space-4); color: var(--_muted); font-size: var(--_text-sm); border: 1px dashed var(--_line); border-radius: var(--_radius-md); }

      [data-slot="button"] { position: relative; overflow: hidden; display: inline-grid; align-items: center; min-width: 250px; padding: 7px var(--_space-3);
        border-radius: var(--_radius-sm); border: 1px solid transparent; font-size: var(--_text-sm); font-weight: var(--_weight-semibold);
        text-align: left; text-decoration: none; cursor: pointer; white-space: nowrap; }
      .lbl { grid-area: 1 / 1; position: relative; display: flex; justify-content: space-between; gap: var(--_space-3); }
      .time { font-family: var(--_mono); font-variant-numeric: tabular-nums; }

      /* Waiting: the soft fill is the time left; hover or focus shades it in the accent. */
      .cd { background: var(--_panel); border-color: var(--_line-strong); color: var(--_accent-ink); }
      .cd .fill { position: absolute; inset: 0 auto 0 0; background: var(--_accent-soft); }
      .cd .hov, .cd .due { visibility: hidden; }
      .cd:is(:hover, :focus-visible):not([data-disabled], [data-pending], [data-state="due"]) { background: var(--_accent); border-color: var(--_accent); color: var(--_on-accent); }
      .cd:is(:hover, :focus-visible):not([data-disabled], [data-pending], [data-state="due"]) .fill { visibility: hidden; }
      .cd:is(:hover, :focus-visible):not([data-disabled], [data-pending], [data-state="due"]) .idle { visibility: hidden; }
      .cd:is(:hover, :focus-visible):not([data-disabled], [data-pending], [data-state="due"]) .hov { visibility: visible; }
      .cd:is([data-pending], [data-state="due"]) { cursor: default; color: var(--_muted); }
      .cd:is([data-pending], [data-state="due"]) .fill { visibility: hidden; }
      .cd:is([data-pending], [data-state="due"]) .idle { visibility: hidden; }
      .cd:is([data-pending], [data-state="due"]) .due { visibility: visible; }

      .busy { background: var(--_soft); border-color: var(--_line); color: var(--_muted); cursor: not-allowed; }
      .primary { background: var(--_accent); color: var(--_on-accent); justify-content: center; text-align: center; }
      .primary:hover { background: var(--_accent-ink); }
      .primary .lbl { justify-content: center; }
    `;
  }

  protected empty() {
    return '';
  }

  protected html(d: JobsView) {
    if (!d.jobs.length) return '<p class="empty">No edits to learn from yet.</p>';
    return `<ul>${d.jobs.map((j) => this.#row(j)).join('')}</ul>`;
  }

  #row(j: LearningJob) {
    const status =
      j.status === 'merged'
        ? `<span class="st merged">v${j.base_version ?? '?'} → v${j.merged_version ?? '?'}</span>`
        : j.status === 'abandoned'
          ? '<span class="st abandoned">Not kept</span>'
          : j.status === 'queued'
            ? '<span class="st">Queued</span>'
            : '';
    return `<li data-key="${esc(j.key)}">
      <div class="info"><span class="title" title="${esc(j.story_title)}">${esc(j.story_title)}</span>
        <span class="meta"><span>${plural(j.adjustments, 'adjustment')}</span>${status}</span></div>
      <div class="act">${this.#action(j)}</div>
    </li>`;
  }

  #action(j: LearningJob) {
    if (j.status === 'waiting') {
      return `<ui-button pending-announcement="Starting" data-cid="${j.clarification_id}"><button class="cd">
        <span class="fill"></span>
        <span class="lbl idle"><span>▶ Learn from adjustments</span><span class="time"></span></span>
        <span class="lbl hov"><span>▶ Start now</span></span>
        <span class="lbl due"><span>Starting…</span></span>
      </button></ui-button>`;
    }
    if (j.status === 'queued' || j.status === 'running') {
      return `<ui-button disabled focusable-when-disabled><button class="busy"><span class="lbl"><span>Improving writing…</span></span></button></ui-button>`;
    }
    if (j.batch_id === null) return '';
    return `<ui-button><a class="primary" href="${esc(keepQuery(`/evals/${j.batch_id}`))}"><span class="lbl"><span>Details</span></span></a></ui-button>`;
  }

  protected wire(d: JobsView) {
    this.#tickers = [];
    for (const j of d.jobs) {
      if (j.status !== 'waiting') continue;
      const li = this.root.querySelector<HTMLElement>(`li[data-key="${CSS.escape(j.key)}"]`)!;
      const ui = li.querySelector<HTMLElement & { disabled: boolean }>('ui-button')!;
      const t: Ticker = {
        key: j.key,
        cid: j.clarification_id,
        ...this.#times(j, d),
        fired: false,
        btn: li.querySelector<HTMLElement>('button')!,
        ui,
        time: li.querySelector<HTMLElement>('.time')!,
        fill: li.querySelector<HTMLElement>('.fill')!,
      };
      // Already past due when drawn: show "Starting…" but don't announce a crossing.
      t.fired = !(t.due - this.#now() > 0);
      ui.addEventListener('action', (e) => {
        const detail = (e as CustomEvent<{ waitUntil(p: Promise<unknown>): void }>).detail;
        this.emit('wr-job-start', { clarification_id: t.cid, waitUntil: (p: Promise<unknown>) => detail.waitUntil(p) });
      });
      this.#tickers.push(t);
    }
    this.#tick();
    if (this.#tickers.length) this.#timer = setInterval(() => this.#tick(), 1000);
  }

  #now() {
    return Date.now() + this.#offset;
  }

  #tick() {
    const now = this.#now();
    for (const t of this.#tickers) {
      const left = Number.isFinite(t.due) ? t.due - now : 0;
      t.time.textContent = clock(left);
      t.fill.style.width = `${Math.max(0, Math.min(100, (left / t.span) * 100)).toFixed(2)}%`;
      if (left > 0) continue;
      if (t.btn.getAttribute('data-state') !== 'due') {
        t.btn.setAttribute('data-state', 'due');
        t.ui.setAttribute('focusable-when-disabled', '');
        t.ui.disabled = true;
      }
      if (!t.fired) {
        t.fired = true;
        this.emit('wr-job-due', { clarification_id: t.cid });
      }
    }
  }
}

define('wr-job-list', JobList);

export type JobStartDetail = { clarification_id: number; waitUntil?: (p: Promise<unknown>) => void };
