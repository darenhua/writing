import type { SignalsView } from '../../../src/shared/learning-api';
import { FIELD_LABELS, type Field } from '../../../src/shared/vocabulary';

// <wr-signal-list>: the "Why" list. Each past edit or variant swap shows the
// before and after sentence and, once a batch has reflected on it, the
// reflector's inferred reason and the principles it touched.
//   el.data = { recent: SignalsView['recent'], batchHref?: (id) => string }
//   emits nothing

export type SignalListData = { recent: SignalsView['recent']; batchHref?: (batchId: number) => string };

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
  :host{display:block}
  ol{padding-left:20px;margin:0}
  li{margin:8px 0}
  .head{font-size:12px}
  del{opacity:.7}
  .why{font-size:14px;margin-top:2px}
  .key{font:12px ui-monospace,monospace;border:1px solid;border-radius:3px;padding:0 4px;margin-right:4px}
  summary{cursor:pointer;font-size:13px;margin:6px 0}
  .pending{font-size:13px;font-style:italic}
`;

export class WrSignalList extends HTMLElement {
  #data: SignalListData | null = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  set data(d: SignalListData) {
    this.#data = d;
    this.#render();
  }
  get data(): SignalListData | null {
    return this.#data;
  }

  #render() {
    const d = this.#data;
    if (!d) return;
    const label = (f: string) => FIELD_LABELS[f as Field] ?? f;
    const batch = (id: number) => (d.batchHref ? `<a href="${esc(d.batchHref(id))}">batch #${id}</a>` : `batch #${id}`);
    const SHOWN = 8;
    const item = (s: SignalListData['recent'][number]) => {
        const status = s.why
          ? `<div class="why">Worse: ${esc(s.why.worse)}<br>Better: ${esc(s.why.better)}<br>${s.why.principle_keys
              .map((k) => `<span class="key">${esc(k)}</span>`)
              .join('')}${s.batch_id != null ? ` <span class="head">from ${batch(s.batch_id)}</span>` : ''}</div>`
          : `<div class="pending">${s.batch_id != null ? `Being reflected in ${batch(s.batch_id)}.` : 'Not reflected yet.'}</div>`;
        return `<li>
          <div class="head">${s.kind === 'edit' ? 'Edit' : 'Variant swap'} · ${esc(label(s.field))} · ${esc(s.created_at.slice(0, 16))} UTC</div>
          <div><del>${esc(s.before || '(nothing)')}</del><br>→ ${esc(s.after || '(deleted)')}</div>
          ${status}
        </li>`;
    };
    const first = d.recent.slice(0, SHOWN).map(item).join('');
    const rest = d.recent.slice(SHOWN);
    const older = rest.length
      ? `<details><summary>${rest.length} older</summary><ol start="${SHOWN + 1}">${rest.map(item).join('')}</ol></details>`
      : '';
    this.shadowRoot!.innerHTML = `<style>${STYLE}</style>${
      first ? `<ol>${first}</ol>${older}` : '<p class="pending">No edits or swaps yet. Edit a sentence above to teach your playbook.</p>'
    }`;
  }
}

if (!customElements.get('wr-signal-list')) customElements.define('wr-signal-list', WrSignalList);
