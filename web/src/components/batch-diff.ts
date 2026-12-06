// <wr-batch-diff>: the proposed playbook change of one batch, as a line diff,
// with the reflector's rationale and the proposal status.
//   data:   { diff_md: string; rationale: string; status: string }
//   emits:  nothing

import { WrElement, define, esc } from '../loop/element';

export type BatchDiffData = { diff_md: string; rationale: string; status: string };

class BatchDiff extends WrElement<BatchDiffData> {
  protected css() {
    return `
      :host { display: block; }
      .status { font-size: 12px; padding: 1px 8px; border-radius: 999px; background: var(--_soft); }
      .shipped { color: var(--_ok); } .rejected { color: var(--_bad); } .pending { color: var(--_warn); }
      pre { margin: 8px 0; padding: 10px 0; background: var(--_soft); border-radius: 9px; font: 12.5px/1.6 var(--_mono); overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
      pre span { display: block; padding: 0 12px; }
      .add { background: color-mix(in srgb, var(--_ok) 14%, transparent); color: var(--_ok); }
      .del { background: color-mix(in srgb, var(--_bad) 12%, transparent); color: var(--_bad); }
      .why { font-size: 13px; color: var(--_muted); margin: 0; }
    `;
  }

  protected html(d: BatchDiffData) {
    const lines = d.diff_md
      .split('\n')
      .map((l) => `<span class="${l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''}">${esc(l) || ' '}</span>`)
      .join('');
    return `<span class="status ${esc(d.status)}">proposal ${esc(d.status)}</span>
      <pre>${lines}</pre>
      ${d.rationale ? `<p class="why">Why: ${esc(d.rationale)}</p>` : ''}`;
  }
}

define('wr-batch-diff', BatchDiff);
