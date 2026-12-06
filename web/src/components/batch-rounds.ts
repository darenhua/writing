// <wr-batch-rounds>: the eval rounds of one reflection batch. Per round, the
// suite pass rate of the active playbook (baseline) against the candidate,
// then the same per principle; a principle dropping past the gate's limit is
// marked.
//   data:   { rounds: BatchDetail['rounds']; maxDropPts: number }
//   emits:  nothing

import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct } from '../loop/element';

export type BatchRoundsData = { rounds: BatchDetail['rounds']; maxDropPts: number };

const bar = (cls: string, v: number, delay: number) =>
  `<span class="track"><span class="fill ${cls}" style="width:${(v * 100).toFixed(1)}%;animation-delay:${delay.toFixed(2)}s"></span></span><span class="v">${pct(v)}</span>`;

class BatchRounds extends WrElement<BatchRoundsData> {
  protected css() {
    return `
      :host { display: block; }
      .rounds { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 10px; }
      .round { border: 1px solid var(--_line); border-radius: 10px; padding: 10px 12px; background: var(--_panel); }
      h4 { margin: 0 0 8px; font-size: 13px; }
      .row { display: grid; grid-template-columns: 96px 1fr 40px; gap: 6px; align-items: center; font-size: 12px; line-height: 1.7; }
      .row .k { color: var(--_muted); font-family: var(--_mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .track { height: 8px; border-radius: 4px; background: var(--_soft); position: relative; }
      .fill { position: absolute; inset: 0 auto 0 0; border-radius: 4px; animation: grow .8s cubic-bezier(.2,.8,.2,1) both; }
      .fill.base { background: var(--_idle); }
      .fill.cand { background: var(--_accent); }
      .v { font-family: var(--_mono); text-align: right; }
      .overall .k { font-weight: 650; color: var(--_ink); font-family: inherit; }
      .pp { margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--_line); }
      .pr { display: grid; grid-template-columns: 96px 1fr 1fr 64px; gap: 6px; align-items: center; font-size: 11.5px; line-height: 1.6; }
      .pr .k { font-family: var(--_mono); color: var(--_muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .mini { height: 6px; border-radius: 3px; background: var(--_soft); position: relative; }
      .mini .fill { animation-duration: .6s; }
      .d { font-family: var(--_mono); text-align: right; }
      .d.drop { color: var(--_bad); font-weight: 650; }
      .d.up { color: var(--_ok); }
      .legend { display: flex; gap: 14px; font-size: 12px; color: var(--_muted); margin-bottom: 8px; }
      .sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
      .empty { color: var(--_muted); font-size: 13px; }
      @keyframes grow { from { width: 0; } }
    `;
  }

  protected html({ rounds, maxDropPts }: BatchRoundsData) {
    if (!rounds.length) return `<div class="empty">No eval rounds yet.</div>`;
    const cards = rounds
      .map((r, ri) => {
        const d0 = ri * 0.35;
        const pp = Object.entries(r.by_principle)
          .map(([k, v]) => {
            const cand = v.total ? v.passed / v.total : 0;
            const base = v.baseline !== undefined && v.total ? v.baseline / v.total : null;
            const delta = base === null ? null : Math.round((cand - base) * 100);
            const cls = delta === null ? '' : delta < -maxDropPts ? 'drop' : delta > 0 ? 'up' : '';
            return `<div class="pr" title="${esc(k)}: candidate ${v.passed}/${v.total}${base === null ? '' : `, baseline ${v.baseline}/${v.total}`}">
              <span class="k">${esc(k)}</span>
              <span class="mini"><span class="fill base" style="width:${((base ?? 0) * 100).toFixed(1)}%;animation-delay:${d0}s"></span></span>
              <span class="mini"><span class="fill cand" style="width:${(cand * 100).toFixed(1)}%;animation-delay:${d0 + 0.15}s"></span></span>
              <span class="d ${cls}">${delta === null ? '' : `${delta > 0 ? '+' : ''}${delta} pts`}</span>
            </div>`;
          })
          .join('');
        return `<div class="round">
          <h4>Round ${r.round}</h4>
          <div class="row overall"><span class="k">baseline</span>${bar('base', r.baseline_pass_rate, d0)}</div>
          <div class="row overall"><span class="k">candidate</span>${bar('cand', r.pass_rate, d0 + 0.15)}</div>
          <div class="pp">${pp}</div>
        </div>`;
      })
      .join('');
    return `<div class="legend"><span><i class="sw" style="background:var(--_idle)"></i>baseline (active playbook)</span><span><i class="sw" style="background:var(--_accent)"></i>candidate</span><span>drop &gt; ${maxDropPts} pts fails the gate</span></div>
      <div class="rounds">${cards}</div>`;
  }
}

define('wr-batch-rounds', BatchRounds);
