import type { SignalsView } from '../../../src/shared/learning-api';

// <wr-reflect-bar>: the Reflect button with the unreflected-signal count and
// the open batch's status beside it. The button is off when there is nothing
// to reflect on or a batch is already open.
//   el.data = { unreflected, open_batch, busy?: boolean, message?: string, evalsHref?: string }
//   emits 'wr-reflect' (bubbles, composed)

export type ReflectBarData = Pick<SignalsView, 'unreflected' | 'open_batch'> & { busy?: boolean; message?: string; evalsHref?: string };

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
  :host{display:block;position:sticky;top:0;z-index:1;background:Canvas;border-bottom:1px solid;padding:6px 0;margin-bottom:8px}
  .bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:14px}
  button{font:inherit;font-weight:bold;padding:2px 12px}
  .msg{font-size:13px;font-style:italic}
`;

export class WrReflectBar extends HTMLElement {
  #data: ReflectBarData | null = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  set data(d: ReflectBarData) {
    this.#data = d;
    this.#render();
  }
  get data(): ReflectBarData | null {
    return this.#data;
  }

  #render() {
    const d = this.#data;
    if (!d) return;
    const ob = d.open_batch;
    const off = d.busy || !!ob || d.unreflected === 0;
    const title = ob ? 'A batch is already open' : d.unreflected === 0 ? 'No new edits or swaps to learn from' : 'Teach your playbook from these signals';
    this.shadowRoot!.innerHTML = `<style>${STYLE}</style>
      <div class="bar">
        <button ${off ? 'disabled' : ''} title="${esc(title)}">Reflect</button>
        <span><b>${d.unreflected}</b> unreflected</span>
        <span>${ob ? `Batch #${ob.id}: <b>${esc(ob.status)}</b>` : 'No open batch'}</span>
        ${d.evalsHref ? `<a href="${esc(d.evalsHref)}">See the loop</a>` : ''}
        ${d.message ? `<span class="msg">${esc(d.message)}</span>` : ''}
      </div>`;
    this.shadowRoot!.querySelector('button')!.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('wr-reflect', { bubbles: true, composed: true }));
    });
  }
}

if (!customElements.get('wr-reflect-bar')) customElements.define('wr-reflect-bar', WrReflectBar);
