import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Where the session secret lives. The build runs from dist/ or .mastra/output,
// so a relative path would land there. By default it is data/ in the checkout
// root (each worktree slot gets its own); without a git checkout, data/ under
// the working directory. In production DATABASE_URL is a libsql file path
// (file:/var/lib/apps/writing/writing.db) that pdev writes: the app no longer
// uses it as a database, but its directory survives deploys and is writable,
// so the secret stays there. DATA_DIR overrides all of these.
function findDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  const file = process.env.DATABASE_URL?.match(/^file:(\/.+)$/)?.[1];
  if (file) return dirname(file);
  let dir = process.cwd();
  while (!existsSync(join(dir, '.git')) && dirname(dir) !== dir) dir = dirname(dir);
  return join(existsSync(join(dir, '.git')) ? dir : process.cwd(), 'data');
}

/** Holds the session secret. */
export const dataDir = findDataDir();
mkdirSync(dataDir, { recursive: true });
