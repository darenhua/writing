import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { migrateDatabase } from './migrate';
import * as schema from './schema';

// One Postgres pool per process, from POSTGRES_URL: local Docker in dev
// (writing_main, writing_slotN), RDS in production. DATABASE_URL is never read:
// on the apps host it is a libsql file path that pdev keeps writing.

export type Database = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** A database handle or an open transaction: repository functions accept either. */
export type Executor = Database | Tx;

let handle: { sql: Sql; db: Database } | null = null;

export function connection(): { sql: Sql; db: Database } {
  if (!handle) {
    const url = process.env.POSTGRES_URL;
    if (!url) throw new Error('POSTGRES_URL is not set. Run `npm run db:up` and put POSTGRES_URL in .env (see .env.example).');
    const sql = postgres(url, { max: Number(process.env.POSTGRES_POOL_MAX) || 5, prepare: false, onnotice: () => {}, connection: { TimeZone: 'UTC' } });
    handle = { sql, db: drizzle(sql, { schema }) };
  }
  return handle;
}

let migrated: Promise<void> | null = null;

/**
 * The database, once this process has applied pending migrations. Every
 * repository function awaits it, so whichever entry point runs first (backend,
 * Studio, a script) brings the schema up to date. A failed migration rejects
 * every call; the backend awaits it before listening and exits.
 */
export async function ready(): Promise<Database> {
  migrated ??= migrateDatabase(connection());
  await migrated;
  return connection().db;
}

/** Runs fn in the given transaction, or in a new one. */
export async function inTransaction<T>(tx: Executor | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (tx && tx !== handle?.db) return fn(tx as Tx);
  return (await ready()).transaction(fn);
}

export async function closeDatabase(): Promise<void> {
  const h = handle;
  handle = null;
  migrated = null;
  await h?.sql.end({ timeout: 5 });
}
