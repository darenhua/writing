// <wr-stage-playbook>: the active playbook (the policy): its principles as the
// typed questions Jev asks, with threshold, weight and examples.
//   data:   PlaybookView
//   emits:  nothing

import '@ui-sdk/web/accordion';
import '@ui-sdk/web/meter';
import type { UiMeterElement } from '@ui-sdk/web';
import type { PlaybookView } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

const CHEVRON = `<svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const meter = (cls: string, label: string, aria: string, value: number, max: number) => `
  <ui-meter class="${cls}" value="${value}" min="0" max="${max}" aria-label="${esc(aria)}">
    <ui-meter-label aria-hidden="true">${esc(label)}</ui-meter-label>
    <ui-meter-value></ui-meter-value>
    <ui-meter-track><ui-meter-indicator></ui-meter-indicator></ui-meter-track>
  </ui-meter>`;

class StagePlaybook extends WrElement<PlaybookView> {
  protected css() {
    return `
      :host { display: block; }
      header.top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 10px; margin: 0 0 6px; }
      h3.title { font-size: var(--_text-lg); font-weight: var(--_weight-semibold); letter-spacing: -.01em; margin: 0; }
      .chip { font-size: var(--_text-sm); color: var(--_muted); background: var(--_soft); border: 1px solid var(--_line); border-radius: var(--_radius-pill); padding: 1px 8px; }
      .meta-line { font-size: var(--_text-sm); color: var(--_muted); margin-left: auto; }
      .section { font-size: var(--_text-md); color: var(--_muted); margin: 0 0 var(--_space-3); padding: 8px 12px; border-left: 3px solid var(--_line); background: var(--_soft); border-radius: 0 var(--_radius-sm) var(--_radius-sm) 0; line-height: 1.45; }
      .section b { color: var(--_ink); font-weight: var(--_weight-semibold); }

      ui-accordion { display: block; border: 1px solid var(--_line); border-radius: var(--_radius-lg); background: var(--_panel); overflow: hidden; box-shadow: var(--_shadow-sm); }
      ui-accordion-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 16px; border-top: 1px solid var(--_line); transition: background-color var(--_dur-fast) var(--_ease); }
      ui-accordion-item:first-child { border-top: 0; }
      ui-accordion-item:hover { background: color-mix(in srgb, var(--_soft) 60%, var(--_panel)); }
      ui-accordion-item[data-open] { background: color-mix(in srgb, var(--_soft) 45%, var(--_panel)); }
      ui-accordion-header { min-width: 0; }
      ui-accordion-header h4 { margin: 0; font: inherit; }
      ui-accordion-trigger button { all: unset; box-sizing: border-box; display: grid; grid-template-columns: 16px minmax(0, 1fr); column-gap: 8px; align-items: start;
        width: 100%; padding: 12px 0 12px 14px; cursor: pointer; color: var(--_ink); border-radius: var(--_radius-sm); }
      ui-accordion-trigger button:focus-visible { box-shadow: inset 0 0 0 2px var(--_focus); }
      .chev { margin-top: 2px; color: var(--_muted); transform: rotate(-90deg); transition: transform var(--_dur) var(--_ease); }
      .chev:dir(rtl) { transform: rotate(90deg); }
      [data-slot="accordion-trigger"][data-open] .chev { transform: rotate(0deg); }
      .head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
      .key { font-family: var(--_mono); font-weight: var(--_weight-semibold); font-size: var(--_text-md); }
      .kind { font-size: var(--_text-xs); font-weight: var(--_weight-medium); padding: 0 7px; line-height: 18px; border-radius: var(--_radius-pill); }
      .kind.hard_rule { color: var(--_status-fail-ink); background: var(--_status-fail-soft); }
      .kind.preference { color: var(--_accent-ink); background: var(--_accent-soft); }
      .ov { font-size: var(--_text-xs); color: var(--_accent); }
      .stmt { grid-column: 2; margin-top: 3px; font-size: var(--_text-md); line-height: 1.45; color: var(--_ink); }
      [data-slot="accordion-trigger"]:not([data-open]) .stmt { color: var(--_muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

      .meters { display: flex; gap: 14px; padding-right: 14px; align-self: start; padding-top: 12px; }
      ui-meter { display: grid; grid-template-columns: auto auto; grid-template-areas: "label value" "track track"; align-items: baseline; column-gap: 8px; row-gap: 4px; width: 120px; }
      ui-meter-label { grid-area: label; white-space: nowrap; font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); }
      ui-meter-value { grid-area: value; white-space: nowrap; justify-self: end; font-family: var(--_mono); font-size: var(--_text-sm); font-variant-numeric: tabular-nums; }
      ui-meter-track { grid-area: track; display: block; height: 6px; border-radius: var(--_radius-pill); background: var(--_line); overflow: hidden; }
      ui-meter-indicator { display: block; height: 100%; border-radius: inherit; background: var(--_accent); transition: width var(--_dur-slow) var(--_ease); }
      ui-meter.threshold ui-meter-indicator { background: var(--_ink); opacity: .7; }
      .gate { width: 120px; display: grid; grid-template-columns: auto auto; align-items: baseline; column-gap: 8px; row-gap: 4px; }
      .gate .l { font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); }
      .gate .v { justify-self: end; font-size: var(--_text-sm); color: var(--_status-fail-ink); font-weight: var(--_weight-semibold); }
      .gate .t { grid-column: 1 / -1; height: 6px; border-radius: var(--_radius-pill); background: repeating-linear-gradient(-45deg, var(--_status-fail-soft) 0 4px, transparent 4px 8px); border: 1px solid var(--_status-fail-soft); }
      ui-accordion-panel { grid-column: 1 / -1; overflow: hidden; height: var(--accordion-panel-height); transition: height var(--_dur) var(--_ease); }
      ui-accordion-panel:is([data-starting-style], [data-ending-style]) { height: 0; }
      .body { padding: 0 14px 14px 38px; display: grid; gap: var(--_space-2) var(--_space-3); font-size: var(--_text-md); }
      .q { margin: 0; padding: 8px 12px; border-radius: var(--_radius-sm); background: var(--_panel); border: 1px solid var(--_line); line-height: 1.45; }
      .q small { display: block; font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); margin-bottom: 2px; }
      .q span { font-style: italic; }
      .exs { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
      .exs small { font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); }
      .ex { display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: start; font-size: var(--_text-sm); line-height: 1.45; }
      .ex del, .ex ins { display: block; padding: 6px 10px; border-radius: var(--_radius-sm); text-decoration: none; }
      .ex del { background: color-mix(in srgb, var(--_bad) 7%, var(--_panel)); color: color-mix(in srgb, var(--_bad) 70%, var(--_ink)); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--_bad) 40%, transparent); }
      .ex ins { background: color-mix(in srgb, var(--_ok) 8%, var(--_panel)); color: color-mix(in srgb, var(--_ok) 70%, var(--_ink)); }
      .ex .arrow { color: var(--_idle); padding-top: 6px; }
      .none { color: var(--_idle); font-size: var(--_text-sm); }
      @media (max-width: 640px) { ui-accordion-item { grid-template-columns: 1fr; } .meters { padding: 0 14px 12px 38px; } .ex { grid-template-columns: 1fr; } .ex .arrow { display: none; } }
    `;
  }

  protected html(d: PlaybookView) {
    const { content, version, created_by, created_at } = d.active;
    const prefs = content.principles.filter((p) => p.kind !== 'hard_rule');
    const total = prefs.reduce((s, p) => s + p.weight, 0) || 1;
    const items = content.principles
      .map((p) => {
        const hard = p.kind === 'hard_rule';
        const examples = p.examples.length
          ? `<div class="exs"><small>Examples</small><ul class="exs">${p.examples
              .map((e) => `<li class="ex"><del>${esc(e.before)}</del><span class="arrow" aria-hidden="true">→</span><ins>${esc(e.after)}</ins></li>`)
              .join('')}</ul></div>`
          : '<span class="none">No examples yet.</span>';
        return `<ui-accordion-item value="${esc(p.key)}">
          <ui-accordion-header>
            <h4><ui-accordion-trigger><button type="button" aria-expanded="false">
              ${CHEVRON}
              <span class="head"><span class="key">${esc(p.key)}</span><span class="kind ${p.kind}">${hard ? 'hard rule' : 'preference'}</span>${p.overrides ? '<span class="ov">overrides base</span>' : ''}</span>
              <span class="stmt">${esc(p.statement)}</span>
            </button></ui-accordion-trigger></h4>
          </ui-accordion-header>
          <div class="meters">
            ${meter('threshold', 'Threshold', `${p.key} pass threshold`, p.threshold, 1)}
            ${hard ? `<div class="gate" title="Hard rules gate the score: a fail zeroes it. Weight is ignored."><span class="l">Weight</span><span class="v">gate</span><span class="t" aria-hidden="true"></span></div>` : meter('weight', `Weight ×${p.weight}`, `${p.key} weight, ${Math.round((p.weight / total) * 100)}% of the score`, p.weight, total)}
          </div>
          <ui-accordion-panel hidden>
            <div class="body">
              <p class="q"><small>Jev asks</small><span>“${esc(p.question.instructions)}”</span></p>
              ${examples}
            </div>
          </ui-accordion-panel>
        </ui-accordion-item>`;
      })
      .join('');
    const writer = content.sections.writer;
    return `<header class="top">
        <h3 class="title">Active playbook v${version}</h3>
        <span class="chip">inherits base v${d.base_version}</span>
        <span class="chip">${content.principles.length} principles</span>
        <span class="meta-line">by ${esc(created_by)} · ${esc(String(created_at).slice(0, 10))}</span>
      </header>
      ${writer ? `<p class="section"><b>Writer section.</b> ${esc(writer)}</p>` : ''}
      <ui-accordion multiple>${items}</ui-accordion>`;
  }

  protected wire(d: PlaybookView) {
    const prefs = d.active.content.principles.filter((p) => p.kind !== 'hard_rule');
    const total = prefs.reduce((s, p) => s + p.weight, 0) || 1;
    this.root.querySelectorAll<UiMeterElement>('ui-meter.threshold').forEach((m) => (m.format = (v: number) => v.toFixed(2)));
    this.root.querySelectorAll<UiMeterElement>('ui-meter.weight').forEach((m) => (m.format = (v: number) => `${Math.round((v / total) * 100)}%`));
  }
}

define('wr-stage-playbook', StagePlaybook);
