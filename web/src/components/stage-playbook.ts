// <wr-stage-playbook>: the active playbook (the policy): its principles as the
// typed questions Jev asks, with threshold, weight and examples.
//   data:   PlaybookView
//   emits:  nothing

import type { PlaybookView } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

class StagePlaybook extends WrElement<PlaybookView> {
  protected css() {
    return `
      :host { display: block; }
      h3 { font-size: 15px; margin: 0 0 8px; }
      .section { font-size: 13px; color: var(--_muted); margin: 0 0 12px; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
      .p { border: 1px solid var(--_line); border-radius: 10px; padding: 10px 12px; background: var(--_panel); font-size: 13px; }
      .p header { display: flex; align-items: baseline; gap: 6px; margin-bottom: 4px; }
      .key { font-family: var(--_mono); font-weight: 650; font-size: 13px; }
      .kind { font-size: 11px; padding: 0 6px; border-radius: 999px; background: var(--_soft); color: var(--_muted); }
      .kind.hard_rule { color: var(--_bad); }
      .ov { font-size: 11px; color: var(--_accent); }
      .stmt { margin: 2px 0 6px; }
      .q { color: var(--_muted); font-style: italic; margin: 0 0 6px; }
      .meta { font-family: var(--_mono); font-size: 12px; color: var(--_muted); }
      .ex { margin-top: 6px; font-size: 12px; }
      .ex s { color: var(--_bad); }
      .ex ins { color: var(--_ok); text-decoration: none; }
    `;
  }

  protected html(d: PlaybookView) {
    const { content, version } = d.active;
    const ps = content.principles
      .map(
        (p) => `<div class="p">
          <header><span class="key">${esc(p.key)}</span><span class="kind ${p.kind}">${p.kind === 'hard_rule' ? 'hard rule' : 'preference'}</span>${p.overrides ? '<span class="ov">overrides base</span>' : ''}</header>
          <div class="stmt">${esc(p.statement)}</div>
          <div class="q">Jev asks: “${esc(p.question.instructions)}”</div>
          <div class="meta">threshold ${p.threshold.toFixed(2)}${p.kind === 'hard_rule' ? ' · gate' : ` · weight ${p.weight}`}</div>
          ${p.examples.map((e) => `<div class="ex"><s>${esc(e.before)}</s> → <ins>${esc(e.after)}</ins></div>`).join('')}
        </div>`,
      )
      .join('');
    const writer = content.sections.writer;
    return `<h3>Active playbook v${version} (inherits base v${d.base_version})</h3>
      ${writer ? `<p class="section">Writer section: ${esc(writer)}</p>` : ''}
      <div class="grid">${ps}</div>`;
  }
}

define('wr-stage-playbook', StagePlaybook);
