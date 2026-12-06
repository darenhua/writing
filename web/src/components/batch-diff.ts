// <wr-batch-diff>: the proposed playbook change of one batch, as a line diff,
// with the reflector's rationale and the proposal status.
//   data:   { diff_md: string; rationale: string; status: string }
//   emits:  nothing

import '@ui-sdk/web/scroll-area';
import { WrElement, define, esc } from '../loop/element';

export type BatchDiffData = { diff_md: string; rationale: string; status: string };

const STATUS: Record<string, string> = {
  shipped: 'Shipped to the playbook',
  rejected: 'Not applied',
  pending: 'Proposed, waiting on the gate',
};

class BatchDiff extends WrElement<BatchDiffData> {
  protected css() {
    return `
      :host { display: block; }
      .box { border: 1px solid var(--_line); border-radius: 12px; overflow: hidden; background: var(--_panel); }
      .bar { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-bottom: 1px solid var(--_line); background: var(--_soft); font-size: 12.5px; }
      .file { font: 600 12.5px var(--_mono); }
      .counts { font: 12px var(--_mono); display: inline-flex; gap: 8px; }
      .counts .a { color: var(--_ok); } .counts .r { color: var(--_bad); }
      .status { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 2px 10px; border-radius: 999px; border: 1px solid currentColor; }
      .status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
      .status.shipped { color: var(--_ok); background: color-mix(in srgb, var(--_ok) 8%, var(--_panel)); }
      .status.rejected { color: var(--_bad); background: color-mix(in srgb, var(--_bad) 6%, var(--_panel)); }
      .status.pending { color: var(--_warn); background: color-mix(in srgb, var(--_warn) 8%, var(--_panel)); }
      .status.other { color: var(--_muted); background: var(--_panel); }
      ui-scroll-area { display: block; position: relative; }
      ui-scroll-area-viewport { display: block; max-height: 420px; overflow: auto; scrollbar-width: none; }
      ui-scroll-area-viewport:focus-visible { outline: 2px solid var(--_accent); outline-offset: -2px; }
      ui-scroll-area-scrollbar { position: absolute; top: 2px; bottom: 2px; right: 2px; width: 6px; }
      ui-scroll-area-thumb { display: block; width: 100%; border-radius: 3px; background: color-mix(in srgb, var(--_ink) 25%, transparent); }
      .lines { margin: 0; padding: 6px 0; font: 12.5px/1.65 var(--_mono); }
      .ln { display: grid; grid-template-columns: 34px 22px 1fr; }
      .ln .no { text-align: right; padding-right: 8px; color: var(--_idle); user-select: none; font-size: 11px; line-height: 20.6px; }
      .ln .sg { text-align: center; user-select: none; color: var(--_muted); font-weight: 700; }
      .ln .tx { white-space: pre-wrap; overflow-wrap: anywhere; padding-right: 14px; color: var(--_ink); }
      .ln.add { background: color-mix(in srgb, var(--_ok) 10%, transparent); box-shadow: inset 3px 0 0 var(--_ok); }
      .ln.add .sg { color: var(--_ok); }
      .ln.del { background: color-mix(in srgb, var(--_bad) 8%, transparent); box-shadow: inset 3px 0 0 var(--_bad); }
      .ln.del .sg { color: var(--_bad); }
      .ln.del .tx { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--_bad) 45%, transparent); }
      .ln.ctx .tx { color: var(--_muted); }
      .rejected-box .lines { opacity: .72; }
      .why { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 12px 0 0; padding: 10px 14px; border-radius: 10px; background: var(--_soft); font-size: 13px; line-height: 1.5; }
      .why b { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--_muted); padding-top: 2px; }
    `;
  }

  protected html(d: BatchDiffData) {
    const raw = d.diff_md.split('\n');
    let adds = 0;
    let dels = 0;
    const lines = raw
      .map((l, i) => {
        const sign = l[0] === '+' ? '+' : l[0] === '-' ? '-' : '';
        const text = sign || l[0] === ' ' ? l.slice(1) : l;
        if (sign === '+') adds++;
        if (sign === '-') dels++;
        const cls = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
        return `<div class="ln ${cls}"><span class="no">${i + 1}</span><span class="sg" aria-hidden="true">${sign === '-' ? '−' : sign}</span><span class="tx">${esc(text) || ' '}</span></div>`;
      })
      .join('');
    const st = d.status in STATUS ? d.status : 'other';
    return `<div class="box ${esc(st)}-box">
        <div class="bar">
          <span class="file">playbook</span>
          <span class="counts" aria-label="${adds} lines added, ${dels} removed"><span class="a">+${adds}</span><span class="r">−${dels}</span></span>
          <span class="status ${esc(st)}">${esc(STATUS[st] ?? d.status)}</span>
        </div>
        <ui-scroll-area>
          <ui-scroll-area-viewport role="region" aria-label="Playbook diff">
            <ui-scroll-area-content><div class="lines">${lines}</div></ui-scroll-area-content>
          </ui-scroll-area-viewport>
          <ui-scroll-area-scrollbar orientation="vertical"><ui-scroll-area-thumb></ui-scroll-area-thumb></ui-scroll-area-scrollbar>
        </ui-scroll-area>
      </div>
      ${d.rationale ? `<p class="why"><b>Why</b><span>${esc(d.rationale)}</span></p>` : ''}`;
  }
}

define('wr-batch-diff', BatchDiff);
