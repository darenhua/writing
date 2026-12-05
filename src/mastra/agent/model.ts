import { createVertex } from '@ai-sdk/google-vertex';

/**
 * Resolves MASTER_MODEL into something Mastra's Agent accepts.
 *
 * - `vertex/<model>` (e.g. `vertex/gemini-4-neon`) runs Gemini through Google Cloud Vertex AI,
 *   billed to your GCP project. Auth, in order:
 *     1. GOOGLE_VERTEX_API_KEY (Vertex AI express-mode key), or
 *     2. GOOGLE_VERTEX_PROJECT + Application Default Credentials
 *        (GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json,
 *         or `gcloud auth application-default login`).
 *   GOOGLE_VERTEX_LOCATION defaults to `global`.
 *
 *   Calls are hedged against MASTER_MODEL_FALLBACK (default `vertex/gemini-3.8-flash`; `none`
 *   disables): if the primary hasn't answered within MASTER_MODEL_HEDGE_MS, the same request also
 *   goes to the fallback and the first answer wins; the other is aborted. Vertex's shared capacity
 *   sometimes queues a request before answering: Gemini 4 Neon/Carbon took 90-220 s for a
 *   ~95-token reply, and flash once took 40 s for a normal turn. That is a slow 200, not a 429,
 *   so plain retries and fallback lists never fire. When the fallback is a different model the
 *   hedge starts at 3 s, and after the fallback wins the primary is skipped for
 *   MASTER_MODEL_COLD_MS (default 5 min). When it is the same model (the default for flash),
 *   the hedge is a duplicate request after 4 s with no output, which bounds the occasional queue spike.
 * - Anything else is a Mastra model string, passed through unchanged
 *   (`google/gemini-4-neon` uses the AI Studio key, `anthropic/...`, etc.).
 */
export function resolveModel(spec: string, opts: { hedge?: boolean } = {}): unknown {
  if (!spec.startsWith('vertex/')) return spec;
  const primary = vertexModel(spec.slice('vertex/'.length));
  const fallbackSpec = process.env.MASTER_MODEL_FALLBACK || 'vertex/gemini-3.8-flash';
  const noFallback = opts.hedge === false || fallbackSpec === 'none' || !fallbackSpec.startsWith('vertex/');
  const duplicate = fallbackSpec === spec;
  return hedged(primary, noFallback ? null : vertexModel(fallbackSpec.slice('vertex/'.length)), {
    hedgeMs: Number(process.env.MASTER_MODEL_HEDGE_MS || (duplicate ? 4000 : 3000)),
    coldMs: Number(process.env.MASTER_MODEL_COLD_MS || 5 * 60_000),
  });
}

function vertexModel(modelId: string): LM {
  const location = process.env.GOOGLE_VERTEX_LOCATION ?? 'global';
  const project = process.env.GOOGLE_VERTEX_PROJECT;
  // With only an API key, express mode calls the project-less endpoint, which Google
  // routes to us-central1, where the newest models (e.g. gemini-4-neon) aren't served.
  // With a project too, call that project's endpoint in `location` (global by default).
  const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
  const baseURL =
    process.env.GOOGLE_VERTEX_API_KEY && project
      ? `https://${host}/v1/projects/${project}/locations/${location}/publishers/google`
      : undefined;
  const vertex = createVertex({ location, baseURL });
  return vertex(modelId) as unknown as LM;
}

/**
 * The research loop's model: fast, because it runs several calls per turn while the user's
 * Claude waits. Deep synthesis is the advisor's job (ADVISOR_MODEL, see advisor.ts).
 */
export const MASTER_MODEL = process.env.MASTER_MODEL || 'vertex/gemini-3.8-flash';

/**
 * Gemini thinking options, under every key the AI Studio and Vertex providers read. Thought
 * summaries are always on: they are the reasoning trace users see. `thinkingLevel` trades
 * depth for speed (`low` | `medium` | `high`; omitted = the model's default).
 */
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';
/** Provider options for the research loop: thought summaries on, thinking `low` unless MASTER_THINKING_LEVEL says otherwise. */
export function loopProviderOptions() {
  return geminiProviderOptions((process.env.MASTER_THINKING_LEVEL || 'low') as ThinkingLevel);
}

export function geminiProviderOptions(thinkingLevel?: ThinkingLevel) {
  const google = { thinkingConfig: { includeThoughts: true, ...(thinkingLevel ? { thinkingLevel } : {}) } };
  return { google, vertex: google, googleVertex: google };
}

// ---- Hedged model ---------------------------------------------------------

type LM = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: any): Promise<any>;
  doStream(options: any): Promise<any>;
};

/** One model call as served: which model answered and how long until it started answering. */
export type ModelCall = { model: string; kind: 'doGenerate' | 'doStream'; hedged: boolean; firstChunkMs: number; at: number };
const listeners = new Set<(call: ModelCall) => void>();
/** Subscribes to served model calls (for timing scripts and logs). Returns an unsubscribe. */
export function onModelCall(fn: (call: ModelCall) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const coldUntil = new Map<string, number>();

/** Times every call; with a fallback, also hedges the primary against it. */
function hedged(primary: LM, fallback: LM | null, cfg: { hedgeMs: number; coldMs: number }): LM {
  const report = (model: LM, kind: ModelCall['kind'], hedgedCall: boolean, t0: number) => {
    const call = { model: model.modelId, kind, hedged: hedgedCall, firstChunkMs: Date.now() - t0, at: t0 };
    for (const fn of listeners) fn(call);
  };

  /** Starts `model` and resolves once it has produced real output (not just stream-start). */
  async function start(model: LM, kind: 'doGenerate' | 'doStream', options: any, signal: AbortSignal) {
    const result = await model[kind]({ ...options, abortSignal: signal });
    if (kind === 'doGenerate') return result;
    const reader = (result.stream as ReadableStream<any>).getReader();
    const buffered: any[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered.push(value);
      if (value?.type === 'error') throw value.error;
      if (value?.type !== 'stream-start' && value?.type !== 'response-metadata') break;
    }
    const stream = new ReadableStream({
      start(c) {
        for (const v of buffered) c.enqueue(v);
      },
      async pull(c) {
        const { value, done } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return { ...result, stream };
  }

  async function call(kind: 'doGenerate' | 'doStream', options: any) {
    const t0 = Date.now();
    const outer: AbortSignal | undefined = options?.abortSignal;
    if (!fallback) {
      const r = await start(primary, kind, options, outer ?? new AbortController().signal);
      report(primary, kind, false, t0);
      return r;
    }
    if ((coldUntil.get(primary.modelId) ?? 0) > t0) {
      const r = await start(fallback, kind, options, outer ?? new AbortController().signal);
      report(fallback, kind, false, t0);
      return r;
    }
    const controllers = [new AbortController(), new AbortController()];
    const onOuterAbort = () => controllers.forEach((c) => c.abort(outer?.reason));
    outer?.addEventListener('abort', onOuterAbort, { once: true });

    return new Promise<any>((resolve, reject) => {
      let settled = false;
      let fallbackStarted = false;
      const errors: unknown[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let running = 0;

      const finish = (i: number, model: LM, r: any) => {
        if (settled) {
          // Lost the race: drop the late stream.
          r?.stream?.cancel?.().catch(() => {});
          return;
        }
        settled = true;
        clearTimeout(timer);
        outer?.removeEventListener('abort', onOuterAbort);
        controllers[1 - i].abort(new Error('hedge lost'));
        if (i === 1 && fallback!.modelId !== primary.modelId) coldUntil.set(primary.modelId, Date.now() + cfg.coldMs);
        else coldUntil.delete(primary.modelId);
        report(model, kind, fallbackStarted, t0);
        resolve(r);
      };
      const fail = (err: unknown) => {
        errors.push(err);
        running--;
        if (settled) return;
        if (!fallbackStarted) return launchFallback(); // primary failed fast (e.g. 429): go now
        if (running === 0) {
          settled = true;
          clearTimeout(timer);
          outer?.removeEventListener('abort', onOuterAbort);
          reject(errors[0]);
        }
      };
      const launch = (i: number, model: LM) => {
        running++;
        start(model, kind, options, controllers[i].signal).then((r) => finish(i, model, r), fail);
      };
      const launchFallback = () => {
        if (fallbackStarted || settled) return;
        fallbackStarted = true;
        clearTimeout(timer);
        launch(1, fallback!);
      };
      launch(0, primary);
      timer = setTimeout(launchFallback, cfg.hedgeMs);
    });
  }

  return {
    specificationVersion: primary.specificationVersion,
    provider: primary.provider,
    modelId: primary.modelId,
    get supportedUrls() {
      return primary.supportedUrls;
    },
    doGenerate: (o) => call('doGenerate', o),
    doStream: (o) => call('doStream', o),
  };
}
