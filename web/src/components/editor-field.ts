import '@ui-sdk/web/button';
import '@ui-sdk/web/field';
import '@ui-sdk/web/textarea';
import '@ui-sdk/web/toast';
import { createToaster } from '@ui-sdk/web';
import type { FieldSentences } from '../../../src/shared/learning-api';
import { TOKENS, WrElement, define, esc, reducedMotion } from '../loop/element';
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

type Status = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';
const STATUS_TEXT: Record<Status, string> = {
  clean: 'Up to date',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved',
};

// The page reports a save's outcome only through `note`; read it by its wording.
const isFailure = (note: string) => /^(Not saved|Swap failed)/i.test(note);
const isSuccess = (note: string) => /^(Saved|Variant swapped)/i.test(note);

const TOAST_CSS = `
  :host{display:contents}
  [data-slot="toast-region"]{position:fixed;inset:auto 0 24px 0;margin:0 auto;padding:0;border:0;background:transparent;overflow:visible;z-index:60;width:min(380px,calc(100vw - 32px));height:var(--toast-front-height)}
  [data-slot="toast-region"][data-expanded]{height:calc(var(--toast-stack-height) + (var(--toast-count) - 1) * 8px)}
  [data-slot="toast"]{--y:calc(var(--toast-index) * -8px);position:absolute;inset-inline:0;bottom:0;z-index:calc(100 - var(--toast-index));
    display:flex;align-items:flex-start;gap:var(--_space-3);padding:var(--_space-3) var(--_space-4);overflow:hidden;
    background:var(--_panel);border:1px solid var(--_line);border-radius:var(--_radius-md);box-shadow:var(--_shadow-lg);
    height:var(--toast-height);translate:var(--toast-swipe-x,0px) calc(var(--y) + var(--toast-swipe-y,0px));
    scale:calc(1 - var(--toast-index) * .05);transition-property:translate,scale,opacity,height;transition-duration:var(--_dur-slow);
    transition-timing-function:var(--_ease);user-select:none}
  [data-slot="toast"]:not([data-front],[data-expanded]){height:var(--toast-front-height)}
  [data-slot="toast"][data-expanded]{--y:calc(-1 * (var(--toast-offset) + var(--toast-index) * 8px));scale:1}
  [data-slot="toast"][data-starting-style]{transition:none}
  [data-slot="toast"][data-starting-style][data-front]{--y:120%}
  [data-slot="toast"]:is([data-starting-style]:not([data-front]),[data-ending-style]){opacity:0}
  [data-slot="toast"][data-swiping]{transition:none}
  .icon{flex:none;display:grid;place-items:center;width:20px;height:20px;margin-top:1px;border-radius:50%;
    color:var(--_on-accent);background:var(--_accent);font-size:var(--_text-sm);font-weight:var(--_weight-bold);line-height:1}
  [data-type="success"] .icon{background:var(--_status-ok)}
  [data-type="error"] .icon{background:var(--_status-fail)}
  .icon::before{content:"i"}
  [data-type="success"] .icon::before{content:"✓"}
  [data-type="error"] .icon::before{content:"!"}
  .tstack{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
  [data-slot="toast-title"]{font-size:var(--_text-md);font-weight:var(--_weight-semibold);color:var(--_ink)}
  [data-slot="toast-description"]{font-size:var(--_text-sm);color:var(--_muted)}
  [data-slot="toast-description"]:empty{display:none}
  @media (prefers-reduced-motion:reduce){[data-slot="toast"]{transition-property:opacity}}
`;

let sharedToaster: ReturnType<typeof createToaster> | null = null;

/** One toast queue and region for every field, outside the fields' re-rendered shadow roots. */
function editorToaster() {
  if (sharedToaster) return sharedToaster;
  sharedToaster = createToaster({ duration: 4500 });
  const host = document.createElement('div');
  host.setAttribute('data-wr-editor-toasts', '');
  if (reducedMotion()) host.setAttribute('data-motion', 'off');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${TOKENS}${TOAST_CSS}</style>
    <ui-toast-region side="bottom" align="center">
      <template>
        <ui-toast>
          <span class="icon" aria-hidden="true"></span>
          <div class="tstack"><ui-toast-title></ui-toast-title><ui-toast-description></ui-toast-description></div>
        </ui-toast>
      </template>
    </ui-toast-region>`;
  document.body.append(host);
  (shadow.querySelector('ui-toast-region') as HTMLElement & { toaster: unknown }).toaster = sharedToaster;
  return sharedToaster;
}

export class WrEditorField extends WrElement<EditorFieldData> {
  #draft: string | null = null;
  #saved = false;
  #failed = false;

  override set data(d: EditorFieldData | null) {
    const prev = super.data;
    const note = d?.note ?? '';
    const fresh = !!d && !d.busy && !!note && (note !== (prev?.note ?? '') || !!prev?.busy);
    if (d && !d.busy) {
      const textChanged = prev != null && WrEditorField.textOf(prev.field) !== WrEditorField.textOf(d.field);
      if (fresh && isFailure(note)) this.#failed = true;
      else if ((fresh && isSuccess(note)) || textChanged) {
        this.#draft = null;
        this.#failed = false;
        this.#saved = fresh;
      }
    }
    super.data = d;
    if (d && fresh) this.#toast(d, note);
  }
  override get data(): EditorFieldData | null {
    return super.data;
  }

  static textOf(f: FieldSentences): string {
    return f.sentences.length ? f.sentences.map((s) => s.text).join(' ') : f.prose;
  }

  /** The text as the writer (or the last save) left it. */
  get text(): string {
    const f = super.data?.field;
    return f ? WrEditorField.textOf(f) : '';
  }

  #status(d: EditorFieldData, value: string): Status {
    if (d.busy) return 'saving';
    const dirty = value.trim() !== this.text.trim();
    if (this.#failed && dirty) return 'error';
    if (dirty) return 'dirty';
    return this.#saved ? 'saved' : 'clean';
  }

  #toast(d: EditorFieldData, note: string) {
    const t = editorToaster();
    if (isFailure(note)) {
      t.error(`${d.label}: not saved`, { description: note.replace(/^(Not saved|Swap failed):\s*/i, '') || 'Try again in a moment.' });
    } else if (/^Variant swapped/i.test(note)) {
      t.success('Variant swapped in', { description: `${d.label} now uses the variant you picked.` });
    } else if (isSuccess(note)) {
      const rest = note.replace(/^Saved:\s*/i, '');
      t.success(`${d.label} saved`, { description: rest ? rest[0].toUpperCase() + rest.slice(1) : undefined });
    } else {
      t(note);
    }
  }

  protected override update() {
    const ta = this.root.querySelector('textarea');
    const focus = ta && this.root.activeElement === ta ? { start: ta.selectionStart, end: ta.selectionEnd } : null;
    super.update();
    if (focus) {
      const next = this.root.querySelector('textarea');
      next?.focus();
      next?.setSelectionRange(focus.start, focus.end);
    }
  }

  protected css() {
    return `
      :host{display:block;margin:0 0 var(--_space-5)}
      .card{background:var(--_panel);border:1px solid var(--_line);border-radius:var(--_radius-lg);box-shadow:var(--_shadow-sm);
        transition:border-color var(--_dur) var(--_ease),box-shadow var(--_dur) var(--_ease)}
      .card:focus-within{border-color:var(--_line-strong);box-shadow:var(--_shadow-md)}
      .card[data-status="dirty"],.card[data-status="error"]{border-color:color-mix(in srgb,var(--_status-attention) 45%,var(--_line))}
      .edit{padding:var(--_space-4) var(--_space-5) var(--_space-4)}
      [data-slot="field"]{display:flex;flex-direction:column;gap:var(--_space-2)}
      .head{display:flex;align-items:center;gap:var(--_space-3);flex-wrap:wrap}
      [data-slot="field-label"]{font-size:var(--_text-lg);font-weight:var(--_weight-semibold);line-height:var(--_leading-tight);color:var(--_ink)}
      [data-slot="field-description"]{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border-radius:var(--_radius-pill);
        font-size:var(--_text-xs);font-weight:var(--_weight-medium);color:var(--_muted);background:var(--_soft)}
      .src{width:6px;height:6px;border-radius:50%;background:var(--_accent)}
      .src[data-hand]{background:var(--_idle)}

      .status{margin-left:auto;display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:var(--_radius-pill);
        font-size:var(--_text-sm);font-weight:var(--_weight-medium);color:var(--_muted);background:transparent;
        transition:background-color var(--_dur) var(--_ease),color var(--_dur) var(--_ease)}
      .status::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--_idle);flex:none}
      .status[data-status="dirty"]{color:var(--_status-attention-ink);background:var(--_status-attention-soft)}
      .status[data-status="dirty"]::before{background:var(--_status-attention)}
      .status[data-status="saved"]{color:var(--_status-ok-ink);background:var(--_status-ok-soft)}
      .status[data-status="saved"]::before{background:var(--_status-ok)}
      .status[data-status="error"]{color:var(--_status-fail-ink);background:var(--_status-fail-soft)}
      .status[data-status="error"]::before{background:var(--_status-fail)}
      .status[data-status="saving"]{color:var(--_accent-ink);background:var(--_accent-soft)}
      .status[data-status="saving"]::before{width:8px;height:8px;background:none;border:1.5px solid currentColor;border-right-color:transparent;
        animation:spin .8s linear infinite}
      @keyframes spin{to{rotate:360deg}}

      [data-slot="textarea"]{display:block;width:100%;min-height:52px;max-height:420px;margin-top:var(--_space-1);padding:var(--_space-3) var(--_space-4);
        border:1px solid var(--_line-strong);border-radius:var(--_radius-md);background:var(--_canvas);color:var(--_ink);
        font-size:var(--_text-md);line-height:1.65;resize:vertical;field-sizing:content;
        transition:border-color var(--_dur-fast) var(--_ease),background-color var(--_dur-fast) var(--_ease),box-shadow var(--_dur-fast) var(--_ease)}
      [data-slot="textarea"]:hover{border-color:var(--_idle)}
      [data-slot="textarea"]:focus-visible,[data-slot="textarea"]:focus{background:var(--_panel);border-color:var(--_accent);
        box-shadow:0 0 0 3px var(--_accent-soft)}
      [data-slot="textarea"][data-readonly]{color:var(--_muted);cursor:progress}

      .actions{display:flex;align-items:center;gap:var(--_space-2);margin-top:var(--_space-3)}
      .hint{font-size:var(--_text-xs);color:var(--_faint);margin-right:auto}
      kbd{font:var(--_weight-medium) var(--_text-xs) var(--_sans);padding:1px 5px;border-radius:4px;border:1px solid var(--_line);
        background:var(--_soft);color:var(--_muted)}
      .btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:var(--_radius-sm);cursor:pointer;
        font-size:var(--_text-md);font-weight:var(--_weight-medium);border:1px solid transparent;background:transparent;color:var(--_muted);
        transition:background-color var(--_dur-fast) var(--_ease),color var(--_dur-fast) var(--_ease),border-color var(--_dur-fast) var(--_ease)}
      .btn.ghost:hover:not([data-disabled]){background:var(--_soft);color:var(--_ink)}
      .btn.solid{background:var(--_accent);color:var(--_on-accent);font-weight:var(--_weight-semibold);
        box-shadow:var(--_shadow-sm)}
      .btn.solid:hover:not([data-disabled]){background:var(--_accent-ink)}
      .btn[data-disabled]{cursor:not-allowed;box-shadow:none}
      .btn.solid[data-disabled]{background:var(--_soft);color:var(--_faint);border-color:var(--_line)}
      .btn.ghost[data-disabled]{color:var(--_faint)}
      .spin{width:12px;height:12px;border-radius:50%;border:1.5px solid currentColor;border-right-color:transparent;animation:spin .8s linear infinite}

      .sentences{border-top:1px solid var(--_line);padding:var(--_space-3) var(--_space-1) var(--_space-2)}
      .shead{display:flex;align-items:baseline;gap:var(--_space-3);padding:0 var(--_space-4) var(--_space-1)}
      .shead h4{margin:0;font-size:var(--_text-xs);font-weight:var(--_weight-semibold);letter-spacing:var(--_tracking-caps);
        text-transform:uppercase;color:var(--_muted)}
      .shead .sum{font-size:var(--_text-xs);color:var(--_faint);font-variant-numeric:tabular-nums}
      .shead .sum b{font-family:var(--_mono);font-weight:var(--_weight-semibold);color:var(--_muted)}
      .stale{margin:0 var(--_space-4) var(--_space-2);font-size:var(--_text-xs);color:var(--_status-attention-ink)}
      .empty{margin:var(--_space-1) var(--_space-4) var(--_space-2);padding:var(--_space-3) var(--_space-4);border:1px dashed var(--_line-strong);
        border-radius:var(--_radius-md);font-size:var(--_text-sm);color:var(--_muted);background:var(--_canvas)}
      .list{display:flex;flex-direction:column}
    `;
  }

  protected html(d: EditorFieldData) {
    const f = d.field;
    const before = this.text;
    const value = this.#draft ?? before;
    const status = this.#status(d, value);
    const dirty = status === 'dirty' || status === 'error';
    const hand = f.generation_id == null;
    const meta = hand ? 'Written by hand' : `Writer · playbook v${f.playbook_version ?? '?'}`;
    const n = f.sentences.length;
    const avg = n ? f.sentences.reduce((a, s) => a + s.score, 0) / n : 0;
    const flagged = f.sentences.filter((s) => s.flagged).length;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    return `
      <section class="card" data-status="${status}">
        <div class="edit">
          <ui-field>
            <div class="head">
              <ui-field-label>${esc(d.label)}</ui-field-label>
              <ui-field-description><span class="src" ${hand ? 'data-hand' : ''} aria-hidden="true"></span>${esc(meta)}</ui-field-description>
              <span class="status" data-status="${status}">${STATUS_TEXT[status]}</span>
            </div>
            <ui-textarea auto-resize ${d.busy ? 'read-only' : ''}>
              <textarea rows="3" spellcheck="true" ${d.busy ? 'aria-busy="true"' : ''}>${esc(value)}</textarea>
            </ui-textarea>
          </ui-field>
          <div class="actions">
            <span class="hint"><kbd>${mac ? '⌘' : 'Ctrl'}</kbd> <kbd>Enter</kbd> to save</span>
            <ui-button class="revert-wrap" focusable-when-disabled ${!dirty || d.busy ? 'disabled' : ''}>
              <button class="btn ghost revert">Revert</button>
            </ui-button>
            <ui-button class="save-wrap" focusable-when-disabled pending-announcement="Saving" ${!dirty || d.busy ? 'disabled' : ''}>
              <button class="btn solid save">${d.busy ? '<span class="spin" aria-hidden="true"></span>Saving…' : 'Save edits'}</button>
            </ui-button>
          </div>
        </div>
        <div class="sentences">
          <div class="shead">
            <h4>Sentences</h4>
            ${n ? `<span class="sum">${n} scored · avg <b>${avg.toFixed(2)}</b>${flagged ? ` · ${flagged} flagged` : ''}</span>` : ''}
          </div>
          ${dirty && n ? '<p class="stale">Scores are for the saved text. Save to record your edits.</p>' : ''}
          ${
            n
              ? '<div class="list"></div>'
              : `<p class="empty">${hand ? 'Written by hand, so there are no Jev scores or variants yet.' : 'No scored sentences for this field.'} Saved edits still count as signals.</p>`
          }
        </div>
      </section>`;
  }

  protected wire(d: EditorFieldData) {
    const f = d.field;
    const before = this.text;
    const ta = this.root.querySelector('textarea')!;
    const card = this.root.querySelector<HTMLElement>('.card')!;
    const pill = this.root.querySelector<HTMLElement>('.status')!;
    const stale = () => this.root.querySelector('.stale');
    const saveWrap = this.root.querySelector<HTMLElement & { disabled: boolean }>('.save-wrap')!;
    const revertWrap = this.root.querySelector<HTMLElement & { disabled: boolean }>('.revert-wrap')!;

    const sync = () => {
      const status = this.#status(d, ta.value);
      const dirty = status === 'dirty' || status === 'error';
      card.dataset.status = pill.dataset.status = status;
      pill.textContent = STATUS_TEXT[status];
      saveWrap.disabled = revertWrap.disabled = !dirty || !!d.busy;
      if (f.sentences.length && dirty !== !!stale()) {
        if (dirty) this.root.querySelector('.shead')!.insertAdjacentHTML('afterend', '<p class="stale">Scores are for the saved text. Save to record your edits.</p>');
        else stale()?.remove();
      }
    };
    const save = () => {
      if (d.busy || ta.value.trim() === before.trim()) return;
      this.#draft = ta.value;
      this.emit('wr-save', { field: f.field, before, after: ta.value.trim() });
    };

    ta.addEventListener('input', () => {
      this.#draft = ta.value;
      this.#saved = false;
      sync();
    });
    // ui-textarea's submit-shortcut fired no submit event outside a form in beta.23, so the shortcut is handled here.
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
        e.preventDefault();
        save();
      }
    });
    saveWrap.addEventListener('action', save);
    revertWrap.addEventListener('action', () => {
      this.#draft = null;
      this.#failed = false;
      ta.value = before;
      sync();
      ta.focus();
    });

    const list = this.root.querySelector('.list');
    for (const s of f.sentences) {
      const el = document.createElement('wr-editor-sentence') as WrEditorSentence;
      el.data = { sentence: s, generation_id: f.generation_id };
      list?.append(el);
    }
  }
}

define('wr-editor-field', WrEditorField);
