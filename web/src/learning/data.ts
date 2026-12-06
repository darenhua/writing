import type { ApiError, ClarificationDetail, ClarificationList, MeResponse, ResearchDetail, ResearchList } from '../../../src/shared/api';
import type {
  BatchDetail,
  EditRecorded,
  EditRequest,
  EvalsView,
  GenerationDetail,
  JobsView,
  LoopView,
  PlaybookView,
  ReflectQueued,
  RollbackRequest,
  SentencesView,
  SignalsView,
  StageTable,
  SwapRequest,
} from '../../../src/shared/learning-api';
import type { LoopStageKey } from '../../../src/shared/learning';
import { loopFixtures, setFixtureUser } from '../loop/fixtures-loop';
import { FixtureError, makeEditorFixtures } from './fixtures-editor';

// The web bundle's data layer: one method per learning endpoint, each
// returning the learning-api.ts shape. It serves fixtures instead of the API
// when ?data=fixtures is in the URL, when localStorage.dataMode is 'fixtures',
// or when the backend has no such route (a 404 from the router's catch-all, a
// 501, or no backend at all). Once it falls back it stays on fixtures for the
// rest of the page load, so a page never mixes live and dummy rows.
// `core` does the same for the pre-existing /me and /clarifications routes, so
// the whole dashboard runs on the static server with no backend.

export class Unauthorized extends Error {}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type DataMode = 'live' | 'fixtures';

const query = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const stored = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

let mode: DataMode = query().get('data') === 'fixtures' || stored('dataMode') === 'fixtures' ? 'fixtures' : 'live';
let signedIn: string | null = null;

/** 'fixtures' when forced or after a fallback; read it after the page's first call. */
export const dataMode = (): DataMode => mode;

/** The user whose dummy world to show: ?user=, then localStorage.fixtureUser, then the signed-in user, then daren. */
export function fixtureUser(): string {
  return (query().get('user') || stored('fixtureUser') || signedIn || 'daren').toLowerCase();
}

/** Remembers the live username so fixtures for a learning-only fallback match the account. */
export function setSignedInUser(username: string) {
  signedIn = username;
}

/** Thrown internally when the backend has no such route. */
class Missing extends Error {}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init.headers },
      credentials: 'same-origin',
    });
  } catch {
    throw new Missing(); // no backend reachable
  }
  if (res.status === 401) throw new Unauthorized();
  if (res.status === 204) return undefined as T;
  const isJson = (res.headers.get('content-type') ?? '').includes('json');
  const body = isJson ? await res.json().catch(() => null) : null;
  if (res.status === 501) throw new Missing();
  // The router's catch-all says exactly "Not found"; a route's own 404 names the missing thing.
  if (res.status === 404 && (!body || (body as ApiError).error === 'Not found')) throw new Missing();
  if (!res.ok) throw new HttpError(res.status, (body as ApiError | null)?.error ?? res.statusText);
  return body as T;
}

/** Calls the API, or the fixture when forced or the route is missing. */
async function call<T>(path: string, init: RequestInit, fixture: () => T | Promise<T>): Promise<T> {
  if (mode === 'live') {
    try {
      return await request<T>(path, init);
    } catch (err) {
      if (!(err instanceof Missing)) throw err;
      mode = 'fixtures';
    }
  }
  try {
    return await fixture();
  } catch (err) {
    if (err instanceof FixtureError) throw new HttpError(err.status, err.message);
    throw err;
  }
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
const ed = () => makeEditorFixtures(fixtureUser());
/** B9's loop fixtures, pinned to the same user as the editor fixtures. */
const lf = () => {
  setFixtureUser(fixtureUser());
  return loopFixtures;
};
const asUser = () => {
  const u = query().get('user');
  return u ? `?user=${encodeURIComponent(u)}` : '';
};
const L = '/learning';

export const learning = {
  /** For the evals page's data badge (LoopSource.mode). */
  mode: () => dataMode(),
  playbook: () => call<PlaybookView>(`${L}/playbook${asUser()}`, {}, () => lf().playbook()),
  sentences: (cid: number) => call<SentencesView>(`${L}/clarifications/${cid}/sentences${asUser()}`, {}, () => ed().sentences(cid)),
  recordEdit: (req: EditRequest) => call<EditRecorded>(`${L}/edits`, post(req), () => ed().recordEdit(req)),
  swap: (req: SwapRequest) => call<unknown>(`${L}/swaps`, post(req), () => ed().swap(req)),
  signals: () => call<SignalsView>(`${L}/signals${asUser()}`, {}, () => ed().signals()),
  reflect: () => call<ReflectQueued>(`${L}/reflect`, post({}), () => ed().reflect()),
  loop: () => call<LoopView>(`${L}/loop${asUser()}`, {}, () => lf().loop()),
  stage: (key: LoopStageKey) => call<StageTable>(`${L}/loop/${key}${asUser()}`, {}, () => lf().stage(key)),
  generation: (id: number) => call<GenerationDetail>(`${L}/generations/${id}${asUser()}`, {}, () => lf().generation(id)),
  batch: (id: number) => call<BatchDetail>(`${L}/batches/${id}${asUser()}`, {}, () => lf().batch(id)),
  evals: () => call<EvalsView>(`${L}/evals${asUser()}`, {}, () => lf().evals()),
  jobs: () => call<JobsView>(`${L}/jobs${asUser()}`, {}, () => lf().jobs()),
  startJob: (clarificationId: number) =>
    call<ReflectQueued>(`${L}/jobs/${clarificationId}/start${asUser()}`, post({}), () => lf().startJob(clarificationId)),
  rollback: (toVersionId: number) =>
    call<PlaybookView>(`${L}/playbook/rollback`, post({ to_version_id: toVersionId } satisfies RollbackRequest), () => lf().playbook()),
};

/** The pre-existing dashboard routes, with the same fallback, so pages render with no backend. */
export const core = {
  me: async () => {
    const me = await call<MeResponse>('/me', {}, () => ed().me());
    if (mode === 'live') setSignedInUser(me.user.username);
    return me;
  },
  clarifications: () => call<ClarificationList>('/clarifications', {}, () => ed().clarifications()),
  clarification: (id: number) => call<ClarificationDetail>(`/clarifications/${id}`, {}, () => ed().clarification(id)),
  research: () => call<ResearchList>('/research', {}, () => ({ runs: [] })),
  researchRun: (id: number) =>
    call<ResearchDetail>(`/research/${id}`, {}, () => {
      throw new FixtureError(404, 'Research runs have no fixtures: start the backend to see them');
    }),
  /** Signs in; with no backend it just picks whose dummy world to show. */
  login: (username: string) =>
    call<MeResponse>('/login', post({ username }), () => {
      localStorage.setItem('fixtureUser', username.toLowerCase());
      return makeEditorFixtures(username.toLowerCase()).me();
    }),
  logout: () =>
    call<void>('/logout', { method: 'POST' }, () => {
      localStorage.removeItem('fixtureUser');
    }),
};
