import '@ui-sdk/web/alert-dialog';
import '@ui-sdk/web/button';
import '@ui-sdk/web/progress';
import '@ui-sdk/web/toast';
import { createToaster } from '@ui-sdk/web';
import type { SignalsView } from '../../../src/shared/learning-api';
import type { BatchStatus } from '../../../src/shared/learning';
import { TOKENS, reducedMotion } from '../loop/element';

// <wr-reflect-bar>: the Reflect button with the unreflected-signal count and
// the open batch's progress beside it. Reflect asks for confirmation first;
// the page's result `message` is shown as a toast.
//   el.data = { unreflected, open_batch, busy?: boolean, message?: string, evalsHref?: string }
//   emits 'wr-reflect' (bubbles, composed) once the person confirms

export type ReflectBarData = Pick<SignalsView, 'unreflected' | 'open_batch'> & { busy?: boolean; message?: string; evalsHref?: string };

const STEPS: { key: BatchStatus; label: string; value: number }[] = [
  { key: 'queued', label: 'Queued', value: 12 },
  { key: 'pulled', label: 'Picked up', value: 38 },
  { key: 'running', label: 'Judging', value: 70 },
  { key: 'merged', label: 'Merged', value: 100 },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const STYLE = `
  :host{display:block;position:sticky;top:0;z-index:2;margin:0 0 16px}
  .bar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--_space-3) var(--_space-6);padding:var(--_space-3) var(--_space-3) var(--_space-3) var(--_space-4);background:var(--_panel);
    border:1px solid var(--_line);border-radius:var(--_radius-lg);box-shadow:var(--_shadow-md)}
  .lead{display:flex;flex-direction:column;gap:2px;min-width:180px;flex:1 1 220px}
  .headline{font-size:var(--_text-md);font-weight:var(--_weight-semibold)}
  .hint{font-size:var(--_text-sm);color:var(--_muted)}
  .hint a{color:var(--_accent);text-decoration:none;font-weight:var(--_weight-medium);white-space:nowrap}
  .hint a:hover{text-decoration:underline}

  .batch{flex:2 1 280px;min-width:240px}
  .batch[hidden]{display:none}
  [data-slot="progress"]{display:grid;grid-template-columns:1fr auto;gap:6px 8px;align-items:baseline}
  [data-slot="progress-label"]{font-size:var(--_text-sm);font-weight:var(--_weight-semibold)}
  .count{font:var(--_text-sm) var(--_mono);color:var(--_muted)}
  [data-slot="progress-track"]{grid-column:1/-1;height:6px;border-radius:var(--_radius-pill);background:var(--_soft);overflow:hidden;
    box-shadow:inset 0 0 0 1px var(--_line)}
  [data-slot="progress-indicator"]{height:100%;border-radius:inherit;background-color:var(--_accent);transition:width var(--_dur-slow) var(--_ease)}
  [data-slot="progress-indicator"][data-complete]{background-color:var(--_status-ok)}
  .batch[data-status="abandoned"] [data-slot="progress-indicator"]{background-color:var(--_status-fail)}
  .batch:is([data-status="running"],[data-status="pulled"]) [data-slot="progress-indicator"]{
    background-image:linear-gradient(90deg,transparent,rgb(255 255 255 / .5),transparent);
    background-size:60px 100%;background-repeat:no-repeat;animation:shine 1.4s linear infinite}
  @keyframes shine{from{background-position:-60px 0}to{background-position:calc(100% + 60px) 0}}
  .steps{display:flex;justify-content:space-between;margin:6px 0 0;padding:0;list-style:none;font-size:var(--_text-xs);color:var(--_muted)}
  .steps li[data-state="done"]{color:var(--_ink)}
  .steps li[data-state="now"]{color:var(--_accent-ink);font-weight:var(--_weight-semibold)}

  .act{display:flex;align-items:center;margin-left:auto}
  .reflect{display:inline-flex;align-items:center;gap:10px;font:inherit;font-size:var(--_text-md);font-weight:var(--_weight-semibold);color:var(--_on-accent);
    background:var(--_accent);border:0;border-radius:var(--_radius-md);padding:9px 10px 9px var(--_space-4);cursor:pointer;
    box-shadow:var(--_shadow-sm),inset 0 -1px 0 rgb(0 0 0 / .12);transition:background-color var(--_dur-fast) var(--_ease),box-shadow var(--_dur-fast),transform var(--_dur-fast)}
  .reflect:hover{background:var(--_accent-ink)}
  .reflect:active{transform:translateY(1px)}
  .reflect:focus-visible{box-shadow:var(--_focus-ring)}
  .reflect[aria-disabled="true"]{background:var(--_soft);color:var(--_muted);box-shadow:inset 0 0 0 1px var(--_line);cursor:not-allowed;transform:none}
  .badge{min-width:24px;height:22px;padding:0 7px;border-radius:var(--_radius-pill);display:inline-grid;place-items:center;
    font:600 12px var(--_mono);background:rgb(255 255 255 / .24)}
  .reflect[aria-disabled="true"] .badge{background:var(--_panel);box-shadow:inset 0 0 0 1px var(--_line)}
  .spin{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:spin .8s linear infinite;display:none}
  :host([data-busy]) .spin{display:inline-block}
  :host([data-busy]) .badge,.badge:empty{display:none}
  @keyframes spin{to{rotate:360deg}}

  [data-slot="alert-dialog-backdrop"]{position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:0;border:0;background:rgb(17 24 39 / .32);transition:opacity var(--_dur) var(--_ease)}
  [data-slot="alert-dialog-backdrop"]:is([data-starting-style],[data-ending-style]){opacity:0}
  [data-slot="alert-dialog-content"]{position:fixed;inset:0;margin:auto;width:min(440px,calc(100vw - 32px));height:fit-content;max-height:calc(100vh - 32px);overflow:auto;
    padding:22px 22px 18px;border-radius:var(--_radius-lg);background:var(--_panel);color:var(--_ink);border:1px solid var(--_line);
    box-shadow:var(--_shadow-lg);display:flex;flex-direction:column;gap:20px;
    transition:opacity var(--_dur) var(--_ease),translate var(--_dur) var(--_ease),scale var(--_dur) var(--_ease)}
  [data-slot="alert-dialog-content"]:is([data-starting-style],[data-ending-style]){opacity:0;translate:0 12px;scale:.97}
  [data-slot="alert-dialog-title"]{display:block;font-size:var(--_text-lg);font-weight:var(--_weight-semibold);margin:0 0 6px}
  [data-slot="alert-dialog-description"]{display:block;font-size:var(--_text-md);line-height:1.55;color:var(--_muted)}
  .flow{margin:12px 0 0;padding:0;list-style:none;display:grid;gap:8px;font-size:var(--_text-md);color:var(--_ink)}
  .flow li{display:flex;gap:10px;align-items:center}
  .flow b{flex:none;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font:600 11px var(--_mono);
    color:var(--_accent-ink);background:var(--_accent-soft)}
  .row{display:flex;justify-content:flex-end;gap:8px}
  .btn{font:inherit;font-size:var(--_text-md);font-weight:var(--_weight-medium);padding:8px 14px;border-radius:var(--_radius-md);cursor:pointer;border:1px solid var(--_line-strong);background:var(--_panel);color:var(--_ink)}
  .btn:hover{background:var(--_soft)}
  .btn:focus-visible{box-shadow:var(--_focus-ring)}
  .btn.solid{background:var(--_accent);border-color:var(--_accent);color:var(--_on-accent);font-weight:var(--_weight-semibold)}
  .btn.solid:hover{background:var(--_accent-ink)}

  [data-slot="toast-region"]{position:fixed;inset:auto 20px 20px auto;margin:0;padding:0;border:0;background:transparent;overflow:visible;width:min(360px,calc(100vw - 40px));height:var(--toast-front-height);z-index:50}
  [data-slot="toast-region"][data-expanded]{height:calc(var(--toast-stack-height) + (var(--toast-count) - 1) * 10px)}
  [data-slot="toast"]{--y:calc(var(--toast-index) * -10px);position:absolute;inset-inline:0;bottom:0;z-index:calc(100 - var(--toast-index));
    display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border-radius:var(--_radius-lg);overflow:hidden;
    background:var(--_panel);border:1px solid var(--_line);box-shadow:var(--_shadow-lg);
    height:var(--toast-height);translate:var(--toast-swipe-x,0px) calc(var(--y) + var(--toast-swipe-y,0px));
    scale:calc(1 - var(--toast-index) * .05);transition-property:translate,scale,opacity,height;transition-duration:var(--_dur-slow);transition-timing-function:var(--_ease);user-select:none}
  [data-slot="toast"]:not([data-front],[data-expanded]){height:var(--toast-front-height)}
  [data-slot="toast"][data-expanded]{--y:calc(-1 * (var(--toast-offset) + var(--toast-index) * 10px));scale:1}
  [data-slot="toast"][data-starting-style]{transition:none}
  [data-slot="toast"][data-starting-style][data-front]{--y:120%}
  [data-slot="toast"]:is([data-starting-style]:not([data-front]),[data-ending-style]){opacity:0}
  [data-slot="toast"][data-swiping]{transition:none}
  .tstack{flex:1}
  .btn.sm{font-size:var(--_text-sm);padding:4px 10px;border-radius:var(--_radius-sm);white-space:nowrap;align-self:center}
  [data-slot="toast-action"] button:empty{display:none}
  .dot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--_accent)}
  [data-type="success"] .dot{background:var(--_status-ok)}
  [data-type="error"] .dot{background:var(--_status-fail)}
  .tstack{display:flex;flex-direction:column;gap:2px;min-width:0}
  [data-slot="toast-title"]{font-size:var(--_text-md);font-weight:var(--_weight-semibold)}
  [data-slot="toast-description"]{font-size:var(--_text-sm);color:var(--_muted)}
  [data-slot="toast-description"]:empty{display:none}
  @media (prefers-reduced-motion:reduce){
    [data-slot="toast"]{transition-property:opacity}
    .spin,[data-slot="progress-indicator"]{animation:none !important}
  }
`;

const SKELETON = `
  <div class="bar">
    <div class="lead">
      <span class="headline"></span>
      <span class="hint"><span class="why"></span> <a class="loop" hidden>See the loop &rarr;</a></span>
    </div>
    <div class="batch" hidden>
      <ui-progress max="100">
        <ui-progress-label></ui-progress-label>
        <span class="count" aria-hidden="true"></span>
        <ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track>
      </ui-progress>
      <ol class="steps" aria-hidden="true">${STEPS.map((s) => `<li>${s.label}</li>`).join('')}</ol>
    </div>
    <div class="act">
      <ui-button focusable-when-disabled pending-announcement="Queuing">
        <button class="reflect"><span class="spin" aria-hidden="true"></span>Reflect<span class="badge" aria-hidden="true"></span></button>
      </ui-button>
    </div>
  </div>
  <ui-alert-dialog>
    <ui-alert-dialog-backdrop hidden></ui-alert-dialog-backdrop>
    <ui-alert-dialog-content hidden>
      <div>
        <ui-alert-dialog-title></ui-alert-dialog-title>
        <ui-alert-dialog-description>
          The reflector reads each change and works out why your version is better.
          <ol class="flow">
            <li><b>1</b>Infers the principle behind each change</li>
            <li><b>2</b>Turns each one into a unit eval</li>
            <li><b>3</b>Proposes a playbook update that Jev judges before it merges</li>
          </ol>
        </ui-alert-dialog-description>
      </div>
      <div class="row">
        <ui-alert-dialog-close><button class="btn">Not yet</button></ui-alert-dialog-close>
        <ui-alert-dialog-close value="confirm"><button class="btn solid">Start reflecting</button></ui-alert-dialog-close>
      </div>
    </ui-alert-dialog-content>
  </ui-alert-dialog>
  <ui-toast-region side="bottom" align="end">
    <template>
      <ui-toast>
        <span class="dot" aria-hidden="true"></span>
        <div class="tstack"><ui-toast-title></ui-toast-title><ui-toast-description></ui-toast-description></div>
        <ui-toast-action><button class="btn sm"></button></ui-toast-action>
      </ui-toast>
    </template>
  </ui-toast-region>`;

type Dialog = HTMLElement & { open: boolean };

export class WrReflectBar extends HTMLElement {
  #data: ReflectBarData | null = null;
  #built = false;
  #lastMessage = '';
  #toast = createToaster({ duration: 6000 });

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

  connectedCallback() {
    if (Object.prototype.hasOwnProperty.call(this, 'data')) {
      const v = (this as unknown as { data: ReflectBarData }).data;
      delete (this as unknown as { data?: ReflectBarData }).data;
      this.#data = v;
    }
    this.#render();
  }

  disconnectedCallback() {
    this.#toast.dismiss();
  }

  // Built once and patched afterwards: the page re-sets `data` every few
  // seconds while a batch is open, and a re-render would close the dialog.
  #build() {
    const root = this.shadowRoot!;
    root.innerHTML = `<style>${TOKENS}${STYLE}</style>${SKELETON}`;
    (root.querySelector('ui-toast-region') as HTMLElement & { toaster: unknown }).toaster = this.#toast;
    const dialog = root.querySelector('ui-alert-dialog') as Dialog;
    root.querySelector('ui-button')!.addEventListener('action', () => {
      if (this.#canReflect()) dialog.open = true;
    });
    dialog.addEventListener('openchange', (e) => {
      const detail = (e as CustomEvent<{ value: boolean; returnValue?: string }>).detail;
      if (!detail.value && detail.returnValue === 'confirm' && this.#canReflect()) {
        this.dispatchEvent(new CustomEvent('wr-reflect', { bubbles: true, composed: true }));
      }
    });
    this.#built = true;
  }

  #canReflect() {
    const d = this.#data;
    return !!d && !d.busy && !d.open_batch && d.unreflected > 0;
  }

  #render() {
    const d = this.#data;
    if (!d || !this.isConnected) return;
    if (!this.#built) this.#build();
    const root = this.shadowRoot!;
    const $ = <E extends Element = HTMLElement>(s: string) => root.querySelector(s) as E;
    const ob = d.open_batch;
    const n = d.unreflected;

    if (reducedMotion()) this.setAttribute('data-motion', 'off');
    this.toggleAttribute('data-busy', !!d.busy);

    $('.headline').textContent = ob
      ? `Reflecting on batch #${ob.id}`
      : n > 0
        ? `${plural(n, 'change')} ready to teach your playbook`
        : 'Your playbook is caught up';
    $('.why').textContent = d.busy
      ? 'Queuing a reflection batch…'
      : ob
        ? n > 0
          ? `${plural(n, 'newer change')} will go in the next batch.`
          : 'New edits go in the next batch.'
        : n > 0
          ? 'Every edit and variant swap is a signal.'
          : 'Edit a sentence or swap a variant to add a signal.';
    const loop = $<HTMLAnchorElement>('.loop');
    loop.hidden = !d.evalsHref;
    if (d.evalsHref) loop.href = d.evalsHref;

    const batch = $('.batch');
    batch.hidden = !ob;
    if (ob) {
      batch.dataset.status = ob.status;
      const idx = STEPS.findIndex((s) => s.key === ob.status);
      const abandoned = ob.status === 'abandoned';
      const label = abandoned ? 'Abandoned' : (STEPS[idx]?.label ?? ob.status);
      const progress = $<HTMLElement & { value: number | null }>('ui-progress');
      progress.value = abandoned ? 100 : (STEPS[idx]?.value ?? null);
      progress.setAttribute('aria-valuetext', label);
      $('ui-progress-label').textContent = `Batch #${ob.id} · ${label}`;
      $('.count').textContent = abandoned || idx < 0 ? '' : `Step ${idx + 1} of ${STEPS.length}`;
      root.querySelectorAll<HTMLElement>('.steps li').forEach((li, i) => {
        li.dataset.state = abandoned || i < idx ? 'done' : i === idx ? 'now' : 'todo';
      });
    }

    $('ui-button').toggleAttribute('disabled', !this.#canReflect());
    $('.badge').textContent = n > 0 ? String(n) : '';
    $('.reflect').setAttribute(
      'aria-label',
      ob ? `Reflect: batch #${ob.id} is already open` : n === 0 ? 'Reflect: nothing new to learn from' : `Reflect on ${plural(n, 'change')}`,
    );
    $('ui-alert-dialog-title').textContent = `Reflect on ${plural(n, 'change')}?`;

    this.#announce(d.message ?? '');
  }

  #announce(message: string) {
    if (message === this.#lastMessage) return;
    this.#lastMessage = message;
    if (!message || message.endsWith('…')) return;
    const [title, rest = ''] = message.split(/:\s(.+)/s);
    const description = rest.charAt(0).toUpperCase() + rest.slice(1);
    const href = this.#data?.evalsHref;
    const action = href && /finished/i.test(message) ? { label: 'See the loop', onAction: () => location.assign(href) } : undefined;
    if (/refused|failed|error/i.test(message)) this.#toast.error(title!, { description });
    else this.#toast.success(title!, { description, action });
  }
}

if (!customElements.get('wr-reflect-bar')) customElements.define('wr-reflect-bar', WrReflectBar);
