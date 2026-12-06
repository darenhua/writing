import type { ClarificationDetail, Evidence, ResearchEvent, ResearchRun, User } from '../../src/shared/api';
import { FIELDS, FIELD_LABELS, type Field } from '../../src/shared/vocabulary';
import { mountEditor } from './editor';
import { core, dataMode, learning, Unauthorized } from './learning/data';
import { mountEvalsPage } from './loop/index';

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

/** Keeps ?data= and ?user= on internal links, so a fixtures demo stays one. */
function keepQ(path: string): string {
  const q = new URLSearchParams(location.search);
  const keep = ['data', 'user'].filter((k) => q.has(k)).map((k) => `${k}=${encodeURIComponent(q.get(k)!)}`);
  if (!keep.length) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${keep.join('&')}`;
}

/** Renders a page inside the sidebar layout. Signed out, the sidebar offers Log in. */
function render(title: string, body: string, opts: { user?: User | null; section?: Section } = {}) {
  document.title = title;
  const link = (href: string, label: string, s: Section) => `<a href="${keepQ(href)}"${opts.section === s ? ' class="on"' : ''}>${label}</a>`;
  const next = encodeURIComponent(location.pathname + location.search);
  const account = opts.user
    ? `<div class="who">${esc(opts.user.username)}</div><button id="logout">Log out</button>`
    : `<a class="login" href="/login?next=${next}">Log in</a>`;
  const badge = dataMode() === 'fixtures' ? '<div class="badge" title="No backend route: per-user dummy data">data: fixtures</div>' : '';
  app.innerHTML = `<div class="layout"><nav>${link('/stories', 'Stories', 'stories')}${link('/research', 'Research', 'research')}${link(
    '/evals',
    'Evals',
    'evals',
  )}${account}${badge}</nav>
    <main>${body}</main></div>`;
  document.getElementById('logout')?.addEventListener('click', async () => {
    await core.logout();
    location.href = '/login';
  });
}

// ---------- login ----------

function safeNext(next: string | null) {
  return next && /^\/(stories|research|evals)(\/\d+)?(\?field=[a-z_]+)?$/.test(next) ? next : '/stories';
}

/** Just one input: type a username and press Enter. */
function loginPage(next: string, error = '', username = '') {
  document.title = 'Log in · Writing';
  app.innerHTML = `<div class="login-page"><form id="login">
      <input type="text" name="username" value="${esc(username)}" placeholder="username" aria-label="Username"
        autofocus required pattern="[A-Za-z0-9_\\-]{2,32}" autocomplete="username">
    </form>${error ? `<p>${esc(error)}</p>` : ''}</div>`;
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
      (c) => `<tr><td><a href="${keepQ(`/stories/${c.id}`)}">${esc(c.title)}</a></td><td>${esc(c.status)}</td>
        <td>${runCount(c.id)}</td><td>${when(c.updated_at)}</td></tr>`,
    )
    .join('');
  render(
    'Stories · Writing',
    `<h1>Stories</h1>
     ${
       clarifications.length
         ? `<table><tr><th>Story</th><th>Status</th><th>Research runs</th><th>Updated</th></tr>${rows}</table>`
         : `<p>No stories yet. In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.</p>`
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
      (r) => `<tr><td><a href="/research/${r.id}">Run ${r.id}</a></td>
        <td>${r.field ? FIELD_LABELS[r.field] : 'All fields'}</td><td>${esc(r.mode)}</td><td>${esc(r.status)}</td>
        <td>${r.events.length}</td><td>${when(r.created_at)}</td></tr>`,
    )
    .join('');
  render(
    `${c.title} · Stories`,
    `<p class="small"><a href="/stories">Stories</a> / ${esc(c.title)}</p>
     <h1>${esc(c.title)}</h1>
     <p class="small">Status: ${esc(c.status)}. Created ${when(c.created_at)}.</p>
     <div id="editor"><table>${rows}</table></div>
     ${c.report ? `<h2>Report as presented</h2>${renderMarkdown(c.report)}` : ''}
     <h2>Research</h2>
     ${
       runs.length
         ? `<table><tr><th>Run</th><th>Covers</th><th>Mode</th><th>Status</th><th>Log entries</th><th>Started</th></tr>${runRows}</table>`
         : '<p>No research yet.</p>'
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
  render('Evals · Writing', '<div id="evals"><p>Loading…</p></div>', { user, section: 'evals' });
  mountEvalsPage(document.getElementById('evals')!, learning);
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
      (r) => `<tr><td><a href="/research/${r.id}">Run ${r.id}</a></td>
        <td><a href="/stories/${r.clarification_id}">${esc(r.story_title)}</a></td>
        <td>${r.field ? FIELD_LABELS[r.field] : 'All fields'}</td><td>${esc(r.mode)}</td><td>${esc(r.status)}</td>
        <td>${r.rounds}</td><td>${r.evidence}</td><td>${when(r.created_at)}</td></tr>`,
    )
    .join('');
  render(
    'Research · Writing',
    `<h1>Research</h1>
     ${
       runs.length
         ? `<table><tr><th>Run</th><th>Story</th><th>Covers</th><th>Mode</th><th>Status</th><th>Rounds</th><th>Quotes</th><th>Started</th></tr>${rows}</table>`
         : '<p>No research yet.</p>'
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
    `<p class="small"><a href="/research">Research</a> / Run ${run.id}</p>
     <h1>Run ${run.id}</h1>
     <p class="small">For <a href="/stories/${story.id}">${esc(story.title)}</a> · ${run.field ? FIELD_LABELS[run.field] : 'all fields'} ·
       ${esc(run.mode)} · ${esc(run.status)} · started ${when(run.created_at)}</p>
     <p class="small">Field: ${[
       `<a href="/research/${run.id}">${filter ? 'All' : '<b>All</b>'}</a>`,
       ...FIELDS.map((f) => `<a href="/research/${run.id}?field=${f}">${filter === f ? `<b>${FIELD_LABELS[f]}</b>` : FIELD_LABELS[f]}</a>`),
     ].join(' · ')}</p>
     <div class="chat">${events.map((e) => chatItem(e, run, results)).join('') || '<p>Nothing logged for this field.</p>'}</div>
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
    if (/^\/(dashboard\/)?evals(\/.*)?$/.test(path)) return await evalsPage();
    const story = /^\/stories\/(\d+)$/.exec(path);
    if (story) return await storyPage(Number(story[1]));
    const run = /^\/research\/(\d+)$/.exec(path);
    if (run) {
      const field = query.get('field');
      return await researchPage(Number(run[1]), isField(field) ? field : null);
    }
    render('Not found · Writing', '<h1>Not found</h1><p><a href="/stories">Stories</a></p>');
  } catch (err) {
    if (err instanceof Unauthorized) {
      location.href = `/login?next=${encodeURIComponent(safeNext(location.pathname + location.search))}`;
      return;
    }
    render('Error · Writing', `<h1>Something went wrong</h1><p>${esc(err instanceof Error ? err.message : err)}</p>
      <p><a href="/stories">Stories</a></p>`);
  }
}

void route();
