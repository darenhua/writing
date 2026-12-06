// <wr-climb-view>: one writer rollout (a generation). Every slot's hill-climb
// plays side by side, the way the write_sentence calls run in parallel, then
// the smoothed prose appears.
//   data:   GenerationDetail
//   emits:  nothing (wr-climb-slot children emit 'climb-done')

import type { GenerationDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, when } from '../loop/element';
import type { ClimbSlotData } from './climb-slot';
import './climb-slot';

type SlotEl = HTMLElement & { data: ClimbSlotData | null; replay(): void; skip(): void };

class ClimbView extends WrElement<GenerationDetail> {
  #done = 0;
  #onDone: (() => void) | null = null;

  protected teardown() {
    if (this.#onDone) this.root.removeEventListener('climb-done', this.#onDone);
    this.#onDone = null;
  }

  protected css() {
    return `
      :host { display: block; }
      .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; margin-bottom: 6px; }
      h2 { font-size: 18px; margin: 0; }
      .meta { font-size: 12.5px; color: var(--_muted); font-family: var(--_mono); }
      .controls { margin-left: auto; display: flex; gap: 6px; }
      button { font: inherit; font-size: 13px; padding: 4px 10px; border-radius: 7px; border: 1px solid var(--_line); background: var(--_panel); color: var(--_ink); cursor: pointer; }
      button:hover { border-color: var(--_accent); color: var(--_accent); }
      .principles { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 14px; }
      .chip { font: 12px var(--_mono); padding: 2px 8px; border-radius: 999px; background: var(--_soft); color: var(--_muted); }
      .chip.hard { color: var(--_bad); }
      .how { font-size: 13px; color: var(--_muted); margin: 0 0 12px; }
      .slots { display: grid; gap: 14px; }
      .prose { margin-top: 16px; border-left: 3px solid var(--_accent); padding: 6px 12px; opacity: .25; transition: opacity .6s; }
      .prose.on { opacity: 1; }
      .prose h3 { margin: 0 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--_muted); }
      .prose p { margin: 0; font-size: 15px; line-height: 1.5; }
    `;
  }

  protected html(g: GenerationDetail) {
    const chips = g.principles
      .map((p) => `<span class="chip ${p.kind === 'hard_rule' ? 'hard' : ''}">${esc(p.key)} ≥ ${p.threshold.toFixed(2)}${p.kind === 'hard_rule' ? ' (gate)' : ` ×${p.weight}`}</span>`)
      .join('');
    const slots = g.slots.map((s) => `<wr-climb-slot data-slot="${s.slot_index}"></wr-climb-slot>`).join('');
    return `<div class="head">
        <h2>Generation ${g.generation_id}: ${esc(g.field)}</h2>
        <span class="meta">playbook v${g.playbook_version} · ${esc(g.writer_model)} + ${esc(g.jev_model)} · ${when(g.created_at)}</span>
        <span class="controls"><button data-act="replay">Replay</button><button data-act="skip">Skip to end</button></span>
      </div>
      <p class="how">Each sentence slot drafts variants, Jev scores them against the principles below, the best is kept, and the next attempt aims at its weakest principles. The tick on each bar is the principle's threshold.</p>
      <div class="principles">${chips}</div>
      <div class="slots">${slots}</div>
      <div class="prose"><h3>Smoothed prose${g.smoothed ? '' : ' (failed a hard rule; bullets saved)'}</h3><p>${esc(g.prose)}</p></div>`;
  }

  protected wire(g: GenerationDetail) {
    this.#done = 0;
    const els = [...this.root.querySelectorAll<SlotEl>('wr-climb-slot')];
    this.#onDone = () => {
      if (++this.#done >= els.length) this.root.querySelector('.prose')?.classList.add('on');
    };
    this.root.addEventListener('climb-done', this.#onDone);
    // Assign data after the listener so a reduced-motion skip still lights the prose.
    els.forEach((el, i) => {
      el.data = { slot: g.slots[i]!, principles: g.principles, delayMs: i * 250 };
    });
    this.root.querySelector('[data-act=replay]')!.addEventListener('click', () => {
      this.#done = 0;
      this.root.querySelector('.prose')?.classList.remove('on');
      els.forEach((el) => el.replay());
    });
    this.root.querySelector('[data-act=skip]')!.addEventListener('click', () => els.forEach((el) => el.skip()));
  }
}

define('wr-climb-view', ClimbView);
