// <wr-climb-slot>: one sentence slot's hill-climb, played as an animation.
// Per attempt: the variants appear, Jev's per-principle bars fill, the winner
// is highlighted, and "best so far" updates when it beats the previous best.
// Handles 1–3 attempts (the climb stops early) and 2–3 variants per attempt.
//   data:    { slot; principles; delayMs? }   (GenerationDetail['slots'][n], GenerationDetail['principles'])
//   methods: replay(), skip()
//   emits:   'climb-done' { slot_index }

import type { GenerationDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, reducedMotion } from '../loop/element';
import type { ClimbBarsData } from './climb-bars';
import './climb-bars';

type Slot = GenerationDetail['slots'][number];
export type ClimbSlotData = { slot: Slot; principles: GenerationDetail['principles']; delayMs?: number };

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const T = { variant: 420, judge: 1100, settle: 700 };

class ClimbSlot extends WrElement<ClimbSlotData> {
  #timers: number[] = [];

  protected css() {
    return `
      :host { display: block; }
      article { border: 1px solid var(--_line); border-radius: 12px; background: var(--_panel); padding: 14px 16px; }
      header { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; margin-bottom: 10px; }
      .q { font-weight: 650; }
      .point { color: var(--_muted); font-size: 13px; }
      .best { border-radius: 10px; background: var(--_soft); padding: 10px 12px; margin-bottom: 12px; transition: box-shadow .4s; }
      .best.flash { box-shadow: 0 0 0 3px color-mix(in srgb, var(--_ok) 45%, transparent); }
      .best .lbl { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--_muted); display: flex; gap: 10px; align-items: baseline; }
      .best .score { font-family: var(--_mono); color: var(--_ink); font-size: 13px; }
      .best .text { font-size: 18px; line-height: 1.4; margin: 4px 0 2px; min-height: 1.4em; }
      .best .text.drafting { color: var(--_idle); font-style: italic; font-size: 15px; }
      .best .was { font-size: 12.5px; color: var(--_muted); min-height: 1.2em; }
      .best .was s { color: var(--_bad); opacity: .8; }
      .iters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
      @media (max-width: 820px) { .iters { grid-template-columns: 1fr; } }
      .it { display: none; }
      .it.on { display: block; animation: fade .35s ease-out both; }
      .it h4 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--_muted); font-weight: 600; }
      .it h4 .aim { text-transform: none; letter-spacing: 0; font-weight: 400; font-family: var(--_mono); }
      .card { display: none; border: 1px solid var(--_line); border-radius: 9px; padding: 8px 10px; margin-bottom: 8px; background: var(--_panel); transition: opacity .4s, border-color .4s, box-shadow .4s; }
      .card.on { display: block; animation: fade .35s ease-out both; }
      .card.lose { opacity: .5; }
      .card.win { border-color: var(--_ok); box-shadow: 0 0 0 2px color-mix(in srgb, var(--_ok) 30%, transparent); }
      .card .angle { font-size: 11px; color: var(--_accent); font-family: var(--_mono); }
      .card p { margin: 2px 0 6px; font-size: 13.5px; line-height: 1.4; }
      .card .sc { display: flex; justify-content: space-between; font-size: 12px; color: var(--_muted); margin-bottom: 4px; }
      .card .sc b { font-family: var(--_mono); color: var(--_ink); }
      .card.zero .sc b { color: var(--_bad); }
      .card .tag { font-size: 11px; font-weight: 650; color: var(--_ok); visibility: hidden; }
      .card.win .tag { visibility: visible; }
      footer { margin-top: 6px; font-size: 12.5px; color: var(--_muted); min-height: 1.3em; opacity: 0; transition: opacity .4s; }
      footer.on { opacity: 1; }
      footer .flag { color: var(--_warn); font-weight: 650; }
      footer .ok { color: var(--_ok); font-weight: 650; }
      @keyframes fade { from { opacity: 0; transform: translateY(4px); } }
      :host([still]) .it.on, :host([still]) .card.on { animation: none; }
    `;
  }

  protected html({ slot }: ClimbSlotData) {
    const iters = slot.iterations
      .map((it, i) => {
        const aims = [...new Set(it.variants.map((v) => v.angle ?? ''))];
        const sharedAim = aims.length === 1 && aims[0] ? aims[0] : '';
        const cards = it.variants
          .map(
            (v, k) => `<div class="card${v.score === 0 ? ' zero' : ''}" data-i="${i}" data-k="${k}">
              ${!sharedAim && v.angle ? `<div class="angle">${esc(v.angle)}</div>` : ''}
              <p>${esc(v.text)}</p>
              <div class="sc"><span>score <b>${v.score.toFixed(2)}</b>${v.score === 0 ? ' (failed a hard rule)' : ''}</span><span class="tag">kept</span></div>
              <wr-climb-bars data-i="${i}" data-k="${k}"></wr-climb-bars>
            </div>`,
          )
          .join('');
        return `<section class="it" data-i="${i}"><h4>Attempt ${it.attempt}${sharedAim ? ` <span class="aim">· ${esc(sharedAim)}</span>` : ''}</h4>${cards}</section>`;
      })
      .join('');
    return `<article>
      <header><span class="q">${esc(slot.question)}</span><span class="point">Point: ${esc(slot.point)}</span></header>
      <div class="best"><div class="lbl">Best so far <span class="score"></span><span class="wc"></span></div>
        <div class="text drafting">drafting…</div><div class="was"></div></div>
      <div class="iters">${iters}</div>
      <footer></footer>
    </article>`;
  }

  protected wire(d: ClimbSlotData) {
    this.root.querySelectorAll<HTMLElement & { data: ClimbBarsData | null }>('wr-climb-bars').forEach((el) => {
      const v = d.slot.iterations[Number(el.dataset.i)]!.variants[Number(el.dataset.k)]!;
      el.data = { judgements: v.judgements, principles: d.principles };
    });
    if (reducedMotion()) this.skip();
    else this.play(d.delayMs ?? 0);
  }

  protected teardown() {
    this.#timers.forEach((t) => clearTimeout(t));
    this.#timers = [];
  }

  replay() {
    this.removeAttribute('still');
    this.update();
  }

  skip() {
    this.teardown();
    const d = this.data;
    if (!d) return;
    this.setAttribute('still', '');
    this.root.querySelectorAll('wr-climb-bars').forEach((b) => b.setAttribute('still', ''));
    let best: { text: string; score: number } | null = null;
    let prev: string | null = null;
    for (const [i, it] of d.slot.iterations.entries()) {
      this.#show(i);
      it.variants.forEach((_, k) => this.#card(i, k)?.classList.add('on'));
      this.#judge(i);
      const win = it.variants[it.best_index]!;
      if (!best || win.score > best.score) {
        prev = best?.text ?? null;
        best = win;
      }
    }
    if (best) this.#setBest(best, prev, false);
    this.#finish();
  }

  #at(ms: number, fn: () => void) {
    this.#timers.push(window.setTimeout(fn, ms));
  }
  #card(i: number, k: number) {
    return this.root.querySelector<HTMLElement>(`.card[data-i="${i}"][data-k="${k}"]`);
  }
  #show(i: number) {
    this.root.querySelector(`.it[data-i="${i}"]`)?.classList.add('on');
  }
  #judge(i: number) {
    const it = this.data!.slot.iterations[i]!;
    it.variants.forEach((_, k) => this.#card(i, k)?.classList.add(k === it.best_index ? 'win' : 'lose'));
  }

  #setBest(v: { text: string; score: number }, prev: string | null, flash: boolean) {
    const box = this.root.querySelector<HTMLElement>('.best')!;
    const text = box.querySelector<HTMLElement>('.text')!;
    text.classList.remove('drafting');
    text.textContent = v.text;
    box.querySelector('.score')!.textContent = v.score.toFixed(2);
    box.querySelector('.wc')!.textContent = prev ? `${words(prev)} → ${words(v.text)} words` : `${words(v.text)} words`;
    box.querySelector('.was')!.innerHTML = prev ? `was: <s>${esc(prev)}</s>` : '';
    if (flash) {
      box.classList.add('flash');
      this.#at(700, () => box.classList.remove('flash'));
    }
  }

  #finish() {
    const d = this.data!;
    const f = this.root.querySelector('footer')!;
    const n = d.slot.iterations.length;
    const plural = `${n} attempt${n === 1 ? '' : 's'}`;
    const stop = n >= 3 ? '' : d.slot.flagged ? `Stopped after ${plural}: the score stopped improving. ` : `Stopped after ${plural}: every principle cleared its threshold. `;
    const last = d.slot.iterations.flatMap((it) => it.variants).find((v) => v.text === d.slot.final_text);
    const under = last?.judgements.filter((j) => !j.passed).map((j) => j.principle_key) ?? [];
    f.innerHTML = d.slot.flagged
      ? `${stop}<span class="flag">Flagged:</span> ${esc(under.join(', ') || 'a principle')} still under threshold after ${plural}.`
      : `${stop}<span class="ok">Accepted</span> at ${d.slot.final_score.toFixed(2)}.`;
    f.classList.add('on');
    this.emit('climb-done', { slot_index: d.slot.slot_index });
  }

  play(delay: number) {
    const d = this.data!;
    let t = delay;
    let best: { text: string; score: number } | null = null;
    for (const [i, it] of d.slot.iterations.entries()) {
      this.#at(t, () => this.#show(i));
      it.variants.forEach((_, k) => {
        t += T.variant;
        this.#at(t, () => this.#card(i, k)?.classList.add('on'));
      });
      t += T.judge;
      const win = it.variants[it.best_index]!;
      const improved = !best || win.score > best.score;
      const prev = best?.text ?? null;
      if (improved) best = win;
      this.#at(t, () => {
        this.#judge(i);
        if (improved) this.#setBest(win, prev, true);
      });
      t += T.settle;
    }
    this.#at(t, () => this.#finish());
  }
}

define('wr-climb-slot', ClimbSlot);
