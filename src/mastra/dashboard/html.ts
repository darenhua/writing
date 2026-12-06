import {
  FIELDS,
  type Clarification,
  type Evidence,
  type Field,
  type ResearchEvent,
  type ResearchListItem,
  type ResearchLog,
  type User,
} from '../db';

// The user dashboard: plain server-rendered HTML, no client JavaScript, no colors.
// A sidebar links to /stories (clarifications) and /research (research runs),
// plus a login or logout button.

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
body{margin:0;font-family:system-ui,sans-serif;line-height:1.5}
.layout{display:flex;min-height:100vh}
nav{width:170px;flex:none;border-right:1px solid;padding:16px;box-sizing:border-box}
nav a{display:block;margin:0 0 8px}nav a.on{font-weight:bold}
nav form{margin-top:24px}nav .who{font-size:13px;margin:24px 0 4px}nav .who + form{margin-top:0}
main{flex:1;min-width:0;max-width:820px;padding:16px;box-sizing:border-box}
@media (max-width:640px){.layout{display:block}nav{width:auto;border-right:0;border-bottom:1px solid}
  nav a{display:inline;margin-right:12px}nav form,nav .who{display:inline;margin:0 0 0 12px}}
table{border-collapse:collapse;width:100%}th,td{border:1px solid;padding:6px 8px;text-align:left;vertical-align:top}
td.label{white-space:nowrap}pre,blockquote,.msg-body{white-space:pre-wrap;overflow-wrap:anywhere}
pre{font-size:13px;margin:4px 0}.small{font-size:13px}
.chat{margin:12px 0}.msg{border:1px solid;padding:8px 10px;margin:10px 0;max-width:80%}
.msg.agent{margin-right:auto}.msg.you{margin-left:auto}.who-line{font-size:13px;font-weight:bold;margin-bottom:4px}
.quote{border:1px solid;border-left-width:4px;padding:6px 8px;margin:8px 0 0}
.aside{font-size:13px;margin:6px 0}.note{font-size:13px;font-style:italic;text-align:center;margin:10px 0}
`;

export type Section = 'stories' | 'research' | null;

export function page(title: string, body: string, opts: { user?: User | null; section?: Section; path?: string } = {}): string {
  const link = (href: string, label: string, s: Section) =>
    `<a href="${href}"${opts.section === s ? ' class="on"' : ''}>${label}</a>`;
  const account = opts.user
    ? `<div class="who">${esc(opts.user.username)}</div>
       <form method="post" action="/logout"><button>Log out</button></form>`
    : `<form method="get" action="/login"><input type="hidden" name="next" value="${esc(opts.path ?? '/stories')}"><button>Log in</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head>
<body><div class="layout"><nav>${link('/stories', 'Stories', 'stories')}${link('/research', 'Research', 'research')}${account}</nav>
<main>${body}</main></div></body></html>`;
}

/** Just one input: type a username and press Enter. */
export function loginPage(opts: { error?: string; username?: string; next?: string }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Log in · Writing</title>
<style>body{font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:90vh;margin:0}
input{font:inherit;padding:8px 10px;width:240px}p{font-size:13px}</style></head>
<body><form method="post" action="/login">
  <input type="hidden" name="next" value="${esc(opts.next ?? '/stories')}">
  <input type="text" name="username" value="${esc(opts.username)}" placeholder="username" aria-label="Username"
    autofocus required pattern="[A-Za-z0-9_\-]{2,32}" autocomplete="username">
</form>${opts.error ? `<p>${esc(opts.error)}</p>` : ''}</body></html>`;
}

// ---------- stories ----------

export function storiesPage(user: User, stories: Clarification[], runs: ResearchListItem[]): string {
  const runCount = (id: number) => runs.filter((r) => r.clarification_id === id).length;
  const rows = stories
    .map(
      (c) => `<tr><td><a href="/stories/${c.id}">${esc(c.title)}</a></td><td>${esc(c.status)}</td>
        <td>${runCount(c.id)}</td><td>${esc(c.updated_at)} UTC</td></tr>`,
    )
    .join('');
  return page(
    'Stories · Writing',
    `<h1>Stories</h1>
     ${
       stories.length
         ? `<table><tr><th>Story</th><th>Status</th><th>Research runs</th><th>Updated</th></tr>${rows}</table>`
         : `<p>No stories yet. In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.</p>`
     }`,
    { user, section: 'stories' },
  );
}

export function storyPage(user: User, c: Clarification, logs: ResearchLog[]): string {
  const latest = logs[logs.length - 1];
  const count = (f: Field) => logs.reduce((n, l) => n + l.events.filter((e) => e.field === f).length, 0);
  const why = (f: Field) =>
    latest && count(f) ? `<br><a class="small" href="/research/${latest.research.id}?field=${f}">Why (${count(f)})</a>` : '';
  const rows = FIELDS.map(
    (f) => `<tr><td class="label"><b>${FIELD_LABELS[f]}</b>${why(f)}</td>
      <td>${c[f] ? esc(c[f]).replace(/\n/g, '<br>') : '<i>Not established yet</i>'}</td></tr>`,
  ).join('');
  const runRows = logs
    .map(
      (l) => `<tr><td><a href="/research/${l.research.id}">Run ${l.research.id}</a></td>
        <td>${l.research.field ? FIELD_LABELS[l.research.field] : 'All fields'}</td><td>${esc(l.research.status)}</td>
        <td>${l.events.length}</td><td>${esc(l.research.created_at)} UTC</td></tr>`,
    )
    .join('');
  return page(
    `${c.title} · Stories`,
    `<p class="small"><a href="/stories">Stories</a> / ${esc(c.title)}</p>
     <h1>${esc(c.title)}</h1>
     <p class="small">Status: ${esc(c.status)}. Created ${esc(c.created_at)} UTC.</p>
     <table>${rows}</table>
     ${c.report ? `<h2>Report as presented</h2>${renderMarkdown(c.report)}` : ''}
     <h2>Research</h2>
     ${
       logs.length
         ? `<table><tr><th>Run</th><th>Covers</th><th>Status</th><th>Log entries</th><th>Started</th></tr>${runRows}</table>`
         : '<p>No research yet.</p>'
     }`,
    { user, section: 'stories' },
  );
}

// ---------- markdown (for the report) ----------

function inline(s: string): string {
  return esc(s)
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>') // line breaks inside table cells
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
}// ---------- research ----------

export function researchListPage(user: User, runs: ResearchListItem[]): string {
  const rows = runs
    .map(
      (r) => `<tr><td><a href="/research/${r.id}">Run ${r.id}</a></td>
        <td><a href="/stories/${r.clarification_id}">${esc(r.story_title)}</a></td>
        <td>${r.field ? FIELD_LABELS[r.field] : 'All fields'}</td><td>${esc(r.status)}</td>
        <td>${r.rounds}</td><td>${r.evidence}</td><td>${esc(r.created_at)} UTC</td></tr>`,
    )
    .join('');
  return page(
    'Research · Writing',
    `<h1>Research</h1>
     ${
       runs.length
         ? `<table><tr><th>Run</th><th>Story</th><th>Covers</th><th>Status</th><th>Rounds</th><th>Quotes</th><th>Started</th></tr>${rows}</table>`
         : '<p>No research yet.</p>'
     }`,
    { user, section: 'research' },
  );
}

function parseData(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : { result: v };
  } catch {
    return { result: raw };
  }
}

const json = (v: unknown) => esc(JSON.stringify(v, null, 2));
const fieldTag = (f: Field | null) => (f ? ` · ${FIELD_LABELS[f]}` : '');

function quote(e: Evidence): string {
  const who = e.message_role === 'user' ? 'You said' : 'Claude said';
  return `<div class="quote"><div class="small">${who}${e.message_timestamp ? `, ${esc(e.message_timestamp)}` : ''}
    (session ${esc(e.session_id.slice(0, 8))})</div><div class="msg-body">${esc(e.content)}</div></div>`;
}

function chatItem(e: ResearchEvent, log: ResearchLog, results: Map<number, ResearchEvent>): string {
  if (e.actor === 'user_agent') {
    const qid = parseData(e.data).question_id;
    const quotes = log.evidence.filter((ev) => ev.event_id === e.id).map(quote).join('');
    return `<div class="msg you"><div class="who-line">Your Claude${qid ? ` · answering #${esc(qid)}` : ''}</div>
      <div class="msg-body">${esc(e.content)}</div>${quotes}</div>`;
  }
  if (e.actor === 'system') return `<div class="note">${esc(e.content)}</div>`;
  switch (e.kind) {
    case 'reasoning':
      return `<details class="aside"><summary>Research agent thinking</summary><pre>${esc(e.content)}</pre></details>`;
    case 'question':
      return `<div class="msg agent"><div class="who-line">Research agent asks #${e.id}${esc(fieldTag(e.field))}</div>
        <div class="msg-body">${esc(e.content)}</div></div>`;
    case 'tool_call': {
      const call = parseData(e.data);
      const res = results.get(e.id);
      const r = res ? parseData(res.data) : null;
      return `<details class="aside"><summary>Tool: ${esc(call.name ?? e.content)}${esc(fieldTag(e.field))}${
        res?.content === 'error' ? ' (error)' : ''
      }</summary><pre>args: ${json(call.args)}${r ? `\nresult: ${json(r.result)}` : ''}</pre></details>`;
    }
    case 'tool_result':
      return ''; // shown with its call
    default:
      return `<div class="msg agent"><div class="who-line">Research agent</div><div class="msg-body">${esc(e.content)}</div></div>`;
  }
}

export function researchPage(user: User, c: Clarification, log: ResearchLog, filter: Field | null): string {
  // Pair each tool result with the call just before it.
  const results = new Map<number, ResearchEvent>();
  let lastCall: ResearchEvent | null = null;
  for (const e of log.events) {
    if (e.kind === 'tool_call') lastCall = e;
    else if (e.kind === 'tool_result' && lastCall) results.set(lastCall.id, e);
  }
  const events = filter ? log.events.filter((e) => e.field === filter) : log.events;
  const unattached = log.evidence.filter((e) => e.event_id === null);
  const r = log.research;
  return page(
    `Run ${r.id} · Research`,
    `<p class="small"><a href="/research">Research</a> / Run ${r.id}</p>
     <h1>Run ${r.id}</h1>
     <p class="small">For <a href="/stories/${c.id}">${esc(c.title)}</a> · ${r.field ? FIELD_LABELS[r.field] : 'all fields'} ·
       ${esc(r.status)} · started ${esc(r.created_at)} UTC</p>
     <p class="small">Field: ${[`<a href="/research/${r.id}">${filter ? 'All' : '<b>All</b>'}</a>`,
       ...FIELDS.map((f) => `<a href="/research/${r.id}?field=${f}">${filter === f ? `<b>${FIELD_LABELS[f]}</b>` : FIELD_LABELS[f]}</a>`),
     ].join(' · ')}</p>
     <div class="chat">${events.map((e) => chatItem(e, log, results)).join('') || '<p>Nothing logged for this field.</p>'}</div>
     ${!filter && unattached.length ? `<h2>Quotes not attached to an answer</h2>${unattached.map(quote).join('')}` : ''}`,
    { user, section: 'research' },
  );
}
