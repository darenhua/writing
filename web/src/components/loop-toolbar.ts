// <wr-loop-toolbar>: the evals page header: title, the admin user switcher and
// the "data: fixtures | live" badge.
//   data:   { user: string; users: readonly string[] | null; mode: string; switcher: boolean }
//   emits:  'user-change' { user }

import '@ui-sdk/web/combobox';
import { WrElement, define, esc } from '../loop/element';

export type LoopToolbarData = { user: string; users: readonly string[] | null; mode: string; switcher: boolean };

const USERNAME = /^[A-Za-z0-9_-]{2,32}$/;

const chevron = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const check = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

class LoopToolbar extends WrElement<LoopToolbarData> {
  protected css() {
    return `
      :host { display: block; }
      .bar { display: flex; align-items: center; gap: var(--_space-4); flex-wrap: wrap; }
      h1 { flex: 1 1 auto; margin: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--_space-2); font-size: var(--_text-2xl); font-weight: var(--_weight-bold); line-height: var(--_leading-tight); letter-spacing: -.01em; }
      h1 small { font-size: var(--_text-md); font-weight: var(--_weight-medium); color: var(--_muted); letter-spacing: 0; }
      .controls { display: flex; align-items: center; gap: var(--_space-3); }

      ui-combobox { display: flex; align-items: center; gap: var(--_space-2); }
      [data-slot="combobox-label"] { font-size: var(--_text-sm); font-weight: var(--_weight-medium); color: var(--_muted); white-space: nowrap; }
      .field {
        display: flex; align-items: center; height: 32px; border-radius: var(--_radius-sm);
        background: var(--_panel); border: 1px solid var(--_line-strong); box-shadow: var(--_shadow-sm);
        transition: border-color var(--_dur-fast) var(--_ease), box-shadow var(--_dur-fast) var(--_ease);
      }
      .field:hover { border-color: var(--_faint); }
      .field:focus-within { border-color: var(--_accent); box-shadow: 0 0 0 3px var(--_accent-soft); }
      .field input { width: 132px; height: 100%; padding: 0 0 0 10px; border: 0; background: transparent; font-size: var(--_text-md); font-weight: var(--_weight-medium); color: var(--_ink); }
      .field input::placeholder { color: var(--_faint); font-weight: 400; }
      .field input:focus-visible { box-shadow: none; }
      .field input[aria-invalid="true"] { color: var(--_status-fail-ink); }
      .field button { display: grid; place-items: center; width: 30px; height: 100%; padding: 0; border: 0; background: transparent; color: var(--_muted); cursor: pointer; border-radius: 0 var(--_radius-sm) var(--_radius-sm) 0; }
      .field button:hover { color: var(--_ink); }
      .field button:focus-visible { box-shadow: inset 0 0 0 2px var(--_focus); }
      [data-slot="combobox-trigger"][data-open] svg { rotate: 180deg; }
      .field svg { transition: rotate var(--_dur-fast) var(--_ease); }

      [data-slot="combobox-content"] {
        min-width: var(--anchor-width); width: 200px; max-height: min(280px, var(--available-height)); overflow: auto;
        margin: 0; padding: var(--_space-1);
        background: var(--_panel); color: var(--_ink);
        border: 1px solid var(--_line); border-radius: var(--_radius-md); box-shadow: var(--_shadow-lg);
        transform-origin: var(--transform-origin);
        transition: opacity var(--_dur-fast) var(--_ease), scale var(--_dur-fast) var(--_ease);
      }
      [data-slot="combobox-content"]:is([data-starting-style], [data-ending-style]) { opacity: 0; scale: .97; }
      [data-slot="combobox-item"] { display: flex; align-items: center; justify-content: space-between; gap: var(--_space-2); padding: 6px 8px; border-radius: var(--_radius-sm); font-size: var(--_text-md); cursor: pointer; }
      [data-slot="combobox-item"][data-highlighted] { background: var(--_accent-soft); color: var(--_accent-ink); }
      [data-slot="combobox-item"][data-selected] { font-weight: var(--_weight-semibold); }
      [data-slot="combobox-item-indicator"] { display: inline-grid; color: var(--_accent); }
      [data-slot="combobox-item-indicator"]:not([data-selected]) { visibility: hidden; }
      [data-slot="combobox-empty"] { padding: 6px 8px; font-size: var(--_text-sm); color: var(--_muted); }
      [data-slot="combobox-empty"]:not([data-empty]) { display: none; }
      [data-slot="combobox-empty"] b { color: var(--_ink); font-weight: var(--_weight-semibold); }

      .badge { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: var(--_radius-pill); font: var(--_weight-medium) var(--_text-xs) var(--_mono); background: var(--_status-idle-soft); color: var(--_muted); white-space: nowrap; }
      .badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
      .badge.fixtures { background: var(--_status-attention-soft); color: var(--_status-attention-ink); }
      .badge.live { background: var(--_status-ok-soft); color: var(--_status-ok-ink); }
    `;
  }

  protected html(d: LoopToolbarData) {
    const users = [...new Set([...(d.users ?? []), d.user])];
    const items = users
      .map(
        (u) => `<ui-combobox-item value="${esc(u)}">
          <span>${esc(u)}</span>
          <ui-combobox-item-indicator>${check}</ui-combobox-item-indicator>
        </ui-combobox-item>`,
      )
      .join('');
    const switcher = d.switcher
      ? `<ui-combobox allow-custom-value default-value="${esc(d.user)}">
          <ui-combobox-label>View as</ui-combobox-label>
          <div class="field">
            <ui-combobox-input><input placeholder="username" spellcheck="false" autocomplete="off"></ui-combobox-input>
            <ui-combobox-trigger><button type="button" aria-label="Show users">${chevron}</button></ui-combobox-trigger>
          </div>
          <ui-combobox-content hidden side-offset="6" align="end" anchor=".field">
            <ui-combobox-empty>Press Enter to view <b></b></ui-combobox-empty>
            <ui-combobox-list>
              ${items}
            </ui-combobox-list>
          </ui-combobox-content>
        </ui-combobox>`
      : '';
    return `<div class="bar">
      <h1>How the writer learns <small>${esc(d.user)}’s playbook</small></h1>
      <div class="controls">
        ${switcher}
        <span class="badge ${esc(d.mode)}">data: ${esc(d.mode)}</span>
      </div>
    </div>`;
  }

  protected wire(d: LoopToolbarData) {
    const box = this.root.querySelector('ui-combobox');
    if (!box) return;
    const input = box.querySelector('input')!;
    const typed = box.querySelector('ui-combobox-empty b')!;
    box.addEventListener('querychange', (e) => {
      const q = String((e as CustomEvent<{ value: string }>).detail.value ?? '').trim();
      typed.textContent = `“${q}”`;
      input.removeAttribute('aria-invalid');
    });
    box.addEventListener('valuechange', (e) => {
      const ev = e as CustomEvent<{ value: unknown }>;
      const user = typeof ev.detail.value === 'string' ? ev.detail.value.trim() : '';
      if (!user || user === d.user) return;
      if (!USERNAME.test(user)) {
        ev.preventDefault();
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      this.emit('user-change', { user });
    });
  }
}

define('wr-loop-toolbar', LoopToolbar);
