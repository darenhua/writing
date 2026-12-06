import type { ClarificationDetail, Evidence, ResearchEvent, ResearchRun, User } from '../../src/shared/api';
import { FIELDS, FIELD_LABELS, type Field } from '../../src/shared/vocabulary';
import { mountEditor } from './editor';
import { core, dataMode, learning, Unauthorized } from './learning/data';
import { mountBatchPage, mountEvalsPage } from './loop/index';
import '@ui-sdk/web/button';
import '@ui-sdk/web/separator';

// The user dashboard: plain HTML, no colors, rendered in the browser from the
// REST API (/api/v1) through learning/data.ts, which falls back to per-user
// fixtures when there is no backend route (or ?data=fixtures). A sidebar links
// to Stories (clarifications), Research (research runs) and Evals (the
// learning loop, web/src/loop), plus Log in / Log out. Pages: /login,
// /stories, /stories/<id> (with the sentence editor), /research,
// /research/<id>[?field=<field>], /evals (also /dashboard/evals). Old
// /dashboard links redirect. Each link is a full page load; there is no
// client-side router.

const app = document.getElementById('app')!;

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Timestamps arrive as Postgres text in UTC ("2026-12-05 10:00:00.123+00"). */
const when = (ts: string) => `${esc(ts.slice(0, 16))} UTC`;
const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

type Section = 'stories' | 'research' | 'evals' | null;

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  stories: svg('<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8M8 16h6"/>'),
  research: svg('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>'),
  evals: svg('<path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 3 5-6"/>'),
  empty: svg('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16"/>'),
};

/** Status text maps to a tone; unknown statuses stay neutral. */
function pill(status: string) {
  const s = status.toLowerCase();
  const tone = /(done|complete|ready|final|ok|pass|ship)/.test(s)
    ? 'ok'
    : /(run|active|progress|open|live|pending|draft)/.test(s)
      ? 'live'
      : /(wait|block|paused|stale)/.test(s)
        ? 'warn'
        : /(fail|error|cancel|reject)/.test(s)
          ? 'bad'
          : 'idle';
  return `<span class="pill" data-tone="${tone}">${esc(status.replace(/_/g, ' '))}</span>`;
}

function emptyState(title: string, hint = '') {
  return `<div class="card empty"><div class="empty-icon">${ICONS.empty}</div><strong>${esc(title)}</strong>${hint ? `<p>${hint}</p>` : ''}</div>`;
}

const loadingState = (label = 'Loading') =>
  `<div class="loading" role="status"><span class="sr-only">${esc(label)}</span><div class="skel w80"></div><div class="skel w60"></div><div class="skel block"></div></div>`;

/** Page header: optional breadcrumb trail (pairs of [href, label]; the last is the current page), title, subtitle html. */
function pageHead(title: string, opts: { crumbs?: [string, string][]; sub?: string; meta?: string } = {}) {
  const crumbs = opts.crumbs?.length
    ? `<nav class="crumbs" aria-label="Breadcrumb">${opts.crumbs
        .map(([href, label], i, all) =>
          i === all.length - 1 ? `<span aria-current="page">${esc(label)}</span>` : `<a href="${keepQ(href)}">${esc(label)}</a><span class="sep" aria-hidden="true">/</span>`,
        )
        .join('')}</nav>`
    : '';
  return `<header class="page-head">${crumbs}<h1>${esc(title)}</h1>${opts.sub ? `<p class="page-sub">${opts.sub}</p>` : ''}${
    opts.meta ? `<div class="meta">${opts.meta}</div>` : ''
  }</header>`;
}

const dataTable = (head: string, rows: string) => `<div class="card table-wrap"><table class="data"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

/** Keeps ?data= and ?user= on internal links, so a fixtures demo stays one. */
function keepQ(path: string): string {
  const q = new URLSearchParams(location.search);
  const keep = ['data', 'user'].filter((k) => q.has(k)).map((k) => `${k}=${encodeURIComponent(q.get(k)!)}`);
  if (!keep.length) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${keep.join('&')}`;
}

/** Renders a page inside the sidebar layout. Signed out, the sidebar offers Log in. */
function render(title: string, body: string, opts: { user?: User | null; section?: Section; wide?: boolean } = {}) {
  document.title = title;
  const link = (href: string, label: string, s: Exclude<Section, null>) =>
    `<li><a href="${keepQ(href)}"${opts.section === s ? ' aria-current="page"' : ''}>${ICONS[s]}<span>${label}</span></a></li>`;
  const next = encodeURIComponent(location.pathname + location.search);
  const account = opts.user
    ? `<div class="account"><span class="avatar" aria-hidden="true">${esc(opts.user.username.slice(0, 1))}</span>
        <span class="who" title="${esc(opts.user.username)}">${esc(opts.user.username)}</span>
        <ui-button pending-announcement="Logging out"><button class="btn" id="logout">Log out</button></ui-button></div>`
    : `<a class="btn primary block" href="/login?next=${next}">Log in</a>`;
  app.innerHTML = `<div class="layout">
    <aside class="sidebar">
      <a class="brand" href="${keepQ('/stories')}"><span class="brand-mark" aria-hidden="true">W</span>Writing</a>
      <nav aria-label="Main"><div class="nav-label" aria-hidden="true">Workspace</div><ul class="nav">${link('/stories', 'Stories', 'stories')}${link(
        '/research',
        'Research',
        'research',
      )}${link('/evals', 'Evals', 'evals')}</ul></nav>
      <div class="sidebar-foot"><ui-separator></ui-separator>${account}</div>
    </aside>
    <main${opts.wide ? ' class="wide"' : ''}><div class="page">${body}</div></main></div>`;
  app.querySelector('ui-button')?.addEventListener('action', (e) => {
    (e as CustomEvent<{ waitUntil(p: Promise<unknown>): void }>).detail.waitUntil(
      core.logout().then(() => {
        location.href = '/login';
      }),
    );
  });
}

// ---------- login ----------

function safeNext(next: string | null) {
  return next && /^\/(stories|research|evals)(\/\d+)?(\?field=[a-z_]+)?$/.test(next) ? next : '/stories';
}

/** Just one input: type a username and press Enter. */
function loginPage(next: string, error = '', username = '') {
  document.title = 'Log in · Writing';
  app.innerHTML = `<div class="login-page"><div class="card login-card">
      <div class="brand"><span class="brand-mark" aria-hidden="true">W</span>Writing</div>
      <h1>Log in</h1><p class="page-sub">Type your username and press Enter.</p>
      <form id="login">
        <label for="login-username">Username</label>
        <input id="login-username" type="text" name="username" value="${esc(username)}" placeholder="e.g. daren"
          autofocus required pattern="[A-Za-z0-9_\\-]{2,32}" autocomplete="username"${error ? ' aria-describedby="login-error" aria-invalid="true"' : ''}>
        <button class="btn primary block" type="submit">Continue</button>
      </form>${error ? `<p class="error" id="login-error" role="alert">${esc(error)}</p>` : ''}</div></div>`;
  document.getElementById('login')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = String(new FormData(e.target as HTMLFormElement).get('username') ?? '').trim();
    try {
      await core.login(username);
      location.href = next;
    } catch (err) {
      loginPage(next, err instanceof Error ? err.message : String(err), username);
    }
  });
}

// ---------- stories ----------

async function storiesPage() {
  const { user } = await core.me(); // first: it settles live vs fixtures for the page
  const [{ clarifications }, { runs }] = await Promise.all([core.clarifications(), core.research()]);
  const runCount = (id: number) => runs.filter((r) => r.clarification_id === id).length;
  const rows = clarifications
    .map(
      (c) => `<tr><td class="title"><a href="${keepQ(`/stories/${c.id}`)}">${esc(c.title)}</a></td><td>${pill(c.status)}</td>
        <td class="num">${runCount(c.id)}</td><td class="when">${when(c.updated_at)}</td></tr>`,
    )
    .join('');
  render(
    'Stories · Writing',
    `${pageHead('Stories', { sub: 'Each story is a project clarified with Claude: its fields, the report it produced, and the research behind it.' })}
     ${
       clarifications.length
         ? dataTable('<th>Story</th><th>Status</th><th class="num">Research runs</th><th>Updated</th>', rows)
         : emptyState('No stories yet', 'In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.')
     }`,
    { user, section: 'stories' },
  );
}

async function storyPage(id: number) {
  const { user } = await core.me();
  const { clarification: c, runs }: ClarificationDetail = await core.clarification(id);
  const latest = runs[runs.length - 1];
  const count = (f: Field) => runs.reduce((n, r) => n + r.events.filter((e) => e.field === f).length, 0);
  const why = (f: Field) => (latest && count(f) ? `<br><a class="small" href="/research/${latest.id}?field=${f}">Why (${count(f)})</a>` : '');
  const rows = FIELDS.map(
    (f) => `<tr><td class="label"><b>${FIELD_LABELS[f]}</b>${why(f)}</td>
      <td>${c.fields[f] ? esc(c.fields[f]).replace(/\n/g, '<br>') : '<i>Not established yet</i>'}</td></tr>`,
  ).join('');
  const runRows = runs
    .map(
      (r) => `<tr><td class="title"><a href="/research/${r.id}">Run ${r.id}</a></td>
        <td>${r.field ? FIELD_LABELS[r.field] : 'All fields'}</td><td>${esc(r.mode)}</td><td>${pill(r.status)}</td>
        <td class="num">${r.events.length}</td><td class="when">${when(r.created_at)}</td></tr>`,
    )
    .join('');
  render(
    `${c.title} · Stories`,
    `${pageHead(c.title, {
       crumbs: [
         ['/stories', 'Stories'],
         ['', c.title],
       ],
       meta: `${pill(c.status)}<span>Created ${when(c.created_at)}</span><span>${runs.length} research run${runs.length === 1 ? '' : 's'}</span>`,
     })}
     <div id="editor"><table>${rows}</table></div>
     ${c.report ? `<h2>Report as presented</h2><div class="card report prose">${renderMarkdown(c.report)}</div>` : ''}
     <h2>Research</h2>
     ${
       runs.length
         ? dataTable('<th>Run</th><th>Covers</th><th>Mode</th><th>Status</th><th class="num">Log entries</th><th>Started</th>', runRows)
         : emptyState('No research yet', 'Research runs for this story will show up here.')
     }`,
    { user, section: 'stories' },
  );
  // The sentence editor replaces the fields table; the table stays if the learning data can't load.
  const editorEl = document.getElementById('editor')!;
  const table = editorEl.innerHTML;
  if (!(await mountEditor(editorEl, id, c.fields))) editorEl.innerHTML = table;
}

// ---------- evals (the learning loop, web/src/loop) ----------

async function evalsPage() {
  const { user } = await core.me();
  render('Evals · Writing', `<div id="evals">${loadingState('Loading evals')}</div>`, { user, section: 'evals', wide: true });
  mountEvalsPage(document.getElementById('evals')!, learning);
}

/** /evals/<batch_id>: one learning job's batch and the story it rewrote. */
async function batchPage(id: number) {
  const { user } = await core.me();
  render(`Batch ${id} · Evals · Writing`, `<div id="evals">${loadingState('Loading batch')}</div>`, { user, section: 'evals', wide: true });
  mountBatchPage(document.getElementById('evals')!, learning, id);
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

function renderMarkdown(src: string): string {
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

// ---------- research ----------

async function researchListPage() {
  const { user } = await core.me();
  const { runs } = await core.research();
  const rows = runs
    .map(
      (r) => `<tr><td class="title"><a href="/research/${r.id}">Run ${r.id}</a></td>
        <td><a href="/stories/${r.clarification_id}">${esc(r.story_title)}</a></td>
        <td>${r.field ? FIELD_LABELS[r.field] : 'All fields'}</td><td>${esc(r.mode)}</td><td>${pill(r.status)}</td>
        <td class="num">${r.rounds}</td><td class="num">${r.evidence}</td><td class="when">${when(r.created_at)}</td></tr>`,
    )
    .join('');
  render(
    'Research · Writing',
    `${pageHead('Research', { sub: 'Runs where the research agent interviewed your Claude to establish a story\'s fields, with the quotes it found.' })}
     ${
       runs.length
         ? dataTable(
             '<th>Run</th><th>Story</th><th>Covers</th><th>Mode</th><th>Status</th><th class="num">Rounds</th><th class="num">Quotes</th><th>Started</th>',
             rows,
           )
         : emptyState('No research yet', 'Research runs start from a story. Open one and ask why a field says what it does.')
     }`,
    { user, section: 'research' },
  );
}

type CallData = { name?: string; args?: unknown; result?: unknown; question_id?: number };
const data = (e: ResearchEvent): CallData => (e.data && typeof e.data === 'object' ? (e.data as CallData) : { result: e.data });
const json = (v: unknown) => esc(JSON.stringify(v, null, 2));
const fieldTag = (f: Field | null) => (f ? ` · ${FIELD_LABELS[f]}` : '');

function quote(e: Evidence): string {
  const who = e.message_role === 'user' ? 'You said' : 'Claude said';
  return `<div class="quote"><div class="small">${who}${e.message_timestamp ? `, ${esc(e.message_timestamp)}` : ''}
    (session ${esc(e.session_id.slice(0, 8))})</div><div class="msg-body">${esc(e.content)}</div></div>`;
}

function chatItem(e: ResearchEvent, run: ResearchRun, results: Map<number, ResearchEvent>): string {
  if (e.actor === 'user_agent') {
    const qid = data(e).question_id;
    const quotes = run.evidence.filter((ev) => ev.event_id === e.id).map(quote).join('');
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
      const call = data(e);
      const res = results.get(e.id);
      const r = res ? data(res) : null;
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

async function researchPage(id: number, filter: Field | null) {
  const { user } = await core.me();
  const { story, run } = await core.researchRun(id);
  // Pair each tool result with the call just before it.
  const results = new Map<number, ResearchEvent>();
  let lastCall: ResearchEvent | null = null;
  for (const e of run.events) {
    if (e.kind === 'tool_call') lastCall = e;
    else if (e.kind === 'tool_result' && lastCall) results.set(lastCall.id, e);
  }
  const events = filter ? run.events.filter((e) => e.field === filter) : run.events;
  const unattached = run.evidence.filter((e) => e.event_id === null);
  render(
    `Run ${run.id} · Research`,
    `${pageHead(`Run ${run.id}`, {
       crumbs: [
         ['/research', 'Research'],
         ['', `Run ${run.id}`],
       ],
       meta: `${pill(run.status)}<span>For <a href="/stories/${story.id}">${esc(story.title)}</a></span><span>${
         run.field ? FIELD_LABELS[run.field] : 'All fields'
       }</span><span>${esc(run.mode)}</span><span>Started ${when(run.created_at)}</span>`,
     })}
     <nav class="chips" aria-label="Filter by field">${[
       `<a href="/research/${run.id}"${filter ? '' : ' aria-current="true"'}>All</a>`,
       ...FIELDS.map((f) => `<a href="/research/${run.id}?field=${f}"${filter === f ? ' aria-current="true"' : ''}>${FIELD_LABELS[f]}</a>`),
     ].join('')}</nav>
     <div class="chat">${events.map((e) => chatItem(e, run, results)).join('') || emptyState('Nothing logged for this field')}</div>
     ${!filter && unattached.length ? `<h2>Quotes not attached to an answer</h2>${unattached.map(quote).join('')}` : ''}`,
    { user, section: 'research' },
  );
}

// ---------- routes ----------

async function route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(location.search);
  // Older links (earlier tool results and sign-in links).
  const old = /^\/dashboard\/clarifications\/(\d+)$/.exec(path);
  if (old) return location.replace(`/stories/${old[1]}`);
  if (path === '/' || path === '/dashboard') return location.replace('/stories');
  try {
    if (path === '/login') return loginPage(safeNext(query.get('next')));
    if (path === '/stories') return await storiesPage();
    if (path === '/research') return await researchListPage();
    const batch = /^\/(?:dashboard\/)?evals\/(\d+)$/.exec(path);
    if (batch) return await batchPage(Number(batch[1]));
    if (/^\/(dashboard\/)?evals(\/.*)?$/.test(path)) return await evalsPage();
    const story = /^\/stories\/(\d+)$/.exec(path);
    if (story) return await storyPage(Number(story[1]));
    const run = /^\/research\/(\d+)$/.exec(path);
    if (run) {
      const field = query.get('field');
      return await researchPage(Number(run[1]), isField(field) ? field : null);
    }
    render('Not found · Writing', `${pageHead('Not found')}${emptyState('This page does not exist', `<a href="${keepQ('/stories')}">Back to Stories</a>`)}`);
  } catch (err) {
    if (err instanceof Unauthorized) {
      location.href = `/login?next=${encodeURIComponent(safeNext(location.pathname + location.search))}`;
      return;
    }
    render(
      'Error · Writing',
      `${pageHead('Something went wrong')}${emptyState(err instanceof Error ? err.message : String(err), `<a href="${keepQ('/stories')}">Back to Stories</a>`)}`,
    );
  }
}

void route();
