// <wr-loop-ring>: the circular RL loop. Six stage nodes on a ring
// (policy → rollout → reward → feedback → update → gate → policy) with
// particles flowing around it. Each node shows its count, label, headline and a
// status color.
//   data:   { stages: LoopStageSummary[]; user: string; selected?: LoopStageKey | null }
//   emits:  'stage-select' { key }

import type { LoopStageKey } from '../../../src/shared/learning';
import type { LoopStageSummary } from '../../../src/shared/learning-api';
import { WrElement, define, esc, reducedMotion } from '../loop/element';

export type LoopRingData = { stages: LoopStageSummary[]; user: string; selected?: LoopStageKey | null };

const SIZE = 560;
const C = SIZE / 2;
const R = 178;
const NODE = 36;

const at = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
};

class LoopRing extends WrElement<LoopRingData> {
  protected css() {
    return `
      :host { display: block; }
      svg { width: 100%; height: auto; display: block; max-width: ${SIZE}px; margin: 0 auto; overflow: visible; }
      .track { fill: none; stroke: var(--_line); stroke-width: 10; }
      .flow { fill: none; stroke: var(--_accent); stroke-width: 2; stroke-dasharray: 2 12; opacity: .45; animation: flow 3s linear infinite; }
      @keyframes flow { to { stroke-dashoffset: -28; } }
      .chev { fill: var(--_idle); }
      .particle { fill: var(--_accent); }
      .node { cursor: pointer; outline: none; }
      .node .disc { fill: var(--_panel); stroke-width: 3; transition: r .2s; }
      .node:hover .disc, .node:focus-visible .disc { r: ${NODE + 4}; }
      .node .halo { fill: none; stroke-width: 2; opacity: 0; }
      .node.active .halo, .node.attention .halo { animation: pulse 2.2s ease-out infinite; }
      @keyframes pulse { 0% { r: ${NODE}; opacity: .7; } 100% { r: ${NODE + 18}; opacity: 0; } }
      .idle .disc, .idle .halo { stroke: var(--_idle); }
      .active .disc, .active .halo { stroke: var(--_ok); }
      .attention .disc, .attention .halo { stroke: var(--_warn); }
      .selected .disc { fill: var(--_soft); stroke-width: 5; }
      .count { font-size: 20px; font-weight: 650; text-anchor: middle; dominant-baseline: central; fill: var(--_ink); }
      .label { font-size: 14px; font-weight: 600; fill: var(--_ink); }
      .headline { font-size: 12.5px; fill: var(--_muted); }
      .center-title { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; fill: var(--_muted); text-anchor: middle; }
      .center-user { font-size: 22px; font-weight: 650; text-anchor: middle; fill: var(--_ink); }
      .center-sub { font-size: 12.5px; text-anchor: middle; fill: var(--_muted); }
      .still .flow, .still .halo { animation: none; }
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
        return `<polygon class="chev" points="-6,-7 7,0 -6,7" transform="translate(${p.x} ${p.y}) rotate(${deg + 90})"/>`;
      })
      .join('');

    const particles = still
      ? ''
      : Array.from({ length: 14 }, (_, k) => {
          const dur = 9;
          const r = k % 3 === 0 ? 4.5 : 3;
          return `<circle class="particle" r="${r}" opacity="${0.35 + (k % 4) * 0.15}">
            <animateMotion dur="${dur}s" repeatCount="indefinite" begin="-${((k * dur) / 14).toFixed(2)}s" path="${orbit}"/></circle>`;
        }).join('');

    const nodes = d.stages
      .map((s, i) => {
        const deg = angle(i);
        const p = at(deg, R);
        const lp = at(deg, R + NODE + 22);
        const cos = Math.cos((deg * Math.PI) / 180);
        const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
        const sin = Math.sin((deg * Math.PI) / 180);
        const dy = sin < -0.5 ? -22 : sin > 0.5 ? 6 : -8;
        const sel = d.selected === s.key ? ' selected' : '';
        return `<g class="node ${s.status}${sel}" data-key="${esc(s.key)}" tabindex="0" role="button" aria-label="${esc(s.label)}: ${esc(s.headline)}">
          <circle class="halo" cx="${p.x}" cy="${p.y}" r="${NODE}"/>
          <circle class="disc" cx="${p.x}" cy="${p.y}" r="${NODE}"/>
          <text class="count" x="${p.x}" y="${p.y}">${esc(s.count)}</text>
          <text x="${lp.x}" y="${lp.y + dy}" text-anchor="${anchor}">
            <tspan class="label" x="${lp.x}">${esc(s.label)}</tspan>
            <tspan class="headline" x="${lp.x}" dy="17">${esc(s.headline)}</tspan>
          </text>
        </g>`;
      })
      .join('');

    const policy = d.stages.find((s) => s.key === 'policy');
    return `<svg viewBox="-60 0 ${SIZE + 120} ${SIZE}" class="${still ? 'still' : ''}" role="img" aria-label="RL loop">
      <circle class="track" cx="${C}" cy="${C}" r="${R}"/>
      <path class="flow" d="${orbit}"/>
      ${chevrons}
      ${particles}
      <text class="center-title" x="${C}" y="${C - 26}">RL loop</text>
      <text class="center-user" x="${C}" y="${C + 4}">${esc(d.user)}</text>
      <text class="center-sub" x="${C}" y="${C + 28}">${esc(policy?.headline ?? '')}</text>
      ${nodes}
    </svg>`;
  }

  protected wire() {
    this.root.querySelectorAll<SVGGElement>('.node').forEach((g) => {
      const pick = () => this.emit('stage-select', { key: g.dataset.key as LoopStageKey });
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      });
    });
  }
}

define('wr-loop-ring', LoopRing);
