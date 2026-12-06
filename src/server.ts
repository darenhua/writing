import { serve } from '@hono/node-server';
import { createApp } from './api/app';
import { PORT } from './config';
import { closeDatabase, ready, startDueJobs } from './domain';
import { runTurn } from './mastra/agent/run';
import { startTurnWorker } from './worker';

// The backend: one process that serves the MCP endpoint and the REST API and
// runs the research agent's queued turns. Migrations run first; if they fail
// the process exits before listening, so a deploy's health check fails and
// deploy-app rolls back.

try {
  await ready();
} catch (err) {
  console.error('Database migration failed:', err);
  process.exit(1);
}

const worker = startTurnWorker({ run: ({ research, userId }) => runTurn(userId, research) });
// Learning jobs start by themselves when their countdown runs out (REFLECT_AUTO_JOBS=off disables).
const jobsTimer =
  process.env.REFLECT_AUTO_JOBS === 'off'
    ? undefined
    : setInterval(() => void startDueJobs().catch((err) => console.error('[jobs] auto-start:', err)), 15_000);
const host = process.env.HOST || '127.0.0.1';
const server = serve({ fetch: createApp().fetch, port: PORT, hostname: host }, (info) =>
  console.log(`writing backend on http://${host}:${info.port} (MCP /mcp, REST /api/v1, worker ${worker.id})`),
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: stopping`);
  server.close();
  if (jobsTimer) clearInterval(jobsTimer);
  await worker.stop();
  await closeDatabase();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
