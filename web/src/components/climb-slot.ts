// <wr-climb-slot>: one sentence slot's hill-climb, played as an animation.
// Per attempt: the variants appear, Jev's per-principle bars fill, the winner
// is highlighted, and the hero sentence updates (first draft above, struck
// words marked; best so far below, new words marked) when it beats the best.
// A segmented control steps through attempts; it follows the playback and
// can be used to inspect any attempt reached so far.
// Handles 1–3 attempts (the climb stops early) and 2–3 variants per attempt.
//   data:    { slot; principles; delayMs? }   (GenerationDetail['slots'][n], GenerationDetail['principles'])
//   methods: replay(), skip()
//   emits:   'climb-done' { slot_index }

import '@ui-sdk/web/segmented-control';
import type { GenerationDetail } from '../../../src/shared/learning-api';
import { WrElement, define, esc, reducedMotion } from '../loop/element';
import type { ClimbBarsData } from './climb-bars';
import './climb-bars';

type Slot = GenerationDetail['slots'][number];
type Variant = Slot['iterations'][number]['variants'][number];
export type ClimbSlotData = { slot: Slot; principles: GenerationDetail['principles']; delayMs?: number };
type Steps = HTMLElement & { value: string | null };

const T = { variant: 420, judge: 1100, settle: 700 };

const tokens = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** Word-level LCS: which words of `a` were dropped and which words of `b` are new. */
function diff(a: string[], b: string[]) {
  const A = a.map(norm);
  const B = b.map(norm);
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) L[i]![j] = A[i] === B[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const gone = a.map(() => true);
  const added = b.map(() => true);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (A[i] === B[j]) {
      gone[i++] = false;
      added[j++] = false;
    } else if (L[i + 1]![j]! >= L[i]![j + 1]!) i++;
    else j++;
  }
  return { gone, added };
}
/** Wraps each run of changed words in one <del>/<ins>, so a rewritten phrase reads as one mark. */
function mark(words: string[], changed: boolean[], tag: 'del' | 'ins') {
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let j = i;
    while (j < words.length && !!changed[j] === !!changed[i]) j++;
    const run = words.slice(i, j).map(esc).join(' ');
    out.push(changed[i] ? `<${tag}>${run}</${tag}>` : run);
    i = j;
  }
  return out.join(' ');
}

class ClimbSlot extends WrElement<ClimbSlotData> {
  #timers: number[] = [];
  #reached = -1;
  #playing = false;

  protected css() {
    return `
      :host { display: block; }
      article { border: 1px solid var(--_line); border-radius: var(--_radius-lg); background: var(--_panel); padding: var(--_space-4) var(--_space-5) var(--_space-3); box-shadow: var(--_shadow-sm); }
      header { display: flex; flex-wrap: wrap; gap: var(--_space-1) var(--_space-3); align-items: baseline; margin-bottom: var(--_space-3); }
      .q { font-weight: var(--_weight-semibold); font-size: var(--_text-md); }
      .point { color: var(--_muted); font-size: var(--_text-sm); flex: 1 1 260px; }
      .pill { font-size: var(--_text-xs); font-weight: var(--_weight-semibold); padding: 2px var(--_space-2); border-radius: var(--_radius-pill); background: var(--_status-idle-soft); color: var(--_muted); white-space: nowrap; }
      .pill.ok { background: var(--_status-ok-soft); color: var(--_status-ok-ink); }
      .pill.flag { background: var(--_status-attention-soft); color: var(--_status-attention-ink); }

      .hero { border-radius: var(--_radius-md); background: var(--_soft); padding: var(--_space-3) var(--_space-4); margin-bottom: var(--_space-3); transition: box-shadow var(--_dur-slow) var(--_ease); }
      .hero.flash { box-shadow: 0 0 0 3px color-mix(in srgb, var(--_status-ok) 40%, transparent); }
      .lbl { display: flex; flex-wrap: wrap; gap: var(--_space-1) var(--_space-2); align-items: baseline; font-size: var(--_text-xs); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); font-weight: var(--_weight-semibold); }
      .lbl .sc { font: var(--_weight-semibold) var(--_text-sm) var(--_mono); letter-spacing: 0; text-transform: none; color: var(--_ink); }
      .lbl .wc { font-weight: 400; letter-spacing: 0; text-transform: none; }
      .delta { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); letter-spacing: 0; text-transform: none; color: var(--_status-ok-ink); background: var(--_status-ok-soft); border-radius: var(--_radius-pill); padding: 0 var(--_space-2); }
      .delta:empty { display: none; }
      .before { padding-bottom: var(--_space-2); margin-bottom: var(--_space-2); border-bottom: 1px dashed var(--_line-strong); }
      .before .txt { margin: var(--_space-1) 0 0; font-size: var(--_text-md); line-height: var(--_leading); color: var(--_muted); }
      .before del { color: var(--_status-fail-ink); text-decoration-thickness: 1.5px; background: var(--_status-fail-soft); border-radius: 3px; padding: 0 2px; }
      .after .txt { margin: var(--_space-1) 0 0; font-family: var(--wr-serif, ui-serif, Georgia, 'Times New Roman', serif); font-size: calc(var(--_text-xl) + 1px); line-height: 1.4; color: var(--_ink); min-height: 1.4em; text-wrap: pretty; }
      .after .txt.drafting { font-family: inherit; font-style: italic; font-size: var(--_text-md); color: var(--_faint); }
      .after ins { text-decoration: none; border-radius: 3px; padding: 0 2px; color: var(--_ink); background: var(--_status-ok-soft); box-shadow: inset 0 -2px 0 color-mix(in srgb, var(--_status-ok) 60%, transparent); }
      .after .txt.swap { animation: rise .5s var(--_ease) both; }
      .after .txt.swap ins { animation: hl 1.2s ease-out both; }

      .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--_space-2) var(--_space-3); margin-bottom: var(--_space-2); }
      .bar .aim { font: var(--_text-sm) var(--_mono); color: var(--_accent-ink); }
      ui-segmented-control { position: relative; display: inline-flex; isolation: isolate; padding: 3px; gap: 2px; border-radius: var(--_radius-md); background: var(--_soft); border: 1px solid var(--_line); }
      ui-segmented-control-indicator { position: absolute; z-index: -1; top: var(--segmented-control-indicator-top); left: var(--segmented-control-indicator-left);
        width: var(--segmented-control-indicator-width); height: var(--segmented-control-indicator-height);
        border-radius: var(--_radius-sm); background: var(--_panel); box-shadow: var(--_shadow-sm), 0 0 0 1px var(--_line);
        transition: left var(--_dur) var(--_ease), width var(--_dur) var(--_ease); }
      ui-segmented-control-indicator:not([data-visible]), ui-segmented-control-indicator[data-activation-direction="none"] { transition: none; }
      ui-segmented-control-indicator:not([data-visible]) { opacity: 0; }
      ui-segmented-control-item { display: inline-flex; align-items: baseline; gap: var(--_space-1); padding: var(--_space-1) var(--_space-3); border-radius: var(--_radius-sm); font-size: var(--_text-sm); font-weight: var(--_weight-semibold); color: var(--_muted); cursor: pointer; user-select: none; }
      ui-segmented-control-item[data-checked] { color: var(--_ink); }
      ui-segmented-control-item[data-disabled] { color: var(--_faint); cursor: default; opacity: .6; }
      ui-segmented-control-item .s { font: var(--_weight-medium) var(--_text-xs) var(--_mono); color: var(--_muted); visibility: hidden; }
      ui-segmented-control-item.judged .s { visibility: visible; }
      ui-segmented-control-item.best .s { color: var(--_status-ok-ink); font-weight: var(--_weight-bold); }

      .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: var(--_space-2); }
      .card { visibility: hidden; border: 1px solid var(--_line); border-radius: var(--_radius-md); padding: var(--_space-2) var(--_space-3); background: var(--_panel); transition: opacity var(--_dur-slow), border-color var(--_dur-slow), box-shadow var(--_dur-slow); }
      .card.on { visibility: visible; animation: rise .35s var(--_ease) both; }
      .card.lose { opacity: .55; }
      .card.win { border-color: var(--_status-ok); box-shadow: 0 0 0 2px color-mix(in srgb, var(--_status-ok) 25%, transparent); }
      .card .angle { font-size: var(--_text-xs); color: var(--_accent-ink); font-family: var(--_mono); }
      .card p { margin: 2px 0 var(--_space-2); font-size: var(--_text-md); line-height: 1.45; }
      .card .sc { display: flex; justify-content: space-between; align-items: baseline; font-size: var(--_text-sm); color: var(--_muted); margin-bottom: var(--_space-1); }
      .card .sc b { font-family: var(--_mono); color: var(--_ink); }
      .card.zero .sc b { color: var(--_status-fail-ink); }
      .card .tag { font-size: var(--_text-xs); font-weight: var(--_weight-bold); color: var(--_status-ok-ink); visibility: hidden; }
      .card.win .tag { visibility: visible; }

      footer { margin-top: var(--_space-2); font-size: var(--_text-sm); color: var(--_muted); min-height: 1.3em; opacity: 0; transition: opacity var(--_dur-slow); }
      footer.on { opacity: 1; }
      footer .flag { color: var(--_status-attention-ink); font-weight: var(--_weight-semibold); }
      footer .ok { color: var(--_status-ok-ink); font-weight: var(--_weight-semibold); }
      @keyframes rise { from { opacity: 0; transform: translateY(4px); } }
      @keyframes hl { from { background: color-mix(in srgb, var(--_status-ok) 45%, transparent); } }
      :host([still]) .card.on, :host([still]) .after .txt.swap, :host([still]) .after .txt.swap ins { animation: none; }
      :host([still]) .hero, :host([still]) ui-segmented-control-indicator { transition: none; }
    `;
  }

  protected html({ slot }: ClimbSlotData) {
    const steps = slot.iterations
      .map((it, i) => `<ui-segmented-control-item value="${i}" disabled>Attempt ${it.attempt}<span class="s">${it.variants[it.best_index]!.score.toFixed(2)}</span></ui-segmented-control-item>`)
      .join('');
    const iters = slot.iterations
      .map((it, i) => {
        const aims = [...new Set(it.variants.map((v) => v.angle ?? ''))];
        const sharedAim = aims.length === 1 && aims[0] ? aims[0] : '';
        const cards = it.variants
          .map(
            (v, k) => `<div class="card${v.score === 0 ? ' zero' : ''}" data-i="${i}" data-k="${k}">
              ${!sharedAim && v.angle ? `<div class="angle">${esc(v.angle)}</div>` : ''}
              <p>${esc(v.text)}</p>
              <div class="sc"><span>score <b>${v.score.toFixed(2)}</b>${v.score === 0 ? ' (failed a hard rule)' : ''}</span><span class="tag">✓ kept</span></div>
              <wr-climb-bars data-i="${i}" data-k="${k}"></wr-climb-bars>
            </div>`,
          )
          .join('');
        return `<section class="it" data-i="${i}" data-aim="${esc(sharedAim)}" hidden aria-label="Attempt ${it.attempt} variants"><div class="cards">${cards}</div></section>`;
      })
      .join('');
    return `<article>
      <header><span class="q">${esc(slot.question)}</span><span class="point">Point: ${esc(slot.point)}</span><span class="pill">Waiting</span></header>
      <div class="hero" aria-live="polite">
        <div class="before" hidden><div class="lbl">First draft <span class="sc"></span></div><p class="txt"></p></div>
        <div class="after"><div class="lbl"><span class="which">Best so far</span><span class="sc"></span><span class="delta"></span><span class="wc"></span></div>
          <p class="txt drafting">Drafting…</p></div>
      </div>
      <div class="bar">
        <ui-segmented-control aria-label="Attempts for slot ${slot.slot_index + 1}">
          <ui-segmented-control-indicator></ui-segmented-control-indicator>${steps}
        </ui-segmented-control>
        <span class="aim"></span>
      </div>
      ${iters}
      <footer></footer>
    </article>`;
  }

  protected wire(d: ClimbSlotData) {
    this.#reached = -1;
    this.root.querySelectorAll<HTMLElement & { data: ClimbBarsData | null }>('wr-climb-bars').forEach((el) => {
      const v = d.slot.iterations[Number(el.dataset.i)]!.variants[Number(el.dataset.k)]!;
      el.data = { judgements: v.judgements, principles: d.principles };
    });
    this.#steps().addEventListener('valuechange', (e) => {
      const i = Number((e as CustomEvent<{ value: string | null }>).detail.value);
      if (Number.isNaN(i)) return;
      if (this.#playing) this.skip(i);
      else this.#select(i);
    });
    if (reducedMotion()) this.skip();
    else this.play(d.delayMs ?? 0);
  }

  protected teardown() {
    this.#timers.forEach((t) => clearTimeout(t));
    this.#timers = [];
    this.#playing = false;
  }

  replay() {
    this.removeAttribute('still');
    this.root.querySelectorAll('wr-climb-bars').forEach((b) => b.removeAttribute('still'));
    this.update();
  }

  skip(select?: number) {
    this.teardown();
    const d = this.data;
    if (!d) return;
    this.setAttribute('still', '');
    this.root.querySelectorAll('wr-climb-bars').forEach((b) => b.setAttribute('still', ''));
    let best: { v: Variant; i: number } | null = null;
    for (const [i, it] of d.slot.iterations.entries()) {
      this.#reach(i);
      it.variants.forEach((_, k) => this.#card(i, k)?.classList.add('on'));
      this.#judge(i);
      const win = it.variants[it.best_index]!;
      if (!best || win.score > best.v.score) best = { v: win, i };
    }
    if (best) this.#setBest(best.v, best.i, false);
    this.#select(select ?? best?.i ?? 0);
    this.#finish();
  }

  #at(ms: number, fn: () => void) {
    this.#timers.push(window.setTimeout(fn, ms));
  }
  #steps() {
    return this.root.querySelector<Steps>('ui-segmented-control')!;
  }
  #card(i: number, k: number) {
    return this.root.querySelector<HTMLElement>(`.card[data-i="${i}"][data-k="${k}"]`);
  }
  #item(i: number) {
    return this.root.querySelector<HTMLElement>(`ui-segmented-control-item[value="${i}"]`);
  }

  #reach(i: number) {
    this.#reached = Math.max(this.#reached, i);
    this.#item(i)?.removeAttribute('disabled');
  }
  #select(i: number) {
    if (i > this.#reached) return;
    this.#steps().value = String(i);
    this.root.querySelectorAll<HTMLElement>('.it').forEach((s) => (s.hidden = s.dataset.i !== String(i)));
    const aim = this.root.querySelector<HTMLElement>(`.it[data-i="${i}"]`)?.dataset.aim ?? '';
    this.root.querySelector('.bar .aim')!.textContent = aim ? `aiming at: ${aim}` : '';
  }
  #pill(text: string, cls = '') {
    const p = this.root.querySelector('.pill')!;
    p.className = `pill ${cls}`;
    p.textContent = text;
  }
  #judge(i: number) {
    const it = this.data!.slot.iterations[i]!;
    it.variants.forEach((_, k) => this.#card(i, k)?.classList.add(k === it.best_index ? 'win' : 'lose'));
    this.#item(i)?.classList.add('judged');
  }

  #setBest(v: Variant, i: number, animate: boolean) {
    const it0 = this.data!.slot.iterations[0]!;
    const first = it0.variants[it0.best_index]!;
    const hero = this.root.querySelector<HTMLElement>('.hero')!;
    const before = hero.querySelector<HTMLElement>('.before')!;
    const after = hero.querySelector<HTMLElement>('.after')!;
    const txt = after.querySelector<HTMLElement>('.txt')!;
    const a = tokens(first.text);
    const b = tokens(v.text);
    const changed = v !== first && first.text !== v.text;
    const { gone, added } = changed ? diff(a, b) : { gone: [], added: b.map(() => false) };

    this.root.querySelectorAll('ui-segmented-control-item.best').forEach((el) => el.classList.remove('best'));
    this.#item(i)?.classList.add('best');
    before.hidden = !changed;
    if (changed) {
      before.querySelector('.sc')!.textContent = first.score.toFixed(2);
      before.querySelector('.txt')!.innerHTML = mark(a, gone, 'del');
    }
    after.querySelector('.which')!.textContent = `Best so far · attempt ${this.data!.slot.iterations[i]!.attempt}`;
    after.querySelector('.sc')!.textContent = v.score.toFixed(2);
    const dlt = v.score - first.score;
    after.querySelector('.delta')!.textContent = changed && dlt > 0 ? `+${dlt.toFixed(2)}` : '';
    after.querySelector('.wc')!.textContent = changed ? `${a.length} → ${b.length} words` : `${b.length} words`;
    txt.classList.remove('drafting', 'swap');
    txt.innerHTML = mark(b, added, 'ins');
    if (animate) {
      void txt.offsetWidth;
      txt.classList.add('swap');
      hero.classList.add('flash');
      this.#at(700, () => hero.classList.remove('flash'));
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
    if (d.slot.flagged) this.#pill('Flagged', 'flag');
    else this.#pill(`Accepted ${d.slot.final_score.toFixed(2)}`, 'ok');
    this.emit('climb-done', { slot_index: d.slot.slot_index });
  }

  play(delay: number) {
    const d = this.data!;
    const n = d.slot.iterations.length;
    let t = delay;
    let best: Variant | null = null;
    this.#playing = true;
    for (const [i, it] of d.slot.iterations.entries()) {
      this.#at(t, () => {
        this.#reach(i);
        this.#select(i);
        this.#pill(`Attempt ${it.attempt} of ${Math.max(n, 3)}…`);
      });
      it.variants.forEach((_, k) => {
        t += T.variant;
        this.#at(t, () => this.#card(i, k)?.classList.add('on'));
      });
      t += T.judge;
      const win = it.variants[it.best_index]!;
      const improved = !best || win.score > best.score;
      if (improved) best = win;
      this.#at(t, () => {
        this.#judge(i);
        if (improved) this.#setBest(win, i, true);
      });
      t += T.settle;
    }
    this.#at(t, () => {
      this.#playing = false;
      this.#finish();
    });
  }
}

define('wr-climb-slot', ClimbSlot);
