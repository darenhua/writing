import '@ui-sdk/web/collapsible';
import '@ui-sdk/web/meter';
import type { FieldSentences } from '../../../src/shared/learning-api';
import { WrElement, define, esc } from '../loop/element';

// <wr-editor-sentence>: one sentence the writer produced, with its Jev score
// and a "variants" expander listing the other candidates and their scores.
// Clicking a variant asks to swap it in.
//   el.data = { sentence, generation_id }
//   emits 'wr-swap' { generation_id, slot_index, picked_candidate_id } (bubbles, composed)

export type EditorSentenceData = {
  sentence: FieldSentences['sentences'][number];
  generation_id: number | null;
};

type Level = 'high' | 'mid' | 'low';
const level = (score: number): Level => (score >= 0.75 ? 'high' : score >= 0.5 ? 'mid' : 'low');
const LEVEL_LABEL: Record<Level, string> = { high: 'strong', mid: 'fair', low: 'weak' };
const SCORE_FORMAT = { style: 'decimal', minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

const meter = (score: number, size: 'md' | 'sm', label: string) => `
  <ui-meter class="meter ${size}" value="${score}" min="0" max="1" aria-label="${esc(label)}" data-level="${level(score)}">
    <ui-meter-track><ui-meter-indicator></ui-meter-indicator></ui-meter-track>
    <ui-meter-value></ui-meter-value>
  </ui-meter>`;

const delta = (d: number) => {
  const r = Math.round(d * 100) / 100;
  if (r === 0) return '<span class="delta" data-dir="flat">±0.00</span>';
  return `<span class="delta" data-dir="${r > 0 ? 'up' : 'down'}">${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}</span>`;
};

const CHEVRON = `<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export class WrEditorSentence extends WrElement<EditorSentenceData> {
  #open = false;
  #pending: number | null = null;

  protected css() {
    return `
      :host{display:block}
      .row{display:grid;grid-template-columns:22px 1fr auto;gap:var(--_space-3);align-items:start;padding:var(--_space-3) var(--_space-4);
        border-radius:var(--_radius-md);transition:background-color var(--_dur-fast) var(--_ease)}
      :host(:hover) .row,:host(:focus-within) .row{background:var(--_canvas)}
      .idx{font:var(--_weight-medium) var(--_text-xs)/22px var(--_mono);color:var(--_faint);text-align:right;font-variant-numeric:tabular-nums}
      .text{margin:0;font-size:var(--_text-md);line-height:1.6;color:var(--_ink);text-wrap:pretty}
      .row[data-level="low"] .text{text-decoration:underline wavy color-mix(in srgb,var(--_status-fail) 45%,transparent);
        text-decoration-thickness:1px;text-underline-offset:4px}
      .aside{display:flex;align-items:center;gap:var(--_space-2);padding-top:2px}
      .flag{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border-radius:var(--_radius-pill);
        font-size:var(--_text-xs);font-weight:var(--_weight-semibold);color:var(--_status-attention-ink);background:var(--_status-attention-soft)}
      .flag::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--_status-attention)}

      [data-slot="meter"]{display:inline-flex;align-items:center;gap:var(--_space-2)}
      [data-slot="meter-track"]{display:block;position:relative;width:64px;height:6px;border-radius:var(--_radius-pill);
        background:var(--_status-idle-soft);overflow:hidden}
      .meter.sm [data-slot="meter-track"]{width:40px;height:4px}
      [data-slot="meter-indicator"]{display:block;height:100%;border-radius:inherit;background:var(--_status-ok);
        transition:width var(--_dur-slow) var(--_ease)}
      [data-level="mid"] [data-slot="meter-indicator"]{background:var(--_status-attention)}
      [data-level="low"] [data-slot="meter-indicator"]{background:var(--_status-fail)}
      [data-slot="meter-value"]{min-width:2.6em;text-align:right;font:var(--_weight-semibold) var(--_text-sm) var(--_mono);
        font-variant-numeric:tabular-nums;color:var(--_status-ok-ink)}
      [data-level="mid"] [data-slot="meter-value"]{color:var(--_status-attention-ink)}
      [data-level="low"] [data-slot="meter-value"]{color:var(--_status-fail-ink)}
      .meter.sm [data-slot="meter-value"]{font-weight:var(--_weight-medium);font-size:var(--_text-xs)}

      [data-slot="collapsible"]{display:block;margin:-4px 0 0 calc(22px + var(--_space-3) + var(--_space-4));padding-bottom:var(--_space-2)}
      .vt{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px 0 6px;border:0;border-radius:var(--_radius-sm);
        background:transparent;color:var(--_muted);font-size:var(--_text-sm);font-weight:var(--_weight-medium);cursor:pointer;
        transition:background-color var(--_dur-fast) var(--_ease),color var(--_dur-fast) var(--_ease)}
      .vt:hover{background:var(--_soft);color:var(--_ink)}
      .vt .best{color:var(--_faint);font-weight:400}
      .vt .best b{font-family:var(--_mono);font-weight:var(--_weight-semibold);color:var(--_status-ok-ink)}
      .chev{width:14px;height:14px;transition:rotate var(--_dur) var(--_ease)}
      [data-slot="collapsible-trigger"][data-open] .chev{rotate:180deg}
      [data-slot="collapsible-trigger"][data-open] .vt{color:var(--_ink)}

      [data-slot="collapsible-panel"]{display:block;height:var(--collapsible-panel-height);overflow:hidden;
        transition:height var(--_dur) var(--_ease),opacity var(--_dur) var(--_ease)}
      [data-slot="collapsible-panel"]:is([data-starting-style],[data-ending-style]){height:0;opacity:0}
      ul{list-style:none;margin:var(--_space-1) 0;padding:var(--_space-1);display:grid;gap:2px;
        border:1px solid var(--_line);border-radius:var(--_radius-md);background:var(--_panel);box-shadow:var(--_shadow-sm)}
      .variant{width:100%;display:grid;grid-template-columns:1fr auto auto;gap:var(--_space-3);align-items:center;text-align:left;
        padding:var(--_space-2) var(--_space-3);border:0;border-radius:var(--_radius-sm);background:transparent;cursor:pointer;
        transition:background-color var(--_dur-fast) var(--_ease),opacity var(--_dur-fast) var(--_ease)}
      .variant:hover:not(:disabled){background:var(--_accent-soft)}
      .variant:disabled{cursor:default}
      .variant .vtext{font-size:var(--_text-md);line-height:1.5;color:var(--_ink)}
      .variant .use{font-size:var(--_text-xs);font-weight:var(--_weight-semibold);color:var(--_accent-ink);opacity:0;
        transition:opacity var(--_dur-fast) var(--_ease);min-width:5.5em;text-align:right}
      .variant:is(:hover,:focus-visible):not(:disabled) .use,.variant[data-pending] .use{opacity:1}
      .variant[data-pending]{background:var(--_accent-soft)}
      ul[data-busy] .variant:not([data-pending]){opacity:.5}
      .delta{min-width:3.4em;text-align:right;font:var(--_weight-semibold) var(--_text-xs) var(--_mono);font-variant-numeric:tabular-nums;color:var(--_faint)}
      .delta[data-dir="up"]{color:var(--_status-ok-ink)}
      .delta[data-dir="down"]{color:var(--_status-fail-ink)}
      .cell{display:inline-flex;align-items:center;gap:var(--_space-2)}
      .note{margin:var(--_space-1) var(--_space-3) 0;font-size:var(--_text-xs);color:var(--_muted)}
    `;
  }

  protected html(d: EditorSentenceData) {
    const s = d.sentence;
    const lv = level(s.score);
    const variants = [...s.variants].sort((a, b) => b.score - a.score).slice(0, 3);
    const best = variants[0];
    const canSwap = d.generation_id != null;
    const pending = this.#pending;
    return `
      <div class="row" data-level="${lv}">
        <span class="idx" aria-hidden="true">${s.slot_index + 1}</span>
        <p class="text">${esc(s.text)}</p>
        <div class="aside">
          ${s.flagged ? '<span class="flag">Flagged</span>' : ''}
          ${meter(s.score, 'md', `Jev score, ${LEVEL_LABEL[lv]}`)}
        </div>
      </div>
      ${
        variants.length
          ? `<ui-collapsible ${this.#open ? 'default-open' : ''}>
              <ui-collapsible-trigger>
                <button class="vt" type="button">${CHEVRON}
                  <span>${variants.length} variant${variants.length === 1 ? '' : 's'}</span>
                  ${best ? `<span class="best">· best <b>${best.score.toFixed(2)}</b></span>` : ''}
                </button>
              </ui-collapsible-trigger>
              <ui-collapsible-panel>
                <ul ${pending != null ? 'data-busy' : ''} aria-label="Variants for sentence ${s.slot_index + 1}">
                  ${variants
                    .map(
                      (v) => `<li><button class="variant" type="button" data-id="${v.candidate_id}" ${pending === v.candidate_id ? 'data-pending' : ''}
                          ${!canSwap || (pending != null && pending !== v.candidate_id) ? 'disabled' : ''}
                          ${pending === v.candidate_id ? 'aria-busy="true"' : ''}>
                          <span class="vtext">${esc(v.text)}</span>
                          <span class="cell">${meter(v.score, 'sm', 'Jev score')}${delta(v.score - s.score)}</span>
                          <span class="use" aria-hidden="true">${pending === v.candidate_id ? 'Swapping…' : 'Use this'}</span>
                        </button></li>`,
                    )
                    .join('')}
                </ul>
                ${canSwap ? '' : '<p class="note">Variants come from the writer, so they can only be swapped into a generated field.</p>'}
              </ui-collapsible-panel>
            </ui-collapsible>`
          : ''
      }`;
  }

  protected wire(d: EditorSentenceData) {
    for (const m of this.root.querySelectorAll<HTMLElement & { format?: unknown }>('ui-meter')) m.format = SCORE_FORMAT;
    this.root.querySelector('ui-collapsible')?.addEventListener('openchange', (e) => {
      this.#open = !!(e as CustomEvent<{ value: boolean }>).detail.value;
    });
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.variant')) {
      b.addEventListener('click', () => {
        if (d.generation_id == null || this.#pending != null) return;
        const picked = Number(b.dataset.id);
        this.#pending = picked;
        this.update();
        this.root.querySelector<HTMLButtonElement>(`.variant[data-id="${picked}"]`)?.focus();
        this.emit('wr-swap', { generation_id: d.generation_id, slot_index: d.sentence.slot_index, picked_candidate_id: picked });
      });
    }
  }

  override set data(v: EditorSentenceData | null) {
    this.#pending = null;
    super.data = v;
  }
  override get data(): EditorSentenceData | null {
    return super.data;
  }
}

define('wr-editor-sentence', WrEditorSentence);
