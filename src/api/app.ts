import type { HttpBindings } from '@hono/node-server';
import { Hono } from 'hono';
import { API_PREFIX } from '../shared/api';
import { MCP_PATH, handleMcp } from '../mcp/server';
import { cliRoutes } from './cli';
import { v1Routes } from './v1';

/**
 * The backend's HTTP surface: the MCP endpoint, the REST API (with the CLI's
 * routes under /api/v1/cli) and /health.
 * Production publishes /mcp on the mcp hostname and /api/* through the web
 * frontend's hostname (pdev-app.json).
 */
export function createApp() {
  const app = new Hono<{ Bindings: HttpBindings }>();
  app.get('/health', (c) => c.json({ ok: true }));
  app.all(MCP_PATH, handleMcp);
  // Before v1: the CLI routes sign in by X-Username, not by v1's session cookie.
  app.route(`${API_PREFIX}/cli`, cliRoutes());
  app.route(API_PREFIX, v1Routes());
  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((err, c) => {
    console.error(`${c.req.method} ${c.req.path}:`, err);
    return c.json({ error: 'Internal error' }, 500);
  });
  return app;
}
