import { createClient, type Client } from '@libsql/client';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// SQLite via libsql. The build runs from .mastra/output, so a relative path would
// land there. By default the data directory is data/ in the checkout root (each
// worktree slot gets its own). Without a git checkout (a deployed build), it is
// data/ under the working directory. DATA_DIR or DATABASE_URL override both.
function findDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  let dir = process.cwd();
  while (!existsSync(join(dir, '.git')) && dirname(dir) !== dir) dir = dirname(dir);
  return join(existsSync(join(dir, '.git')) ? dir : process.cwd(), 'data');
}

/** Holds app.db and the session secret. */
export const dataDir = findDataDir();
mkdirSync(dataDir, { recursive: true });

export const db: Client = createClient({ url: process.env.DATABASE_URL ?? `file:${join(dataDir, 'app.db')}` });

const ready = db.executeMultiple(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

export type User = { id: number; username: string; created_at: string };

const toUser = (row: Record<string, unknown>): User => ({
  id: Number(row.id),
  username: String(row.username),
  created_at: String(row.created_at),
});

export async function getUserById(id: number): Promise<User | null> {
  await ready;
  const { rows } = await db.execute({ sql: 'SELECT id, username, created_at FROM users WHERE id = ?', args: [id] });
  return rows[0] ? toUser(rows[0]) : null;
}

/** Returns the user with this username, creating it on first use. */
export async function getOrCreateUser(username: string): Promise<User> {
  await ready;
  const select = { sql: 'SELECT id, username, created_at FROM users WHERE username = ?', args: [username] };
  let { rows } = await db.execute(select);
  if (!rows[0]) {
    // ON CONFLICT covers two first requests racing; checking first keeps ids from skipping.
    await db.execute({ sql: 'INSERT INTO users (username) VALUES (?) ON CONFLICT DO NOTHING', args: [username] });
    ({ rows } = await db.execute(select));
  }
  return toUser(rows[0]);
}
