// <wr-loop-ring>: the circular RL loop. Six stage nodes on a ring
// (policy → rollout → reward → feedback → update → gate → policy) with
// particles flowing around it. Each node is a link with a hover-card preview
// (count, headline, status); pressing it selects the stage.
//   data:   { stages: LoopStageSummary[]; user: string; selected?: LoopStageKey | null }
//   emits:  'stage-select' { key }

import '@ui-sdk/web/hover-card';
import { LOOP_STAGES, type LoopStageKey } from '../../../src/shared/learning';
import type { LoopStageSummary } from '../../../src/shared/learning-api';
import { WrElement, define, esc, reducedMotion } from '../loop/element';

export type LoopRingData = { stages: LoopStageSummary[]; user: string; selected?: LoopStageKey | null };

const SIZE = 560;
const PAD = 100;
const W = SIZE + PAD * 2;
const C = SIZE / 2;
const R = 178;
const NODE = 36;

const at = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
};
const leftPct = (x: number) => `${(((x + PAD) / W) * 100).toFixed(3)}%`;
const topPct = (y: number) => `${((y / SIZE) * 100).toFixed(3)}%`;

const STATUS_TEXT: Record<LoopStageSummary['status'], string> = {
  idle: 'Idle',
  active: 'Active',
  attention: 'Needs attention',
};

type CardApi = { open: (opts?: { payload?: unknown }) => unknown; close: () => unknown };

type Side = 'top' | 'right' | 'bottom' | 'left';
const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

const sideOf = (deg: number): Side => {
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  if (Math.abs(cos) < 0.2) return Math.sin(a) < 0 ? 'top' : 'bottom';
  return cos > 0 ? 'right' : 'left';
};

class LoopRing extends WrElement<LoopRingData> {
  protected css() {
    return `
      :host { display: block; container-type: inline-size; }
      .stage { position: relative; width: 100%; max-width: ${W}px; aspect-ratio: ${W} / ${SIZE}; margin: 0 auto; }
      svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }

      .hub { fill: var(--_canvas); stroke: var(--_line); stroke-width: 1; }
      .track { fill: none; stroke: var(--_soft); stroke-width: 18; }
      .track-edge { fill: none; stroke: var(--_line); stroke-width: 1; }
      .flow { fill: none; stroke: var(--_accent); stroke-width: 2; stroke-linecap: round; stroke-dasharray: 1 11; opacity: .5; animation: flow 2.4s linear infinite; }
      @keyframes flow { to { stroke-dashoffset: -24; } }
      .chev { fill: var(--_accent); opacity: .75; }
      .comet { fill: var(--_accent); }

      .center { position: absolute; left: ${leftPct(C)}; top: ${topPct(C)}; transform: translate(-50%, -50%); width: 34%; text-align: center; pointer-events: none; display: grid; gap: 2px; }
      .center .eyebrow { font-size: var(--_text-xs); font-weight: var(--_weight-semibold); letter-spacing: var(--_tracking-caps); text-transform: uppercase; color: var(--_faint); }
      .center .user { font-size: var(--_text-2xl); font-weight: var(--_weight-bold); line-height: var(--_leading-tight); color: var(--_ink); overflow-wrap: anywhere; }
      .center .sub { font-size: var(--_text-sm); color: var(--_muted); }
      .center .hint { margin-top: var(--_space-2); font-size: var(--_text-xs); color: var(--_faint); }

      ui-hover-card-trigger { display: contents; }
      .node {
        position: absolute; width: ${(((NODE * 2) / W) * 100).toFixed(3)}%; aspect-ratio: 1; transform: translate(-50%, -50%);
        display: grid; place-items: center; border-radius: 50%;
        color: var(--_ink); text-decoration: none; cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }
      .disc {
        position: absolute; inset: 0; border-radius: 50%;
        background: var(--_panel); border: 3px solid var(--_line-strong);
        box-shadow: var(--_shadow-sm);
        transition: transform var(--_dur) var(--_ease), box-shadow var(--_dur) var(--_ease), background-color var(--_dur) var(--_ease), border-color var(--_dur) var(--_ease);
      }
      .halo { position: absolute; inset: -3px; border-radius: 50%; border: 2px solid currentColor; opacity: 0; pointer-events: none; }
      .count { position: relative; font-size: var(--_text-xl); font-weight: var(--_weight-bold); font-variant-numeric: tabular-nums; line-height: 1; transition: color var(--_dur) var(--_ease); }
      .dot { position: absolute; top: 4%; right: 4%; width: 14px; height: 14px; border-radius: 50%; border: 2.5px solid var(--_panel); background: var(--_idle); }

      .node.idle .count { color: var(--_muted); }
      .node.active { --_tone: var(--_status-ok); }
      .node.attention { --_tone: var(--_status-attention); }
      .node.active .disc, .node.attention .disc { border-color: var(--_tone); }
      .node.active .dot, .node.attention .dot { background: var(--_tone); }
      .node.active .halo, .node.attention .halo { color: var(--_tone); animation: pulse 2.4s var(--_ease) infinite; }
      .node.attention .halo { animation-duration: 1.6s; }
      @keyframes pulse { 0% { transform: scale(1); opacity: .55; } 100% { transform: scale(1.55); opacity: 0; } }

      .node:hover .disc, .node[data-open] .disc { transform: scale(1.07); box-shadow: var(--_shadow-md); }
      .node:focus-visible { box-shadow: none; }
      .node:focus-visible .disc { box-shadow: var(--_focus-ring); }

      .node.selected .disc { background: var(--_accent); border-color: var(--_accent); box-shadow: 0 0 0 5px var(--_accent-soft), var(--_shadow-md); }
      .node.selected .count { color: var(--_on-accent); }
      .node.selected .label .title { color: var(--_accent-ink); }
      .node.selected:focus-visible .disc { box-shadow: 0 0 0 5px var(--_accent-soft), var(--_focus-ring); }

      .label { position: absolute; width: max-content; max-width: 150px; display: grid; gap: 1px; line-height: var(--_leading-tight); }
      .label .title { font-size: var(--_text-md); font-weight: var(--_weight-semibold); color: var(--_ink); transition: color var(--_dur) var(--_ease); }
      .label .headline { font-size: var(--_text-sm); color: var(--_muted); }
      .node:hover .label .title { color: var(--_accent-ink); }
      .label.top { bottom: calc(100% + 12px); left: 50%; transform: translateX(-50%); text-align: center; }
      .label.bottom { top: calc(100% + 12px); left: 50%; transform: translateX(-50%); text-align: center; }
      .label.right { left: calc(100% + 14px); top: 50%; transform: translateY(-50%); text-align: start; }
      .label.left { right: calc(100% + 14px); top: 50%; transform: translateY(-50%); text-align: end; }

      [data-slot="hover-card-content"] {
        width: 248px; margin: 0; padding: var(--_space-3) var(--_space-4);
        background: var(--_panel); color: var(--_ink);
        border: 1px solid var(--_line); border-radius: var(--_radius-md); box-shadow: var(--_shadow-lg);
        transform-origin: var(--transform-origin);
        transition: opacity var(--_dur-fast) var(--_ease), scale var(--_dur-fast) var(--_ease);
        overflow: visible;
      }
      [data-slot="hover-card-content"]:is([data-starting-style], [data-ending-style]) { opacity: 0; scale: .96; }
      [data-slot="hover-card-arrow"] { display: block; width: 12px; height: 12px; background: var(--_panel); border: 1px solid var(--_line); rotate: 45deg; }
      [data-slot="hover-card-arrow"][data-side="bottom"] { top: -7px; border-right: 0; border-bottom: 0; }
      [data-slot="hover-card-arrow"][data-side="top"] { bottom: -7px; border-left: 0; border-top: 0; }
      [data-slot="hover-card-arrow"][data-side="right"] { left: -7px; border-top: 0; border-right: 0; }
      [data-slot="hover-card-arrow"][data-side="left"] { right: -7px; border-bottom: 0; border-left: 0; }

      .card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--_space-2); margin-bottom: var(--_space-2); }
      .step { font-size: var(--_text-xs); color: var(--_faint); font-variant-numeric: tabular-nums; }
      .pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: var(--_radius-pill); font-size: var(--_text-xs); font-weight: var(--_weight-semibold); background: var(--_status-idle-soft); color: var(--_muted); }
      .pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
      .pill.active { background: var(--_status-ok-soft); color: var(--_status-ok-ink); }
      .pill.attention { background: var(--_status-attention-soft); color: var(--_status-attention-ink); }
      .card-title { margin: 0; font-size: var(--_text-lg); font-weight: var(--_weight-semibold); line-height: var(--_leading-tight); }
      .card-count { margin: var(--_space-1) 0 0; display: flex; align-items: baseline; gap: 6px; color: var(--_muted); font-size: var(--_text-sm); }
      .card-count b { font-size: var(--_text-2xl); font-weight: var(--_weight-bold); color: var(--_ink); font-variant-numeric: tabular-nums; line-height: 1.1; }
      .card-count code { margin-left: auto; font-family: var(--_mono); font-size: var(--_text-xs); color: var(--_faint); }
      .card-headline { margin: var(--_space-1) 0 0; font-size: var(--_text-md); color: var(--_ink); }
      .card-hint { margin: var(--_space-3) 0 0; padding-top: var(--_space-2); border-top: 1px solid var(--_line); font-size: var(--_text-xs); color: var(--_faint); }
      .card-hint.on { color: var(--_accent-ink); }

      .still .flow, .still .halo { animation: none; }

      @container (max-width: 560px) {
        .label { max-width: 96px; }
        .label.top, .label.bottom { max-width: none; }
        .label.right { left: calc(100% + 8px); }
        .label.left { right: calc(100% + 8px); }
        .label .title { font-size: var(--_text-sm); }
        .label .headline { font-size: var(--_text-xs); }
        .count { font-size: var(--_text-lg); }
        .center .user { font-size: var(--_text-xl); }
        .center .hint { display: none; }
      }
    `;
  }

  protected html(d: LoopRingData) {
    const n = d.stages.length || 1;
    const step = 360 / n;
    const angle = (i: number) => -90 + i * step;
    // Clockwise circle starting at the top node.
    const top = at(-90, R);
    const orbit = `M ${top.x} ${top.y} A ${R} ${R} 0 1 1 ${top.x - 0.01} ${top.y}`;
    const still = reducedMotion();

    const chevrons = d.stages
      .map((_, i) => {
        const deg = angle(i) + step / 2;
        const p = at(deg, R);
        return `<polygon class="chev" points="-5,-6 6,0 -5,6" transform="translate(${p.x} ${p.y}) rotate(${deg + 90})"/>`;
      })
      .join('');

    // Comets: a bright head with a fading two-dot tail, evenly spaced on the orbit.
    const COMETS = 6;
    const DUR = 10;
    const tail = [
      { r: 4.5, o: 0.95, lag: 0 },
      { r: 3.5, o: 0.55, lag: 0.14 },
      { r: 2.6, o: 0.3, lag: 0.28 },
      { r: 1.8, o: 0.15, lag: 0.42 },
    ];
    const comets = still
      ? ''
      : Array.from({ length: COMETS }, (_, k) =>
          tail
            .map(
              (t) => `<circle class="comet" r="${t.r}" opacity="${t.o}">
            <animateMotion dur="${DUR}s" repeatCount="indefinite" begin="-${((k * DUR) / COMETS + DUR - t.lag).toFixed(2)}s" path="${orbit}"/></circle>`,
            )
            .join(''),
        ).join('');

    const nodes = d.stages
      .map((s, i) => {
        const deg = angle(i);
        const p = at(deg, R);
        const side = sideOf(deg);
        const selected = d.selected === s.key;
        const table = LOOP_STAGES.find((x) => x.key === s.key)?.table ?? '';
        const status = STATUS_TEXT[s.status];
        return `<ui-hover-card delay="250" close-delay="120">
          <ui-hover-card-trigger>
            <a class="node ${s.status}${selected ? ' selected' : ''}" href="#stage=${esc(s.key)}" data-key="${esc(s.key)}"
               style="left:${leftPct(p.x)};top:${topPct(p.y)}"
               ${selected ? 'aria-current="true"' : ''}
               aria-label="${esc(s.label)}, ${esc(s.count)} rows, ${esc(status)}: ${esc(s.headline)}">
              <span class="halo" aria-hidden="true"></span>
              <span class="disc" aria-hidden="true"></span>
              <span class="count" aria-hidden="true">${esc(s.count)}</span>
              <span class="dot" aria-hidden="true"></span>
              <span class="label ${side}" aria-hidden="true">
                <span class="title">${esc(s.label)}</span>
                <span class="headline">${esc(s.headline)}</span>
              </span>
            </a>
          </ui-hover-card-trigger>
          <ui-hover-card-content hidden side="${OPPOSITE[side]}" side-offset="14" collision-padding="12">
            <ui-hover-card-arrow></ui-hover-card-arrow>
            <div class="card-head">
              <span class="pill ${s.status}">${esc(status)}</span>
              <span class="step">Stage ${i + 1} of ${d.stages.length}</span>
            </div>
            <p class="card-title">${esc(s.label)}</p>
            <p class="card-count"><b>${esc(s.count)}</b> ${s.count === 1 ? 'row' : 'rows'}${table ? `<code>${esc(table)}</code>` : ''}</p>
            <p class="card-headline">${esc(s.headline)}</p>
            <p class="card-hint${selected ? ' on' : ''}">${selected ? 'Showing below' : 'Click to open its rows'}</p>
          </ui-hover-card-content>
        </ui-hover-card>`;
      })
      .join('');

    const policy = d.stages.find((s) => s.key === 'policy');
    return `<div class="stage${still ? ' still' : ''}">
      <svg viewBox="${-PAD} 0 ${W} ${SIZE}" aria-hidden="true">
        <circle class="hub" cx="${C}" cy="${C}" r="${R - 58}"/>
        <circle class="track" cx="${C}" cy="${C}" r="${R}"/>
        <circle class="track-edge" cx="${C}" cy="${C}" r="${R + 9}"/>
        <circle class="track-edge" cx="${C}" cy="${C}" r="${R - 9}"/>
        <path class="flow" d="${orbit}"/>
        ${chevrons}
        ${comets}
      </svg>
      <div class="center">
        <span class="eyebrow">RL loop</span>
        <span class="user">${esc(d.user)}</span>
        <span class="sub">${esc(policy?.headline ?? '')}</span>
        <span class="hint">Hover a stage to preview it</span>
      </div>
      <nav aria-label="RL loop stages">${nodes}</nav>
    </div>`;
  }

  protected wire() {
    this.root.querySelectorAll<HTMLAnchorElement>('a.node').forEach((a) => {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        this.emit('stage-select', { key: a.dataset.key as LoopStageKey });
      });
      // ui-sdk's hover card doesn't open on keyboard focus inside a shadow root (pointer works), so drive it here.
      const api = (a.closest('ui-hover-card') as (HTMLElement & { api?: CardApi }) | null)?.api;
      a.addEventListener('focus', () => {
        if (a.matches(':focus-visible')) void api?.open();
      });
      a.addEventListener('blur', () => api?.close());
      a.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') api?.close();
      });
    });
  }
}

define('wr-loop-ring', LoopRing);
