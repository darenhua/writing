import type { FieldSentences } from '../../../src/shared/learning-api';

// <wr-editor-sentence>: one sentence the writer produced, with its Jev score
// and a "variants" expander listing the other candidates and their scores.
// Clicking a variant asks to swap it in.
//   el.data = { sentence, generation_id }
//   emits 'wr-swap' { generation_id, slot_index, picked_candidate_id } (bubbles, composed)

export type EditorSentenceData = {
  sentence: FieldSentences['sentences'][number];
  generation_id: number | null;
};

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
  :host{display:block;margin:4px 0}
  .row{display:flex;gap:8px;align-items:baseline}
  .text{flex:1}
  .score{font:12px ui-monospace,monospace;padding:0 4px;border:1px solid;border-radius:3px;white-space:nowrap}
  .score.low{font-weight:bold}
  .flag{font-size:12px;font-style:italic}
  button{font:inherit;font-size:12px;cursor:pointer;background:none;border:none;text-decoration:underline;padding:0}
  ul{margin:4px 0 6px 0;padding-left:18px;font-size:14px}
  li button{text-decoration:none;text-align:left;font-size:14px}
  li button:hover{text-decoration:underline}
`;

export class WrEditorSentence extends HTMLElement {
  #data: EditorSentenceData | null = null;
  #open = false;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  set data(d: EditorSentenceData) {
    this.#data = d;
    this.#render();
  }
  get data(): EditorSentenceData | null {
    return this.#data;
  }

  #render() {
    const d = this.#data;
    if (!d) return;
    const { sentence: s } = d;
    const variants = [...s.variants].sort((a, b) => b.score - a.score).slice(0, 3);
    this.shadowRoot!.innerHTML = `<style>${STYLE}</style>
      <div class="row">
        <span class="text">${esc(s.text)}</span>
        <span class="score${s.score < 0.5 ? ' low' : ''}" title="Jev score">${s.score.toFixed(2)}</span>
        ${s.flagged ? '<span class="flag">flagged</span>' : ''}
        ${variants.length ? `<button class="toggle" aria-expanded="${this.#open}">variants (${variants.length})</button>` : ''}
      </div>
      ${
        this.#open
          ? `<ul>${variants
              .map((v) => `<li><button data-id="${v.candidate_id}" title="Swap this in">${esc(v.text)} <span class="score">${v.score.toFixed(2)}</span></button></li>`)
              .join('')}</ul>`
          : ''
      }`;
    this.shadowRoot!.querySelector('.toggle')?.addEventListener('click', () => {
      this.#open = !this.#open;
      this.#render();
    });
    for (const b of this.shadowRoot!.querySelectorAll<HTMLButtonElement>('li button')) {
      b.addEventListener('click', () => {
        if (d.generation_id == null) return;
        this.dispatchEvent(
          new CustomEvent('wr-swap', {
            bubbles: true,
            composed: true,
            detail: { generation_id: d.generation_id, slot_index: s.slot_index, picked_candidate_id: Number(b.dataset.id) },
          }),
        );
      });
    }
  }
}

if (!customElements.get('wr-editor-sentence')) customElements.define('wr-editor-sentence', WrEditorSentence);
