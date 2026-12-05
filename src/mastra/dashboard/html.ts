import { FIELDS, type Clarification, type Evidence, type Field, type ResearchEvent, type ResearchLog, type User } from '../db';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const FIELD_LABELS: Record<Field, string> = {
  ideal_user: 'Ideal user',
  user_objective: 'User objective',
  problem: 'Problem',
  solution: 'Solution',
  subproblems: 'Subproblems',
};

export const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

const css = `
:root{--bg:#fafaf9;--fg:#1c1917;--muted:#78716c;--line:#e7e5e4;--card:#fff;--accent:#2563eb;--err:#b91c1c;
--agent:#f5f5f4;--mine:#dbeafe;--mine-fg:#1e3a8a;--q:#f59e0b;--ok:#15803d;--warn:#b45309}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#e7e5e4;--muted:#a8a29e;--line:#292524;--card:#1c1917;--accent:#60a5fa;--err:#f87171;
--agent:#292524;--mine:#1e3a8a;--mine-fg:#dbeafe;--q:#fbbf24;--ok:#4ade80;--warn:#fbbf24}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
main{max-width:860px;margin:0 auto;padding:32px 16px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:28px;flex-wrap:wrap}
header a.brand{font-weight:600;color:var(--fg);text-decoration:none}
a{color:var(--accent)}h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:28px 0 10px}p.muted,.muted{color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:12px 10px;border-bottom:1px solid var(--line)}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
td.label{width:150px;font-weight:600}tr:last-child td{border-bottom:0}
.fields td{padding:9px 10px}.fields td.label a{color:var(--fg);text-decoration:none}.fields td.label a:hover{color:var(--accent)}
.fields .count{display:block;font-weight:400;font-size:12px;color:var(--muted)}
input[type=text]{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit}
button{padding:10px 16px;border:0;border-radius:8px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.link{background:none;color:var(--accent);padding:0;font-weight:400}
.err{color:var(--err);margin:0 0 12px}details{margin-top:8px}summary{cursor:pointer;color:var(--muted);font-size:13px}
.pill{display:inline-block;font-size:12px;line-height:1.5;padding:0 8px;border-radius:99px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.pill.s-complete,.pill.s-done{color:var(--ok);border-color:currentColor}.pill.s-needs_answers,.pill.s-waiting{color:var(--warn);border-color:currentColor}
.pill.s-failed{color:var(--err);border-color:currentColor}.pill.s-researching,.pill.s-running{color:var(--accent);border-color:currentColor}
a.pill{text-decoration:none}a.pill:hover{color:var(--accent)}
code{background:var(--line);padding:1px 5px;border-radius:4px;font-size:13px}
.answer{white-space:pre-wrap}.empty{color:var(--muted);font-style:italic}
@media (max-width:560px){td.label{width:110px}.fields td{padding:8px 6px}main{padding:20px 16px}}
.report{margin-top:20px}.report>summary{font-size:16px;font-weight:600;color:var(--fg)}
.md{margin-top:12px}.md h1,.md h2,.md h3,.md h4{font-size:16px;margin:18px 0 6px}.md h1{font-size:18px}
.md p,.md ul,.md ol{margin:8px 0}.md ul,.md ol{padding-left:22px}.md .tw{overflow-x:auto}
.md table{margin:10px 0;font-size:14px}.md th,.md td{padding:6px 8px;border:1px solid var(--line);overflow-wrap:normal}.md th{text-transform:none;letter-spacing:0;font-size:13px;color:var(--fg)}
.filter{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 12px;font-size:14px}
.run-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--muted);margin-bottom:12px}
.chat{display:flex;flex-direction:column;gap:10px}
.msg{max-width:86%;display:flex;flex-direction:column;gap:3px}.msg.left{align-self:flex-start}.msg.right{align-self:flex-end;align-items:flex-end}
.who{font-size:12px;color:var(--muted);display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.bubble{padding:9px 13px;border-radius:14px;white-space:pre-wrap;background:var(--agent)}
.left .bubble{border-top-left-radius:4px}.right .bubble{border-top-right-radius:4px;background:var(--mine);color:var(--mine-fg)}
.msg.question .bubble{border-left:3px solid var(--q)}.qmark{color:var(--q);font-weight:600}
.think{align-self:flex-start;max-width:86%;margin:0;font-size:13px;color:var(--muted)}
.think>div{white-space:pre-wrap;border-left:2px solid var(--line);padding:4px 0 4px 10px;margin-top:4px;font-style:italic}
.tool{align-self:flex-start;max-width:100%;margin:0;opacity:.72;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.tool>summary{font:inherit;color:var(--muted)}.tool[open]{opacity:1}
.tool pre{margin:6px 0 0;padding:8px 10px;background:var(--agent);border-radius:6px;white-space:pre-wrap;font:inherit;max-height:320px;overflow:auto}
.sys{align-self:center;text-align:center;font-size:12px;color:var(--muted);max-width:90%;white-space:pre-wrap}
.quotes{display:flex;flex-direction:column;gap:6px;width:100%;align-items:flex-end}
.quote{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;width:100%;max-width:520px;text-align:left}
.quote-head{font-size:12px;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap}.quote-head strong{color:var(--fg)}
.quote blockquote{margin:4px 0 0;padding-left:10px;border-left:3px solid var(--line);white-space:pre-wrap;font-size:14px}
.quote .more{display:none}.quote .clamp{max-height:9.5em;overflow:hidden;-webkit-mask-image:linear-gradient(#000 65%,transparent)}
.quote .more:checked+.clamp{max-height:none;-webkit-mask-image:none}
.quote label{font-size:12px;color:var(--accent);cursor:pointer}.quote .more:checked~label .m1,.quote .more:not(:checked)~label .m2{display:none}
.unattached{margin-top:18px}.unattached .quotes{align-items:stretch}.unattached .quote{max-width:none}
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

const STATUS_LABELS: Record<string, string> = {
  researching: 'Researching',
  needs_answers: 'Needs answers',
  complete: 'Complete',
  failed: 'Failed',
  running: 'Running',
  waiting: 'Waiting',
  done: 'Done',
};
const statusPill = (s: string) => `<span class="pill s-${esc(s)}">${esc(STATUS_LABELS[s] ?? s)}</span>`;

export function loginPage(opts: { error?: string; username?: string; next?: string }): string {
  return page(
    'Sign in · Writing',
    `<div class="card" style="max-width:420px">
      <h1>Sign in or create an account</h1>
      <p class="muted">Type a username. If it's new, we create your account. Use the same username as in your Claude Code plugin settings to see your clarifications.</p>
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

export function dashboardPage(user: User, clarifications: Clarification[]): string {
  const rows = clarifications
    .map(
      (c) => `<tr><td><a href="/dashboard/clarifications/${c.id}">${esc(c.title)}</a></td>
        <td>${statusPill(c.status)}</td><td class="muted">${esc(c.updated_at)} UTC</td></tr>`,
    )
    .join('');
  const body = clarifications.length
    ? `<div class="card"><table><thead><tr><th>Clarification</th><th>Status</th><th>Updated</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<div class="card"><p style="margin:0">No clarifications yet.</p>
       <p class="muted" style="margin-bottom:0">In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.</p></div>`;
  return page('Your clarifications · Writing', `<h1>Your clarifications</h1><p class="muted">Account created ${esc(user.created_at)} UTC.</p>${body}`, user);
}

// ---------- markdown (tiny, escapes everything first) ----------

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
}

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

export function renderMarkdown(src: string): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flush();
    } else if (h) {
      flush();
      const n = Math.min(h[1].length + 1, 4); // page already has an h1
      out.push(`<h${n}>${inline(h[2])}</h${n}>`);
    } else if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flush();
      const head = splitRow(line);
      const body: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) body.push(splitRow(lines[i++]));
      i--;
      out.push(
        `<div class="tw"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body
          .map((r) => `<tr>${head.map((_, j) => `<td>${inline(r[j] ?? '')}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
      }
      i--;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</${tag}>`);
    } else {
      para.push(line);
    }
  }
  flush();
  return out.join('\n');
}

// ---------- research chat ----------

const fieldPill = (f: Field | null, cid: number) =>
  f ? `<a class="pill" href="/dashboard/clarifications/${cid}?field=${f}#research">${esc(FIELD_LABELS[f])}</a>` : '';

function parseData(raw: string | null): { name?: string; args?: unknown; result?: unknown } {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : { result: v };
  } catch {
    return { result: raw };
  }
}

const json = (v: unknown) => esc(JSON.stringify(v, null, 2));
const shortTime = (t: string | null) => (t ? esc(t.replace('T', ' ').replace(/(\d\d:\d\d)(:\d\d)?(\.\d+)?Z?$/, '$1')) : '');

/** A one-line summary of a tool call: the most telling argument. */
function toolSummary(name: string, args: unknown): string {
  if (args && typeof args === 'object') {
    const a = args as Record<string, unknown>;
    const key = ['question', 'title', 'status'].find((k) => typeof a[k] === 'string');
    if (key) {
      const v = String(a[key]);
      return ` · ${esc(v.length > 60 ? `${v.slice(0, 60)}…` : v)}`;
    }
  }
  return '';
}

function quoteCard(e: Evidence): string {
  const long = e.content.length > 420 || e.content.split('\n').length > 7;
  const id = `ev-${e.id}`;
  return `<div class="quote">
    <div class="quote-head"><strong>${e.message_role === 'user' ? 'You' : 'Claude'}</strong>
      ${e.message_timestamp ? `<span>${shortTime(e.message_timestamp)}</span>` : ''}
      <span title="${esc(e.session_id)}">session ${esc(e.session_id.slice(0, 8))}</span></div>
    ${
      long
        ? `<input type="checkbox" class="more" id="${id}"><blockquote class="clamp">${esc(e.content)}</blockquote>
           <label for="${id}"><span class="m1">Show more</span><span class="m2">Show less</span></label>`
        : `<blockquote>${esc(e.content)}</blockquote>`
    }
  </div>`;
}

function renderRun(log: ResearchLog, cid: number, filter: Field | null, index: number, total: number): string {
  const { research, events, evidence } = log;
  const byEvent = new Map<number, Evidence[]>();
  for (const ev of evidence) {
    if (ev.event_id != null) byEvent.set(ev.event_id, [...(byEvent.get(ev.event_id) ?? []), ev]);
  }
  // Pair each tool_call with the next unclaimed tool_result of the same name.
  const resultFor = new Map<number, ResearchEvent>();
  const claimed = new Set<number>();
  events.forEach((e, i) => {
    if (e.kind !== 'tool_call') return;
    const name = parseData(e.data).name;
    const r = events.slice(i + 1).find((x) => x.kind === 'tool_result' && !claimed.has(x.id) && parseData(x.data).name === name);
    if (r) {
      resultFor.set(e.id, r);
      claimed.add(r.id);
    }
  });

  const parts: string[] = [];
  for (const e of events) {
    if (claimed.has(e.id)) continue;
    const result = resultFor.get(e.id);
    if (filter && e.field !== filter && result?.field !== filter) continue;
    const pill = fieldPill(e.field, cid);
    const anchor = `id="e-${e.id}"`;
    if (e.actor === 'system') {
      parts.push(`<div class="sys" ${anchor}>${esc(e.content)} ${pill}</div>`);
    } else if (e.actor === 'user_agent') {
      const quotes = byEvent.get(e.id) ?? [];
      parts.push(`<div class="msg right" ${anchor}>
        <div class="who">${pill}<span>Your Claude</span></div>
        <div class="bubble">${esc(e.content)}</div>
        ${quotes.length ? `<div class="quotes">${quotes.map(quoteCard).join('')}</div>` : ''}
      </div>`);
    } else if (e.kind === 'reasoning') {
      parts.push(`<details class="think" ${anchor}><summary>Thinking ${pill}</summary><div>${esc(e.content)}</div></details>`);
    } else if (e.kind === 'tool_call' || e.kind === 'tool_result') {
      const d = parseData(e.data);
      const name = d.name ?? (e.kind === 'tool_call' ? 'tool' : 'result');
      const arrow = e.kind === 'tool_call' ? '→' : '←';
      const field = e.field ?? result?.field ?? null;
      const body =
        e.kind === 'tool_call'
          ? `<pre>${json(d.args ?? {})}</pre>${result ? `<pre>${json(parseData(result.data).result ?? result.content)}</pre>` : ''}`
          : `<pre>${json(d.result ?? e.content)}</pre>`;
      parts.push(`<details class="tool" ${anchor}><summary>${arrow} ${esc(name)}${toolSummary(name, d.args)}${
        e.kind === 'tool_call' && !result ? ' <span class="muted">(no result)</span>' : ''
      } ${field && !e.field ? fieldPill(field, cid) : pill}</summary>${body}${e.content && e.kind === 'tool_call' ? `<pre>${esc(e.content)}</pre>` : ''}</details>`);
    } else {
      const q = e.kind === 'question';
      parts.push(`<div class="msg left${q ? ' question' : ''}" ${anchor}>
        <div class="who"><span>Research agent</span>${q ? '<span class="qmark">asked</span>' : ''}${pill}</div>
        <div class="bubble">${esc(e.content)}</div>
      </div>`);
    }
  }
  const loose = evidence.filter((ev) => ev.event_id == null);
  const head = `<div class="run-head"><strong>${total > 1 ? `Run ${index + 1} of ${total}` : 'Research run'}</strong>${statusPill(research.status)}
    ${research.field ? fieldPill(research.field, cid) : ''}<span>started ${esc(research.created_at)} UTC</span></div>`;
  return `<div class="card" style="margin-bottom:16px">${head}
    <div class="chat">${parts.join('') || '<div class="empty">Nothing here yet.</div>'}</div>
    ${
      loose.length && !filter
        ? `<div class="unattached"><h2 style="font-size:14px;margin:0 0 8px">Unattached evidence</h2><div class="quotes">${loose
            .map(quoteCard)
            .join('')}</div></div>`
        : ''
    }
  </div>`;
}

export function clarificationPage(user: User, c: Clarification, logs: ResearchLog[], filter: Field | null = null): string {
  // tool_result rows render inside their tool_call, so don't count them.
  const allEvents = logs.flatMap((l) => l.events).filter((e) => e.kind !== 'tool_result');
  const rows = FIELDS.map((f) => {
    const n = allEvents.filter((e) => e.field === f).length;
    const label = n
      ? `<a href="/dashboard/clarifications/${c.id}?field=${f}#research" title="Show research about ${esc(FIELD_LABELS[f])}">${FIELD_LABELS[f]}<span class="count">${n} event${n === 1 ? '' : 's'} →</span></a>`
      : FIELD_LABELS[f];
    return `<tr><td class="label">${label}</td><td>${
      c[f] ? `<div class="answer">${esc(c[f])}</div>` : '<div class="empty">Not established yet</div>'
    }</td></tr>`;
  }).join('');
  const report = c.report
    ? `<details class="report card"><summary>Report as presented</summary><div class="md">${renderMarkdown(c.report)}</div></details>`
    : '';
  const filterBar = filter
    ? `<p class="filter">Showing research about ${fieldPill(filter, c.id)} <a href="/dashboard/clarifications/${c.id}#research">Show everything</a></p>`
    : '';
  const runs = logs.length
    ? logs.map((l, i) => renderRun(l, c.id, filter, i, logs.length)).join('')
    : '<div class="card empty">No research yet.</div>';
  return page(
    `${c.title} · Writing`,
    `<p><a href="/dashboard">← All clarifications</a></p>
     <h1>${esc(c.title)}</h1><p class="muted">${statusPill(c.status)} · created ${esc(c.created_at)} UTC</p>
     <div class="card" style="padding:6px 10px"><table class="fields"><tbody>${rows}</tbody></table></div>
     ${report}
     <h2 id="research">Research</h2>${filterBar}${runs}`,
    user,
  );
}
