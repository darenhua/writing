// Throwaway databases for tests and checks: creates writing_test_<pid>_<n> in
// the local Docker Postgres, points POSTGRES_URL at it (the first query
// migrates it) and drops it afterwards. Refuses anything not on loopback.
import postgres from 'postgres';

const LOCAL = 'postgres://writing:writing@127.0.0.1:55440/writing_main';

export function assertLoopback(url: string) {
  if (!url) throw new Error('POSTGRES_URL is not set.');
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to touch ${host}: only loopback databases (the local Docker Postgres).`);
  }
}

let n = 0;

/** Creates an empty database and returns its URL plus a drop function. Does not touch process.env. */
export async function createTestDatabase(): Promise<{ url: string; name: string; drop: () => Promise<void> }> {
  const base = process.env.TEST_POSTGRES_URL ?? process.env.POSTGRES_URL ?? LOCAL;
  assertLoopback(base);
  const name = `writing_test_${process.pid}_${++n}`;
  const adminUrl = new URL(base);
  adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`);
  } catch (err) {
    await admin.end();
    throw new Error(`Could not create ${name}. Is the local Postgres up (npm run db:up)? ${err instanceof Error ? err.message : err}`);
  }
  const url = new URL(base);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    name,
    drop: async () => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** Runs fn with POSTGRES_URL pointing at a fresh database, then drops it. */
export async function withTestDatabase<T>(fn: (url: string) => Promise<T>): Promise<T> {
  const db = await createTestDatabase();
  const previous = process.env.POSTGRES_URL;
  process.env.POSTGRES_URL = db.url;
  try {
    return await fn(db.url);
  } finally {
    const { closeDatabase } = await import('../src/domain');
    await closeDatabase().catch(() => {});
    process.env.POSTGRES_URL = previous;
    await db.drop();
  }
}
