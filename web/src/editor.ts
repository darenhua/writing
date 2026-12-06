import type { FieldSentences, SignalsView } from '../../src/shared/learning-api';
import { FIELDS, FIELD_LABELS, type Field } from '../../src/shared/vocabulary';
import './components/editor-field';
import './components/reflect-bar';
import './components/signal-list';
import type { EditorFieldData, WrEditorField } from './components/editor-field';
import type { WrReflectBar } from './components/reflect-bar';
import type { WrSignalList } from './components/signal-list';
import { dataMode, learning } from './learning/data';

// The sentence editor on the clarification page. It composes the wr-editor-*,
// wr-reflect-bar and wr-signal-list components, loads the field sentences and
// signals from the learning data layer, and turns the components' events into
// calls: wr-save → POST edits, wr-swap → POST swaps, wr-reflect → POST reflect.
// While a batch is open it re-reads the signals every few seconds.

const POLL_MS = 3000;

/** Mounts the editor into `el`. Resolves false when the sentences can't be loaded, so the page can show plain fields. */
export async function mountEditor(el: HTMLElement, clarificationId: number, fallback: Record<Field, string | null>): Promise<boolean> {
  let view;
  let signals: SignalsView;
  try {
    [view, signals] = await Promise.all([learning.sentences(clarificationId), learning.signals()]);
  } catch (err) {
    console.warn('editor: learning data unavailable', err);
    return false;
  }

  const q = new URLSearchParams(location.search);
  const keep = ['data', 'user'].filter((k) => q.has(k)).map((k) => `${k}=${encodeURIComponent(q.get(k)!)}`).join('&');
  const evalsHref = `/evals${keep ? `?${keep}` : ''}`;
  const batchHref = (id: number) => `${evalsHref}#batch=${id}`;

  el.innerHTML = `
    <wr-reflect-bar></wr-reflect-bar>
    <p class="small">Edit any sentence and save, or open a sentence's variants and pick one.
      Each change is a signal; Reflect teaches your playbook from them. Data: <b>${dataMode()}</b>.</p>
    <div class="fields"></div>
    <h2>Why</h2>
    <p class="small">What the reflector inferred from your past edits.</p>
    <wr-signal-list></wr-signal-list>`;
  const bar = el.querySelector('wr-reflect-bar') as WrReflectBar;
  const list = el.querySelector('wr-signal-list') as WrSignalList;
  const fieldsEl = el.querySelector('.fields')!;

  const byField = new Map<string, FieldSentences>(view.fields.map((f) => [f.field, f]));
  const fieldEls = new Map<string, WrEditorField>();
  for (const f of FIELDS) {
    const fs: FieldSentences = byField.get(f) ?? { field: f, generation_id: null, playbook_version: null, prose: fallback[f] ?? '', sentences: [] };
    const node = document.createElement('wr-editor-field') as WrEditorField;
    node.data = { label: FIELD_LABELS[f], field: fs };
    fieldEls.set(f, node);
    fieldsEl.append(node);
  }

  let message = '';
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const paintSignals = () => {
    bar.data = { unreflected: signals.unreflected, open_batch: signals.open_batch, busy, message, evalsHref };
    list.data = { recent: signals.recent, batchHref };
  };

  const refreshSignals = async () => {
    const was = signals.open_batch;
    signals = await learning.signals();
    if (was && !signals.open_batch) message = `Batch #${was.id} finished: see the loop for what changed.`;
    paintSignals();
    if (timer) clearTimeout(timer);
    timer = signals.open_batch ? setTimeout(() => void refreshSignals().catch(() => {}), POLL_MS) : null;
  };

  const refreshFields = async (only?: string, note?: string) => {
    const fresh = await learning.sentences(clarificationId);
    for (const fs of fresh.fields) {
      const node = fieldEls.get(fs.field);
      if (!node || (only && fs.field !== only)) continue;
      node.data = { label: FIELD_LABELS[fs.field as Field] ?? fs.field, field: fs, note: fs.field === only ? note : undefined };
    }
  };

  const setField = (field: string, patch: Partial<EditorFieldData>) => {
    const node = fieldEls.get(field);
    if (node?.data) node.data = { ...node.data, ...patch };
  };

  el.addEventListener('wr-save', async (e) => {
    const { field, before, after } = (e as CustomEvent<{ field: string; before: string; after: string }>).detail;
    setField(field, { busy: true, note: 'Saving…' });
    try {
      const res = await learning.recordEdit({ clarification_id: clarificationId, field, before, after });
      const n = res.edits.length;
      await refreshFields(field, n ? `Saved: ${n} sentence edit${n === 1 ? '' : 's'} recorded.` : 'Saved: no sentence changed.');
      await refreshSignals();
    } catch (err) {
      setField(field, { busy: false, note: `Not saved: ${err instanceof Error ? err.message : err}` });
    }
  });

  el.addEventListener('wr-swap', async (e) => {
    const detail = (e as CustomEvent<{ generation_id: number; slot_index: number; picked_candidate_id: number }>).detail;
    const field = view.fields.find((f) => f.generation_id === detail.generation_id)?.field;
    try {
      await learning.swap(detail);
      await refreshFields(field, 'Variant swapped in.');
      await refreshSignals();
    } catch (err) {
      if (field) setField(field, { note: `Swap failed: ${err instanceof Error ? err.message : err}` });
    }
  });

  el.addEventListener('wr-reflect', async () => {
    busy = true;
    message = 'Queuing…';
    paintSignals();
    try {
      const q = await learning.reflect();
      message = `Batch #${q.batch_id} queued with ${q.signal_count} signal${q.signal_count === 1 ? '' : 's'}.`;
    } catch (err) {
      message = `Reflect refused: ${err instanceof Error ? err.message : err}`;
    }
    busy = false;
    await refreshSignals().catch(() => paintSignals());
  });

  paintSignals();
  if (signals.open_batch) timer = setTimeout(() => void refreshSignals().catch(() => {}), POLL_MS);
  return true;
}
