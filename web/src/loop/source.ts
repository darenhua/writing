// The data source the evals page reads. Both the fixtures (fixtures-loop.ts)
// and B8's `learning` client (web/src/learning/data.ts) satisfy it, so the page
// never knows which one it has. Shapes are the frozen learning-api.ts types.

import type { LoopStageKey } from '../../../src/shared/learning';
import type { BatchDetail, EvalsView, GenerationDetail, JobsView, LoopView, PlaybookView, ReflectQueued, StageTable } from '../../../src/shared/learning-api';

export interface LoopSource {
  /** 'fixtures' | 'live', shown in the page's data badge. A function is called on each render. */
  mode?: string | (() => string);
  /** Known usernames for the admin user switcher. Absent: the switcher shows a free-text box only. */
  users?: readonly string[];
  playbook(): Promise<PlaybookView>;
  loop(): Promise<LoopView>;
  stage(key: LoopStageKey): Promise<StageTable>;
  generation(id: number): Promise<GenerationDetail>;
  batch(id: number): Promise<BatchDetail>;
  evals(): Promise<EvalsView>;
  /** One learning job per confirmed story with edits. */
  jobs(): Promise<JobsView>;
  /** Starts a waiting job now. Rejects with `status` 409 when a batch is already open. */
  startJob(clarificationId: number): Promise<ReflectQueued>;
}

export const sourceMode = (s: LoopSource): string =>
  (typeof s.mode === 'function' ? s.mode() : s.mode) ?? 'live';
