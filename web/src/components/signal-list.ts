import '@ui-sdk/web/collapsible';
import type { SignalsView } from '../../../src/shared/learning-api';
import { FIELD_LABELS, type Field } from '../../../src/shared/vocabulary';
import { TOKENS, esc, reducedMotion } from '../loop/element';

// <wr-signal-list>: the "Why" list. Each past edit or variant swap shows the
// before and after sentence as a word diff and, once a batch has reflected on
// it, the reflector's inferred reason and the principles it touched. Older
// items fold into a collapsible.
//   el.data = { recent: SignalsView['recent'], batchHref?: (id) => string }
//   emits nothing

export type SignalListData = { recent: SignalsView['recent']; batchHref?: (batchId: number) => string };
type Signal = SignalListData['recent'][number];

const SHOWN = 5;

type Op = { t: 'same' | 'del' | 'ins'; w: string };

/** Word-level LCS diff; sentences are short, so the quadratic table is fine. */
function wordDiff(a: string, b: string): Op[] {
  const x = a.split(/(\s+)/).filter(Boolean);
  const y = b.split(/(\s+)/).filter(Boolean);
  const m = x.length;
  const n = y.length;
  const L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (x[i] === y[j]) ops.push({ t: 'same', w: x[i++]! }), j++;
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) ops.push({ t: 'del', w: x[i++]! });
    else ops.push({ t: 'ins', w: y[j++]! });
  }
  while (i < m) ops.push({ t: 'del', w: x[i++]! });
  while (j < n) ops.push({ t: 'ins', w: y[j++]! });
  return ops;
}

function diffLines(before: string, after: string) {
  if (!before || !after) {
    return {
      before: before ? `<del>${esc(before)}</del>` : '<span class="none">(nothing)</span>',
      after: after ? `<ins>${esc(after)}</ins>` : '<span class="none">(deleted)</span>',
    };
  }
  const ops = wordDiff(before, after);
  const side = (keep: Op['t'], tag: 'del' | 'ins') =>
    ops
      .filter((o) => o.t === 'same' || o.t === keep)
      .map((o) => (o.t === 'same' || !o.w.trim() ? esc(o.w) : `<${tag}>${esc(o.w)}</${tag}>`))
      .join('')
      .replace(new RegExp(`</${tag}>(\\s+)<${tag}>`, 'g'), '$1');
  return { before: side('del', 'del'), after: side('ins', 'ins') };
}

const STYLE = `
  :host{display:block}
  ol{list-style:none;margin:0;padding:0;display:grid;gap:var(--_space-3)}
  .item{background:var(--_panel);border:1px solid var(--_line);border-radius:var(--_radius-lg);padding:var(--_space-3) var(--_space-4);box-shadow:var(--_shadow-sm)}
  .head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:var(--_text-sm);color:var(--_muted)}
  .kind{font-weight:var(--_weight-semibold);color:var(--_ink);font-size:var(--_text-sm)}
  .sep{color:var(--_line-strong)}
  time{font-variant-numeric:tabular-nums}
  .state{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:var(--_text-xs);font-weight:var(--_weight-medium);
    padding:2px 9px 2px 8px;border-radius:var(--_radius-pill);background:var(--_status-idle-soft);color:var(--_muted)}
  .state::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--_idle)}
  .state[data-state="reflected"]{background:var(--_status-ok-soft);color:var(--_status-ok-ink)}
  .state[data-state="reflected"]::before{background:var(--_status-ok)}
  .state[data-state="reflecting"]{background:var(--_accent-soft);color:var(--_accent-ink)}
  .state[data-state="reflecting"]::before{background:var(--_accent)}
  .state a{color:inherit}

  .diff{margin:10px 0 0;display:grid;grid-template-columns:auto 1fr;gap:4px 10px;font-size:var(--_text-md);line-height:1.55}
  .diff dt{font:var(--_weight-semibold) 10.5px var(--_mono);letter-spacing:var(--_tracking-caps);text-transform:uppercase;color:var(--_muted);padding-top:3px}
  .diff dd{margin:0}
  .diff .was{color:var(--_muted)}
  del{text-decoration:line-through;text-decoration-color:var(--_status-fail);
    background:var(--_status-fail-soft);color:var(--_status-fail-ink);border-radius:3px;padding:0 2px}
  ins{text-decoration:none;background:var(--_status-ok-soft);color:var(--_status-ok-ink);
    border-radius:3px;padding:0 2px}
  .none{font-style:italic;color:var(--_muted)}

  .why{margin-top:11px;padding:10px 12px;border-radius:var(--_radius-md);background:var(--_soft);display:grid;gap:6px;font-size:var(--_text-md);line-height:1.5}
  .why p{margin:0}
  .why b{font-weight:var(--_weight-semibold);margin-right:4px}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
  .chip{font:var(--_weight-medium) var(--_text-xs) var(--_mono);padding:2px 8px;border-radius:var(--_radius-pill);color:var(--_accent-ink);
    background:var(--_accent-soft);border:1px solid color-mix(in srgb,var(--_accent) 22%,transparent)}
  .pending{margin:9px 0 0;font-size:var(--_text-sm);color:var(--_muted)}

  [data-slot="collapsible"]{margin-top:10px}
  [data-slot="collapsible-trigger"]{display:block}
  .more{display:inline-flex;align-items:center;gap:8px;font:inherit;font-size:var(--_text-sm);font-weight:var(--_weight-medium);color:var(--_ink);
    background:transparent;border:1px dashed var(--_line-strong);border-radius:var(--_radius-md);padding:7px 12px;cursor:pointer;width:100%;justify-content:center}
  .more:hover{background:var(--_soft);border-style:solid}
  .more:focus-visible{box-shadow:var(--_focus-ring)}
  .chev{width:7px;height:7px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;rotate:45deg;translate:0 -2px;transition:rotate var(--_dur) var(--_ease),translate var(--_dur) var(--_ease)}
  [data-slot="collapsible"][data-open] .chev{rotate:225deg;translate:0 2px}
  [data-slot="collapsible"][data-open] .label-closed,[data-slot="collapsible"]:not([data-open]) .label-open{display:none}
  [data-slot="collapsible-panel"]{height:var(--collapsible-panel-height);overflow:hidden;transition:height var(--_dur) var(--_ease)}
  [data-slot="collapsible-panel"]:is([data-starting-style],[data-ending-style]){height:0}
  [data-slot="collapsible-panel"] ol{padding-top:10px}

  .empty{padding:22px;text-align:center;border:1px dashed var(--_line-strong);border-radius:var(--_radius-lg);color:var(--_muted);font-size:var(--_text-md)}
  @media (prefers-reduced-motion:reduce){[data-slot="collapsible-panel"],.chev{transition:none}}
`;

export class WrSignalList extends HTMLElement {
  #data: SignalListData | null = null;
  #painted = '';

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

  connectedCallback() {
    if (Object.prototype.hasOwnProperty.call(this, 'data')) {
      const v = (this as unknown as { data: SignalListData }).data;
      delete (this as unknown as { data?: SignalListData }).data;
      this.#data = v;
    }
    this.#render();
  }

  #render() {
    const d = this.#data;
    if (!d || !this.isConnected) return;
    // The page re-sets data on every poll; skip identical lists so focus and scroll stay put.
    const sig = JSON.stringify(d.recent);
    if (sig === this.#painted) return;
    this.#painted = sig;
    if (reducedMotion()) this.setAttribute('data-motion', 'off');
    const label = (f: string) => FIELD_LABELS[f as Field] ?? f;
    const batch = (id: number) => (d.batchHref ? `<a href="${esc(d.batchHref(id))}">batch #${id}</a>` : `batch #${id}`);

    const item = (s: Signal) => {
      const diff = diffLines(s.before, s.after);
      const state = s.why ? 'reflected' : s.batch_id != null ? 'reflecting' : 'waiting';
      const stateText =
        state === 'reflected' ? `Reflected in ${batch(s.batch_id!)}` : state === 'reflecting' ? `Reflecting in ${batch(s.batch_id!)}` : 'Waiting to reflect';
      const why = s.why
        ? `<div class="why">
            <p><b>Before was worse:</b>${esc(s.why.worse)}</p>
            <p><b>After is better:</b>${esc(s.why.better)}</p>
            ${s.why.principle_keys.length ? `<div class="chips" aria-label="Principles">${s.why.principle_keys.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div>` : ''}
          </div>`
        : state === 'reflecting'
          ? '<p class="pending">The reflector is working out why this is better.</p>'
          : '';
      return `<li class="item">
        <div class="head">
          <span class="kind">${s.kind === 'edit' ? 'Edit' : 'Variant swap'}</span><span class="sep" aria-hidden="true">/</span>
          <span>${esc(label(s.field))}</span><span class="sep" aria-hidden="true">/</span>
          <time datetime="${esc(s.created_at)}">${esc(s.created_at.slice(0, 16))} UTC</time>
          <span class="state" data-state="${state}">${stateText}</span>
        </div>
        <dl class="diff">
          <dt>Before</dt><dd class="was">${diff.before}</dd>
          <dt>After</dt><dd>${diff.after}</dd>
        </dl>
        ${why}
      </li>`;
    };

    const root = this.shadowRoot!;
    const wasOpen = root.querySelector('ui-collapsible')?.hasAttribute('data-open') ?? false;
    const first = d.recent.slice(0, SHOWN);
    const rest = d.recent.slice(SHOWN);
    const older = rest.length
      ? `<ui-collapsible ${wasOpen ? 'default-open' : ''}>
          <ui-collapsible-trigger>
            <button class="more" type="button" aria-expanded="${wasOpen}">
              <span class="label-closed">Show ${rest.length} older</span><span class="label-open">Hide older</span><span class="chev" aria-hidden="true"></span>
            </button>
          </ui-collapsible-trigger>
          <ui-collapsible-panel ${wasOpen ? '' : 'hidden'}><ol>${rest.map(item).join('')}</ol></ui-collapsible-panel>
        </ui-collapsible>`
      : '';
    root.innerHTML = `<style>${TOKENS}${STYLE}</style>${
      first.length
        ? `<ol>${first.map(item).join('')}</ol>${older}`
        : '<p class="empty">No edits or swaps yet. Edit a sentence above to teach your playbook.</p>'
    }`;
  }
}

if (!customElements.get('wr-signal-list')) customElements.define('wr-signal-list', WrSignalList);
