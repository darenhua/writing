// Owns the choice of Jev client and the public surface of src/jev.
// JEV_MODE (fake | llm | http) wins; otherwise 'http' when JEV_BASE_URL is set,
// 'llm' when GOOGLE_VERTEX_API_KEY or GOOGLE_VERTEX_PROJECT is set, else 'fake'.
import type { JevClient } from '../shared/learning';
import { FakeJev } from './fake-jev';
import { HttpJev } from './http-jev';
import { LlmJev } from './llm-jev';

export type JevMode = 'fake' | 'llm' | 'http';

export function jevMode(env: NodeJS.ProcessEnv = process.env): JevMode {
  const m = env.JEV_MODE?.trim().toLowerCase();
  if (m === 'fake' || m === 'llm' || m === 'http') return m;
  if (m) throw new Error(`JEV_MODE must be fake, llm or http (got ${JSON.stringify(env.JEV_MODE)}).`);
  if (env.JEV_BASE_URL) return 'http';
  if (env.GOOGLE_VERTEX_API_KEY || env.GOOGLE_VERTEX_PROJECT) return 'llm';
  return 'fake';
}

const clients = new Map<JevMode, JevClient>();

/** The process-wide Jev client for the current JEV_MODE. */
export function getJev(): JevClient {
  const mode = jevMode();
  let c = clients.get(mode);
  if (!c) {
    c = mode === 'http' ? new HttpJev() : mode === 'llm' ? new LlmJev() : new FakeJev();
    clients.set(mode, c);
  }
  return c;
}

export { FakeJev } from './fake-jev';
export { HttpJev } from './http-jev';
export { LlmJev } from './llm-jev';
export { judgePair } from './pairwise';
export { buildResponse, compoundScore, weakestPrinciples } from './score';
