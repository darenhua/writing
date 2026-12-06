// <wr-loop-toolbar>: the evals page header: title, the admin user switcher and
// the "data: fixtures | live" badge.
//   data:   { user: string; users: readonly string[] | null; mode: string; switcher: boolean }
//   emits:  'user-change' { user }

import { WrElement, define, esc } from '../loop/element';

export type LoopToolbarData = { user: string; users: readonly string[] | null; mode: string; switcher: boolean };

class LoopToolbar extends WrElement<LoopToolbarData> {
  protected css() {
    return `
      :host { display: block; }
      .bar { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
      h1 { font-size: 22px; margin: 0; flex: 1 1 auto; }
      h1 small { font-weight: 400; color: var(--_muted); font-size: 14px; margin-left: 8px; }
      .badge { font: 12px var(--_mono); padding: 3px 8px; border-radius: 999px; border: 1px solid var(--_line); color: var(--_muted); }
      .badge.fixtures { border-color: var(--_warn); color: var(--_warn); }
      .badge.live { border-color: var(--_ok); color: var(--_ok); }
      form { display: flex; gap: 6px; align-items: center; font-size: 13px; color: var(--_muted); }
      select, input { font: inherit; font-size: 13px; padding: 3px 6px; border: 1px solid var(--_line); border-radius: 6px; background: var(--_panel); color: var(--_ink); }
      input { width: 110px; }
    `;
  }

  protected html(d: LoopToolbarData) {
    const options = [...new Set([...(d.users ?? []), d.user])]
      .map((u) => `<option ${u === d.user ? 'selected' : ''}>${esc(u)}</option>`)
      .join('');
    const switcher = d.switcher
      ? `<form>
          <label>View as ${d.users?.length ? `<select name="pick">${options}</select>` : ''}</label>
          <input name="other" placeholder="other user" pattern="[A-Za-z0-9_\\-]{2,32}" aria-label="Other username">
        </form>`
      : '';
    return `<div class="bar">
      <h1>How the writer learns <small>${esc(d.user)}’s playbook</small></h1>
      ${switcher}
      <span class="badge ${esc(d.mode)}">data: ${esc(d.mode)}</span>
    </div>`;
  }

  protected wire() {
    const form = this.root.querySelector('form');
    if (!form) return;
    form.querySelector('select')?.addEventListener('change', (e) => this.emit('user-change', { user: (e.target as HTMLSelectElement).value }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (form.querySelector('input[name=other]') as HTMLInputElement).value.trim();
      if (v) this.emit('user-change', { user: v });
    });
  }
}

define('wr-loop-toolbar', LoopToolbar);
