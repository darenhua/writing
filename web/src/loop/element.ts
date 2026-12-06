// The tiny base every wr-* loop component extends: a shadow root, a `data`
// property that re-renders, CustomEvent emission, and theme tokens as CSS
// custom properties so a designer can restyle a component without touching
// the page. No framework; each component is one file under web/src/components.

export const TOKENS = `
  :host {
    --_ink: var(--wr-ink, #1d2129);
    --_muted: var(--wr-muted, #6b7280);
    --_line: var(--wr-line, #e3e5e8);
    --_panel: var(--wr-panel, #ffffff);
    --_soft: var(--wr-soft, #f5f6f8);
    --_accent: var(--wr-accent, #3b6fd8);
    --_ok: var(--wr-ok, #2f8f5b);
    --_warn: var(--wr-warn, #c47f17);
    --_bad: var(--wr-bad, #c2413b);
    --_idle: var(--wr-idle, #9aa1ab);
    --_mono: var(--wr-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font: inherit;
    color: var(--_ink);
  }
  * { box-sizing: border-box; }
`;

export abstract class WrElement<T> extends HTMLElement {
  #data: T | null = null;
  protected readonly root: ShadowRoot;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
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
