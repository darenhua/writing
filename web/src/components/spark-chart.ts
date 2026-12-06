// <wr-spark-chart>: a small line chart of one metric by playbook version
// (suite pass rate, mean Jev score). The line draws itself in; the last value
// and a first-to-last delta badge sit above it. Each point opens a ui-sdk
// hover card with its value, the change from the previous version, and its note.
//   data:   { label: string; points: { x: string; y: number; note?: string }[]; format: 'pct' | 'num' }
//   emits:  nothing

import '@ui-sdk/web/hover-card';
import { WrElement, define, esc, reducedMotion } from '../loop/element';

export type SparkData = { label: string; points: { x: string; y: number; note?: string }[]; format: 'pct' | 'num' };

const MAX_X_LABELS = 8;

type HoverApi = { open(o?: { payload?: unknown }): Promise<unknown>; close(): boolean };

function niceStep(raw: number) {
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function scale(ys: number[], format: SparkData['format']) {
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  const span = hi - lo || (format === 'pct' ? 0.1 : Math.max(0.1, Math.abs(hi) * 0.1));
  lo -= span * 0.2;
  hi += span * 0.2;
  if (format === 'pct') {
    lo = Math.max(0, lo);
    hi = Math.min(1, hi);
  }
  const step = format === 'pct' ? 0.05 : niceStep((hi - lo) / 2);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  if (hi - lo < 1e-9) hi = lo + step;
  // An even number of steps puts the middle gridline on a round value.
  if (Math.round((hi - lo) / step) % 2) {
    if (lo - step >= (format === 'pct' ? 0 : -Infinity)) lo -= step;
    else hi += step;
  }
  return { lo, hi };
}

class SparkChart extends WrElement<SparkData> {
  protected css() {
    return `
      :host { display: block; }
      .box {
        border: 1px solid var(--_line); border-radius: var(--_radius-lg); background: var(--_panel);
        box-shadow: var(--_shadow-sm); padding: var(--_space-3) var(--_space-4);
      }
      .top { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--_space-3); }
      p { margin: 0; }
      .label {
        font-size: var(--_text-xs); font-weight: var(--_weight-semibold); color: var(--_muted);
        text-transform: uppercase; letter-spacing: var(--_tracking-caps); line-height: var(--_leading-tight);
        margin-top: 2px;
      }
      .sub { font-size: var(--_text-xs); color: var(--_faint); margin-top: 3px; }
      .figure { display: flex; align-items: center; gap: var(--_space-2); flex: none; }
      .val {
        font-size: var(--_text-2xl); font-weight: var(--_weight-bold); line-height: 1;
        font-variant-numeric: tabular-nums; letter-spacing: -.01em;
      }
      .delta {
        display: inline-flex; align-items: center; gap: 3px; padding: 3px var(--_space-2);
        border-radius: var(--_radius-pill); font-size: var(--_text-sm); font-weight: var(--_weight-semibold);
        line-height: 1; font-variant-numeric: tabular-nums; white-space: nowrap;
        background: var(--_status-idle-soft); color: var(--_muted);
      }
      .delta.up { background: var(--_status-ok-soft); color: var(--_status-ok-ink); }
      .delta.down { background: var(--_status-fail-soft); color: var(--_status-fail-ink); }
      .delta svg { width: 8px; height: 8px; fill: currentColor; }

      .chart { display: grid; grid-template-columns: auto 1fr; column-gap: var(--_space-2); margin-top: var(--_space-3); }
      .yaxis { position: relative; height: 84px; font: var(--_text-xs) / 1 var(--_mono); color: var(--_faint); text-align: right; min-width: 3ch; }
      .yaxis span { position: absolute; right: 0; transform: translateY(-50%); font-variant-numeric: tabular-nums; }
      .plot { position: relative; height: 84px; }
      .plot > svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
      .grid { stroke: var(--_line); stroke-width: 1; stroke-dasharray: 2 3; vector-effect: non-scaling-stroke; }
      .grid.base { stroke-dasharray: none; stroke: var(--_line-strong); }
      .area { fill: url(#fade); }
      .line { fill: none; stroke: var(--_accent); stroke-width: 2.25; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
      .draw { animation: reveal 1.1s var(--_ease) both; }
      @keyframes reveal { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
      .still .draw { animation: none; }

      ui-hover-card-trigger { position: absolute; top: 0; bottom: 0; display: block; transform: translateX(-50%); }
      .col { position: absolute; inset: 0; display: block; color: inherit; text-decoration: none; cursor: default; }
      .col::before {
        content: ''; position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; transform: translateX(-.5px);
        background: var(--_line-strong); opacity: 0; transition: opacity var(--_dur-fast) var(--_ease);
      }
      .dot {
        position: absolute; left: 50%; width: 9px; height: 9px; border-radius: 50%;
        transform: translate(-50%, -50%); background: var(--_panel); border: 2px solid var(--_accent);
        transition: width var(--_dur-fast) var(--_ease), height var(--_dur-fast) var(--_ease);
      }
      .last .dot { background: var(--_accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--_accent) 18%, transparent); }
      .col:hover::before, .col[data-open]::before, .col:focus-visible::before { opacity: 1; }
      .col:hover .dot, .col[data-open] .dot, .col:focus-visible .dot { width: 12px; height: 12px; }
      .col:focus-visible { box-shadow: none; }
      .col:focus-visible .dot { box-shadow: var(--_focus-ring); }

      .xaxis { grid-column: 2; position: relative; height: 16px; margin-top: var(--_space-1); font: var(--_text-xs) / 1 var(--_mono); color: var(--_faint); }
      .xaxis span { position: absolute; top: 4px; transform: translateX(-50%); white-space: nowrap; }
      .xaxis span.first { transform: none; }
      .xaxis span.end { transform: translateX(-100%); }

      ui-hover-card-content {
        min-width: 150px; max-width: 240px; padding: var(--_space-2) var(--_space-3);
        background: var(--_panel); color: var(--_ink); border: 1px solid var(--_line);
        border-radius: var(--_radius-md); box-shadow: var(--_shadow-lg);
        font-size: var(--_text-sm); line-height: var(--_leading-tight);
        transform-origin: var(--transform-origin);
        transition: opacity var(--_dur-fast) var(--_ease), scale var(--_dur-fast) var(--_ease);
      }
      ui-hover-card-content:is([data-starting-style], [data-ending-style]) { opacity: 0; scale: .96; }
      .tip-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--_space-3); }
      .tip-x { font-family: var(--_mono); color: var(--_muted); }
      .tip-y { font-size: var(--_text-lg); font-weight: var(--_weight-bold); font-variant-numeric: tabular-nums; }
      .tip-d { margin-top: var(--_space-1); font-variant-numeric: tabular-nums; color: var(--_muted); }
      .tip-d.up { color: var(--_status-ok-ink); }
      .tip-d.down { color: var(--_status-fail-ink); }
      .tip-n { margin-top: var(--_space-1); color: var(--_muted); }

      .empty { color: var(--_muted); font-size: var(--_text-md); margin-top: var(--_space-2); }
    `;
  }

  #fmt(d: SparkData, v: number) {
    return d.format === 'pct' ? `${Math.round(v * 100)}%` : v.toFixed(2);
  }

  #delta(d: SparkData, diff: number) {
    const r = d.format === 'pct' ? Math.round(diff * 100) : Math.round(diff * 100) / 100;
    const dir = r > 0 ? 'up' : r < 0 ? 'down' : 'flat';
    const sign = r > 0 ? '+' : r < 0 ? '−' : '±';
    const mag = d.format === 'pct' ? `${Math.abs(r)} pts` : Math.abs(r).toFixed(2);
    return { dir, text: `${sign}${mag}` };
  }

  protected html(d: SparkData) {
    const n = d.points.length;
    if (!n) return `<div class="box"><p class="label">${esc(d.label)}</p><p class="empty">No data yet.</p></div>`;

    const { lo, hi } = scale(d.points.map((p) => p.y), d.format);
    const xPct = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
    const yPct = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
    const pts = d.points.map((p, i) => `${xPct(i).toFixed(2)},${yPct(p.y).toFixed(2)}`).join(' ');
    const first = d.points[0]!;
    const last = d.points[n - 1]!;
    const delta = n > 1 ? this.#delta(d, last.y - first.y) : null;
    const arrow =
      delta?.dir === 'up'
        ? '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1l4.5 8h-9z"/></svg>'
        : delta?.dir === 'down'
          ? '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 9L.5 1h9z"/></svg>'
          : '';

    const ticks = [hi, (lo + hi) / 2, lo];
    const yTicks = ticks.map((v) => `<span style="top:${yPct(v).toFixed(2)}%">${this.#fmt(d, v)}</span>`).join('');
    const grid = ticks
      .map((v, i) => {
        const y = yPct(v).toFixed(2);
        return `<line class="grid ${i === 2 ? 'base' : ''}" x1="0" x2="100" y1="${y}" y2="${y}"/>`;
      })
      .join('');

    const every = Math.ceil(n / MAX_X_LABELS);
    const xLabels = d.points
      .map((p, i) => {
        const isLast = i === n - 1;
        if (!isLast && (i % every !== 0 || n - 1 - i < every)) return '';
        const edge = n > 1 && i === 0 ? 'first' : n > 1 && isLast ? 'end' : '';
        return `<span class="${edge}" style="left:${xPct(i).toFixed(2)}%">${esc(p.x)}</span>`;
      })
      .join('');

    const colW = n === 1 ? 100 : 100 / (n - 1);
    const cols = d.points
      .map((p, i) => {
        const before = d.points[i - 1];
        const prev = before ? this.#delta(d, p.y - before.y) : null;
        const name = `${p.x}: ${this.#fmt(d, p.y)}${prev && before ? `, ${prev.text} from ${before.x}` : ''}${p.note ? `, ${p.note}` : ''}`;
        return `<ui-hover-card-trigger for="tip" payload="${i}" style="left:${xPct(i).toFixed(2)}%;width:${colW.toFixed(2)}%">
          <a class="col ${i === n - 1 ? 'last' : ''}" href="#${esc(p.x)}" aria-label="${esc(name)}"><span class="dot" style="top:${yPct(p.y).toFixed(2)}%"></span></a>
        </ui-hover-card-trigger>`;
      })
      .join('');

    return `<div class="box ${reducedMotion() ? 'still' : ''}">
      <div class="top">
        <div>
          <p class="label">${esc(d.label)}</p>
          ${last.note ? `<p class="sub">${esc(last.x)} · ${esc(last.note)}</p>` : ''}
        </div>
        <div class="figure">
          <span class="val">${this.#fmt(d, last.y)}</span>
          ${delta ? `<span class="delta ${delta.dir}" title="Change from ${esc(first.x)} to ${esc(last.x)}">${arrow}${delta.text}</span>` : ''}
        </div>
      </div>
      <div class="chart">
        <div class="yaxis" aria-hidden="true">${yTicks}</div>
        <div class="plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style="stop-color: var(--_accent); stop-opacity: .2"/>
              <stop offset="1" style="stop-color: var(--_accent); stop-opacity: 0"/>
            </linearGradient></defs>
            ${grid}
            <g class="draw">
              ${n > 1 ? `<polygon class="area" points="0,100 ${pts} 100,100"/><polyline class="line" points="${pts}"/>` : ''}
            </g>
          </svg>
          ${cols}
          <ui-hover-card id="tip" delay="80" close-delay="120">
            <ui-hover-card-content hidden side="top" side-offset="10" collision-padding="8">
              <div class="tip"></div>
            </ui-hover-card-content>
          </ui-hover-card>
        </div>
        <div class="xaxis" aria-hidden="true">${xLabels}</div>
      </div>
    </div>`;
  }

  protected wire(d: SparkData) {
    const tip = this.root.querySelector<HTMLElement>('.tip');
    const content = this.root.querySelector('ui-hover-card-content') as (HTMLElement & { anchor?: Element | null }) | null;
    const dots = this.root.querySelectorAll<HTMLElement>('.dot');
    this.root.querySelector('ui-hover-card')?.addEventListener('payloadchange', (e) => {
      const i = Number((e as CustomEvent<{ value: unknown }>).detail.value);
      const p = d.points[i];
      if (!p || !tip) return;
      if (content && dots[i]) content.anchor = dots[i];
      const before = d.points[i - 1];
      const prev = before ? this.#delta(d, p.y - before.y) : null;
      tip.innerHTML = `<div class="tip-head"><span class="tip-x">${esc(p.x)}</span><span class="tip-y">${this.#fmt(d, p.y)}</span></div>
        ${prev && before ? `<div class="tip-d ${prev.dir}">${prev.text} from ${esc(before.x)}</div>` : '<div class="tip-d">First version</div>'}
        ${p.note ? `<div class="tip-n">${esc(p.note)}</div>` : ''}`;
    });
    // ui-sdk's hover card doesn't open on keyboard focus inside a shadow root (pointer works), so drive it here.
    const api = (this.root.querySelector('ui-hover-card') as (HTMLElement & { api?: HoverApi }) | null)?.api;
    this.root.querySelectorAll<HTMLAnchorElement>('a.col').forEach((a, i) => {
      a.addEventListener('click', (e) => e.preventDefault());
      a.addEventListener('focus', () => {
        if (a.matches(':focus-visible')) void api?.open({ payload: String(i) });
      });
      a.addEventListener('blur', () => api?.close());
      a.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') api?.close();
      });
    });
  }
}

define('wr-spark-chart', SparkChart);
