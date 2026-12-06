// <wr-batch-view>: one reflection batch. An outcome banner (merged vN, an
// abandoned stub, or still running), the pipeline as a timeline
// (signals → inferences → new evals → rounds → gate → diff → outcome), then
// one accordion section per stage, opened by outcome.
//   data:   BatchDetail
//   emits:  nothing

import '@ui-sdk/web/accordion';
import '@ui-sdk/web/meter';
import '@ui-sdk/web/progress';
import '@ui-sdk/web/timeline';
import { GATE } from '../../../src/shared/learning';
import type { BatchDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, pct, reducedMotion, when } from '../loop/element';
import type { BatchDiffData } from './batch-diff';
import type { BatchRoundsData } from './batch-rounds';
import './batch-diff';
import './batch-rounds';

type Section = 'signals' | 'evals' | 'rounds' | 'diff';
type StepState = 'complete' | 'current' | 'upcoming';

const svg = (d: string, cls = '') =>
  `<svg class="${cls}" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CHECK = '<path d="M3.5 8.5l3 3 6-7"/>';
const CROSS = '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>';
const CHEVRON = '<path d="M4 6l4 4 4-4"/>';

/** decideGate (src/evals/gate.ts) prefixes each reason with "ok   " or "FAIL ". */
const reason = (r: string) => {
  const m = /^(ok|FAIL)\s+/.exec(r);
  const failed = m ? m[1] === 'FAIL' : /\bfail/i.test(r);
  return `<li class="${failed ? 'fail' : 'ok'}">${svg(failed ? CROSS : CHECK)}<span>${esc(m ? r.slice(m[0].length) : r)}</span></li>`;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function diffCounts(diff: string) {
  const lines = diff.split('\n');
  return { adds: lines.filter((l) => l.startsWith('+')).length, dels: lines.filter((l) => l.startsWith('-')).length };
}

class BatchView extends WrElement<BatchDetail> {
  protected css() {
    return `
      :host { display: block; }
      .wrap { display: grid; gap: 18px; }

      .hero { position: relative; border-radius: 14px; padding: 18px 20px 16px; border: 1px solid var(--_line); background: var(--_panel); display: grid; gap: 10px; animation: rise .4s ease-out both; }
      .hero::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 4px; border-radius: 14px 0 0 14px; background: var(--tone); }
      .hero.merged { --tone: var(--_ok); background: color-mix(in srgb, var(--_ok) 7%, var(--_panel)); border-color: color-mix(in srgb, var(--_ok) 30%, var(--_line)); }
      .hero.abandoned { --tone: var(--_bad); border: 1px dashed color-mix(in srgb, var(--_bad) 55%, var(--_line)); background: repeating-linear-gradient(-45deg, var(--_panel) 0 10px, color-mix(in srgb, var(--_soft) 85%, var(--_panel)) 10px 20px); }
      .hero.abandoned::before { background: repeating-linear-gradient(180deg, var(--_bad) 0 8px, transparent 8px 13px); }
      .hero.open { --tone: var(--_warn); background: color-mix(in srgb, var(--_warn) 7%, var(--_panel)); border-color: color-mix(in srgb, var(--_warn) 30%, var(--_line)); }
      .top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
      h2 { margin: 0; font-size: 19px; letter-spacing: -.01em; }
      .badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px 3px 7px; border-radius: 999px; font-size: 12.5px; font-weight: 650; color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, var(--_panel)); border: 1px solid color-mix(in srgb, var(--tone) 35%, transparent); }
      .badge svg { width: 14px; height: 14px; }
      .pulse { width: 8px; height: 8px; margin: 0 3px; border-radius: 50%; background: var(--_warn); box-shadow: 0 0 0 0 color-mix(in srgb, var(--_warn) 60%, transparent); animation: pulse 1.6s ease-out infinite; }
      .meta { font: 12px var(--_mono); color: var(--_muted); margin-left: auto; }
      .main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; }
      .big { font: 700 26px/1.1 var(--_mono); color: var(--tone); letter-spacing: -.02em; white-space: nowrap; }
      .big .arr { color: var(--_idle); font-weight: 500; margin: 0 6px; }
      .big s { color: var(--_muted); text-decoration-thickness: 2px; text-decoration-color: var(--_bad); font-weight: 500; }
      .main p { margin: 0; font-size: 14px; flex: 1 1 280px; }
      .summary { margin: 0; font-size: 13.5px; line-height: 1.55; color: var(--_ink); max-width: 80ch; }
      .hero.abandoned .summary, .hero.abandoned .main p { background: var(--_panel); box-shadow: 0 0 0 4px var(--_panel); border-radius: 2px; }
      ui-progress { display: grid; grid-template-columns: auto 1fr; gap: 10px; align-items: center; font-size: 12px; color: var(--_muted); }
      ui-progress-track { display: block; position: relative; height: 6px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--_warn) 15%, var(--_panel)); }
      ui-progress-indicator { display: block; height: 100%; border-radius: inherit; background: var(--_warn); }
      ui-progress[data-indeterminate] ui-progress-indicator { position: absolute; inset: 0 auto 0 0; width: 35%; animation: slide 1.4s ease-in-out infinite; }

      ui-timeline { display: grid; grid-template-columns: repeat(var(--timeline-count, 7), minmax(0, 1fr)); gap: 0; padding: 4px 2px 0; }
      ui-timeline-item { position: relative; display: grid; grid-template-rows: 26px auto auto; gap: 4px; padding-right: 8px; outline: none; animation: rise .35s ease-out both; animation-delay: calc(var(--timeline-index, 0) * 60ms + 120ms); }
      ui-timeline-item:focus-visible ui-timeline-marker { box-shadow: 0 0 0 3px var(--_panel), 0 0 0 5px var(--_accent); }
      ui-timeline-marker { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: var(--_panel); border: 2px solid var(--_line); color: var(--_muted); position: relative; z-index: 1; }
      ui-timeline-marker svg { width: 13px; height: 13px; stroke-width: 2.6; }
      ui-timeline-marker[data-complete] { background: var(--_ok); border-color: var(--_ok); color: var(--_panel); }
      ui-timeline-marker[data-current] { border-color: var(--_warn); background: color-mix(in srgb, var(--_warn) 12%, var(--_panel)); }
      ui-timeline-marker[data-current]::after { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--_warn); animation: pulse 1.6s ease-out infinite; }
      ui-timeline-marker[data-upcoming] { border-style: dashed; }
      ui-timeline-item.fail ui-timeline-marker { background: var(--_bad); border-color: var(--_bad); }
      ui-timeline-item.skip ui-timeline-marker { background: var(--_panel); border-color: var(--_idle); color: var(--_idle); }
      ui-timeline-item.outcome.merged ui-timeline-marker { box-shadow: 0 0 0 4px color-mix(in srgb, var(--_ok) 18%, transparent); }
      ui-timeline-item.outcome.fail ui-timeline-marker { box-shadow: 0 0 0 4px color-mix(in srgb, var(--_bad) 15%, transparent); }
      ui-timeline-connector { position: absolute; top: 12px; left: 30px; right: 4px; height: 2px; border-radius: 1px; background: var(--_line); }
      ui-timeline-connector[data-complete] { background: color-mix(in srgb, var(--_ok) 55%, var(--_line)); }
      ui-timeline-connector[data-current], ui-timeline-connector[data-upcoming] { background: repeating-linear-gradient(90deg, var(--_line) 0 5px, transparent 5px 9px); }
      ui-timeline-item.fail ui-timeline-connector { background: repeating-linear-gradient(90deg, color-mix(in srgb, var(--_bad) 50%, var(--_line)) 0 5px, transparent 5px 9px); }
      ui-timeline-item[data-last] ui-timeline-connector, ui-timeline-item:last-child ui-timeline-connector { display: none; }
      ui-timeline-title { display: block; font-size: 12.5px; font-weight: 650; }
      ui-timeline-title button { all: unset; cursor: pointer; border-radius: 4px; }
      ui-timeline-title button:hover { color: var(--_accent); text-decoration: underline; text-underline-offset: 3px; }
      ui-timeline-title button:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
      ui-timeline-title[data-upcoming] { color: var(--_muted); font-weight: 550; }
      ui-timeline-description { display: block; font: 11.5px/1.35 var(--_mono); color: var(--_muted); }
      ui-timeline-item.fail ui-timeline-description { color: var(--_bad); }
      ui-timeline-item.outcome.merged ui-timeline-description { color: var(--_ok); font-weight: 650; }
      ui-timeline-description[data-current] { color: var(--_warn); }
      @media (max-width: 760px) { ui-timeline { grid-template-columns: repeat(4, minmax(0, 1fr)); row-gap: 14px; } }

      ui-accordion { display: grid; gap: 10px; }
      ui-accordion-item { display: block; border: 1px solid var(--_line); border-radius: 12px; background: var(--_panel); overflow: hidden; transition: border-color .2s, box-shadow .2s; }
      ui-accordion-item[data-open] { box-shadow: 0 10px 24px -20px color-mix(in srgb, var(--_ink) 50%, transparent); }
      ui-accordion-item.flash { border-color: var(--_accent); }
      ui-accordion-header h3 { margin: 0; font: inherit; }
      ui-accordion-trigger button { all: unset; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: 26px 1fr auto 18px; align-items: center; gap: 10px; padding: 12px 16px; cursor: pointer; }
      ui-accordion-trigger button:hover { background: var(--_soft); }
      ui-accordion-trigger button:focus-visible { outline: 2px solid var(--_accent); outline-offset: -2px; border-radius: 12px; }
      .n { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font: 600 11px var(--_mono); background: var(--_soft); color: var(--_muted); border: 1px solid var(--_line); }
      .tt { font-size: 14px; font-weight: 650; }
      .ct { font: 12px var(--_mono); color: var(--_muted); text-align: right; }
      .ct.fail { color: var(--_bad); } .ct.ok { color: var(--_ok); }
      ui-accordion-trigger svg { color: var(--_muted); transition: rotate .2s; rotate: -90deg; }
      ui-accordion-item[data-open] ui-accordion-trigger svg { rotate: 0deg; }
      ui-accordion-panel { display: block; height: var(--accordion-panel-height, auto); overflow: hidden; transition: height .25s ease; }
      ui-accordion-panel[data-starting-style], ui-accordion-panel[data-ending-style] { height: 0; }
      .body { padding: 2px 16px 16px; border-top: 1px solid var(--_line); padding-top: 14px; }

      .sigs { display: grid; gap: 10px; }
      .sig { border: 1px solid var(--_line); border-radius: 10px; overflow: hidden; }
      .sig-h { display: flex; align-items: center; gap: 8px; padding: 7px 12px; font: 11.5px var(--_mono); color: var(--_muted); background: var(--_soft); border-bottom: 1px solid var(--_line); }
      .kind { color: var(--_accent); font-weight: 600; }
      .ba { display: grid; grid-template-columns: 1fr 1fr; }
      .ba > div { padding: 10px 12px; font-size: 13.5px; line-height: 1.5; }
      .ba > div + div { border-left: 1px solid var(--_line); }
      @media (max-width: 700px) { .ba { grid-template-columns: 1fr; } .ba > div + div { border-left: 0; border-top: 1px solid var(--_line); } }
      .lbl { display: block; font-size: 10.5px; text-transform: uppercase; letter-spacing: .07em; color: var(--_muted); margin-bottom: 2px; font-weight: 600; }
      .before { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--_bad) 55%, transparent); color: var(--_muted); }
      .bd { background: color-mix(in srgb, var(--_bad) 5%, var(--_panel)); }
      .ad { background: color-mix(in srgb, var(--_ok) 6%, var(--_panel)); }
      .ad .lbl { color: var(--_ok); } .bd .lbl { color: var(--_bad); }
      .why { padding: 10px 12px; border-top: 1px dashed var(--_line); display: grid; grid-template-columns: 56px 1fr; gap: 4px 10px; font-size: 13px; line-height: 1.5; }
      .why .lbl { margin: 2px 0 0; }
      .why .foot { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-top: 4px; }
      .why.pending { display: block; color: var(--_muted); font-style: italic; }
      .chips { display: inline-flex; gap: 4px; flex-wrap: wrap; }
      .chip { font: 11px var(--_mono); padding: 1px 8px; border-radius: 999px; background: color-mix(in srgb, var(--_accent) 9%, var(--_panel)); color: var(--_accent); border: 1px solid color-mix(in srgb, var(--_accent) 22%, transparent); }
      .conf { display: inline-grid; grid-template-columns: auto 80px auto; gap: 8px; align-items: center; font: 11px var(--_mono); color: var(--_muted); }
      .conf ui-meter-track { display: block; height: 5px; border-radius: 3px; background: var(--_soft); box-shadow: inset 0 0 0 1px var(--_line); overflow: hidden; }
      .conf ui-meter-indicator { display: block; height: 100%; background: var(--_accent); }
      .conf.low ui-meter-indicator { background: var(--_warn); }

      .evals { display: grid; gap: 10px; }
      .ev { border: 1px solid var(--_line); border-radius: 10px; overflow: hidden; }
      .ev-h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 12px; background: var(--_soft); border-bottom: 1px solid var(--_line); font-size: 12.5px; }
      .ev-h .id { font: 600 12px var(--_mono); }
      .ev-h .thr { margin-left: auto; font: 11.5px var(--_mono); color: var(--_muted); }
      .ctx { padding: 8px 12px 0; font-size: 12.5px; color: var(--_muted); }

      .gate { border-radius: 10px; padding: 12px 14px; margin-bottom: 14px; border: 1px solid var(--_line); }
      .gate.pass { background: color-mix(in srgb, var(--_ok) 6%, var(--_panel)); border-color: color-mix(in srgb, var(--_ok) 30%, var(--_line)); }
      .gate.fail { background: color-mix(in srgb, var(--_bad) 5%, var(--_panel)); border-color: color-mix(in srgb, var(--_bad) 30%, var(--_line)); }
      .gv { display: flex; align-items: center; gap: 8px; font-weight: 650; font-size: 14px; margin-bottom: 8px; }
      .gate.pass .gv { color: var(--_ok); } .gate.fail .gv { color: var(--_bad); }
      .gv .vs { margin-left: auto; font: 500 12.5px var(--_mono); color: var(--_muted); }
      .gate ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; font-size: 13px; }
      .gate li { display: grid; grid-template-columns: 18px 1fr; gap: 6px; align-items: start; }
      .gate li svg { width: 14px; height: 14px; margin-top: 3px; stroke-width: 2.6; }
      .gate li.ok svg { color: var(--_ok); } .gate li.fail svg { color: var(--_bad); }
      .gate li.fail { color: var(--_bad); font-weight: 550; }

      .muted { color: var(--_muted); font-size: 13px; margin: 0; }
      .waiting { display: flex; align-items: center; gap: 10px; color: var(--_muted); font-size: 13px; padding: 8px 0; }
      .waiting .pulse { margin: 0; }

      @keyframes rise { from { opacity: 0; transform: translateY(6px); } }
      @keyframes pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--_warn) 55%, transparent); } 80%, 100% { box-shadow: 0 0 0 7px transparent; } }
      @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
      .still *, .still *::before, .still *::after { animation: none !important; transition: none !important; }
    `;
  }

  protected html(b: BatchDetail) {
    const open = b.status !== 'merged' && b.status !== 'abandoned';
    const tone = b.status === 'merged' ? 'merged' : b.status === 'abandoned' ? 'abandoned' : 'open';
    const last = b.rounds.at(-1);
    const dc = b.proposal ? diffCounts(b.proposal.diff_md) : null;
    const infBySignal = new Map(b.inferences.map((i) => [i.signal_id, i]));

    const steps: { title: string; section: Section | null; has: boolean; desc: string; live?: string; fail?: boolean }[] = [
      { title: 'Signals', section: 'signals', has: b.signals.length > 0, desc: plural(b.signals.length, 'diff') },
      { title: 'Inferences', section: 'signals', has: b.signals.length > 0 && b.signals.every((x) => infBySignal.has(x.id)), desc: plural(b.inferences.length, 'why', 'whys'), live: `${b.inferences.length} of ${b.signals.length} explained` },
      { title: 'New evals', section: 'evals', has: b.new_evals.length > 0, desc: plural(b.new_evals.length, 'eval') },
      { title: 'Eval rounds', section: 'rounds', has: b.rounds.length > 0, desc: last ? `${plural(b.rounds.length, 'round')} · ${pct(last.baseline_pass_rate)}→${pct(last.pass_rate)}` : plural(0, 'round') },
      { title: 'Gate', section: 'rounds', has: !!b.gate, desc: b.gate ? (b.gate.merge ? 'passed' : 'failed') : 'not run', fail: !!b.gate && !b.gate.merge },
      { title: 'Playbook diff', section: 'diff', has: !!b.proposal && b.status !== 'abandoned', desc: dc ? `+${dc.adds} −${dc.dels}${b.status === 'abandoned' ? ' · not applied' : ''}` : 'not drafted' },
      {
        title: 'Outcome',
        section: null,
        has: !open,
        desc: b.status === 'merged' ? `merged → v${b.merged_version}` : b.status === 'abandoned' ? `abandoned · v${b.base_version} kept` : esc(b.status),
        fail: b.status === 'abandoned',
      },
    ];
    const currentIdx = open ? Math.max(0, steps.findIndex((s) => !s.has)) : -1;
    const stateOf = (i: number): StepState => (!open ? 'complete' : i < currentIdx ? 'complete' : i === currentIdx ? 'current' : 'upcoming');

    const timeline = `<ui-timeline orientation="horizontal" loop="false" aria-label="Batch ${b.batch_id} pipeline">${steps
      .map((s, i) => {
        const st = stateOf(i);
        const skip = st === 'complete' && !s.has && i < steps.length - 1;
        const cls = [i === steps.length - 1 ? `outcome ${tone}` : '', s.fail ? 'fail' : '', skip ? 'skip' : ''].join(' ');
        const icon = st === 'complete' ? svg(s.fail ? CROSS : skip ? '<path d="M4 8h8"/>' : CHECK) : '';
        const label = st === 'current' ? (s.live ?? 'in progress') : skip && !b.proposal ? `${s.desc} · skipped` : s.desc;
        const title = s.section ? `<button type="button" class="go" data-section="${s.section}">${s.title}</button>` : s.title;
        return `<ui-timeline-item value="${i}" status="${st}" class="${cls}">
          <ui-timeline-marker>${icon}</ui-timeline-marker>
          <ui-timeline-connector></ui-timeline-connector>
          <ui-timeline-title>${title}</ui-timeline-title>
          <ui-timeline-description>${label}</ui-timeline-description>
        </ui-timeline-item>`;
      })
      .join('')}</ui-timeline>`;

    const badge =
      tone === 'merged'
        ? `<span class="badge">${svg(CHECK)}Merged</span>`
        : tone === 'abandoned'
          ? `<span class="badge">${svg(CROSS)}Abandoned</span>`
          : `<span class="badge"><span class="pulse"></span>${b.status === 'running' ? 'Running' : b.status === 'pulled' ? 'Pulled by the dev box' : 'Queued'}</span>`;
    const main =
      tone === 'merged'
        ? `<span class="big">v${b.base_version}<span class="arr">→</span>v${b.merged_version}</span><p>v${b.merged_version} is now the active playbook and its evals joined the suite. Merged ${when(b.finished_at)}.</p>`
        : tone === 'abandoned'
          ? `<span class="big">v${b.base_version}<span class="arr">→</span><s>candidate</s></span><p>v${b.base_version} stays active${b.gate && !b.gate.merge ? ': the candidate failed the gate, so nothing shipped' : ''}. ${plural(b.signals.length, 'signal')} returned to pending for the next batch.</p>`
          : `<span class="big">${b.status === 'running' ? 'reflecting' : esc(b.status)}…</span><p>On the dev box since ${when(b.requested_at)}, reflecting on top of v${b.base_version}.</p>`;
    const progress = open
      ? `<ui-progress aria-label="Reflection in progress"><ui-progress-label>Next: ${esc(steps[currentIdx]?.title.toLowerCase() ?? 'outcome')}</ui-progress-label><ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track></ui-progress>`
      : '';
    const hero = `<header class="hero ${tone}">
      <div class="top"><h2>Batch ${b.batch_id}</h2>${badge}<span class="meta">base v${b.base_version} · requested ${when(b.requested_at)}${b.finished_at ? ` · finished ${when(b.finished_at)}` : ''}</span></div>
      <div class="main">${main}</div>
      ${b.summary_md ? `<p class="summary">${esc(b.summary_md)}</p>` : ''}
      ${progress}
    </header>`;

    const waiting = (text: string) => (open ? `<div class="waiting"><span class="pulse"></span>${text}</div>` : `<p class="muted">${text}</p>`);

    const signals = b.signals.length
      ? `<div class="sigs">${b.signals
          .map((s) => {
            const i = infBySignal.get(s.id);
            const why = i
              ? `<div class="why"><span class="lbl">worse</span><span>${esc(i.why_before_worse)}</span><span class="lbl">better</span><span>${esc(i.why_after_better)}</span>
                  <div class="foot"><span class="chips">${i.principle_keys.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</span>
                  <ui-meter class="conf ${i.confidence < 0.6 ? 'low' : ''}" value="${(i.confidence * 100).toFixed(0)}" aria-label="Reflector confidence for signal ${s.id}"><span>confidence</span><ui-meter-track><ui-meter-indicator></ui-meter-indicator></ui-meter-track><span>${i.confidence.toFixed(2)}</span></ui-meter></div></div>`
              : open
                ? `<div class="why pending">The reflector has not explained this one yet.</div>`
                : '';
            return `<article class="sig" aria-label="Signal ${s.id}">
              <div class="sig-h"><span class="kind">${s.kind === 'edit' ? 'edit' : 'variant swap'}</span><span>#${s.id}</span></div>
              <div class="ba"><div class="bd"><span class="lbl">before</span><span class="before">${esc(s.before)}</span></div><div class="ad"><span class="lbl">after</span>${esc(s.after)}</div></div>
              ${why}
            </article>`;
          })
          .join('')}</div>`
      : `<p class="muted">No signals.</p>`;

    const evals = b.new_evals.length
      ? `<div class="evals">${b.new_evals
          .map(
            (e) => `<article class="ev" aria-label="Eval ${e.id}">
              <div class="ev-h"><span class="id">eval #${e.id}</span><span class="chip">${esc(e.principle_key)}</span><span class="thr">passes when P(prefer) ≥ ${e.spec.threshold}</span></div>
              <div class="ctx">${esc(e.spec.context)}${e.spec.note ? ` · ${esc(e.spec.note)}` : ''}</div>
              <div class="ba"><div class="ad"><span class="lbl">prefer</span>${esc(e.spec.preferred)}</div><div class="bd"><span class="lbl">over</span><span class="before">${esc(e.spec.rejected)}</span></div></div>
            </article>`,
          )
          .join('')}</div>`
      : waiting(open ? 'The reflector is writing unit evals from the inferences.' : 'No new evals.');

    const gate = b.gate
      ? `<div class="gate ${b.gate.merge ? 'pass' : 'fail'}"><div class="gv">${svg(b.gate.merge ? CHECK : CROSS)}${b.gate.merge ? 'Gate passed' : 'Gate failed'}<span class="vs">candidate ${pct(b.gate.candidate.pass_rate)} · baseline ${pct(b.gate.baseline.pass_rate)}</span></div>
          <ul>${b.gate.reasons.map(reason).join('')}</ul></div>`
      : '';
    const rounds = b.rounds.length ? `${gate}<wr-batch-rounds></wr-batch-rounds>` : `${gate}${waiting(open ? 'Waiting for the reflector to run the suite.' : 'No rounds were run.')}`;
    const diff = b.proposal ? '<wr-batch-diff></wr-batch-diff>' : waiting(open ? 'No candidate playbook drafted yet.' : 'No proposal.');

    const sections: { key: Section; title: string; count: string; cls?: string; body: string }[] = [
      { key: 'signals', title: 'Signals and why they were better', count: `${plural(b.signals.length, 'signal')} · ${plural(b.inferences.length, 'inference')}`, body: signals },
      { key: 'evals', title: 'New unit evals', count: plural(b.new_evals.length, 'eval'), body: evals },
      {
        key: 'rounds',
        title: 'Eval rounds and the gate',
        count: b.gate ? `gate ${b.gate.merge ? 'passed' : 'failed'} · ${plural(b.rounds.length, 'round')}` : plural(b.rounds.length, 'round'),
        cls: b.gate ? (b.gate.merge ? 'ok' : 'fail') : '',
        body: rounds,
      },
      { key: 'diff', title: 'Playbook diff', count: dc ? `+${dc.adds} −${dc.dels}` : '—', body: diff },
    ];
    const openNow: Section[] =
      tone === 'merged' ? ['rounds', 'diff'] : tone === 'abandoned' ? ['rounds', 'diff'] : (['signals', steps[currentIdx]?.section].filter(Boolean) as Section[]);

    const accordion = `<ui-accordion multiple keep-mounted default-value="${[...new Set(openNow)].join(',')}">${sections
      .map(
        (s, i) => `<ui-accordion-item value="${s.key}" data-section="${s.key}">
          <ui-accordion-header><h3><ui-accordion-trigger><button type="button"><span class="n" aria-hidden="true">${i + 1}</span><span class="tt">${s.title}</span><span class="ct ${s.cls ?? ''}">${s.count}</span>${svg(CHEVRON)}</button></ui-accordion-trigger></h3></ui-accordion-header>
          <ui-accordion-panel><div class="body">${s.body}</div></ui-accordion-panel>
        </ui-accordion-item>`,
      )
      .join('')}</ui-accordion>`;

    return `<div class="wrap ${reducedMotion() ? 'still' : ''}">${hero}${timeline}${accordion}</div>`;
  }

  protected wire(b: BatchDetail) {
    const rounds = this.root.querySelector<HTMLElement & { data: BatchRoundsData | null }>('wr-batch-rounds');
    if (rounds) rounds.data = { rounds: b.rounds, maxDropPts: GATE.maxPrincipleDropPts };
    const diff = this.root.querySelector<HTMLElement & { data: BatchDiffData | null }>('wr-batch-diff');
    if (diff && b.proposal) diff.data = b.proposal;

    const acc = this.root.querySelector<HTMLElement & { api?: { open(v: string): boolean } }>('ui-accordion');
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('button.go')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.section!;
        acc?.api?.open(key);
        const item = this.root.querySelector<HTMLElement>(`ui-accordion-item[data-section="${key}"]`);
        if (!item) return;
        item.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
        item.classList.add('flash');
        setTimeout(() => item.classList.remove('flash'), 900);
      });
    }
  }
}

define('wr-batch-view', BatchView);
