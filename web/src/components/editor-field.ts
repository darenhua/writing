import type { FieldSentences } from '../../../src/shared/learning-api';
import './editor-sentence';
import type { WrEditorSentence } from './editor-sentence';

// <wr-editor-field>: one clarification field as an editable text area over the
// writer's sentences. Below the text area, each sentence shows its Jev score
// and variants (<wr-editor-sentence>). Save sends the whole before/after text;
// the data layer splits it into sentence-level edits.
//   el.data = { label, field: FieldSentences, busy?: boolean, note?: string }
//   emits 'wr-save' { field, before, after } (bubbles, composed)
//   'wr-swap' bubbles up from the sentences

export type EditorFieldData = { label: string; field: FieldSentences; busy?: boolean; note?: string };

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
  :host{display:block;border:1px solid;padding:8px 10px;margin:10px 0}
  h3{margin:0 0 6px;font-size:16px;display:flex;justify-content:space-between;gap:8px}
  .meta{font-size:12px;font-weight:normal}
  textarea{width:100%;box-sizing:border-box;font:inherit;line-height:1.5;padding:6px;resize:vertical}
  .bar{display:flex;gap:8px;align-items:center;margin:4px 0 6px;font-size:13px}
  .empty{font-style:italic}
`;

export class WrEditorField extends HTMLElement {
  #data: EditorFieldData | null = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  set data(d: EditorFieldData) {
    this.#data = d;
    this.#render();
  }
  get data(): EditorFieldData | null {
    return this.#data;
  }

  /** The text as the writer (or the last save) left it. */
  get text(): string {
    const f = this.#data?.field;
    if (!f) return '';
    return f.sentences.length ? f.sentences.map((s) => s.text).join(' ') : f.prose;
  }

  #render() {
    const d = this.#data;
    if (!d) return;
    const f = d.field;
    const before = this.text;
    const meta = f.generation_id != null ? `writer, playbook v${f.playbook_version ?? '?'}` : 'written by hand';
    this.shadowRoot!.innerHTML = `<style>${STYLE}</style>
      <h3>${esc(d.label)} <span class="meta">${esc(meta)}</span></h3>
      <textarea rows="${Math.max(2, Math.ceil(before.length / 80))}" ${d.busy ? 'disabled' : ''}>${esc(before)}</textarea>
      <div class="bar">
        <button class="save" disabled>Save edits</button>
        <button class="revert" disabled>Revert</button>
        <span class="note">${esc(d.note ?? '')}</span>
      </div>
      <div class="sentences">${f.sentences.length ? '' : '<div class="empty">No scored sentences for this field.</div>'}</div>`;
    const ta = this.shadowRoot!.querySelector('textarea')!;
    const save = this.shadowRoot!.querySelector<HTMLButtonElement>('.save')!;
    const revert = this.shadowRoot!.querySelector<HTMLButtonElement>('.revert')!;
    const dirty = () => ta.value.trim() !== before.trim();
    ta.addEventListener('input', () => {
      save.disabled = revert.disabled = !!d.busy || !dirty();
    });
    revert.addEventListener('click', () => {
      ta.value = before;
      save.disabled = revert.disabled = true;
    });
    save.addEventListener('click', () => {
      if (!dirty()) return;
      this.dispatchEvent(new CustomEvent('wr-save', { bubbles: true, composed: true, detail: { field: f.field, before, after: ta.value.trim() } }));
    });
    const list = this.shadowRoot!.querySelector('.sentences')!;
    for (const s of f.sentences) {
      const el = document.createElement('wr-editor-sentence') as WrEditorSentence;
      el.data = { sentence: s, generation_id: f.generation_id };
      list.append(el);
    }
  }
}

if (!customElements.get('wr-editor-field')) customElements.define('wr-editor-field', WrEditorField);
