// <wr-spark-chart>: a small line chart of one metric by playbook version
// (suite pass rate, mean Jev score). The line draws itself in; the last value
// and the first-to-last change sit beside it.
//   data:   { label: string; points: { x: string; y: number; note?: string }[]; format: 'pct' | 'num' }
//   emits:  nothing

import { WrElement, define, esc, reducedMotion } from '../loop/element';

export type SparkData = { label: string; points: { x: string; y: number; note?: string }[]; format: 'pct' | 'num' };

const W = 260;
const H = 70;
const PAD = 8;

class SparkChart extends WrElement<SparkData> {
  protected css() {
    return `
      :host { display: block; }
      .box { border: 1px solid var(--_line); border-radius: 12px; padding: 10px 14px; background: var(--_panel); }
      .top { display: flex; justify-content: space-between; align-items: baseline; }
      .label { font-size: 12px; color: var(--_muted); text-transform: uppercase; letter-spacing: .06em; }
      .val { font-size: 22px; font-weight: 700; }
      .delta { font: 12px var(--_mono); color: var(--_ok); margin-left: 6px; }
      .delta.down { color: var(--_bad); }
      svg { width: 100%; height: auto; display: block; overflow: visible; margin-top: 4px; }
      .area { fill: color-mix(in srgb, var(--_accent) 12%, transparent); }
      .line { fill: none; stroke: var(--_accent); stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; stroke-dasharray: 1000; animation: draw 1.4s ease-out both; }
      .dot { fill: var(--_panel); stroke: var(--_accent); stroke-width: 2; }
      .dot.last { fill: var(--_accent); }
      .x { font-size: 10.5px; fill: var(--_muted); text-anchor: middle; font-family: var(--_mono); }
      @keyframes draw { from { stroke-dashoffset: 1000; } to { stroke-dashoffset: 0; } }
      .still .line { animation: none; stroke-dasharray: none; }
      .empty { color: var(--_muted); font-size: 13px; }
    `;
  }

  protected html(d: SparkData) {
    const f = (v: number) => (d.format === 'pct' ? `${Math.round(v * 100)}%` : v.toFixed(2));
    if (!d.points.length) return `<div class="box"><div class="label">${esc(d.label)}</div><div class="empty">No data yet.</div></div>`;
    const ys = d.points.map((p) => p.y);
    const lo = Math.min(...ys) - 0.05;
    const hi = Math.max(...ys) + 0.02;
    const xOf = (i: number) => PAD + (d.points.length === 1 ? (W - 2 * PAD) / 2 : (i * (W - 2 * PAD)) / (d.points.length - 1));
    const yOf = (v: number) => H - PAD - ((v - lo) / Math.max(1e-6, hi - lo)) * (H - 2 * PAD);
    const pts = d.points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.y).toFixed(1)}`);
    const first = d.points[0]!.y;
    const last = d.points.at(-1)!.y;
    const diff = last - first;
    const deltaTxt = d.format === 'pct' ? `${diff >= 0 ? '+' : ''}${Math.round(diff * 100)} pts` : `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`;
    const dots = d.points
      .map(
        (p, i) => `<circle class="dot ${i === d.points.length - 1 ? 'last' : ''}" cx="${xOf(i).toFixed(1)}" cy="${yOf(p.y).toFixed(1)}" r="3.5"><title>${esc(p.x)}: ${f(p.y)}${p.note ? ` (${esc(p.note)})` : ''}</title></circle>
          <text class="x" x="${xOf(i).toFixed(1)}" y="${H + 12}">${esc(p.x)}</text>`,
      )
      .join('');
    return `<div class="box ${reducedMotion() ? 'still' : ''}">
      <div class="top"><span class="label">${esc(d.label)}</span><span><span class="val">${f(last)}</span>${d.points.length > 1 ? `<span class="delta ${diff < 0 ? 'down' : ''}">${deltaTxt}</span>` : ''}</span></div>
      <svg viewBox="0 0 ${W} ${H + 16}">
        <polygon class="area" points="${xOf(0).toFixed(1)},${H - PAD} ${pts.join(' ')} ${xOf(d.points.length - 1).toFixed(1)},${H - PAD}"/>
        <polyline class="line" points="${pts.join(' ')}"/>
        ${dots}
      </svg>
    </div>`;
  }
}

define('wr-spark-chart', SparkChart);
