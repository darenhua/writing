// The tiny base every wr-* loop component extends: a shadow root, a `data`
// property that re-renders, CustomEvent emission, and theme tokens as CSS
// custom properties so a designer can restyle a component without touching
// the page. No framework; each component is one file under web/src/components.

export const TOKENS = `
  :host {
    --_ink: var(--wr-ink, #1d2129);
    --_muted: var(--wr-muted, #5f6672);
    --_faint: var(--wr-faint, #8a919c);
    --_line: var(--wr-line, #e3e5e8);
    --_line-strong: var(--wr-line-strong, #cfd3d9);
    --_panel: var(--wr-panel, #ffffff);
    --_soft: var(--wr-soft, #f5f6f8);
    --_canvas: var(--wr-canvas, #fafbfc);
    --_accent: var(--wr-accent, #3b6fd8);
    --_accent-ink: var(--wr-accent-ink, #2a56b0);
    --_accent-soft: var(--wr-accent-soft, #eaf0fc);
    --_on-accent: var(--wr-on-accent, #ffffff);
    --_ok: var(--wr-ok, #1f7a4a);
    --_warn: var(--wr-warn, #9a6210);
    --_bad: var(--wr-bad, #c2413b);
    --_idle: var(--wr-idle, #9aa1ab);

    /* Status: ok / attention / fail. *-ink is text on *-soft (4.5:1). */
    --_status-ok: var(--wr-status-ok, var(--_ok));
    --_status-ok-ink: var(--wr-status-ok-ink, #23704a);
    --_status-ok-soft: var(--wr-status-ok-soft, #e7f4ec);
    --_status-attention: var(--wr-status-attention, var(--_warn));
    --_status-attention-ink: var(--wr-status-attention-ink, #8a5a0e);
    --_status-attention-soft: var(--wr-status-attention-soft, #fcf2e1);
    --_status-fail: var(--wr-status-fail, var(--_bad));
    --_status-fail-ink: var(--wr-status-fail-ink, #9e322d);
    --_status-fail-soft: var(--wr-status-fail-soft, #fbe9e8);
    --_status-idle-soft: var(--wr-status-idle-soft, #eef0f2);

    /* Type */
    --_sans: var(--wr-sans, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, Roboto, sans-serif);
    --_mono: var(--wr-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    --_text-xs: var(--wr-text-xs, 11px);
    --_text-sm: var(--wr-text-sm, 12px);
    --_text-md: var(--wr-text-md, 14px);
    --_text-lg: var(--wr-text-lg, 16px);
    --_text-xl: var(--wr-text-xl, 20px);
    --_text-2xl: var(--wr-text-2xl, 26px);
    --_leading: var(--wr-leading, 1.5);
    --_leading-tight: var(--wr-leading-tight, 1.2);
    --_weight-medium: var(--wr-weight-medium, 500);
    --_weight-semibold: var(--wr-weight-semibold, 600);
    --_weight-bold: var(--wr-weight-bold, 700);
    --_tracking-caps: var(--wr-tracking-caps, .06em);

    /* Spacing (4px scale) */
    --_space-1: var(--wr-space-1, 4px);
    --_space-2: var(--wr-space-2, 8px);
    --_space-3: var(--wr-space-3, 12px);
    --_space-4: var(--wr-space-4, 16px);
    --_space-5: var(--wr-space-5, 20px);
    --_space-6: var(--wr-space-6, 24px);
    --_space-8: var(--wr-space-8, 32px);

    /* Radius */
    --_radius-sm: var(--wr-radius-sm, 6px);
    --_radius-md: var(--wr-radius-md, 10px);
    --_radius-lg: var(--wr-radius-lg, 14px);
    --_radius-pill: var(--wr-radius-pill, 999px);

    /* Elevation */
    --_shadow-sm: var(--wr-shadow-sm, 0 1px 2px rgba(16, 24, 40, .05));
    --_shadow-md: var(--wr-shadow-md, 0 2px 4px rgba(16, 24, 40, .04), 0 4px 12px rgba(16, 24, 40, .06));
    --_shadow-lg: var(--wr-shadow-lg, 0 4px 8px rgba(16, 24, 40, .05), 0 12px 32px rgba(16, 24, 40, .12));

    /* Focus and motion */
    --_focus: var(--wr-focus, var(--_accent));
    --_focus-ring: var(--wr-focus-ring, 0 0 0 2px var(--_panel), 0 0 0 4px var(--_focus));
    --_ease: var(--wr-ease, cubic-bezier(.2, .7, .2, 1));
    --_dur-fast: var(--wr-dur-fast, 120ms);
    --_dur: var(--wr-dur, 200ms);
    --_dur-slow: var(--wr-dur-slow, 400ms);

    font-family: var(--_sans);
    font-size: var(--_text-md);
    line-height: var(--_leading);
    color: var(--_ink);
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  button, input, select, textarea { font: inherit; color: inherit; }
  :focus { outline: none; }
  :focus-visible { outline: none; box-shadow: var(--_focus-ring); }
  ::selection { background: var(--_accent-soft); }
  .num, .tabular { font-variant-numeric: tabular-nums; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }
  :host([data-motion="off"]) *, :host([data-motion="off"]) *::before, :host([data-motion="off"]) *::after { animation: none !important; transition: none !important; }
`;

export abstract class WrElement<T> extends HTMLElement {
  #data: T | null = null;
  protected readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  #syncMotion() {
    if (reducedMotion()) this.setAttribute('data-motion', 'off');
    else this.removeAttribute('data-motion');
  }

  set data(v: T | null) {
    this.#data = v;
    if (this.isConnected) this.update();
  }
  get data(): T | null {
    return this.#data;
  }

  connectedCallback() {
    // `el.data = …` set before the element upgraded lands as an own property; adopt it.
    if (Object.prototype.hasOwnProperty.call(this, 'data')) {
      const v = (this as unknown as { data: T }).data;
      delete (this as unknown as { data?: T }).data;
      this.#data = v;
    }
    this.#syncMotion();
    this.update();
  }

  disconnectedCallback() {
    this.teardown();
  }

  protected update() {
    this.teardown();
    const d = this.#data;
    this.root.innerHTML = `<style>${TOKENS}${this.css()}</style>${d ? this.html(d) : this.empty()}`;
    if (d) this.wire(d);
  }

  protected abstract css(): string;
  protected abstract html(d: T): string;
  protected empty(): string {
    return '';
  }
  /** Attach listeners / start animations after render. */
  protected wire(_d: T): void {}
  /** Stop timers before a re-render or removal. */
  protected teardown(): void {}

  protected emit<D>(name: string, detail: D) {
    this.dispatchEvent(new CustomEvent<D>(name, { detail, bubbles: true, composed: true }));
  }
}

export function define(tag: string, cls: CustomElementConstructor) {
  if (!customElements.get(tag)) customElements.define(tag, cls);
}

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Skip animations: OS reduced motion, or `?motion=off` (deterministic screenshots). */
export const reducedMotion = () =>
  (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) ||
  (typeof location !== 'undefined' && new URLSearchParams(location.search).get('motion') === 'off');

export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const fmt2 = (v: number) => v.toFixed(2);
/** Timestamps arrive as Postgres text in UTC ("2026-12-05 10:00:00+00"). */
export const when = (t: string | null) => (t ? `${esc(t.slice(0, 16))} UTC` : '—');
