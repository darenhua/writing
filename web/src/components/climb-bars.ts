// <wr-climb-bars>: Jev's per-principle pass probabilities for one variant, as
// ui-sdk meters with a threshold tick. Bars grow from zero when the element is shown.
//   data:   { judgements: JevJudgement[]; principles: { key; kind; threshold }[] }
//   emits:  nothing

import '@ui-sdk/web/meter';
import type { UiMeterElement } from '@ui-sdk/web';
import type { JevJudgement } from '../../../src/shared/learning';
import { WrElement, define, esc } from '../loop/element';

export type ClimbBarsData = {
  judgements: JevJudgement[];
  principles: { key: string; kind: 'preference' | 'hard_rule'; threshold: number }[];
};

const TWO = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

class ClimbBars extends WrElement<ClimbBarsData> {
  protected css() {
    return `
      :host { display: block; }
      .rows { display: grid; gap: var(--_space-1); }
      ui-meter { display: grid; grid-template-columns: minmax(0, 118px) 1fr 34px; align-items: center; gap: var(--_space-2); font-size: var(--_text-xs); line-height: var(--_leading); }
      ui-meter-label { font-family: var(--_mono); color: var(--_muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      ui-meter-label .gate { color: var(--_status-fail); }
      ui-meter-track { position: relative; display: block; height: 6px; border-radius: var(--_radius-pill); background: var(--_status-idle-soft); }
      ui-meter-indicator { position: absolute; inset: 0 auto 0 0; display: block; border-radius: inherit; background: var(--_status-ok);
        animation: grow .75s var(--_ease) both; animation-delay: var(--d, 0s); }
      .fail ui-meter-indicator { background: var(--_status-fail); }
      .tick { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; border-radius: 1px; background: var(--_ink); opacity: .5; }
      ui-meter-value { font-family: var(--_mono); text-align: right; font-variant-numeric: tabular-nums; color: var(--_ink); }
      .fail ui-meter-value { color: var(--_status-fail-ink); }
      @keyframes grow { from { width: 0; } }
      :host([still]) ui-meter-indicator { animation: none; }
    `;
  }

  protected html(d: ClimbBarsData) {
    const rows = d.principles
      .map((p, i) => {
        const j = d.judgements.find((x) => x.principle_key === p.key);
        if (!j) return '';
        return `<ui-meter class="${j.passed ? 'pass' : 'fail'}" min="0" max="1" value="${j.probability}" data-key="${esc(p.key)}"
            title="${esc(p.key)}: P(pass) ${j.probability.toFixed(2)}, threshold ${p.threshold.toFixed(2)}" style="--d:${(i * 0.08).toFixed(2)}s">
          <ui-meter-label>${p.kind === 'hard_rule' ? '<span class="gate" aria-hidden="true">● </span>' : ''}${esc(p.key)}</ui-meter-label>
          <ui-meter-track><ui-meter-indicator></ui-meter-indicator><span class="tick" aria-hidden="true" style="left:${(p.threshold * 100).toFixed(1)}%"></span></ui-meter-track>
          <ui-meter-value></ui-meter-value>
        </ui-meter>`;
      })
      .join('');
    return `<div class="rows">${rows}</div>`;
  }

  protected wire(d: ClimbBarsData) {
    this.root.querySelectorAll<UiMeterElement>('ui-meter').forEach((m) => {
      const p = d.principles.find((x) => x.key === m.dataset.key)!;
      m.format = TWO;
      m.getValueLabel = (v) =>
        `${v.toFixed(2)}, threshold ${p.threshold.toFixed(2)}, ${v >= p.threshold ? 'passes' : 'below threshold'}${p.kind === 'hard_rule' ? ' (hard rule)' : ''}`;
    });
  }
}

define('wr-climb-bars', ClimbBars);
