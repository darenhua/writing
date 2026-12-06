// The detail panel under <wr-sentence-flow>'s diagram for one selected
// principle: what it says, Jev's question, a pass-probability bar per draft of
// the selected try, its examples, and the unit evals that constrain it.
// Plain render functions (HTML + CSS strings) used inside the flow's shadow root.

import type { ClimbVariant, PrincipleExample } from '../../../src/shared/learning';
import type { EvalsView } from '../../../src/shared/learning-api';
import { esc, fmt2 } from '../loop/element';
import { kindIcon } from './jev-icons';

export type FlowPrinciple = {
  n: number;
  key: string;
  kind: 'preference' | 'hard_rule';
  threshold: number;
  weight: number;
  statement: string;
  instructions: string;
  examples: PrincipleExample[];
};

type Eval = EvalsView['evals'][number];

export const letter = (k: number) => String.fromCharCode(65 + k);

export const STEP_DETAIL_CSS = `
  .detail { margin-top: var(--_space-4); border: 1px solid var(--_line-strong); border-radius: var(--_radius-md); background: var(--_panel); padding: var(--_space-4) var(--_space-5); }
  .detail-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--_space-1) var(--_space-3); }
  .detail-head .ico { align-self: center; color: var(--_accent-ink); }
  .detail-head h3 { margin: 0; font-size: var(--_text-lg); font-weight: var(--_weight-semibold); line-height: var(--_leading-tight); }
  .detail-head .close { margin-left: auto; font-size: var(--_text-sm); color: var(--_muted); background: none; border: 1px solid var(--_line); border-radius: var(--_radius-sm); padding: 2px var(--_space-2); cursor: pointer; }
  .detail-head .close:hover { color: var(--_ink); border-color: var(--_line-strong); }
  .facts { display: flex; flex-wrap: wrap; gap: var(--_space-2); margin: var(--_space-2) 0 0; padding: 0; list-style: none; }
  .facts li { font: var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); border: 1px solid var(--_line-strong); border-radius: 4px; padding: 1px 6px; }
  .facts li b { color: var(--_ink); font-weight: var(--_weight-semibold); }
  .ask { margin: var(--_space-3) 0 0; font-size: var(--_text-md); color: var(--_ink); }
  .ask span { color: var(--_muted); font-size: var(--_text-sm); margin-right: var(--_space-1); }
  .dgrid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: var(--_space-5); margin-top: var(--_space-4); }
  @container flow (max-width: 760px) { .dgrid { grid-template-columns: 1fr; } }
  .dsec h4 { margin: 0 0 var(--_space-2); font-size: var(--_text-xs); font-weight: var(--_weight-semibold); text-transform: uppercase; letter-spacing: var(--_tracking-caps); color: var(--_muted); }
  .dsec + .dsec { margin-top: var(--_space-4); }
  .none { margin: 0; font-size: var(--_text-sm); color: var(--_muted); }

  .pcard { display: grid; grid-template-columns: minmax(0, 1fr) minmax(140px, 1.1fr) auto; align-items: center; gap: var(--_space-2) var(--_space-3); padding: var(--_space-2) 0; border-top: 1px solid var(--_line); }
  .pcard:first-of-type { border-top: 0; }
  .pin { display: flex; gap: var(--_space-2); min-width: 0; font-size: var(--_text-sm); border: 1px solid var(--_line-strong); border-radius: var(--_radius-sm); padding: var(--_space-1) var(--_space-2); }
  .pin.win { border-color: var(--_status-ok); }
  .pin b { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); color: var(--_muted); padding-top: 1px; }
  .pin span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .pbar { position: relative; padding-top: 14px; }
  .pbar .lab { position: absolute; top: 0; left: 0; font: var(--_text-xs) var(--_mono); color: var(--_muted); }
  .ptrack { position: relative; height: 10px; border: 1px solid var(--_line-strong); border-radius: 3px; background: var(--_panel); }
  .pfill { position: absolute; inset: 0 auto 0 0; background: var(--_status-ok); border-radius: 2px 0 0 2px; }
  .fail .pfill { background: var(--_status-fail); }
  .pmark { position: absolute; top: -5px; bottom: -5px; border-left: 1px dashed var(--_ink); }
  .pcard:first-of-type .pbar { padding-bottom: 15px; }
  .pmark i { position: absolute; top: calc(100% + 1px); left: 3px; font: normal var(--_text-xs) var(--_mono); color: var(--_muted); white-space: nowrap; }
  .pmark.flip i { left: auto; right: 3px; }
  .pcard:not(:first-of-type) .pmark i { display: none; }
  .pout { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); border: 1px solid currentColor; border-radius: var(--_radius-pill); padding: 1px 8px; white-space: nowrap; color: var(--_status-ok-ink); }
  .fail .pout { color: var(--_status-fail-ink); }

  .ex { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--_space-2); }
  .ex li { font-size: var(--_text-sm); display: grid; grid-template-columns: auto 1fr; gap: 2px var(--_space-2); }
  .ex .k { font: var(--_text-xs) var(--_mono); text-transform: uppercase; color: var(--_muted); padding-top: 2px; }
  .ex .b { color: var(--_muted); text-decoration: line-through; text-decoration-color: var(--_status-fail); }
  .ex .a { color: var(--_ink); }

  .evals { margin: 0; padding: 0; list-style: none; }
  .ev { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--_space-3); align-items: center; padding: var(--_space-2) 0; border-top: 1px solid var(--_line); font-size: var(--_text-sm); line-height: 1.4; }
  .ev:first-child { border-top: 0; padding-top: 0; }
  .ev-txt { min-width: 0; }
  .ev-ln { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: var(--_space-1); }
  .ev-ln span:last-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ev-ln .k { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); padding-top: 1px; }
  .ev-ln.pref .k { color: var(--_status-ok-ink); }
  .ev-ln.rej .k { color: var(--_status-fail-ink); }
  .ev-ln.rej span:last-child { color: var(--_muted); }
  .ev-meta { display: flex; gap: var(--_space-1); white-space: nowrap; }
  .more { margin-top: var(--_space-2); font-size: var(--_text-sm); color: var(--_accent-ink); background: none; border: 0; padding: 0; cursor: pointer; }
  .more:hover { text-decoration: underline; }
  .tag { font: var(--_weight-semibold) var(--_text-xs) var(--_mono); text-transform: uppercase; letter-spacing: var(--_tracking-caps); border: 1px solid var(--_line-strong); color: var(--_muted); border-radius: 4px; padding: 0 6px; }
  .tag.ok { color: var(--_status-ok-ink); border-color: currentColor; }
  .tag.bad { color: var(--_status-fail-ink); border-color: currentColor; }
  .tag.warn { color: var(--_status-attention-ink); border-color: currentColor; }
`;

function pbars(p: FlowPrinciple, variants: ClimbVariant[], best: number) {
  const rows = variants
    .map((v, k) => {
      const j = v.judgements.find((x) => x.principle_key === p.key);
      if (!j) return '';
      const pass = j.passed;
      const val = Math.max(0, Math.min(1, j.probability));
      return `<div class="pcard ${pass ? 'pass' : 'fail'}">
        <div class="pin${k === best ? ' win' : ''}" title="${esc(v.text)}"><b>${letter(k)}</b><span>${esc(v.text)}</span></div>
        <div class="pbar" role="meter" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${val}" aria-label="Draft ${letter(k)}: P(pass) ${fmt2(val)}, threshold ${fmt2(p.threshold)}">
          <span class="lab">P(pass) ${fmt2(val)}</span>
          <div class="ptrack"><div class="pfill" style="width:${(val * 100).toFixed(1)}%"></div>
            <div class="pmark${p.threshold > 0.6 ? ' flip' : ''}" style="left:${(p.threshold * 100).toFixed(1)}%"><i>threshold ${fmt2(p.threshold)}</i></div></div>
        </div>
        <span class="pout">${pass ? 'pass' : 'fail'}</span>
      </div>`;
    })
    .join('');
  return rows || '<p class="none">Jev did not answer this for this try.</p>';
}

const MAX_EXAMPLES = 2;
const MAX_EVALS = 3;

function examples(p: FlowPrinciple) {
  if (!p.examples.length) return '<p class="none">No examples yet.</p>';
  return `<ul class="ex">${p.examples
    .slice(0, MAX_EXAMPLES)
    .map((e) => `<li><span class="k">before</span><span class="b">${esc(e.before)}</span><span class="k">after</span><span class="a">${esc(e.after)}</span></li>`)
    .join('')}</ul>`;
}

/** Failing evals first (then not yet run), capped at three unless `all`. */
function evalList(list: Eval[], all: boolean) {
  if (!list.length) return '<p class="none">No evals for this rule yet.</p>';
  const rank = (e: Eval) => (e.last ? (e.last.passed ? 2 : 0) : 1);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  const shown = all ? sorted : sorted.slice(0, MAX_EVALS);
  const rows = shown
    .map((e) => {
      const last = e.last
        ? `<span class="tag ${e.last.passed ? 'ok' : 'bad'}">${e.last.passed ? 'pass' : 'fail'} ${fmt2(e.last.probability)}</span><span class="tag">v${e.last.version}</span>`
        : '<span class="tag">not run</span>';
      const status = e.status === 'active' ? '' : `<span class="tag warn">${esc(e.status)}</span>`;
      return `<li class="ev">
        <div class="ev-txt">
          <div class="ev-ln pref" title="Preferred: ${esc(e.spec.preferred)}"><span class="k" aria-label="preferred">✓</span><span>${esc(e.spec.preferred)}</span></div>
          <div class="ev-ln rej" title="Rejected: ${esc(e.spec.rejected)}"><span class="k" aria-label="rejected">✗</span><span>${esc(e.spec.rejected)}</span></div>
        </div>
        <div class="ev-meta">${status}${last}</div>
      </li>`;
    })
    .join('');
  const toggle =
    sorted.length > MAX_EVALS
      ? `<button type="button" class="more" data-act="all-evals" data-fid="all-evals" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${sorted.length}`}</button>`
      : '';
  return `<ul class="evals">${rows}</ul>${toggle}`;
}

export function stepDetailHtml(p: FlowPrinciple, variants: ClimbVariant[], best: number, attempt: number, evals: EvalsView, allEvals = false) {
  const constrain = evals.evals.filter((e) => e.principle_key === p.key);
  const hard = p.kind === 'hard_rule';
  return `<section class="detail" aria-label="Rule ${p.n} detail">
    <div class="detail-head">${kindIcon(p.kind)}<h3>${p.n}. ${esc(p.statement)}</h3>
      <button type="button" class="close" data-act="close">Close</button></div>
    <ul class="facts">
      <li><b>${hard ? 'hard rule' : 'preference'}</b></li>
      <li>threshold <b>${fmt2(p.threshold)}</b></li>
      <li>${hard ? 'gate, no weight' : `weight <b>×${p.weight}</b>`}</li>
      <li>${esc(p.key)}</li>
    </ul>
    ${p.instructions ? `<p class="ask"><span>Jev asks</span>${esc(p.instructions)}</p>` : ''}
    <div class="dgrid">
      <div>
        <div class="dsec"><h4>Try ${attempt} drafts</h4>${pbars(p, variants, best)}</div>
        <div class="dsec"><h4>Examples</h4>${examples(p)}</div>
      </div>
      <div class="dsec"><h4>Evals that constrain it</h4>${evalList(constrain, allEvals)}</div>
    </div>
  </section>`;
}
