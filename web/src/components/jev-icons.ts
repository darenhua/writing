// Small inline SVG icons for the kinds of question Jev answers, drawn in
// currentColor at 14px. yes/no = a half-filled circle (hard rules), choice =
// a 2x2 grid with one square filled (preferences), score = ascending bars.

const svg = (body: string, label: string) =>
  `<svg class="ico" width="14" height="14" viewBox="0 0 14 14" fill="none" role="img" aria-label="${label}">${body}</svg>`;

export const ICON_YES_NO = svg(
  '<circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-width="1.2"/><path d="M7 1.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/>',
  'yes or no',
);

export const ICON_CHOICE = svg(
  '<rect x="1.5" y="1.5" width="4.6" height="4.6" rx="1.2" fill="currentColor"/>' +
    '<rect x="7.9" y="1.5" width="4.6" height="4.6" rx="1.2" stroke="currentColor" stroke-width="1.1"/>' +
    '<rect x="1.5" y="7.9" width="4.6" height="4.6" rx="1.2" stroke="currentColor" stroke-width="1.1"/>' +
    '<rect x="7.9" y="7.9" width="4.6" height="4.6" rx="1.2" stroke="currentColor" stroke-width="1.1"/>',
  'choice',
);

export const ICON_SCORE = svg(
  '<rect x="1.5" y="9" width="2.2" height="3.5" rx=".6" fill="currentColor"/>' +
    '<rect x="4.6" y="6.5" width="2.2" height="6" rx=".6" fill="currentColor"/>' +
    '<rect x="7.7" y="4" width="2.2" height="8.5" rx=".6" fill="currentColor"/>' +
    '<rect x="10.8" y="1.5" width="2.2" height="11" rx=".6" fill="currentColor"/>',
  'score',
);

/** hard_rule → yes/no, preference → choice. */
export const kindIcon = (kind: 'preference' | 'hard_rule') => (kind === 'hard_rule' ? ICON_YES_NO : ICON_CHOICE);
