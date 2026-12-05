import type { User } from '../db';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const css = `
:root{--bg:#fafaf9;--fg:#1c1917;--muted:#78716c;--line:#e7e5e4;--card:#fff;--accent:#2563eb;--err:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#e7e5e4;--muted:#a8a29e;--line:#292524;--card:#1c1917;--accent:#60a5fa;--err:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 16px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:28px;flex-wrap:wrap}
header a.brand{font-weight:600;color:var(--fg);text-decoration:none}
a{color:var(--accent)}h1{font-size:22px;margin:0 0 6px}.muted{color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px}
input[type=text]{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit}
button{padding:10px 16px;border:0;border-radius:8px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.link{background:none;color:var(--accent);padding:0;font-weight:400}
.err{color:var(--err);margin:0 0 12px}code{background:var(--line);padding:1px 5px;border-radius:4px;font-size:13px}
`;

export function page(title: string, body: string, user?: User | null): string {
  const nav = user
    ? `<div class="muted">Signed in as <strong>${esc(user.username)}</strong> ·
       <form method="post" action="/logout" style="display:inline"><button class="link">Log out</button></form></div>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head>
<body><main><header><a class="brand" href="/dashboard">Writing</a>${nav}</header>${body}</main></body></html>`;
}

export function loginPage(opts: { error?: string; username?: string; next?: string }): string {
  return page(
    'Sign in · Writing',
    `<div class="card" style="max-width:420px">
      <h1>Sign in or create an account</h1>
      <p class="muted">Type a username. If it's new, we create your account. Use the same username as in your Claude Code plugin settings.</p>
      ${opts.error ? `<p class="err">${esc(opts.error)}</p>` : ''}
      <form method="post" action="/login">
        <input type="hidden" name="next" value="${esc(opts.next ?? '/dashboard')}">
        <p><input type="text" name="username" value="${esc(opts.username)}" placeholder="username" autofocus required
           pattern="[A-Za-z0-9_\\-]{2,32}" autocomplete="username"></p>
        <button>Continue</button>
      </form>
      <p class="muted" style="font-size:13px;margin-bottom:0">There are no passwords yet, so anyone who knows your username can open your dashboard.</p>
    </div>`,
  );
}

export function dashboardPage(user: User): string {
  return page(
    'Dashboard · Writing',
    `<h1>Your clarifications</h1>
     <p class="muted">Account created ${esc(user.created_at)} UTC.</p>
     <div class="card"><p style="margin:0">No clarifications yet.</p>
       <p class="muted" style="margin-bottom:0">Clarifications of your project will appear here once the clarification agent ships.</p></div>`,
    user,
  );
}
