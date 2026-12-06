// <wr-batch-view>: one reflection batch, top to bottom:
// signals → inferences → new unit evals → eval rounds → gate → playbook diff →
// outcome (merged vN, an abandoned stub, or still running). Sections fade in
// one after another so the flow reads as a pipeline.
//   data:   BatchDetail
//   emits:  nothing

import { GATE } from '../../../src/shared/learning';
import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct, reducedMotion, when } from '../loop/element';
import type { BatchDiffData } from './batch-diff';
import type { BatchRoundsData } from './batch-rounds';
import './batch-diff';
import './batch-rounds';

/** decideGate (src/evals/gate.ts) prefixes each reason with "ok   " or "FAIL ". */
const reason = (r: string) => {
  const m = /^(ok|FAIL)\s+/.exec(r);
  const failed = m ? m[1] === 'FAIL' : /\bfail/i.test(r);
  return `<li class="${failed ? 'fail' : ''}">${esc(m ? r.slice(m[0].length) : r)}</li>`;
};

class BatchView extends WrElement<BatchDetail> {
  protected css() {
    return `
      :host { display: block; }
      .head { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
      h2 { font-size: 18px; margin: 0; }
      .meta { font: 12.5px var(--_mono); color: var(--_muted); }
      .summary { margin: 8px 0 12px; font-size: 14px; }
      .steps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 16px; font-size: 12.5px; }
      .step { padding: 4px 10px; border-radius: 999px; background: var(--_soft); color: var(--_muted); }
      .step b { color: var(--_ink); }
      .arrow { color: var(--_idle); }
      .step.merged { background: color-mix(in srgb, var(--_ok) 15%, transparent); color: var(--_ok); font-weight: 650; }
      .step.abandoned { background: color-mix(in srgb, var(--_bad) 12%, transparent); color: var(--_bad); font-weight: 650; }
      .step.running, .step.queued, .step.pulled { background: color-mix(in srgb, var(--_warn) 14%, transparent); color: var(--_warn); font-weight: 650; }
      section { border-left: 2px solid var(--_line); padding: 0 0 16px 16px; margin-left: 6px; position: relative; animation: fade .45s ease-out both; }
      section::before { content: attr(data-n); position: absolute; left: -12px; top: 0; width: 22px; height: 22px; border-radius: 50%; background: var(--_panel); border: 2px solid var(--_line); font-size: 11px; display: grid; place-items: center; color: var(--_muted); }
      section h3 { margin: 0 0 8px; font-size: 14px; line-height: 22px; }
      .cards { display: grid; gap: 8px; }
      .card { border: 1px solid var(--_line); border-radius: 9px; padding: 8px 11px; background: var(--_panel); font-size: 13px; }
      .kind { font: 11px var(--_mono); color: var(--_accent); }
      .before { color: var(--_bad); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--_bad) 50%, transparent); }
      .after { color: var(--_ok); }
      .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--_muted); margin-right: 4px; }
      .chips { display: inline-flex; gap: 4px; flex-wrap: wrap; }
      .chip { font: 11px var(--_mono); padding: 0 7px; border-radius: 999px; background: var(--_soft); color: var(--_muted); }
      .conf { display: inline-grid; grid-template-columns: 60px auto; gap: 4px; align-items: center; font: 11px var(--_mono); color: var(--_muted); }
      .conf .t { height: 5px; background: var(--_soft); border-radius: 3px; position: relative; }
      .conf .f { position: absolute; inset: 0 auto 0 0; background: var(--_accent); border-radius: 3px; }
      .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px; }
      @media (max-width: 700px) { .pair { grid-template-columns: 1fr; } }
      .gate ul { margin: 0; padding-left: 0; list-style: none; font-size: 13px; }
      .gate li::before { content: '✓'; color: var(--_ok); font-weight: 700; margin-right: 6px; }
      .gate li.fail::before { content: '✕'; color: var(--_bad); }
      .verdict { font-weight: 650; margin-bottom: 4px; }
      .verdict.merge { color: var(--_ok); } .verdict.reject { color: var(--_bad); }
      .outcome { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px; font-size: 14px; }
      .outcome .big { font-size: 22px; font-weight: 700; font-family: var(--_mono); }
      .outcome.merged { background: color-mix(in srgb, var(--_ok) 12%, transparent); }
      .outcome.merged .big { color: var(--_ok); }
      .outcome.abandoned { background: color-mix(in srgb, var(--_bad) 9%, transparent); border: 1px dashed var(--_bad); }
      .outcome.abandoned .big { color: var(--_bad); }
      .outcome.open { background: color-mix(in srgb, var(--_warn) 10%, transparent); }
      .outcome.open .big { color: var(--_warn); }
      .muted { color: var(--_muted); font-size: 13px; }
      @keyframes fade { from { opacity: 0; transform: translateY(6px); } }
      .still section { animation: none; }
    `;
  }

  protected html(b: BatchDetail) {
    const open = b.status !== 'merged' && b.status !== 'abandoned';
    const outcomeStep =
      b.status === 'merged'
        ? `<span class="step merged">merged → v${b.merged_version}</span>`
        : `<span class="step ${esc(b.status)}">${esc(b.status)}</span>`;
    const steps = [
      `<span class="step"><b>${b.signals.length}</b> signals</span>`,
      `<span class="step"><b>${b.inferences.length}</b> inferences</span>`,
      `<span class="step"><b>${b.new_evals.length}</b> new evals</span>`,
      `<span class="step"><b>${b.rounds.length}</b> rounds</span>`,
      outcomeStep,
    ].join('<span class="arrow">→</span>');

    const signals = b.signals.length
      ? `<div class="cards">${b.signals
          .map(
            (s) => `<div class="card"><span class="kind">${s.kind === 'edit' ? 'edit' : 'variant swap'} #${s.id}</span><br>
              <span class="before">${esc(s.before)}</span><br><span class="after">${esc(s.after)}</span></div>`,
          )
          .join('')}</div>`
      : `<p class="muted">No signals.</p>`;

    const inferences = b.inferences.length
      ? `<div class="cards">${b.inferences
          .map(
            (i) => `<div class="card"><span class="kind">signal #${i.signal_id}</span>
              <div><span class="lbl">worse</span>${esc(i.why_before_worse)}</div>
              <div><span class="lbl">better</span>${esc(i.why_after_better)}</div>
              <div style="display:flex;gap:12px;align-items:center;margin-top:4px">
                <span class="chips">${i.principle_keys.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</span>
                <span class="conf"><span class="t"><span class="f" style="width:${(i.confidence * 100).toFixed(0)}%"></span></span>confidence ${i.confidence.toFixed(2)}</span>
              </div></div>`,
          )
          .join('')}</div>`
      : `<p class="muted">${open ? 'The reflector is still reading the signals.' : 'No inferences.'}</p>`;

    const evals = b.new_evals.length
      ? `<div class="cards">${b.new_evals
          .map(
            (e) => `<div class="card"><span class="kind">eval #${e.id} · ${esc(e.principle_key)} · pass when P ≥ ${e.spec.threshold}</span>
              <div class="muted">${esc(e.spec.context)}${e.spec.note ? ` · ${esc(e.spec.note)}` : ''}</div>
              <div class="pair"><div><span class="lbl">prefer</span><span class="after">${esc(e.spec.preferred)}</span></div>
              <div><span class="lbl">over</span><span class="before">${esc(e.spec.rejected)}</span></div></div></div>`,
          )
          .join('')}</div>`
      : `<p class="muted">${open ? 'Not written yet.' : 'No new evals.'}</p>`;

    const gate = b.gate
      ? `<div class="gate"><div class="verdict ${b.gate.merge ? 'merge' : 'reject'}">${b.gate.merge ? 'Gate passed' : 'Gate failed'}: candidate ${pct(b.gate.candidate.pass_rate)} vs baseline ${pct(b.gate.baseline.pass_rate)}</div>
          <ul>${b.gate.reasons.map(reason).join('')}</ul></div>`
      : `<p class="muted">${open ? 'Waiting for the eval rounds.' : 'No gate decision recorded.'}</p>`;

    const outcome =
      b.status === 'merged'
        ? `<div class="outcome merged"><span class="big">v${b.base_version} → v${b.merged_version}</span><span>Merged ${when(b.finished_at)}. v${b.merged_version} is now the active playbook; its evals joined the suite.</span></div>`
        : b.status === 'abandoned'
          ? `<div class="outcome abandoned"><span class="big">abandoned</span><span>v${b.base_version} stays active. ${b.signals.length} signal${b.signals.length === 1 ? '' : 's'} returned to pending for the next batch.</span></div>`
          : `<div class="outcome open"><span class="big">${esc(b.status)}</span><span>On the dev box since ${when(b.requested_at)}. Base v${b.base_version}.</span></div>`;

    let n = 0;
    const sec = (title: string, body: string) => `<section data-n="${++n}" style="animation-delay:${(n * 0.18).toFixed(2)}s"><h3>${title}</h3>${body}</section>`;
    return `<div class="${reducedMotion() ? 'still' : ''}">
      <div class="head"><h2>Batch ${b.batch_id}</h2><span class="meta">base v${b.base_version} · requested ${when(b.requested_at)}${b.finished_at ? ` · finished ${when(b.finished_at)}` : ''}</span></div>
      ${b.summary_md ? `<p class="summary">${esc(b.summary_md)}</p>` : ''}
      <div class="steps">${steps}</div>
      ${sec('Signals: what the user changed', signals)}
      ${sec('Inferences: why the old sentence was worse', inferences)}
      ${sec('New unit evals', evals)}
      ${sec('Eval rounds: baseline vs candidate', b.rounds.length ? '<wr-batch-rounds></wr-batch-rounds>' : `<p class="muted">${open ? 'Not run yet.' : 'No rounds.'}</p>`)}
      ${sec('Merge gate', gate)}
      ${sec('Playbook diff', b.proposal ? '<wr-batch-diff></wr-batch-diff>' : `<p class="muted">${open ? 'No candidate drafted yet.' : 'No proposal.'}</p>`)}
      ${sec('Outcome', outcome)}
    </div>`;
  }

  protected wire(b: BatchDetail) {
    const rounds = this.root.querySelector<HTMLElement & { data: BatchRoundsData | null }>('wr-batch-rounds');
    if (rounds) rounds.data = { rounds: b.rounds, maxDropPts: GATE.maxPrincipleDropPts };
    const diff = this.root.querySelector<HTMLElement & { data: BatchDiffData | null }>('wr-batch-diff');
    if (diff && b.proposal) diff.data = b.proposal;
  }
}

define('wr-batch-view', BatchView);
