// The /dashboard/evals page: the RL loop of the writing playbook. Composes the
// wr-* loop components: the ring, sparklines of reward by version, the latest
// batch, and a detail panel driven by the URL hash:
//   #stage=<key>  the stage's rows as a table
//   #gen=<id>     one generation's hill-climb, animated
//   #batch=<id>   one reflection batch, signals to outcome
// Data comes from a LoopSource: B8's `learning` client (web/src/learning/data.ts)
// or the per-user fixtures (`?user=` picks the fixture user).

import { LOOP_STAGES, type LoopStageKey } from '../../../src/shared/learning';
import type { BatchDetail, GenerationDetail, LoopView, PlaybookView } from '../../../src/shared/learning-api';
import '../components/batch-card';
import '../components/batch-view';
import '../components/climb-view';
import '../components/loop-ring';
import '../components/loop-toolbar';
import '../components/spark-chart';
import '../components/stage-playbook';
import '../components/stage-table';
import type { LoopRingData } from '../components/loop-ring';
import type { LoopToolbarData } from '../components/loop-toolbar';
import type { SparkData } from '../components/spark-chart';
import type { StageTableData } from '../components/stage-table';
import { esc } from './element';
import { loopFixtures, setFixtureUser } from './fixtures-loop';
import { sourceMode, type LoopSource } from './source';

export { loopFixtures } from './fixtures-loop';
export type { LoopSource } from './source';

type El<T> = HTMLElement & { data: T | null };

const STAGE_NOTES: Record<LoopStageKey, string> = {
  policy: 'Your playbook: the principles Jev scores every sentence against. Each accepted change makes a new version, and you can roll back to any earlier one.',
  rollout: 'Each draft writes one field. Every sentence gets up to 3 tries to score better. Open one to see the sentence improve.',
  reward: 'How Jev scored each sentence against each principle. Shown here: the version kept after the last try.',
  feedback: 'Your edits: sentences you rewrote and variants you picked. New edits wait for the next Reflect.',
  update: 'Reflection reads a batch of your edits, works out why you made them, writes unit evals, and drafts a better playbook. It tests the draft up to 5 times.',
  gate: 'Unit evals decide whether a new playbook is kept: the pass rate must not drop, no principle may drop more than 5 points, and its new evals must pass.',
};

const PAGE_CSS = `
  .wr-evals { width: 100%; }
  .wr-evals .intro { color: #6b7280; font-size: 14px; margin: 6px 0 4px; max-width: 760px; }
  .wr-evals .hero { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(260px, 1fr); gap: 20px; align-items: center; margin: 4px 0 18px; }
  .wr-evals .side { display: grid; gap: 12px; }
  @media (max-width: 900px) { .wr-evals .hero { grid-template-columns: 1fr; } }
  .wr-evals .detail { border-top: 1px solid #e3e5e8; padding-top: 16px; min-height: 200px; scroll-margin-top: 12px; }
  .wr-evals .crumb { font-size: 13px; margin-bottom: 10px; }
  .wr-evals .crumb a { color: #3b6fd8; text-decoration: none; }
  .wr-evals .err { color: #c2413b; }
  .wr-evals wr-stage-playbook { margin-top: 18px; }
`;

type Route = { kind: 'stage'; key: LoopStageKey } | { kind: 'gen'; id: number } | { kind: 'batch'; id: number };

function parseHash(): Route | null {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const stage = h.get('stage');
  if (stage && LOOP_STAGES.some((s) => s.key === stage)) return { kind: 'stage', key: stage as LoopStageKey };
  const gen = Number(h.get('gen'));
  if (gen) return { kind: 'gen', id: gen };
  const batch = Number(h.get('batch'));
  if (batch) return { kind: 'batch', id: batch };
  return null;
}

const label = (key: LoopStageKey) => LOOP_STAGES.find((s) => s.key === key)!.label;
const go = (hash: string) => {
  if (location.hash !== hash) location.hash = hash;
};

/** Mounts the evals page into `el`. Returns an unmount function. */
export function mountEvalsPage(el: HTMLElement, source: LoopSource = loopFixtures): () => void {
  if (!document.getElementById('wr-evals-style')) {
    const style = document.createElement('style');
    style.id = 'wr-evals-style';
    style.textContent = PAGE_CSS;
    document.head.appendChild(style);
  }
  // The loop needs more width than the shell's text column; widen our <main> while mounted.
  const main = el.closest('main');
  const prevMax = main?.style.maxWidth ?? '';
  if (main) main.style.maxWidth = '1240px';
  el.innerHTML = `<div class="wr-evals">
    <wr-loop-toolbar></wr-loop-toolbar>
    <p class="intro">The writer drafts each sentence from your playbook and Jev scores it. Your edits show what you prefer.
      Reflection turns them into a better playbook, and your unit evals decide whether to keep it. Click a stage.</p>
    <div class="hero">
      <wr-loop-ring></wr-loop-ring>
      <div class="side">
        <wr-spark-chart data-k="pass"></wr-spark-chart>
        <wr-spark-chart data-k="score"></wr-spark-chart>
        <wr-batch-card></wr-batch-card>
      </div>
    </div>
    <div class="detail"></div>
  </div>`;

  const $ = <T extends Element>(sel: string) => el.querySelector<T>(sel)!;
  const toolbar = $<El<LoopToolbarData>>('wr-loop-toolbar');
  const ring = $<El<LoopRingData>>('wr-loop-ring');
  const passSpark = $<El<SparkData>>('wr-spark-chart[data-k=pass]');
  const scoreSpark = $<El<SparkData>>('wr-spark-chart[data-k=score]');
  const batchCard = $<El<BatchDetail>>('wr-batch-card');
  const detail = $<HTMLElement>('.detail');

  let loop: LoopView | null = null;
  let lastStage: LoopStageKey = 'rollout';
  let seq = 0;

  const fail = (err: unknown) => `<p class="err">Could not load: ${esc(err instanceof Error ? err.message : String(err))}</p>`;

  async function loadOverview() {
    try {
      loop = await source.loop();
    } catch (err) {
      detail.innerHTML = fail(err);
      return;
    }
    const q = new URLSearchParams(location.search);
    const mode = sourceMode(source);
    // B8's `learning` has no user list; in fixture mode offer the fixture worlds.
    const users = source.users ?? (mode === 'fixtures' ? loopFixtures.users : null);
    toolbar.data = { user: loop.user, users, mode, switcher: !!users || q.has('user') };
    passSpark.data = {
      label: 'Unit-eval pass rate by version',
      format: 'pct',
      points: loop.pass_rate_by_version.map((p) => ({ x: `v${p.version}`, y: p.pass_rate, note: `${p.evals} evals` })),
    };
    scoreSpark.data = {
      label: 'Mean Jev score by version',
      format: 'num',
      points: loop.score_by_version.map((p) => ({ x: `v${p.version}`, y: p.mean_score, note: `${p.sentences} sentences` })),
    };
    batchCard.data = loop.latest_batch;
    batchCard.style.display = loop.latest_batch ? '' : 'none';
    paintRing();
  }

  function paintRing() {
    if (!loop) return;
    const r = parseHash() ?? { kind: 'stage', key: lastStage };
    ring.data = { stages: loop.stages, user: loop.user, selected: r.kind === 'stage' ? r.key : null };
  }

  async function renderDetail(scroll: boolean) {
    const r: Route = parseHash() ?? { kind: 'stage', key: lastStage };
    const mine = ++seq;
    paintRing();
    detail.innerHTML = '<p>Loading…</p>';
    try {
      if (r.kind === 'stage') {
        lastStage = r.key;
        const [table, playbook] = await Promise.all([source.stage(r.key), r.key === 'policy' ? source.playbook() : Promise.resolve(null)]);
        if (mine !== seq) return;
        detail.innerHTML = `<wr-stage-table></wr-stage-table>${playbook ? '<wr-stage-playbook></wr-stage-playbook>' : ''}`;
        detail.querySelector<El<StageTableData>>('wr-stage-table')!.data = { table, title: label(r.key), note: STAGE_NOTES[r.key] };
        if (playbook) detail.querySelector<El<PlaybookView>>('wr-stage-playbook')!.data = playbook;
      } else if (r.kind === 'gen') {
        const g = await source.generation(r.id);
        if (mine !== seq) return;
        detail.innerHTML = `<div class="crumb"><a href="#stage=${lastStage}">← ${esc(label(lastStage))}</a></div><wr-climb-view></wr-climb-view>`;
        detail.querySelector<El<GenerationDetail>>('wr-climb-view')!.data = g;
      } else {
        const b = await source.batch(r.id);
        if (mine !== seq) return;
        const back: LoopStageKey = lastStage === 'rollout' || lastStage === 'reward' ? 'update' : lastStage;
        detail.innerHTML = `<div class="crumb"><a href="#stage=${back}">← ${esc(label(back))}</a></div><wr-batch-view></wr-batch-view>`;
        detail.querySelector<El<BatchDetail>>('wr-batch-view')!.data = b;
      }
    } catch (err) {
      if (mine === seq) detail.innerHTML = fail(err);
    }
    if (scroll && mine === seq) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const onHash = () => void renderDetail(true);
  const onStage = (e: Event) => go(`#stage=${(e as CustomEvent<{ key: LoopStageKey }>).detail.key}`);
  const onRow = (e: Event) => {
    const { kind, id } = (e as CustomEvent<{ kind: string; id: number }>).detail;
    if (kind === 'generation') go(`#gen=${id}`);
    else if (kind === 'batch') go(`#batch=${id}`);
  };
  const onBatch = (e: Event) => go(`#batch=${(e as CustomEvent<{ id: number }>).detail.id}`);
  const onUser = (e: Event) => {
    const { user } = (e as CustomEvent<{ user: string }>).detail;
    const url = new URL(location.href);
    url.searchParams.set('user', user);
    url.hash = '';
    history.replaceState(null, '', url);
    if (source === loopFixtures) setFixtureUser(user);
    lastStage = 'rollout';
    void loadOverview().then(() => renderDetail(false));
  };

  window.addEventListener('hashchange', onHash);
  el.addEventListener('stage-select', onStage);
  el.addEventListener('row-open', onRow);
  el.addEventListener('batch-open', onBatch);
  el.addEventListener('user-change', onUser);

  void loadOverview().then(() => renderDetail(false));

  return () => {
    window.removeEventListener('hashchange', onHash);
    el.removeEventListener('stage-select', onStage);
    el.removeEventListener('row-open', onRow);
    el.removeEventListener('batch-open', onBatch);
    el.removeEventListener('user-change', onUser);
    if (main) main.style.maxWidth = prevMax;
    el.innerHTML = '';
  };
}
