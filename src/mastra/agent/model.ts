import { createVertex } from '@ai-sdk/google-vertex';

/**
 * Models for the research agent.
 *
 * - `vertex/<model>` (e.g. `vertex/gemini-3.8-flash`) runs Gemini through Google Cloud Vertex AI,
 *   billed to your GCP project. Auth, in order:
 *     1. GOOGLE_VERTEX_API_KEY (Vertex AI express-mode key) + GOOGLE_VERTEX_PROJECT, or
 *     2. GOOGLE_VERTEX_PROJECT + Application Default Credentials
 *        (GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json,
 *         or `gcloud auth application-default login`).
 *   GOOGLE_VERTEX_LOCATION defaults to `global`: the global endpoint draws on worldwide shared
 *   capacity with the tier's full threshold (single regions have far less headroom, and don't
 *   serve gemini-4-* at all).
 * - Anything else is a Mastra model string, passed through unchanged
 *   (`google/gemini-4-neon` uses the AI Studio key, `anthropic/...`, etc.).
 *
 * Reliability goes through Mastra's own model list (`ModelWithRetries[]` on the Agent): each
 * entry is retried `maxRetries` times with exponential backoff (1 s, 2 s, 4 s ... capped at
 * 10 s), then the next entry is tried. Our project's Gemini tier runs on shared PayGo
 * capacity, which shows up two ways:
 *   - 429 "Resource exhausted": an error, so Mastra retries it.
 *   - A slow 200: Vertex queues the request and answers much later (measured 2026-12-05:
 *     Gemini 4 Neon 93-140 s and Carbon 220 s for a ~95-token reply; flash up to 40 s). That
 *     is no error, so nothing would retry it. Each request therefore gets a first-output
 *     timeout, after which it is aborted and fails with a retryable error.
 */
export function resolveModel(spec: string, opts: { firstOutputTimeoutMs?: number } = {}): unknown {
  if (!spec.startsWith('vertex/')) return spec;
  return timed(vertexModel(spec.slice('vertex/'.length)), opts.firstOutputTimeoutMs ?? 0);
}

/** A Mastra model list: `primary`, then `fallback` if it's a different model, each with retries. */
export function modelList(
  primary: string,
  fallback: string | undefined,
  opts: { retries: number; fallbackRetries: number; firstOutputTimeoutMs: number },
) {
  const entry = (id: string, spec: string, maxRetries: number) => ({
    id,
    model: resolveModel(spec, { firstOutputTimeoutMs: opts.firstOutputTimeoutMs }) as any,
    maxRetries,
  });
  return [
    entry('primary', primary, opts.retries),
    ...(fallback && fallback !== 'none' && fallback !== primary ? [entry('fallback', fallback, opts.fallbackRetries)] : []),
  ];
}

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * The research loop's model: fast, because a turn runs while the user's Claude waits. Deep
 * synthesis is the advisor's job (ADVISOR_MODEL, see advisor.ts).
 */
export const MASTER_MODEL = process.env.MASTER_MODEL || 'vertex/gemini-3.8-flash';

/** The loop's Mastra model list: MASTER_MODEL with retries, then MASTER_MODEL_FALLBACK. */
export function loopModels() {
  return modelList(MASTER_MODEL, process.env.MASTER_MODEL_FALLBACK || 'vertex/gemini-3.5-flash', {
    // Observed with Mastra 1.87: under a persistent error the primary's attempts are themselves
    // re-run up to 3 times (2 retries => ~6 requests), so keep this small on a shared tier.
    retries: num(process.env.MASTER_MODEL_RETRIES, 1),
    fallbackRetries: 1,
    firstOutputTimeoutMs: num(process.env.MASTER_MODEL_TIMEOUT_MS, 20_000),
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
 * Gemini thinking options, under every key the AI Studio and Vertex providers read. Thought
 * summaries are always on: they are the reasoning trace users see. `thinkingLevel` trades
 * depth for speed (omitted = the model's default).
 */
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';
export function geminiProviderOptions(thinkingLevel?: ThinkingLevel) {
  const google = { thinkingConfig: { includeThoughts: true, ...(thinkingLevel ? { thinkingLevel } : {}) } };
  return { google, vertex: google, googleVertex: google };
}

/**
 * Provider options for the research loop: thought summaries on, thinking `low` unless
 * MASTER_THINKING_LEVEL says otherwise (`medium` returns a thought summary more often but
 * runs ~6-11 s per turn instead of ~3-7 s).
 */
export function loopProviderOptions() {
  return geminiProviderOptions((process.env.MASTER_THINKING_LEVEL || 'low') as ThinkingLevel);
}

// ---- Timed model ------------------------------------------------------------

type LM = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: any): Promise<any>;
  doStream(options: any): Promise<any>;
};

/** One model request as served: which model, how long until it produced output, or why it failed. */
export type ModelCall = {
  model: string;
  kind: 'doGenerate' | 'doStream';
  firstChunkMs: number;
  at: number;
  error?: string;
};
const listeners = new Set<(call: ModelCall) => void>();
/** Subscribes to model requests (for timing scripts and logs). Returns an unsubscribe. */
export function onModelCall(fn: (call: ModelCall) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Thrown when a request produced no output in time; Mastra's retry treats it like any model error. */
export class ModelQueueTimeoutError extends Error {
  name = 'ModelQueueTimeoutError';
  readonly isRetryable = true;
}

/**
 * Wraps a model to report each request's time to first output and, with `timeoutMs`, to abort
 * a request that produced no output in time (Vertex queued it) with a retryable error.
 * Streams are judged by their first content chunk; doGenerate by the whole response.
 */
function timed(model: LM, timeoutMs: number): LM {
  const report = (kind: ModelCall['kind'], t0: number, error?: unknown) => {
    const call: ModelCall = { model: model.modelId, kind, firstChunkMs: Date.now() - t0, at: t0 };
    if (error) call.error = error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : String(error);
    for (const fn of listeners) fn(call);
  };

  async function call(kind: 'doGenerate' | 'doStream', options: any) {
    const t0 = Date.now();
    const outer: AbortSignal | undefined = options?.abortSignal;
    const ctl = new AbortController();
    const onOuterAbort = () => ctl.abort(outer?.reason);
    if (outer?.aborted) ctl.abort(outer.reason);
    outer?.addEventListener('abort', onOuterAbort, { once: true });
    let timedOut = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          ctl.abort(new ModelQueueTimeoutError(`${model.modelId} produced no output in ${timeoutMs} ms.`));
        }, timeoutMs)
      : undefined;
    const fail = (err: unknown): never => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);
      const e = timedOut ? new ModelQueueTimeoutError(`${model.modelId} produced no output in ${timeoutMs} ms.`) : err;
      report(kind, t0, e);
      throw e;
    };
    try {
      const result = await model[kind]({ ...options, abortSignal: ctl.signal });
      if (kind === 'doGenerate') {
        clearTimeout(timer);
        report(kind, t0);
        return result;
      }
      // Wait for the first content chunk (stream-start and metadata don't count), then hand
      // the stream on; from here the request runs untimed, aborted only by the caller.
      const reader = (result.stream as ReadableStream<any>).getReader();
      const buffered: any[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered.push(value);
        if (value?.type === 'error') throw value.error;
        if (value?.type !== 'stream-start' && value?.type !== 'response-metadata') break;
      }
      clearTimeout(timer);
      report(kind, t0);
      const stream = new ReadableStream({
        start(c) {
          for (const v of buffered) c.enqueue(v);
        },
        async pull(c) {
          const { value, done } = await reader.read();
          if (done) {
            outer?.removeEventListener('abort', onOuterAbort);
            c.close();
          } else c.enqueue(value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      return { ...result, stream };
    } catch (err) {
      return fail(err);
    }
  }

  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    get supportedUrls() {
      return model.supportedUrls;
    },
    doGenerate: (o) => call('doGenerate', o),
    doStream: (o) => call('doStream', o),
  };
}
