// <wr-sentence-flow>: how the sentences of one draft were written, one
// compact row per sentence (old → new, score, tries, flag). Clicking a row opens
// its workflow: left, the playbook rules used, numbered; right, the same rules
// as a left-to-right flow: the sentence's point → the writer's drafts → Jev's
// questions → the hard-rule gate → the code's decision → the kept sentence.
// Try tabs switch the flow between tries (the kept try first). A rule (left
// line or Jev row) opens its detail below; hovering one highlights both sides.
//   data:   SentenceFlowData
//   emits:  'wr-principle-select' { key: string | null }

import '@ui-sdk/web/segmented-control';
import { CLIMB, type ClimbIteration } from '../../../src/shared/learning';
import type { EvalsView, GenerationDetail, PlaybookView } from '../../../src/shared/learning-api';
import { WrElement, define, esc, fmt2 } from '../loop/element';
import { ICON_SCORE, kindIcon } from './jev-icons';
import { type FlowPrinciple, letter, STEP_DETAIL_CSS, stepDetailHtml } from './jev-step-detail';

export type SentenceCompare = { text: string; score: number };

export type SentenceFlowData = {
  generation: GenerationDetail;
  playbook: PlaybookView;
  evals: EvalsView;
  /** Show only this slot, opened. Undefined: every slot as a collapsed row, plus the prose footer. */
  slot_index?: number;
  /** The older version of the `slot_index` sentence (single-slot mode only). */
  compare?: SentenceCompare | null;
  /** The older version of each sentence, keyed by slot_index (whole-field mode). */
  compare_by_slot?: Record<number, SentenceCompare> | null;
};

type Slot = GenerationDetail['slots'][number];

const best = (it: ClimbIteration) => it.variants[it.best_index]!;
/** The question's first sentence, for the diagram; the detail panel shows it whole. */
const firstQuestion = (t: string) => t.match(/^.+?\?(?=\s|$)/)?.[0] ?? t;
/** The try that produced the kept sentence (else the best-scoring one). */
function keptTry(s: Slot) {
  const i = s.iterations.findIndex((it) => best(it).text === s.final_text);
  if (i >= 0) return i;
  let k = 0;
  s.iterations.forEach((it, j) => {
    if (best(it).score > best(s.iterations[k]!).score) k = j;
  });
  return k;
}

class SentenceFlow extends WrElement<SentenceFlowData> {
  /** Open row; undefined = the default (slot_index when given, else none). */
  #open: number | null | undefined = undefined;
  #attempt = -1; // iteration index; -1 = the kept try
  #picked: string | null = null;
  #hover: string | null = null;
  #allEvals = false;
  #pendingFocus: string | null = null;

  set data(v: SentenceFlowData | null) {
    // Fresh data for the same draft (a refresh) keeps the open row, try and rule.
    const prev = super.data;
    if (!prev || !v || prev.generation.generation_id !== v.generation.generation_id || prev.slot_index !== v.slot_index) {
      this.#open = undefined;
      this.#attempt = -1;
      this.#picked = null;
    }
    this.#hover = null;
    super.data = v;
  }
  get data(): SentenceFlowData | null {
    return super.data;
  }

  protected empty() {
    return '<p class="none">No sentence to show.</p>';
  }

  protected css() {
    return `
      :host { display: block; container: flow / inline-size; }
      .none { margin: 0; font-size: var(--_text-sm); color: var(--_muted); }

      /* one compact row per sentence */
      .sents { border-top: 1px solid var(--_line); }
      .sent { border-bottom: 1px solid var(--_line); }
      .srow { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto 12px; gap: var(--_space-3); align-items: center; width: 100%; text-align: left; background: none; border: 0; padding: var(--_space-2) var(--_space-1); cursor: pointer; color: var(--_ink); font-size: var(--_text-md); line-height: 1.4; }
      .srow:hover { background: var(--_soft); }
      .sent.open .srow { background: var(--_soft); }
      .sn { font: var(--_text-xs) var(--_mono); color: var(--_muted); text-align: right; }
      .stext { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
      .was { color: var(--_muted); text-decoration-color: var(--_status-fail); }
      .to { color: var(--_muted); margin: 0 var(--_space-2); }
      .smeta { display: flex; align-items: center; gap: var(--_space-2); white-space: nowrap; }
      .chip.score { color: var(--_ink); }
      .chip.score.up { color: var(--_status-ok-ink); border-color: var(--_status-ok); background: var(--_status-ok-soft); }
      .chip.score.down { color: var(--_status-fail-ink); border-color: var(--_status-fail); background: var(--_status-fail-soft); }
      .tries { font: var(--_text-xs) var(--_mono); color: var(--_muted); }
      .chev { width: 7px; height: 7px; border-right: 1.5px solid var(--_muted); border-bottom: 1.5px solid var(--_muted); transform: rotate(-45deg); }
      .sent.open .chev { transform: rotate(45deg); margin-top: -4px; }
      .sbody { padding: var(--_space-3) 0 var(--_space-4); }
      .prose { margin: var(--_space-2) 0 0; font-size: var(--_text-sm); color: var(--_ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .prose .caps { margin-right: var(--_space-2); }
      .caps { font-size: var(--_text-xs); font-weight: var(--_weight-semibold); text-transform: uppercase; letter-spacing: .1em; color: var(--_muted); }
      .num-c { display: inline-grid; place-items: center; width: 16px; height: 16px; border: 1px solid currentColor; border-radius: 50%; font: var(--_weight-semibold) 10px var(--_mono); letter-spacing: 0; margin-right: 6px; vertical-align: 1px; }
      .ico { flex: none; display: block; }

      .halves { display: grid; grid-template-columns: 1fr; gap: var(--_space-4); align-items: start; }
      /* narrow: the rules wrap as one compact strip above the flow; wide: a numbered column beside it */
      .book ol { display: flex; flex-wrap: wrap; gap: 0 var(--_space-2); }
      .book .line { width: auto; grid-template-columns: auto 14px auto; padding: var(--_space-1); }
      .book header { border-bottom: 0; margin-bottom: 0; padding-bottom: 0; }
      @container flow (min-width: 1240px) {
        .book header { border-bottom: 1px solid var(--_line); margin-bottom: var(--_space-1); padding-bottom: var(--_space-2); }
        .halves { grid-template-columns: minmax(200px, 236px) minmax(0, 1fr); }
        .book ol { display: block; }
        .book .line { width: 100%; grid-template-columns: 18px 14px 1fr; padding: var(--_space-2) var(--_space-1); }
      }

      /* left: the playbook card */
      .book { border: 1px solid var(--_line-strong); border-radius: var(--_radius-md); background: var(--_panel); padding: var(--_space-3) var(--_space-3) var(--_space-2); }
      .book header { display: flex; align-items: baseline; gap: var(--_space-2); padding: 0 var(--_space-1) var(--_space-2); border-bottom: 1px solid var(--_line); margin-bottom: var(--_space-1); }
      .book header .v { margin-left: auto; font: var(--_text-xs) var(--_mono); color: var(--_muted); }
      .book ol { margin: 0; padding: 0; list-style: none; }
      .line { display: grid; grid-template-columns: 18px 14px 1fr; gap: var(--_space-2); align-items: start; width: 100%; text-align: left; background: none; border: 0; border-radius: var(--_radius-sm); padding: var(--_space-2) var(--_space-1); cursor: pointer; font-size: var(--_text-sm); line-height: 1.4; color: var(--_ink); }
      .line .n { font: var(--_text-xs) var(--_mono); color: var(--_muted); padding-top: 1px; }
      .line .ico { margin-top: 2px; color: var(--_muted); }

      /* top bar */
      .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--_space-2) var(--_space-4); margin-bottom: var(--_space-3); }
      ui-segmented-control { position: relative; display: inline-flex; isolation: isolate; padding: 3px; gap: 2px; border-radius: var(--_radius-md); background: var(--_soft); border: 1px solid var(--_line); }
      ui-segmented-control-indicator { position: absolute; z-index: -1; top: var(--segmented-control-indicator-top); left: var(--segmented-control-indicator-left);
        width: var(--segmented-control-indicator-width); height: var(--segmented-control-indicator-height);
        border-radius: var(--_radius-sm); background: var(--_panel); box-shadow: var(--_shadow-sm), 0 0 0 1px var(--_line); }
      ui-segmented-control-indicator:not([data-visible]) { visibility: hidden; }
      ui-segmented-control-item { display: inline-flex; align-items: baseline; gap: var(--_space-1); padding: 2px var(--_space-3); border-radius: var(--_radius-sm); font-size: var(--_text-sm); font-weight: var(--_weight-semibold); color: var(--_muted); cursor: pointer; user-select: none; }
      ui-segmented-control-item[data-checked] { color: var(--_ink); }
      ui-segmented-control-item .s { font: var(--_weight-medium) var(--_text-xs) var(--_mono); color: var(--_muted); }

      /* right: the workflow */
      .scroll { overflow-x: auto; padding-bottom: var(--_space-1); }
      .flow { display: grid; min-width: 830px; align-items: stretch;
        grid-template-columns: minmax(96px, 128px) 18px minmax(148px, 1.25fr) 18px minmax(168px, 1.35fr) 22px 68px 22px minmax(128px, 1fr) 18px minmax(136px, 1fr);
        grid-template-rows: auto auto 46px 26px; }
      .hd { grid-row: 1; align-self: end; padding: 0 0 var(--_space-2); white-space: nowrap; }
      .c1 { grid-column: 1; } .c3 { grid-column: 3; } .c5 { grid-column: 5; } .c7 { grid-column: 7; } .c9 { grid-column: 9; } .c11 { grid-column: 11; }
      .a2 { grid-column: 2; } .a4 { grid-column: 4; } .a6 { grid-column: 6; } .a8 { grid-column: 8; } .a10 { grid-column: 10; }
      .node { grid-row: 2; min-width: 0; }
      .box { border: 1px solid var(--_line-strong); border-radius: var(--_radius-md); background: var(--_panel); padding: var(--_space-2) var(--_space-3); display: flex; flex-direction: column; gap: var(--_space-1); }
      .box > .t { font-size: var(--_text-xs); color: var(--_muted); margin-bottom: 2px; }
      .pill { align-self: center; border: 1px solid var(--_line-strong); border-radius: var(--_radius-lg); background: var(--_soft); padding: var(--_space-2) var(--_space-3); font-size: var(--_text-sm); line-height: 1.35; }
      .pill .t { display: block; font: var(--_weight-semibold) var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); margin-bottom: 2px; white-space: nowrap; }
      .pill .sub { display: block; font-size: var(--_text-xs); color: var(--_muted); margin-top: var(--_space-1); }

      /* arrows */
      .arr { grid-row: 2; position: relative; align-self: center; height: 9px; }
      .arr::before { content: ''; position: absolute; left: 2px; right: 5px; top: 4px; border-top: 1px solid var(--_ink); }
      .arr::after { content: ''; position: absolute; right: 1px; top: 1px; border: 4px solid transparent; border-left: 5px solid var(--_ink); border-right: 0; }
      .arr .yes { position: absolute; bottom: 8px; left: 0; right: 0; text-align: center; font: var(--_text-xs) var(--_mono); color: var(--_muted); }
      .arr.off::before { border-top-color: var(--_line-strong); }
      .arr.off::after { border-left-color: var(--_line-strong); }

      /* drafts */
      .drafts { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--_space-1); }
      .draft { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: var(--_space-2); align-items: start; font-size: var(--_text-sm); line-height: 1.35; border: 1px solid transparent; border-radius: var(--_radius-sm); padding: 3px var(--_space-1); }
      .draft .l { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); color: var(--_muted); padding-top: 1px; }
      .draft .x { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--_muted); }
      .draft .s { font: var(--_text-xs) var(--_mono); color: var(--_muted); padding-top: 1px; }
      .draft.win { border-color: var(--_status-ok); }
      .draft.win .x { color: var(--_ink); }
      .draft.win .s { color: var(--_status-ok-ink); font-weight: var(--_weight-semibold); }
      .draft.zero .s { color: var(--_status-fail-ink); }

      /* Jev rows */
      .jev { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; }
      .row { display: grid; grid-template-columns: 14px 1fr auto; gap: var(--_space-2); align-items: start; width: 100%; text-align: left; background: none; border: 0; border-radius: var(--_radius-sm); padding: var(--_space-1); cursor: pointer; font-size: var(--_text-sm); line-height: 1.35; color: var(--_ink); }
      .row .ico { margin-top: 2px; color: var(--_muted); }
      .row .qt { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
      .row .pass { font: var(--_text-xs) var(--_mono); color: var(--_muted); padding-top: 1px; white-space: nowrap; }
      .row .pass.low { color: var(--_status-fail-ink); }

      /* focus: a rule highlighted on both sides, everything else muted */
      .line.hl, .row.hl { background: var(--_accent-soft); color: var(--_ink); }
      .line.hl .ico, .row.hl .ico, .line.hl .n { color: var(--_accent-ink); }
      .line.sel, .row.sel { background: var(--_accent-soft); box-shadow: inset 0 0 0 1px var(--_accent); }
      .focus .line:not(.hl):not(.sel), .focus .row:not(.hl):not(.sel) { color: var(--_muted); }
      .focus .line:not(.hl) .ico, .focus .row:not(.hl) .ico { color: var(--_faint); }
      .focus .dim { border-color: var(--_line); }
      .focus .dim .t, .focus .dim .x, .focus .dim .big { color: var(--_muted); }

      /* gate */
      .gate { grid-row: 2; display: flex; flex-direction: column; align-items: center; text-align: center; }
      .gate .top, .gate .drop { flex: 1 1 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
      .gate .top { padding-bottom: var(--_space-2); }
      .gate .drop { margin-top: 6px; border-left: 1px solid var(--_ink); width: 0; }
      .gate.pass .drop { border-left-color: var(--_line-strong); }
      .dia { width: 30px; height: 30px; transform: rotate(45deg); border: 1px solid var(--_ink); background: var(--_panel); border-radius: 3px; }
      .gate .t { font-size: var(--_text-xs); color: var(--_muted); line-height: 1.25; }
      .gate.hard .dia { border-color: var(--_status-fail); }
      .no { grid-row: 3; grid-column: 7; position: relative; display: flex; justify-content: center; z-index: 1; }
      .no::before { content: ''; position: absolute; top: 0; height: 4px; left: 50%; border-left: 1px solid var(--_ink); }
      .no::after { content: ''; position: absolute; top: 2px; left: calc(50% - 4px); border: 4px solid transparent; border-top: 5px solid var(--_ink); border-bottom: 0; }
      .no .lb { position: absolute; top: -20px; left: calc(50% + 4px); font: var(--_text-xs) var(--_mono); color: var(--_muted); }
      .no .chip { margin-top: 9px; background: var(--_panel); }
      .no.off::before { border-left-color: var(--_line-strong); }
      .no.off::after { border-top-color: var(--_line-strong); }
      .no.off .chip { color: var(--_muted); border-color: var(--_line-strong); border-style: dashed; }

      /* the code decides */
      .big { display: flex; align-items: center; gap: var(--_space-2); font: var(--_weight-semibold) var(--_text-xl) var(--_mono); color: var(--_ink); font-variant-numeric: tabular-nums; }
      .big .ico { color: var(--_accent-ink); }
      .big small { font: var(--_text-xs) var(--_sans); color: var(--_muted); font-weight: 400; white-space: nowrap; }
      .chips { display: flex; flex-wrap: wrap; gap: var(--_space-1); align-items: center; margin-top: var(--_space-1); }
      .chip { display: inline-block; font: var(--_weight-semibold) var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); border: 1px solid var(--_line-strong); color: var(--_muted); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
      .chip.ok { color: var(--_status-ok-ink); border-color: var(--_status-ok); background: var(--_status-ok-soft); }
      .chip.again { color: var(--_status-attention-ink); border-color: var(--_status-attention); background: var(--_status-attention-soft); }
      .chip.bad { color: var(--_status-fail-ink); border-color: var(--_status-fail); background: var(--_status-fail-soft); }
      .why { font-size: var(--_text-xs); color: var(--_muted); }

      /* output */
      .out { align-self: center; border-color: var(--_status-ok); background: var(--_panel); }
      .out .old { display: block; color: var(--_muted); text-decoration: line-through; text-decoration-color: var(--_status-fail); margin-bottom: var(--_space-1); }
      .out .sc { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); color: var(--_status-ok-ink); }
      .out .old .sc { color: var(--_muted); font-weight: 400; }
      .out.flag { border-color: var(--_status-attention); }
      .out.flag .sc { color: var(--_status-attention-ink); }

      /* try-again loop under the flow, from the decision back to the writer */
      .loop { grid-row: 3 / 5; grid-column: 3 / 10; position: relative; pointer-events: none; }
      .loop .ln { position: absolute; left: 48px; right: 48px; top: 0; bottom: 12px; border: 1px dashed var(--_status-attention); border-top: 0; border-radius: 0 0 8px 8px; }
      .loop .ln::before { content: ''; position: absolute; left: -5px; top: -1px; border: 4px solid transparent; border-bottom: 5px solid var(--_status-attention); border-top: 0; }
      .loop .lb { position: absolute; bottom: 4px; left: 50%; transform: translateX(-50%); background: var(--_panel); padding: 0 var(--_space-2); font: var(--_weight-semibold) var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_status-attention-ink); white-space: nowrap; }
      .loop.off .ln { border-color: var(--_line-strong); }
      .loop.off .ln::before { border-bottom-color: var(--_line-strong); }
      .loop.off .lb { color: var(--_muted); font-weight: 400; }
      ${STEP_DETAIL_CSS}
    `;
  }

  /** The playbook rules this generation was judged on, in its order, with their text from the playbook. */
  #principles(d: SentenceFlowData): FlowPrinciple[] {
    const book = new Map(d.playbook.active.content.principles.map((p) => [p.key, p]));
    return d.generation.principles.map((g, i) => {
      const p = book.get(g.key);
      return {
        n: i + 1,
        key: g.key,
        kind: g.kind,
        threshold: g.threshold,
        weight: g.weight,
        statement: p?.statement ?? g.key.replace(/_/g, ' '),
        instructions: p?.question.instructions ?? '',
        examples: p?.examples ?? [],
      };
    });
  }

  #compareFor(d: SentenceFlowData, s: Slot): SentenceCompare | null {
    if (d.slot_index !== undefined) return s.slot_index === d.slot_index ? (d.compare ?? null) : null;
    return d.compare_by_slot?.[s.slot_index] ?? null;
  }

  protected html(d: SentenceFlowData) {
    const whole = d.slot_index === undefined;
    const slots = whole ? d.generation.slots : d.generation.slots.filter((s) => s.slot_index === d.slot_index);
    if (!slots.length) return '<p class="none">This draft has no sentences.</p>';
    const open = this.#open === undefined ? (d.slot_index ?? null) : this.#open;
    const ps = this.#principles(d);
    const rows = slots.map((s) => this.#row(d, s, ps, s.slot_index === open)).join('');
    const prose =
      whole && d.generation.prose
        ? `<p class="prose" title="${esc(d.generation.prose)}"><span class="caps">Smoothed prose${d.generation.smoothed ? '' : ' · bullets kept'}</span>${esc(d.generation.prose)}</p>`
        : '';
    return `<div class="sents">${rows}</div>${prose}`;
  }

  #row(d: SentenceFlowData, s: Slot, ps: FlowPrinciple[], open: boolean) {
    const cmp = this.#compareFor(d, s);
    const n = s.iterations.length;
    const delta = cmp ? s.final_score - cmp.score : 0;
    const dir = delta > 0.005 ? ' up' : delta < -0.005 ? ' down' : '';
    const head = `<button type="button" class="srow" data-open="${s.slot_index}" data-fid="srow-${s.slot_index}" aria-expanded="${open}">
      <span class="sn">${s.slot_index + 1}</span>
      <span class="stext">${cmp ? `<s class="was">${esc(cmp.text)}</s><span class="to" aria-label="became">→</span>` : ''}<span class="now">${esc(s.final_text)}</span></span>
      <span class="smeta"><span class="chip score${dir}">${cmp ? `${fmt2(cmp.score)} → ` : ''}${fmt2(s.final_score)}</span><span class="tries">${n} ${n === 1 ? 'try' : 'tries'}</span>${s.flagged ? '<span class="chip again">flagged</span>' : ''}</span>
      <span class="chev" aria-hidden="true"></span>
    </button>`;
    return `<section class="sent${open ? ' open' : ''}">${head}${open ? `<div class="sbody">${this.#expanded(d, s, ps)}</div>` : ''}</section>`;
  }

  #expanded(d: SentenceFlowData, slot: Slot, ps: FlowPrinciple[]) {
    const focus = this.#hover ?? this.#picked;
    const cls = (key: string) => `${key === focus ? ' hl' : ''}${key === this.#picked ? ' sel' : ''}`;

    const version = d.playbook.active.version;
    const used = d.generation.playbook_version;
    const book = `<aside class="book" aria-label="Playbook rules">
      <header><span class="caps">Playbook v${version}</span>${used !== version ? `<span class="v">drafted on v${used}</span>` : ''}</header>
      ${
        ps.length
          ? `<ol>${ps
              .map(
                (p) => `<li><button type="button" class="line${cls(p.key)}" data-key="${esc(p.key)}" data-fid="line-${esc(p.key)}" aria-pressed="${p.key === this.#picked}">
                  <span class="n">${p.n}</span>${kindIcon(p.kind)}<span>${esc(p.statement)}</span></button></li>`,
              )
              .join('')}</ol>`
          : '<p class="none">No rules in this playbook.</p>'
      }
    </aside>`;

    const its = slot.iterations;
    const k = its.length ? (this.#attempt < 0 || this.#attempt >= its.length ? keptTry(slot) : this.#attempt) : -1;
    const tries =
      its.length > 1
        ? `<ui-segmented-control data-ctl="try" aria-label="Try" default-value="${k}">
          <ui-segmented-control-indicator></ui-segmented-control-indicator>
          ${its.map((it, i) => `<ui-segmented-control-item value="${i}" data-fid="try-${i}">Try ${it.attempt}<span class="s">${fmt2(best(it).score)}</span></ui-segmented-control-item>`).join('')}
        </ui-segmented-control>`
        : '';
    const bar = tries ? `<div class="bar">${tries}</div>` : '';

    const flow = k < 0 ? '<p class="none">No tries recorded for this sentence.</p>' : this.#flow(d, slot, ps, k, focus, cls);
    const pickedP = this.#picked ? ps.find((p) => p.key === this.#picked) : undefined;
    const detail = pickedP && k >= 0 ? stepDetailHtml(pickedP, its[k]!.variants, its[k]!.best_index, its[k]!.attempt, d.evals, this.#allEvals) : '';

    return `<div class="halves${focus ? ' focus' : ''}">${book}<div class="right">${bar}${flow}${detail}</div></div>`;
  }

  #flow(d: SentenceFlowData, slot: Slot, ps: FlowPrinciple[], k: number, focus: string | null, cls: (key: string) => string) {
    const its = slot.iterations;
    const it = its[k]!;
    const win = best(it);
    const hardKeys = new Set(ps.filter((p) => p.kind === 'hard_rule').map((p) => p.key));
    const failsHard = (v: (typeof it.variants)[number]) => v.judgements.some((j) => hardKeys.has(j.principle_key) && !j.passed);
    const blocked = it.variants.map((v, i) => (failsHard(v) ? letter(i) : '')).filter(Boolean);
    const allBlocked = blocked.length === it.variants.length && it.variants.length > 0;

    const laterBetter = its.slice(k + 1).some((x) => best(x).score > win.score);
    const keep = k === its.length - 1 || !laterBetter;
    const under = ps.filter((p) => win.judgements.some((j) => j.principle_key === p.key && !j.passed)).map((p) => p.n);

    const input = `<div class="node pill c1"><span class="t">Sentence ${slot.slot_index + 1}</span>${esc(slot.point)}<span class="sub">${esc(slot.question)}</span></div>`;

    const drafts = `<div class="node box c3 dim"><ul class="drafts">${it.variants
      .map((v, i) => {
        const zero = failsHard(v) || v.score === 0;
        return `<li class="draft${i === it.best_index ? ' win' : ''}${zero ? ' zero' : ''}" title="${esc(v.text)}">
          <span class="l">${letter(i)}</span><span class="x">${esc(v.text)}</span><span class="s">${fmt2(v.score)}</span></li>`;
      })
      .join('')}</ul></div>`;

    const jev = `<div class="node box c5"><ul class="jev">${ps
      .map((p) => {
        const js = it.variants.map((v) => v.judgements.find((j) => j.principle_key === p.key)).filter((j) => j);
        const passed = js.filter((j) => j!.passed).length;
        return `<li><button type="button" class="row${cls(p.key)}" data-key="${esc(p.key)}" data-fid="row-${esc(p.key)}" aria-pressed="${p.key === this.#picked}">
          ${kindIcon(p.kind)}<span class="qt" title="${esc(p.instructions || p.statement)}">${esc(p.instructions ? firstQuestion(p.instructions) : p.statement)}</span>
          <span class="pass${passed === 0 && js.length ? ' low' : ''}" title="drafts that pass">${js.length ? `${passed}/${js.length}` : '—'}</span></button></li>`;
      })
      .join('')}</ul></div>`;

    const gate = `<div class="gate c7${blocked.length ? ' hard' : ' pass'}"><span class="top"><span class="t">hard rules pass?</span></span><span class="dia" aria-hidden="true"></span><span class="drop"></span></div>`;
    const no = `<div class="no${blocked.length ? '' : ' off'}"><span class="lb">no</span><span class="chip${blocked.length ? ' bad' : ''}">score 0${blocked.length ? ` · ${blocked.join(', ')}` : ''}</span></div>`;

    const decide = `<div class="node box c9 dim">
      <div class="big">${ICON_SCORE}${fmt2(allBlocked ? 0 : win.score)}<small>draft ${letter(it.best_index)}</small></div>
      <div class="chips"><span class="chip ${keep ? 'ok' : 'again'}">${keep ? 'keep' : 'try again'}</span><span class="chip">try ${it.attempt} of ${Math.max(CLIMB.iterations, its.length)}</span></div>
      ${under.length ? `<span class="why">Below bar: ${under.map((n) => `rule ${n}`).join(', ')}</span>` : '<span class="why">Every rule clears its bar.</span>'}
    </div>`;

    const output = `<div class="node pill out c11${slot.flagged ? ' flag' : ''}"><span class="t">Kept${slot.flagged ? ' · flagged' : ''}</span>${esc(slot.final_text)} <span class="sc">${fmt2(slot.final_score)}</span></div>`;

    const loop = `<div class="loop${keep ? ' off' : ''}" aria-hidden="true"><span class="ln"></span><span class="lb">${keep ? 'try again' : `try again → try ${it.attempt + 1}`}</span></div>`;

    return `<div class="scroll"><div class="flow" role="group" aria-label="How sentence ${slot.slot_index + 1} was written, try ${it.attempt}">
      <span class="hd caps c3">The writer drafts</span>
      <span class="hd caps c5"><span class="num-c">1</span>Jev answers</span>
      <span class="hd caps c9"><span class="num-c">2</span>The code decides</span>
      ${input}<span class="arr a2"></span>${drafts}<span class="arr a4"></span>${jev}<span class="arr a6"></span>${gate}
      <span class="arr a8${allBlocked ? ' off' : ''}"><span class="yes">yes</span></span>${decide}<span class="arr a10${keep ? '' : ' off'}"></span>${output}
      ${no}${loop}
    </div></div>`;
  }

  protected wire() {
    const focusId = this.#pendingFocus;
    this.#pendingFocus = null;
    // ui-sdk items take their tabindex after upgrade, so focus on the next frame.
    if (focusId) requestAnimationFrame(() => this.root.querySelector<HTMLElement>(`[data-fid="${focusId}"]`)?.focus());

    this.root.querySelectorAll<HTMLElement>('[data-open]').forEach((el) =>
      el.addEventListener('click', () => {
        const v = Number(el.dataset.open);
        const d = this.data;
        const current = this.#open === undefined ? (d?.slot_index ?? null) : this.#open;
        this.#open = current === v ? null : v;
        this.#attempt = -1;
        this.#hover = null;
        if (this.#picked) this.emit('wr-principle-select', { key: null });
        this.#picked = null;
        this.#rerender(`srow-${v}`);
      }),
    );
    this.root.querySelector('[data-ctl=try]')?.addEventListener('valuechange', (e) => {
      const v = Number((e as CustomEvent<{ value: string | null }>).detail.value);
      if (Number.isNaN(v)) return;
      this.#attempt = v;
      this.#rerender(`try-${v}`);
    });
    this.root.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      const key = el.dataset.key!;
      el.addEventListener('click', () => {
        this.#picked = this.#picked === key ? null : key;
        this.#allEvals = false;
        this.#hover = null;
        this.emit('wr-principle-select', { key: this.#picked });
        this.#rerender(el.dataset.fid ?? null);
      });
      el.addEventListener('pointerenter', () => this.#setHover(key));
      el.addEventListener('pointerleave', () => this.#setHover(null));
    });
    this.root.querySelector('[data-act=all-evals]')?.addEventListener('click', () => {
      this.#allEvals = !this.#allEvals;
      this.#rerender('all-evals');
    });
    this.root.querySelector('[data-act=close]')?.addEventListener('click', () => {
      const key = this.#picked;
      this.#picked = null;
      this.emit('wr-principle-select', { key: null });
      this.#rerender(key ? `row-${key}` : null);
    });
  }


  #rerender(focusId: string | null) {
    // Keep focus on the control that caused the change.
    this.#pendingFocus = focusId;
    this.update();
  }

  /** Hover highlights without re-rendering, so it is instant and keeps ui-sdk state. */
  #setHover(key: string | null) {
    this.#hover = key;
    const focus = key ?? this.#picked;
    this.root.querySelector('.halves')?.classList.toggle('focus', !!focus);
    this.root.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => el.classList.toggle('hl', el.dataset.key === focus));
  }
}

define('wr-sentence-flow', SentenceFlow);
