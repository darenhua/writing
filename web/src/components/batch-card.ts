// <wr-batch-card>: a compact summary of the latest reflection batch for the
// page's side column.
//   data:   BatchDetail
//   emits:  'batch-open' { id }

import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct } from '../loop/element';

class BatchCard extends WrElement<BatchDetail> {
  protected css() {
    return `
      :host { display: block; }
      .card { border: 1px solid var(--_line); border-radius: 12px; padding: 12px 14px; background: var(--_panel); cursor: pointer; transition: border-color .2s; }
      .card:hover, .card:focus-visible { border-color: var(--_accent); outline: none; }
      .top { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; color: var(--_muted); text-transform: uppercase; letter-spacing: .06em; }
      .st { font-weight: 650; text-transform: none; letter-spacing: 0; font-size: 13px; }
      .merged { color: var(--_ok); } .abandoned { color: var(--_bad); } .running, .queued, .pulled { color: var(--_warn); }
      p { margin: 6px 0 8px; font-size: 13px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      .nums { display: flex; gap: 12px; font: 12px var(--_mono); color: var(--_muted); }
      .open { margin-top: 8px; font-size: 13px; color: var(--_accent); }
    `;
  }

  protected html(b: BatchDetail) {
    const last = b.rounds.at(-1);
    const status = b.status === 'merged' ? `merged → v${b.merged_version}` : b.status;
    return `<div class="card" tabindex="0" role="button">
      <div class="top"><span>Latest batch #${b.batch_id}</span><span class="st ${esc(b.status)}">${esc(status)}</span></div>
      <p>${esc(b.summary_md ?? `${b.signals.length} signals claimed; the reflector is working on them.`)}</p>
      <div class="nums"><span>${b.signals.length} signals</span><span>${b.new_evals.length} new evals</span>${last ? `<span>${pct(last.baseline_pass_rate)} → ${pct(last.pass_rate)}</span>` : ''}</div>
      <div class="open">Open the batch →</div>
    </div>`;
  }

  protected wire(b: BatchDetail) {
    const card = this.root.querySelector<HTMLElement>('.card')!;
    const open = () => this.emit('batch-open', { id: b.batch_id });
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => e.key === 'Enter' && open());
  }
}

define('wr-batch-card', BatchCard);
