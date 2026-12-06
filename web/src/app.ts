import type { ApiError, ClarificationDetail, ClarificationList, Evidence, MeResponse, ResearchEvent, ResearchRun, User } from '../../src/shared/api';
import { FIELDS, FIELD_LABELS, type Field } from '../../src/shared/vocabulary';

// The user dashboard: plain HTML, no colors, rendered in the browser from the
// REST API (/api/v1). Pages: /login, /dashboard, /dashboard/clarifications/<id>.
// Each link is a full page load; there is no client-side router.

const app = document.getElementById('app')!;

class Unauthorized extends Error {}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
    credentials: 'same-origin',
  });
  if (res.status === 401) throw new Unauthorized();
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) throw new Error((body as ApiError).error ?? res.statusText);
  return body as T;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Timestamps arrive as Postgres text in UTC ("2026-12-05 10:00:00.123+00"). */
const when = (ts: string) => `${esc(ts.slice(0, 16))} UTC`;
const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

function render(title: string, body: string, user?: User | null) {
  document.title = title;
  const nav = user
    ? `<div class="small">Signed in as <b>${esc(user.username)}</b>.
       <a href="/dashboard">Your clarifications</a> ·
       <button id="logout">Log out</button></div><hr>`
    : '';
  app.innerHTML = nav + body;
  document.getElementById('logout')?.addEventListener('click', async () => {
    await api('/logout', { method: 'POST' });
    location.href = '/login';
  });
}

// ---------- login ----------

function safeNext(next: string | null) {
  return next && /^\/dashboard(\/[\w/-]*)?$/.test(next) ? next : '/dashboard';
}

function loginPage(next: string, error = '', username = '') {
  render(
    'Sign in · Writing',
    `<h1>Writing</h1>
     <p>Type your username to see your clarifications. Use the same username as in the Claude Code plugin.
        A new username creates an account.</p>
     ${error ? `<p><b>${esc(error)}</b></p>` : ''}
     <form id="login">
       <label>Username <input type="text" name="username" value="${esc(username)}" autofocus required
         pattern="[A-Za-z0-9_\\-]{2,32}" autocomplete="username"></label>
       <button>Continue</button>
     </form>
     <p class="small">There are no passwords yet: anyone who knows a username can open its dashboard.</p>`,
  );
  document.getElementById('login')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = String(new FormData(e.target as HTMLFormElement).get('username') ?? '').trim();
    try {
      await api<MeResponse>('/login', { method: 'POST', body: JSON.stringify({ username }) });
      location.href = next;
    } catch (err) {
      loginPage(next, err instanceof Error ? err.message : String(err), username);
    }
  });
}

// ---------- list ----------

async function dashboardPage() {
  const [{ user }, { clarifications }] = await Promise.all([api<MeResponse>('/me'), api<ClarificationList>('/clarifications')]);
  const rows = clarifications
    .map(
      (c) => `<tr><td><a href="/dashboard/clarifications/${c.id}">${esc(c.title)}</a></td>
        <td>${esc(c.status)}</td><td>${when(c.updated_at)}</td></tr>`,
    )
    .join('');
  const body = clarifications.length
    ? `<table><tr><th>Clarification</th><th>Status</th><th>Updated</th></tr>${rows}</table>`
    : `<p>No clarifications yet. In Claude Code, run <code>/writing:clarify</code> in a conversation about your project.</p>`;
  render(
    'Your clarifications · Writing',
    `<h1>Your clarifications</h1>
     <p class="small">Account <b>${esc(user.username)}</b>, created ${when(user.created_at)}.</p>${body}`,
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

// ---------- research log ----------

type CallData = { name?: string; args?: unknown; result?: unknown; question_id?: number };
const data = (e: ResearchEvent): CallData => (e.data && typeof e.data === 'object' ? (e.data as CallData) : { result: e.data });
const json = (v: unknown) => esc(JSON.stringify(v, null, 2));
const fieldTag = (f: Field | null) => (f ? ` [${FIELD_LABELS[f]}]` : '');

function quote(e: Evidence): string {
  const who = e.message_role === 'user' ? 'You said' : 'Claude said';
  const at = e.message_timestamp ? `, ${esc(e.message_timestamp)}` : '';
  return `<blockquote><span class="small">${who}${at} (session ${esc(e.session_id.slice(0, 8))}):</span>
${esc(e.content)}</blockquote>`;
}

function renderEvent(e: ResearchEvent, run: ResearchRun, results: Map<number, ResearchEvent>): string {
  if (e.actor === 'user_agent') {
    const qid = data(e).question_id;
    const quotes = run.evidence.filter((ev) => ev.event_id === e.id).map(quote).join('');
    return `<li><b>Your Claude</b>${qid ? ` (answering #${qid})` : ''}:<br>${esc(e.content)}${quotes}</li>`;
  }
  if (e.actor === 'system') return `<li><i>Note: ${esc(e.content)}</i></li>`;
  switch (e.kind) {
    case 'reasoning':
      return `<li><details><summary>Research agent thinking</summary><pre>${esc(e.content)}</pre></details></li>`;
    case 'question':
      return `<li><b>Research agent asks #${e.id}</b>${esc(fieldTag(e.field))}:<br>${esc(e.content)}</li>`;
    case 'tool_call': {
      const call = data(e);
      const result = results.get(e.id);
      const r = result ? data(result) : null;
      return `<li class="small"><details><summary>Tool: ${esc(call.name ?? e.content)}${esc(fieldTag(e.field))}${
        r && result!.content === 'error' ? ' (error)' : ''
      }</summary><pre>args: ${json(call.args)}${r ? `\nresult: ${json(r.result)}` : ''}</pre></details></li>`;
    }
    case 'tool_result':
      return ''; // shown with its call
    default:
      return `<li><b>Research agent</b>:<br>${esc(e.content)}</li>`;
  }
}

function renderRun(run: ResearchRun, filter: Field | null, n: number): string {
  // Pair each tool result with the call just before it.
  const results = new Map<number, ResearchEvent>();
  let lastCall: ResearchEvent | null = null;
  for (const e of run.events) {
    if (e.kind === 'tool_call') lastCall = e;
    else if (e.kind === 'tool_result' && lastCall) results.set(lastCall.id, e);
  }
  const events = filter ? run.events.filter((e) => e.field === filter) : run.events;
  const unattached = run.evidence.filter((e) => e.event_id === null);
  return `<h3>Research run ${n} (${esc(run.status)}, started ${when(run.created_at)})</h3>
    <ol class="log">${events.map((e) => renderEvent(e, run, results)).join('') || '<li>No events.</li>'}</ol>
    ${!filter && unattached.length ? `<h4>Evidence not attached to an answer</h4>${unattached.map(quote).join('')}` : ''}`;
}

async function clarificationPage(id: number, filter: Field | null) {
  const [{ user }, detail] = await Promise.all([api<MeResponse>('/me'), api<ClarificationDetail>(`/clarifications/${id}`)]);
  const { clarification: c, runs } = detail;
  const counts = (f: Field) => runs.reduce((n, r) => n + r.events.filter((e) => e.field === f).length, 0);
  const rows = FIELDS.map(
    (f) => `<tr><td><b>${FIELD_LABELS[f]}</b>${
      counts(f) ? `<br><a class="small" href="?field=${f}#research">${counts(f)} log entries</a>` : ''
    }</td><td>${c.fields[f] ? esc(c.fields[f]).replace(/\n/g, '<br>') : '<i>Not established yet</i>'}</td></tr>`,
  ).join('');
  render(
    `${c.title} · Writing`,
    `<h1>${esc(c.title)}</h1>
     <p class="small">Status: ${esc(c.status)}. Created ${when(c.created_at)}.</p>
     <table>${rows}</table>
     ${c.report ? `<details><summary>Report as presented</summary>${renderMarkdown(c.report)}</details>` : ''}
     <h2 id="research">Research log</h2>
     ${filter ? `<p class="small">Showing only ${FIELD_LABELS[filter]}. <a href="?#research">Show everything</a></p>` : ''}
     ${runs.length ? runs.map((r, i) => renderRun(r, filter, i + 1)).join('') : '<p>No research yet.</p>'}`,
    user,
  );
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

// ---------- routes ----------

async function route() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(location.search);
  try {
    if (path === '/login') return loginPage(safeNext(query.get('next')));
    if (path === '/' || path === '/dashboard') return await dashboardPage();
    const m = /^\/dashboard\/clarifications\/(\d+)$/.exec(path);
    if (m) {
      const field = query.get('field');
      return await clarificationPage(Number(m[1]), isField(field) ? field : null);
    }
    render('Not found · Writing', '<h1>Not found</h1><p><a href="/dashboard">Your clarifications</a></p>');
  } catch (err) {
    if (err instanceof Unauthorized) {
      location.href = `/login?next=${encodeURIComponent(safeNext(location.pathname))}`;
      return;
    }
    render('Error · Writing', `<h1>Something went wrong</h1><p>${esc(err instanceof Error ? err.message : err)}</p>
      <p><a href="/dashboard">Your clarifications</a></p>`);
  }
}

void route();
