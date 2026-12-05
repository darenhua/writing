import { FIELDS, type Clarification, type Evidence, type Field, type ResearchEvent, type ResearchLog, type User } from '../db';

// The user dashboard: plain server-rendered HTML, no client JavaScript, no colors.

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
body{max-width:760px;margin:0 auto;padding:16px;font-family:system-ui,sans-serif;line-height:1.5}
table{border-collapse:collapse;width:100%}th,td{border:1px solid;padding:6px 8px;text-align:left;vertical-align:top}
td:first-child{white-space:nowrap}pre,blockquote{white-space:pre-wrap;overflow-wrap:anywhere}
blockquote{margin:6px 0 6px 16px;padding-left:10px;border-left:2px solid}
pre{font-size:13px}.log li{margin:10px 0}.small{font-size:13px}
`;

export function page(title: string, body: string, user?: User | null): string {
  const nav = user
    ? `<div class="small">Signed in as <b>${esc(user.username)}</b>.
       <a href="/dashboard">Your clarifications</a> ·
       <form method="post" action="/logout" style="display:inline"><button>Log out</button></form></div><hr>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head>
<body>${nav}${body}</body></html>`;
}

export function loginPage(opts: { error?: string; username?: string; next?: string }): string {
  return page(
    'Sign in · Writing',
    `<h1>Writing</h1>
     <p>Type your username to see your clarifications. Use the same username as in the Claude Code plugin.
        A new username creates an account.</p>
     ${opts.error ? `<p><b>${esc(opts.error)}</b></p>` : ''}
     <form method="post" action="/login">
       <input type="hidden" name="next" value="${esc(opts.next ?? '/dashboard')}">
       <label>Username <input type="text" name="username" value="${esc(opts.username)}" autofocus required
         pattern="[A-Za-z0-9_\\-]{2,32}" autocomplete="username"></label>
       <button>Continue</button>
     </form>
     <p class="small">There are no passwords yet: anyone who knows a username can open its dashboard.</p>`,
  );
}

export function dashboardPage(user: User, clarifications: Clarification[]): string {
  const rows = clarifications
    .map(
      (c) => `<tr><td><a href="/dashboard/clarifications/${c.id}">${esc(c.title)}</a></td>
        <td>${esc(c.status)}</td><td>${esc(c.updated_at)} UTC</td></tr>`,
    )
    .join('');
  const body = clarifications.length
    ? `<table><tr><th>Clarification</th><th>Status</th><th>Updated</th></tr>${rows}</table>`
    : `<p>No clarifications yet. In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.</p>`;
  return page(
    'Your clarifications · Writing',
    `<h1>Your clarifications</h1>
     <p class="small">Account <b>${esc(user.username)}</b>, created ${esc(user.created_at)} UTC.</p>${body}`,
    user,
  );
}

// ---------- markdown (for the report) ----------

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
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body
          .map((r) => `<tr>${head.map((_, j) => `<td>${inline(r[j] ?? '')}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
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
// ---------- research log ----------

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
const fieldTag = (f: Field | null) => (f ? ` [${FIELD_LABELS[f]}]` : '');

function quote(e: Evidence): string {
  const who = e.message_role === 'user' ? 'You said' : 'Claude said';
  const when = e.message_timestamp ? `, ${esc(e.message_timestamp)}` : '';
  return `<blockquote><span class="small">${who}${when} (session ${esc(e.session_id.slice(0, 8))}):</span>
${esc(e.content)}</blockquote>`;
}

function renderEvent(e: ResearchEvent, log: ResearchLog, results: Map<number, ResearchEvent>): string {
  if (e.actor === 'user_agent') {
    const qid = (parseData(e.data) as { question_id?: number }).question_id;
    const quotes = log.evidence.filter((ev) => ev.event_id === e.id).map(quote).join('');
    return `<li><b>Your Claude</b>${qid ? ` (answering #${qid})` : ''}:<br>${esc(e.content)}${quotes}</li>`;
  }
  if (e.actor === 'system') return `<li><i>Note: ${esc(e.content)}</i></li>`;
  switch (e.kind) {
    case 'reasoning':
      return `<li><details><summary>Research agent thinking</summary><pre>${esc(e.content)}</pre></details></li>`;
    case 'question':
      return `<li><b>Research agent asks #${e.id}</b>${esc(fieldTag(e.field))}:<br>${esc(e.content)}</li>`;
    case 'tool_call': {
      const call = parseData(e.data);
      const result = results.get(e.id);
      const r = result ? parseData(result.data) : null;
      return `<li class="small"><details><summary>Tool: ${esc(call.name ?? e.content)}${esc(fieldTag(e.field))}${
        r ? (result!.content === 'error' ? ' (error)' : '') : ''
      }</summary><pre>args: ${json(call.args)}${r ? `\nresult: ${json(r.result)}` : ''}</pre></details></li>`;
    }
    case 'tool_result':
      return ''; // shown with its call
    default:
      return `<li><b>Research agent</b>:<br>${esc(e.content)}</li>`;
  }
}

function renderRun(log: ResearchLog, filter: Field | null, n: number): string {
  // Pair each tool result with the call just before it.
  const results = new Map<number, ResearchEvent>();
  let lastCall: ResearchEvent | null = null;
  for (const e of log.events) {
    if (e.kind === 'tool_call') lastCall = e;
    else if (e.kind === 'tool_result' && lastCall) results.set(lastCall.id, e);
  }
  const events = filter ? log.events.filter((e) => e.field === filter) : log.events;
  const unattached = log.evidence.filter((e) => e.event_id === null);
  return `<h3>Research run ${n} (${esc(log.research.status)}, started ${esc(log.research.created_at)} UTC)</h3>
    <ol class="log">${events.map((e) => renderEvent(e, log, results)).join('') || '<li>No events.</li>'}</ol>
    ${!filter && unattached.length ? `<h4>Evidence not attached to an answer</h4>${unattached.map(quote).join('')}` : ''}`;
}

export function clarificationPage(user: User, c: Clarification, logs: ResearchLog[], filter: Field | null = null): string {
  const counts = (f: Field) => logs.reduce((n, l) => n + l.events.filter((e) => e.field === f).length, 0);
  const rows = FIELDS.map(
    (f) => `<tr><td><b>${FIELD_LABELS[f]}</b>${
      counts(f) ? `<br><a class="small" href="?field=${f}#research">${counts(f)} log entries</a>` : ''
    }</td><td>${c[f] ? esc(c[f]).replace(/\n/g, '<br>') : '<i>Not established yet</i>'}</td></tr>`,
  ).join('');
  return page(
    `${c.title} · Writing`,
    `<h1>${esc(c.title)}</h1>
     <p class="small">Status: ${esc(c.status)}. Created ${esc(c.created_at)} UTC.</p>
     <table>${rows}</table>
     ${c.report ? `<details><summary>Report as presented</summary>${renderMarkdown(c.report)}</details>` : ''}
     <h2 id="research">Research log</h2>
     ${filter ? `<p class="small">Showing only ${FIELD_LABELS[filter]}. <a href="?#research">Show everything</a></p>` : ''}
     ${logs.length ? logs.map((l, i) => renderRun(l, filter, i + 1)).join('') : '<p>No research yet.</p>'}`,
    user,
  );
}
