// <wr-climb-view>: one writer rollout (a generation). Every slot's hill-climb
// plays side by side, the way the write_sentence calls run in parallel, then
// the smoothed prose appears.
//   data:   GenerationDetail
//   emits:  nothing (wr-climb-slot children emit 'climb-done')

import '@ui-sdk/web/button';
import '@ui-sdk/web/progress';
import type { GenerationDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, when } from '../loop/element';
import type { ClimbSlotData } from './climb-slot';
import './climb-slot';

type SlotEl = HTMLElement & { data: ClimbSlotData | null; replay(): void; skip(): void };

class ClimbView extends WrElement<GenerationDetail> {
  #done = new Set<number>();
  #onDone: ((e: Event) => void) | null = null;

  protected teardown() {
    if (this.#onDone) this.root.removeEventListener('climb-done', this.#onDone);
    this.#onDone = null;
  }

  protected css() {
    return `
      :host { display: block; }
      .head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--_space-2) var(--_space-3); margin-bottom: var(--_space-1); }
      h2 { font-size: var(--_text-xl); line-height: var(--_leading-tight); margin: 0; letter-spacing: -.01em; }
      .meta { font-size: var(--_text-sm); color: var(--_muted); font-family: var(--_mono); }
      .controls { margin-left: auto; display: flex; gap: var(--_space-2); }
      .controls button { font-size: var(--_text-sm); font-weight: var(--_weight-semibold); padding: 6px var(--_space-3); border-radius: var(--_radius-sm); border: 1px solid var(--_line-strong); background: var(--_panel); color: var(--_ink); cursor: pointer; transition: border-color var(--_dur-fast), background var(--_dur-fast), color var(--_dur-fast); }
      .controls button:hover { border-color: var(--_accent); color: var(--_accent-ink); }
      .controls button.solid { background: var(--_accent); border-color: var(--_accent); color: var(--_on-accent); }
      .controls button.solid:hover { background: var(--_accent-ink); color: var(--_on-accent); }
      .controls button[data-disabled] { opacity: .45; cursor: default; pointer-events: none; }
      .how { font-size: var(--_text-sm); color: var(--_muted); margin: var(--_space-2) 0 var(--_space-3); max-width: 78ch; line-height: var(--_leading); }
      .strip { display: flex; flex-wrap: wrap; align-items: center; gap: var(--_space-2) var(--_space-4); margin: 0 0 var(--_space-4); }
      .principles { display: flex; flex-wrap: wrap; gap: var(--_space-1); }
      .chip { font: var(--_text-sm) var(--_mono); padding: 2px var(--_space-2); border-radius: var(--_radius-pill); background: var(--_soft); border: 1px solid var(--_line); color: var(--_muted); }
      .chip.hard { color: var(--_status-fail-ink); background: var(--_status-fail-soft); border-color: transparent; }
      ui-progress { margin-left: auto; display: grid; grid-template-columns: auto auto; gap: var(--_space-1) var(--_space-2); align-items: baseline; min-width: 180px; font-size: var(--_text-sm); }
      ui-progress-label { color: var(--_muted); }
      ui-progress-value { font-family: var(--_mono); text-align: right; color: var(--_ink); font-variant-numeric: tabular-nums; }
      ui-progress-track { grid-column: 1 / -1; display: block; height: 5px; border-radius: var(--_radius-pill); background: var(--_status-idle-soft); overflow: hidden; }
      ui-progress-indicator { display: block; height: 100%; border-radius: inherit; background: var(--_accent); transition: width var(--_dur-slow) var(--_ease); }
      ui-progress[data-complete] ui-progress-indicator { background: var(--_status-ok); }
      .slots { display: grid; gap: var(--_space-4); }
      .prose { margin-top: var(--_space-5); border-radius: var(--_radius-md); border: 1px solid var(--_line); border-left: 4px solid var(--_accent); background: var(--_panel); padding: var(--_space-3) var(--_space-4); box-shadow: var(--_shadow-sm); opacity: .3; transition: opacity .6s var(--_ease); }
      .prose.on { opacity: 1; }
      .prose h3 { margin: 0 0 var(--_space-1); font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); }
      .prose p { margin: 0; font-family: var(--wr-serif, ui-serif, Georgia, 'Times New Roman', serif); font-size: calc(var(--_text-lg) + 1px); line-height: 1.55; }
    `;
  }

  protected html(g: GenerationDetail) {
    const chips = g.principles
      .map((p) => `<span class="chip ${p.kind === 'hard_rule' ? 'hard' : ''}">${esc(p.key)} ≥ ${p.threshold.toFixed(2)}${p.kind === 'hard_rule' ? ' · gate' : ` · ×${p.weight}`}</span>`)
      .join('');
    const slots = g.slots.map((s) => `<wr-climb-slot data-slot="${s.slot_index}"></wr-climb-slot>`).join('');
    return `<div class="head">
        <h2>Generation ${g.generation_id}: ${esc(g.field)}</h2>
        <span class="meta">playbook v${g.playbook_version} · ${esc(g.writer_model)} + ${esc(g.jev_model)} · ${when(g.created_at)}</span>
        <span class="controls">
          <ui-button data-act="replay"><button class="solid">↻ Replay</button></ui-button>
          <ui-button data-act="skip"><button>Skip to end</button></ui-button>
        </span>
      </div>
      <p class="how">Each sentence slot drafts variants, Jev scores them against the principles below, the best is kept, and the next attempt aims at its weakest principles. The tick on each bar is the principle's threshold. Use the attempt switcher on a slot to inspect any attempt.</p>
      <div class="strip">
        <div class="principles" aria-label="Principles">${chips}</div>
        <ui-progress value="0" max="${g.slots.length}">
          <ui-progress-label>Slots settled</ui-progress-label>
          <ui-progress-value></ui-progress-value>
          <ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track>
        </ui-progress>
      </div>
      <div class="slots">${slots}</div>
      <div class="prose" aria-live="polite"><h3>Smoothed prose${g.smoothed ? '' : ' (failed a hard rule; bullets saved)'}</h3><p>${esc(g.prose)}</p></div>`;
  }

  protected wire(g: GenerationDetail) {
    this.#done.clear();
    const els = [...this.root.querySelectorAll<SlotEl>('wr-climb-slot')];
    const progress = this.root.querySelector<HTMLElement & { format: unknown }>('ui-progress')!;
    const total = els.length;
    progress.format = (v: number) => `${v} of ${total}`;
    const skipBtn = this.root.querySelector<HTMLElement>('[data-act=skip]')!;
    const sync = () => {
      const n = this.#done.size;
      progress.setAttribute('value', String(n));
      const finished = n >= total;
      this.root.querySelector('.prose')?.classList.toggle('on', finished);
      skipBtn.toggleAttribute('disabled', finished);
    };
    this.#onDone = (e) => {
      this.#done.add((e as CustomEvent<{ slot_index: number }>).detail.slot_index);
      sync();
    };
    this.root.addEventListener('climb-done', this.#onDone);
    // Assign data after the listener so a reduced-motion skip still lights the prose.
    els.forEach((el, i) => {
      el.data = { slot: g.slots[i]!, principles: g.principles, delayMs: i * 250 };
    });
    this.root.querySelector('[data-act=replay]')!.addEventListener('action', () => {
      this.#done.clear();
      sync();
      els.forEach((el) => el.replay());
    });
    skipBtn.addEventListener('action', () => els.forEach((el) => el.skip()));
  }
}

define('wr-climb-view', ClimbView);
