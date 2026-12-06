import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import type { Sql } from 'postgres';

// Applies committed migrations (drizzle/) on boot. Production runs two
// processes (the backend and Studio) that restart together on every deploy,
// and dev may run several, so a Postgres advisory lock serializes them: the
// first applies, the rest wait and then find nothing to do. Drizzle runs all
// pending migrations in one transaction, so a failure leaves the schema as it
// was and the deploy rolls back.
//
// Rule: a migration must work with the previous release too (expand, then
// contract), because a rollback runs the old code on the new schema.

const LOCK = [0x77726974, 0x696e6730] as const; // "writ" "ing0"

/** drizzle/ next to the code: the first one above the working directory or this file. MIGRATIONS_DIR overrides. */
export function migrationsFolder(): string {
  if (process.env.MIGRATIONS_DIR) return resolve(process.env.MIGRATIONS_DIR);
  const starts = [process.cwd(), dirname(fileURLToPath(import.meta.url))];
  for (const start of starts) {
    for (let dir = start; ; dir = dirname(dir)) {
      if (existsSync(join(dir, 'drizzle', 'meta', '_journal.json'))) return join(dir, 'drizzle');
      if (dirname(dir) === dir) break;
    }
  }
  throw new Error(`No drizzle/meta/_journal.json above ${starts.join(' or ')}. Set MIGRATIONS_DIR.`);
}

export async function migrateDatabase({ sql, db }: { sql: Sql; db: PostgresJsDatabase<any> }): Promise<void> {
  const folder = migrationsFolder();
  // The reserved connection only holds the lock; Drizzle migrates through the pool.
  const lock = await sql.reserve();
  let locked = false;
  try {
    await lock`SELECT pg_advisory_lock(${LOCK[0]}, ${LOCK[1]})`;
    locked = true;
    await migrate(db, { migrationsFolder: folder });
  } finally {
    // A broken connection has already released its lock; keep the migration error.
    if (locked) await lock`SELECT pg_advisory_unlock(${LOCK[0]}, ${LOCK[1]})`.catch(() => undefined);
    lock.release();
  }
}
