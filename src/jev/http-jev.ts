// Owns the client for the real Jev HTTP API. A stub until the API docs land:
// it reads its configuration (JEV_BASE_URL, JEV_API_KEY, JEV_TIMEOUT_MS) so the
// wiring is in place, and judge() throws a clear error. The key is never logged.
import type { JevClient, JevRequest, JevResponse } from '../shared/learning';

export class HttpJev implements JevClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly #apiKey: string | undefined;

  constructor(opts: { baseUrl?: string; apiKey?: string; timeoutMs?: number } = {}) {
    this.baseUrl = opts.baseUrl ?? process.env.JEV_BASE_URL ?? '';
    this.#apiKey = opts.apiKey ?? process.env.JEV_API_KEY;
    this.timeoutMs = opts.timeoutMs ?? (Number(process.env.JEV_TIMEOUT_MS) || 30_000);
  }

  async judge(_req: JevRequest): Promise<JevResponse> {
    const missing = [!this.baseUrl && 'JEV_BASE_URL', !this.#apiKey && 'JEV_API_KEY'].filter(Boolean);
    throw new Error(
      `HttpJev is a stub: the Jev HTTP API is not wired yet (waiting on its API docs)` +
        (missing.length ? `; also missing ${missing.join(', ')}` : '') +
        `. Use JEV_MODE=llm or JEV_MODE=fake.`,
    );
  }
}
