// The /evals page: what the writing playbook is learning, in two parts.
//   1. Jobs (wr-job-list): one learning job per story with edits.
//   2. How a sentence is written (wr-sentence-flow): one generation, newest by
//      default, with a field picker. #gen=<id> picks a generation.
// /evals/<batch_id> is its own page (mountBatchPage): one batch task, the
// story's sentences rewritten with the merged playbook, and what changed.
// The old #batch=<id> hash redirects there.
// Data comes from a LoopSource: the `learning` client (web/src/learning/data.ts)
// or the per-user fixtures (`?user=` picks the fixture user).
// The ring, spark charts, batch card and stage tables are no longer mounted;
// their components stay in web/src/components.

import type { BatchDetail, EvalsView, GenerationDetail, JobsView, PlaybookView, StageTable } from '../../../src/shared/learning-api';
import type { UnitEvalSpec } from '../../../src/shared/learning';
import '../components/batch-diff';
import '../components/job-list';
import '../components/loop-toolbar';
import '../components/sentence-flow';
import type { BatchDiffData } from '../components/batch-diff';
import { keepQuery, parseTime, type JobStartDetail } from '../components/job-list';
import type { LoopToolbarData } from '../components/loop-toolbar';
import type { SentenceCompare as Compare, SentenceFlowData as FlowData } from '../components/sentence-flow';
import { esc, pct } from './element';
import { loopFixtures, setFixtureUser } from './fixtures-loop';
import { sourceMode, type LoopSource } from './source';

export { loopFixtures } from './fixtures-loop';
export type { LoopSource } from './source';

type El<T> = HTMLElement & { data: T | null };

const PAGE_CSS = `
  .wr-evals { width: 100%; display: grid; gap: 28px; }
  .wr-evals h2 { font-size: 16px; margin: 0; }
  .wr-evals .sec-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 12px; margin: 0 0 10px; }
  .wr-evals .crumb { font-size: 13px; }
  .wr-evals .crumb a { color: #3b6fd8; text-decoration: none; }
  .wr-evals .err { color: #c2413b; }
  .wr-evals .muted { color: #6b7280; font-size: 13px; }
  .wr-evals .job-err { font-size: 13px; color: #9e322d; }
  .wr-evals .pick { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #6b7280; }
  .wr-evals .pick select { font: inherit; color: #1d2129; padding: 4px 8px; border: 1px solid #cfd3d9; border-radius: 6px; background: #fff; }
  .wr-evals .flows { display: grid; gap: 16px; }

  .wr-batch-page { gap: 32px; }
  .wr-batch-page .lists, .wr-batch-page .rt-body { display: grid; gap: 32px; }
  .wr-batch-page .rt-body > .rt { display: grid; gap: 10px; }
  .wr-batch-page .head { display: grid; gap: 6px; }
  .wr-batch-page .head h1 { font-size: 22px; margin: 0; letter-spacing: -.01em; }
  .wr-batch-page .facts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 14px; }
  .wr-batch-page .chip { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #eef0f2; color: #5f6672; }
  .wr-batch-page .chip.ok { background: #e7f4ec; color: #23704a; }
  .wr-batch-page .chip.bad { background: #fbe9e8; color: #9e322d; }
  .wr-batch-page .chip.warn { background: #fcf2e1; color: #8a5a0e; }
  .wr-batch-page .ver { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .wr-batch-page .why { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 8px; }
  .wr-batch-page .why li { font-size: 14px; line-height: 1.5; border-left: 3px solid #e3e5e8; padding-left: 10px; }
  .wr-batch-page del { color: #9e322d; }
  .wr-batch-page ins { color: #23704a; text-decoration: none; }
  .wr-batch-page .why .because { display: block; color: #6b7280; font-size: 13px; }
  .wr-batch-page table { width: 100%; border-collapse: collapse; font-size: 14px; background: #fff; border: 1px solid #e3e5e8; border-radius: 10px; overflow: hidden; }
  .wr-batch-page th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #5f6672; font-weight: 600; background: #f5f6f8; padding: 8px 12px; }
  .wr-batch-page td { padding: 10px 12px; border-top: 1px solid #e3e5e8; vertical-align: top; line-height: 1.5; }
  .wr-batch-page td.k { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; white-space: nowrap; }
  .wr-batch-page td .pair { display: grid; gap: 2px; }
  .wr-batch-page .flow-field { font-size: 15px; font-weight: 600; margin: 0; }
`;

function addStyle() {
  if (document.getElementById('wr-evals-style')) return;
  const style = document.createElement('style');
  style.id = 'wr-evals-style';
  style.textContent = PAGE_CSS;
  document.head.appendChild(style);
}

/** Widens the shell's <main> while mounted; returns the restore function. */
function widen(el: HTMLElement): () => void {
  const main = el.closest('main');
  const prev = main?.style.maxWidth ?? '';
  if (main) main.style.maxWidth = '1240px';
  return () => {
    if (main) main.style.maxWidth = prev;
  };
}

const fail = (err: unknown) => `<p class="err">Could not load: ${esc(err instanceof Error ? err.message : String(err))}</p>`;
const fieldLabel = (f: string) => f.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const meanScore = (g: GenerationDetail) => (g.slots.length ? g.slots.reduce((a, x) => a + x.final_score, 0) / g.slots.length : 0);

/** One <wr-sentence-flow> for a whole field: slot_index omitted, so each sentence is a collapsed row.
 *  `before` gives each row its old sentence (matched by slot_index, else the old prose). */
function renderFlow(host: HTMLElement, g: GenerationDetail, playbook: PlaybookView, evals: EvalsView, before?: GenerationDetail | null) {
  host.innerHTML = '<wr-sentence-flow></wr-sentence-flow>';
  const data: FlowData = { generation: g, playbook, evals };
  if (before) {
    const fallback: Compare = { text: before.prose, score: meanScore(before) };
    data.compare_by_slot = Object.fromEntries(
      g.slots.map((s) => {
        const b = before.slots.find((x) => x.slot_index === s.slot_index);
        return [s.slot_index, b ? { text: b.final_text, score: b.final_score } : fallback];
      }),
    );
  }
  host.querySelector<El<FlowData>>('wr-sentence-flow')!.data = data;
}

/** Newest generation per field from the rollout table, newest first. */
function generationChoices(t: StageTable): { id: number; field: string; version: string }[] {
  const idKey = t.row_link?.id_key ?? 'generation_id';
  const seen = new Set<string>();
  const out: { id: number; field: string; version: string }[] = [];
  const rows = [...t.rows].sort((a, b) => Number(b[idKey]) - Number(a[idKey]));
  for (const r of rows) {
    const field = String(r.field ?? '');
    if (!field || seen.has(field)) continue;
    seen.add(field);
    const v = String(r.version ?? r.playbook_version ?? '');
    out.push({ id: Number(r[idKey]), field, version: v.startsWith('v') ? v : `v${v}` });
  }
  return out;
}

/** Mounts the evals page into `el`. Returns an unmount function. */
export function mountEvalsPage(el: HTMLElement, source: LoopSource = loopFixtures): () => void {
  // Old links: #batch=<id> now has its own page.
  const oldBatch = Number(new URLSearchParams(location.hash.replace(/^#/, '')).get('batch'));
  if (oldBatch) {
    location.replace(keepQuery(`/evals/${oldBatch}`));
    return () => {};
  }
  addStyle();
  const restore = widen(el);
  el.innerHTML = `<div class="wr-evals">
    <wr-loop-toolbar></wr-loop-toolbar>
    <section class="jobs" hidden>
      <div class="sec-head"><h2>Jobs</h2><span class="job-err" role="status"></span></div>
      <wr-job-list></wr-job-list>
    </section>
    <section class="flow">
      <div class="sec-head"><h2>How a sentence is written</h2>
        <label class="pick" hidden>Field <select></select></label></div>
      <div class="flows"><p class="muted">Loading…</p></div>
    </section>
  </div>`;

  const $ = <T extends Element>(sel: string) => el.querySelector<T>(sel)!;
  const toolbar = $<El<LoopToolbarData>>('wr-loop-toolbar');
  const jobsSection = $<HTMLElement>('section.jobs');
  const jobList = $<El<JobsView>>('wr-job-list');
  const jobErr = $<HTMLElement>('.job-err');
  const pick = $<HTMLElement>('.pick');
  const select = $<HTMLSelectElement>('.pick select');
  const flows = $<HTMLElement>('.flows');

  let stopped = false;

  // ---------- toolbar: data badge and the admin user switcher ----------
  async function loadToolbar() {
    try {
      const loop = await source.loop();
      if (stopped) return;
      const q = new URLSearchParams(location.search);
      const mode = sourceMode(source);
      const users = source.users ?? (mode === 'fixtures' ? loopFixtures.users : null);
      toolbar.data = { user: loop.user, users, mode, switcher: !!users || q.has('user') };
    } catch {
      toolbar.hidden = true;
    }
  }

  // ---------- the sentence flow ----------
  let flowSeq = 0;
  let context: Promise<[PlaybookView, EvalsView]> | null = null;

  async function showGeneration(id: number) {
    const mine = ++flowSeq;
    try {
      context ??= Promise.all([source.playbook(), source.evals()]);
      const [g, [playbook, evals]] = await Promise.all([source.generation(id), context]);
      if (mine !== flowSeq || stopped) return;
      renderFlow(flows, g, playbook, evals);
    } catch (err) {
      context = null;
      if (mine === flowSeq) flows.innerHTML = fail(err);
    }
  }

  async function loadFlow() {
    context = null;
    flows.innerHTML = '<p class="muted">Loading…</p>';
    try {
      const choices = generationChoices(await source.stage('rollout'));
      if (stopped) return;
      if (!choices.length) {
        pick.hidden = true;
        flows.innerHTML = '<p class="muted">No sentences written yet.</p>';
        return;
      }
      const fromHash = Number(new URLSearchParams(location.hash.replace(/^#/, '')).get('gen'));
      if (fromHash && !choices.some((c) => c.id === fromHash)) choices.unshift({ id: fromHash, field: `generation ${fromHash}`, version: '' });
      select.innerHTML = choices.map((c) => `<option value="${c.id}">${esc(fieldLabel(c.field))}${c.version ? ` · ${esc(c.version)}` : ''}</option>`).join('');
      select.value = String(fromHash || choices[0]!.id);
      pick.hidden = choices.length < 2;
      void showGeneration(Number(select.value));
    } catch (err) {
      flows.innerHTML = fail(err);
    }
  }

  const onPick = () => void showGeneration(Number(select.value));

  // ---------- jobs: poll every 3 s while one is queued, running or past due, else every 15 s ----------
  let jobsTimer: ReturnType<typeof setTimeout> | undefined;
  let errTimer: ReturnType<typeof setTimeout> | undefined;
  let jobsSeq = 0;

  async function loadJobs() {
    clearTimeout(jobsTimer);
    const mine = ++jobsSeq;
    let view: JobsView | null = null;
    try {
      view = await source.jobs();
    } catch {
      /* keep the last list; the next poll tries again */
    }
    if (mine !== jobsSeq || stopped) return;
    if (view) {
      jobList.data = view;
      jobsSection.hidden = false;
    }
    const now = view ? parseTime(view.now) || Date.now() : Date.now();
    const active = !!view?.jobs.some((j) => j.status === 'queued' || j.status === 'running' || (j.status === 'waiting' && parseTime(j.due_at) <= now));
    jobsTimer = setTimeout(() => void loadJobs(), active ? 3000 : 15000);
  }

  function jobError(msg: string) {
    clearTimeout(errTimer);
    jobErr.textContent = msg;
    errTimer = setTimeout(() => (jobErr.textContent = ''), 8000);
  }

  const onJobStart = (e: Event) => {
    const { clarification_id, waitUntil } = (e as CustomEvent<JobStartDetail>).detail;
    jobError('');
    const started = source.startJob(clarification_id).then(
      () => loadJobs(),
      (err: unknown) => {
        const status = (err as { status?: number }).status;
        jobError(status === 409 ? 'Another job is running' : err instanceof Error ? err.message : String(err));
        void loadJobs();
        throw err;
      },
    );
    waitUntil?.(started);
    started.catch(() => {});
  };
  const onJobDue = () => void loadJobs();

  const onUser = (e: Event) => {
    const { user } = (e as CustomEvent<{ user: string }>).detail;
    const url = new URL(location.href);
    url.searchParams.set('user', user);
    url.hash = '';
    history.replaceState(null, '', url);
    if (source === loopFixtures) setFixtureUser(user);
    void loadToolbar();
    void loadJobs();
    void loadFlow();
  };

  select.addEventListener('change', onPick);
  el.addEventListener('user-change', onUser);
  el.addEventListener('wr-job-start', onJobStart);
  el.addEventListener('wr-job-due', onJobDue);

  void loadToolbar();
  void loadJobs();
  void loadFlow();

  return () => {
    stopped = true;
    select.removeEventListener('change', onPick);
    el.removeEventListener('user-change', onUser);
    el.removeEventListener('wr-job-start', onJobStart);
    el.removeEventListener('wr-job-due', onJobDue);
    clearTimeout(jobsTimer);
    clearTimeout(errTimer);
    restore();
    el.innerHTML = '';
  };
}

// ---------- /evals/<batch_id>: one batch task ----------

const STATUS_CHIP: Record<string, [string, string]> = {
  merged: ['Kept', 'ok'],
  abandoned: ['Not kept', 'bad'],
  running: ['Running', 'warn'],
  pulled: ['Running', 'warn'],
  queued: ['Queued', 'warn'],
};

const pair = (s: UnitEvalSpec) => `<div class="pair"><ins>✓ ${esc(s.preferred)}</ins><del>✗ ${esc(s.rejected)}</del></div>`;

function headHtml(b: BatchDetail) {
  const [label, tone] = STATUS_CHIP[b.status] ?? [b.status, ''];
  const last = b.rounds.at(-1);
  const versions =
    b.status === 'merged' ? `<span class="ver">v${b.base_version} → v${b.merged_version}</span>` : b.status === 'abandoned' ? `<span class="ver">v${b.base_version} kept</span>` : `<span class="ver">on v${b.base_version}</span>`;
  const rate = last ? `<span>Pass rate <span class="ver">${pct(last.baseline_pass_rate)} → ${pct(last.pass_rate)}</span></span>` : '';
  const why = new Map(b.inferences.map((i) => [i.signal_id, i]));
  const signals = b.signals.length
    ? `<ul class="why">${b.signals
        .map((s) => {
          const inf = why.get(s.id);
          return `<li><del>${esc(s.before)}</del> → <ins>${esc(s.after)}</ins>${inf ? `<span class="because">${esc(inf.why_after_better)}</span>` : ''}</li>`;
        })
        .join('')}</ul>`
    : '';
  return `<header class="head">
      <h1>${esc(b.story_title ?? `Batch ${b.batch_id}`)}</h1>
      <div class="facts"><span class="chip ${tone}">${esc(label)}</span>${versions}${rate}<span class="muted">Batch ${b.batch_id}</span></div>
      ${signals}
    </header>`;
}

function listsHtml(b: BatchDetail) {
  const evals = b.new_evals.length
    ? `<table><thead><tr><th>Principle</th><th>Preferred vs rejected</th><th>Threshold</th></tr></thead><tbody>${b.new_evals
        .map((e) => `<tr><td class="k">${esc(e.principle_key)}</td><td>${pair(e.spec)}</td><td class="k">${e.spec.threshold.toFixed(2)}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="muted">None.</p>';
  const revised = b.revised_evals ?? [];
  const changed = revised.length
    ? `<table><thead><tr><th>Principle</th><th>Status</th><th>Reason</th><th>Preferred vs rejected</th></tr></thead><tbody>${revised
        .map(
          (e) =>
            `<tr><td class="k">${esc(e.principle_key)}</td><td><span class="chip ${e.status === 'active' ? 'ok' : 'warn'}">${esc(e.status)}</span></td><td>${esc(e.reason ?? '')}</td><td>${pair(e.spec)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">None.</p>';
  const diff = b.proposal ? '<wr-batch-diff></wr-batch-diff>' : '<p class="muted">No playbook change.</p>';
  return `<section><div class="sec-head"><h2>New evals</h2></div>${evals}</section>
    <section><div class="sec-head"><h2>Evals changed</h2></div>${changed}</section>
    <section><div class="sec-head"><h2>Playbook changes</h2></div>${diff}</section>`;
}

/** Mounts the page for one batch task into `el`. */
export function mountBatchPage(el: HTMLElement, source: LoopSource, batchId: number): () => void {
  addStyle();
  const restore = widen(el);
  el.innerHTML = `<div class="wr-evals wr-batch-page">
    <div class="crumb"><a href="${esc(keepQuery('/evals'))}">← Evals</a></div>
    <div class="top"><p class="muted">Loading…</p></div>
    <section class="retests" hidden><div class="sec-head"><h2>How the sentences come out</h2></div><div class="rt-body"></div></section>
    <div class="lists"></div>
  </div>`;
  const $ = <T extends Element>(sel: string) => el.querySelector<T>(sel)!;
  const top = $<HTMLElement>('.top');
  const lists = $<HTMLElement>('.lists');
  const retests = $<HTMLElement>('section.retests');
  const rtBody = $<HTMLElement>('.rt-body');

  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let shown: string | null = null;
  let shownRetests: string | null = null;
  let context: Promise<[PlaybookView, EvalsView]> | null = null;

  async function paintRetests(b: BatchDetail) {
    const list = b.retests ?? [];
    const sig = list.map((r) => `${r.field}:${r.before?.generation_id ?? '-'}:${r.after?.generation_id ?? '-'}`).join(',');
    if (sig === shownRetests) return;
    shownRetests = sig;
    let pb: PlaybookView | null = null;
    let ev: EvalsView | null = null;
    if (list.some((r) => r.after)) {
      try {
        context ??= Promise.all([source.playbook(), source.evals()]);
        [pb, ev] = await context;
      } catch (err) {
        context = null;
        rtBody.innerHTML = fail(err);
        return;
      }
    }
    if (stopped || sig !== shownRetests) return;
    rtBody.innerHTML = list
      .map((r, i) => {
        const scores = r.after ? `${r.before ? `${meanScore(r.before).toFixed(2)} → ` : ''}${meanScore(r.after).toFixed(2)}` : 'Rewriting…';
        return `<div class="rt"><h3 class="flow-field">${esc(fieldLabel(r.field))} · <span class="ver">${scores}</span></h3>${r.after ? `<div class="flows" data-i="${i}"></div>` : ''}</div>`;
      })
      .join('');
    list.forEach((r, i) => {
      if (r.after) renderFlow(rtBody.querySelector<HTMLElement>(`.flows[data-i="${i}"]`)!, r.after, pb!, ev!, r.before);
    });
  }

  async function load() {
    clearTimeout(timer);
    let b: BatchDetail;
    try {
      b = await source.batch(batchId);
    } catch (err) {
      if (stopped) return;
      if (!shown) top.innerHTML = fail(err);
      timer = setTimeout(() => void load(), 3000);
      return;
    }
    if (stopped) return;
    // Redraw the header and lists only when the batch moves on.
    const sig = `${b.status}|${b.rounds.length}|${b.signals.length}|${b.inferences.length}|${b.new_evals.length}|${(b.revised_evals ?? []).length}|${b.proposal?.diff_md ?? ''}`;
    if (sig !== shown) {
      shown = sig;
      top.innerHTML = headHtml(b);
      lists.innerHTML = listsHtml(b);
      const diff = lists.querySelector<El<BatchDiffData>>('wr-batch-diff');
      if (diff && b.proposal) diff.data = b.proposal;
    }
    // One entry per field the story had written; `after` is null until the rewrite lands.
    const list = b.retests ?? [];
    retests.hidden = !list.length;
    if (list.length) void paintRetests(b);
    const open = b.status !== 'merged' && b.status !== 'abandoned';
    const rewriting = b.status === 'merged' && list.some((r) => r.after === null);
    if (open || rewriting) timer = setTimeout(() => void load(), 3000);
  }

  void load();

  return () => {
    stopped = true;
    clearTimeout(timer);
    restore();
    el.innerHTML = '';
  };
}
