// <wr-climb-bars>: Jev's per-principle pass probabilities for one variant, as
// bars with a threshold tick. Bars grow from zero when the element is shown.
//   data:   { judgements: JevJudgement[]; principles: { key; kind; threshold }[] }
//   emits:  nothing

import type { JevJudgement } from '../../../src/shared/learning';
import { WrElement, define, esc } from '../loop/element';

export type ClimbBarsData = {
  judgements: JevJudgement[];
  principles: { key: string; kind: 'preference' | 'hard_rule'; threshold: number }[];
};

class ClimbBars extends WrElement<ClimbBarsData> {
  protected css() {
    return `
      :host { display: block; }
      .row { display: grid; grid-template-columns: 112px 1fr 34px; align-items: center; gap: 6px; font-size: 11.5px; line-height: 1.6; }
      .k { font-family: var(--_mono); color: var(--_muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .k.hard { color: var(--_bad); }
      .track { position: relative; height: 7px; border-radius: 4px; background: var(--_soft); }
      .fill { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--_ok); animation: grow .7s cubic-bezier(.2,.8,.2,1) both; animation-delay: var(--d, 0s); }
      .fail .fill { background: var(--_bad); }
      .tick { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--_ink); opacity: .55; }
      .v { font-family: var(--_mono); text-align: right; }
      .fail .v { color: var(--_bad); }
      @keyframes grow { from { width: 0; } }
      :host([still]) .fill { animation: none; }
    `;
  }

  protected html(d: ClimbBarsData) {
    return d.principles
      .map((p, i) => {
        const j = d.judgements.find((x) => x.principle_key === p.key);
        if (!j) return '';
        return `<div class="row ${j.passed ? 'pass' : 'fail'}" title="${esc(p.key)}: P(pass) ${j.probability.toFixed(2)}, threshold ${p.threshold.toFixed(2)}">
          <span class="k ${p.kind === 'hard_rule' ? 'hard' : ''}">${esc(p.key)}</span>
          <span class="track"><span class="fill" style="width:${(j.probability * 100).toFixed(1)}%;--d:${(i * 0.08).toFixed(2)}s"></span><span class="tick" style="left:${(p.threshold * 100).toFixed(1)}%"></span></span>
          <span class="v">${j.probability.toFixed(2)}</span>
        </div>`;
      })
      .join('');
  }
}

define('wr-climb-bars', ClimbBars);
