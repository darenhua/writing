// <wr-batch-rounds>: the eval rounds of one reflection batch. Per round, the
// suite pass rate of the active playbook (baseline) against the candidate,
// then the same per principle; a principle dropping past the gate's limit is
// marked.
//   data:   { rounds: BatchDetail['rounds']; maxDropPts: number }
//   emits:  nothing

import '@ui-sdk/web/meter';
import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct, reducedMotion } from '../loop/element';

export type BatchRoundsData = { rounds: BatchDetail['rounds']; maxDropPts: number };

type Round = BatchDetail['rounds'][number];

const pts = (d: number) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)} pts`;

const meter = (label: string, v: number, cls: string, delay: number) =>
  `<ui-meter class="${cls}" value="${(v * 100).toFixed(1)}" aria-label="${esc(label)}" style="--d:${delay.toFixed(2)}s">
    <ui-meter-track><ui-meter-indicator></ui-meter-indicator></ui-meter-track>
  </ui-meter>`;

function principles(r: Round, maxDropPts: number) {
  return Object.entries(r.by_principle).map(([key, v]) => {
    const cand = v.total ? v.passed / v.total : 0;
    const base = v.baseline !== undefined && v.total ? v.baseline / v.total : null;
    const delta = base === null ? null : Math.round((cand - base) * 100);
    return { key, v, cand, base, delta, drop: delta !== null && delta < -maxDropPts };
  });
}

class BatchRounds extends WrElement<BatchRoundsData> {
  protected css() {
    return `
      :host { display: block; }
      .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; color: var(--_muted); margin: 0 0 12px; align-items: center; }
      .sw { display: inline-block; width: 14px; height: 6px; border-radius: 3px; margin-right: 6px; vertical-align: 2px; }
      .sw.base { background: var(--_idle); }
      .sw.cand { background: var(--_accent); }
      .sw.tk { width: 2px; height: 12px; border-radius: 1px; background: var(--_ink); opacity: .5; vertical-align: -2px; }
      .rounds { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; }
      .round { border: 1px solid var(--_line); border-radius: 12px; padding: 14px 16px 12px; background: var(--_panel); display: grid; gap: 12px; align-content: start; }
      .round.final { border-color: color-mix(in srgb, var(--_accent) 40%, var(--_line)); box-shadow: 0 8px 22px -16px color-mix(in srgb, var(--_ink) 45%, transparent); }
      .rh { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      h4 { margin: 0; font-size: 13.5px; font-weight: 650; }
      h4 small { font-size: 11px; font-weight: 600; color: var(--_accent); margin-left: 8px; text-transform: uppercase; letter-spacing: .06em; }
      .verdict { font-size: 11.5px; font-weight: 600; padding: 2px 9px; border-radius: 999px; white-space: nowrap; }
      .verdict.ok { background: color-mix(in srgb, var(--_ok) 12%, transparent); color: var(--_ok); }
      .verdict.no { background: color-mix(in srgb, var(--_bad) 10%, transparent); color: var(--_bad); }

      .overall { display: grid; grid-template-columns: 70px 1fr 44px; gap: 6px 10px; align-items: center; font-size: 12.5px; }
      .overall .k { color: var(--_muted); }
      .overall .v { font: 600 13px var(--_mono); text-align: right; font-variant-numeric: tabular-nums; color: var(--_muted); }
      .overall .v.cand { color: var(--_ink); }
      .lift { grid-column: 2 / -1; font: 11.5px var(--_mono); color: var(--_muted); margin-top: -2px; }
      .lift.up { color: var(--_ok); } .lift.down { color: var(--_bad); }

      ui-meter { display: block; }
      ui-meter-track { display: block; position: relative; height: 8px; border-radius: 999px; background: var(--_soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--_line) 80%, transparent); }
      ui-meter-indicator { display: block; height: 100%; border-radius: inherit; animation: grow .8s cubic-bezier(.2,.8,.2,1) both; animation-delay: var(--d, 0s); }
      ui-meter.base ui-meter-indicator { background: var(--_idle); }
      ui-meter.cand ui-meter-indicator { background: var(--_accent); }

      .pp { border-top: 1px solid var(--_line); padding-top: 8px; display: grid; gap: 1px; }
      .pph, .pr { display: grid; grid-template-columns: 116px 1fr 62px; gap: 10px; align-items: center; }
      .pph { font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--_muted); padding-bottom: 3px; }
      .pph span:last-child { text-align: right; }
      .pr { font-size: 12px; min-height: 24px; border-radius: 6px; margin: 0 -6px; padding: 0 6px; }
      .pr.drop { background: color-mix(in srgb, var(--_bad) 7%, transparent); }
      .pr .k { font-family: var(--_mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dumb { position: relative; padding: 0 5px; }
      .dumb ui-meter-track { height: 4px; box-shadow: none; }
      .dumb ui-meter-indicator { position: relative; background: color-mix(in srgb, var(--_accent) 35%, transparent) !important; }
      .dumb ui-meter-indicator::after { content: ''; position: absolute; right: -5px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 50%; background: var(--_accent); box-shadow: 0 0 0 2px var(--_panel); }
      .pr.drop .dumb ui-meter-indicator { background: color-mix(in srgb, var(--_bad) 30%, transparent) !important; }
      .pr.drop .dumb ui-meter-indicator::after { background: var(--_bad); }
      .tick { position: absolute; top: 50%; height: 14px; margin: -7px 0 0 4px; width: 2px; border-radius: 1px; background: var(--_ink); opacity: .5; }
      .d { font: 12px var(--_mono); text-align: right; color: var(--_muted); font-variant-numeric: tabular-nums; }
      .d.up { color: var(--_ok); }
      .d.drop { color: var(--_bad); font-weight: 700; }
      .empty { color: var(--_muted); font-size: 13px; }
      @keyframes grow { from { width: 0; } }
      .still ui-meter-indicator { animation: none; }
    `;
  }

  protected html({ rounds, maxDropPts }: BatchRoundsData) {
    if (!rounds.length) return `<div class="empty">No eval rounds yet.</div>`;
    const cards = rounds
      .map((r, ri) => {
        const d0 = ri * 0.3;
        const rows = principles(r, maxDropPts);
        const drops = rows.filter((p) => p.drop);
        const lift = Math.round((r.pass_rate - r.baseline_pass_rate) * 100);
        const clears = !drops.length && r.pass_rate >= r.baseline_pass_rate;
        const verdict = clears
          ? `<span class="verdict ok">clears the gate</span>`
          : `<span class="verdict no">${drops.length ? `fails: ${esc(drops[0]!.key)} ${pts(drops[0]!.delta!)}` : 'fails: below baseline'}</span>`;
        const final = ri === rounds.length - 1;
        const pp = rows
          .map((p) => {
            const name = `Round ${r.round}, ${p.key}: candidate ${p.v.passed} of ${p.v.total}${p.base === null ? '' : `, baseline ${p.v.baseline} of ${p.v.total}`}`;
            const cls = p.delta === null ? '' : p.drop ? 'drop' : p.delta > 0 ? 'up' : '';
            return `<div class="pr ${p.drop ? 'drop' : ''}" title="${esc(name)}">
              <span class="k">${esc(p.key)}</span>
              <span class="dumb">
                ${meter(name, p.cand, 'cand', d0 + 0.2)}
                ${p.base === null ? '' : `<span class="tick" style="left:calc(${(p.base * 100).toFixed(1)}% - ${(p.base * 10).toFixed(1)}px)" aria-hidden="true"></span>`}
              </span>
              <span class="d ${cls}">${p.delta === null ? '' : pts(p.delta)}</span>
            </div>`;
          })
          .join('');
        return `<article class="round ${final ? 'final' : ''}" aria-label="Round ${r.round}">
          <div class="rh"><h4>Round ${r.round}${final && rounds.length > 1 ? '<small>final</small>' : ''}</h4>${verdict}</div>
          <div class="overall">
            <span class="k">baseline</span>${meter(`Round ${r.round} baseline pass rate`, r.baseline_pass_rate, 'base', d0)}<span class="v">${pct(r.baseline_pass_rate)}</span>
            <span class="k">candidate</span>${meter(`Round ${r.round} candidate pass rate`, r.pass_rate, 'cand', d0 + 0.12)}<span class="v cand">${pct(r.pass_rate)}</span>
            <span class="lift ${lift > 0 ? 'up' : lift < 0 ? 'down' : ''}">${pts(lift)} on the suite</span>
          </div>
          ${rows.length ? `<div class="pp"><div class="pph" aria-hidden="true"><span>principle</span><span>candidate</span><span>change</span></div>${pp}</div>` : ''}
        </article>`;
      })
      .join('');
    return `<div class="${reducedMotion() ? 'still' : ''}">
      <div class="legend"><span><i class="sw base"></i>baseline: the active playbook</span><span><i class="sw cand"></i>candidate</span><span><i class="sw tk"></i>baseline per principle</span><span>a principle dropping more than ${maxDropPts} pts fails the gate</span></div>
      <div class="rounds">${cards}</div>
    </div>`;
  }
}

define('wr-batch-rounds', BatchRounds);
