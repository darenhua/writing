// <wr-batch-card>: a compact summary of the latest reflection batch for the
// page's side column.
//   data:   BatchDetail
//   emits:  'batch-open' { id }

import '@ui-sdk/web/meter';
import '@ui-sdk/web/progress';
import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct, reducedMotion } from '../loop/element';

class BatchCard extends WrElement<BatchDetail> {
  protected css() {
    return `
      :host { display: block; }
      button.card { all: unset; box-sizing: border-box; display: grid; gap: 8px; width: 100%; position: relative; overflow: hidden; border: 1px solid var(--_line); border-radius: 12px; padding: 12px 14px 12px 17px; background: var(--_panel); cursor: pointer; transition: border-color .2s, box-shadow .2s, transform .2s; }
      button.card::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--tone); }
      button.card:hover { border-color: color-mix(in srgb, var(--tone) 45%, var(--_line)); box-shadow: 0 10px 22px -18px color-mix(in srgb, var(--_ink) 55%, transparent); }
      button.card:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
      .merged { --tone: var(--_ok); }
      .abandoned { --tone: var(--_bad); }
      .abandoned::before { background: repeating-linear-gradient(180deg, var(--_bad) 0 6px, transparent 6px 10px) !important; }
      .open { --tone: var(--_warn); }
      .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .eyebrow { font-size: 11px; font-weight: 600; color: var(--_muted); text-transform: uppercase; letter-spacing: .07em; }
      .st { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 650; color: var(--tone); padding: 1px 9px 1px 7px; border-radius: 999px; background: color-mix(in srgb, var(--tone) 11%, var(--_panel)); }
      .st svg { width: 12px; height: 12px; }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--_warn); animation: pulse 1.6s ease-out infinite; }
      .sum { margin: 0; font-size: 13px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      .abandoned .sum { color: var(--_muted); }
      .rate { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; align-items: center; font: 12px var(--_mono); color: var(--_muted); }
      .rate b { color: var(--_ink); font-weight: 650; }
      ui-meter, ui-progress { display: block; grid-column: 1 / -1; }
      ui-meter-track, ui-progress-track { display: block; position: relative; height: 6px; border-radius: 999px; background: var(--_soft); overflow: hidden; }
      ui-meter-indicator, ui-progress-indicator { display: block; height: 100%; border-radius: inherit; background: var(--tone); }
      .tick { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: var(--_ink); opacity: .45; }
      ui-progress[data-indeterminate] ui-progress-indicator { position: absolute; inset: 0 auto 0 0; width: 35%; animation: slide 1.4s ease-in-out infinite; }
      .nums { display: flex; flex-wrap: wrap; gap: 4px 12px; font: 11.5px var(--_mono); color: var(--_muted); }
      .go { font-size: 12.5px; font-weight: 600; color: var(--_accent); }
      button.card:hover .go span { transform: translateX(3px); }
      .go span { display: inline-block; transition: transform .2s; }
      @keyframes pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--_warn) 55%, transparent); } 80%, 100% { box-shadow: 0 0 0 6px transparent; } }
      @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
      .still *, .still *::before { animation: none !important; transition: none !important; }
    `;
  }

  protected html(b: BatchDetail) {
    const last = b.rounds.at(-1);
    const tone = b.status === 'merged' ? 'merged' : b.status === 'abandoned' ? 'abandoned' : 'open';
    const icon = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">${d}</svg>`;
    const status =
      tone === 'merged'
        ? `${icon('<path d="M3.5 8.5l3 3 6-7"/>')}merged → v${b.merged_version}`
        : tone === 'abandoned'
          ? `${icon('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>')}abandoned`
          : `<span class="dot"></span>${esc(b.status)}`;
    const rate = last
      ? `<span class="rate"><span>suite pass rate</span><span>${pct(last.baseline_pass_rate)} → <b>${pct(last.pass_rate)}</b></span>
          <ui-meter value="${(last.pass_rate * 100).toFixed(1)}" aria-label="Candidate pass rate, final round"><ui-meter-track><ui-meter-indicator></ui-meter-indicator><span class="tick" style="left:${(last.baseline_pass_rate * 100).toFixed(1)}%"></span></ui-meter-track></ui-meter></span>`
      : tone === 'open'
        ? `<span class="rate"><span>reflecting on ${b.signals.length} signal${b.signals.length === 1 ? '' : 's'}</span><span></span>
            <ui-progress aria-label="Reflection in progress"><ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track></ui-progress></span>`
        : '';
    return `<button type="button" class="card ${tone} ${reducedMotion() ? 'still' : ''}" aria-label="Open batch ${b.batch_id}, ${esc(b.status)}">
      <span class="top"><span class="eyebrow">Latest batch #${b.batch_id}</span><span class="st">${status}</span></span>
      <span class="sum">${esc(b.summary_md ?? `${b.signals.length} signals claimed; the reflector is working on them.`)}</span>
      ${rate}
      <span class="nums"><span>${b.signals.length} signals</span><span>${b.inferences.length} inferences</span><span>${b.new_evals.length} new evals</span></span>
      <span class="go">Open the batch <span>→</span></span>
    </button>`;
  }

  protected wire(b: BatchDetail) {
    this.root.querySelector('button.card')!.addEventListener('click', () => this.emit('batch-open', { id: b.batch_id }));
  }
}

define('wr-batch-card', BatchCard);
