import { Mastra } from '@mastra/core/mastra';
import { clarifier } from './agent/clarifier';

// Mastra Studio, the admin view of the research agent: `npm run studio` in dev,
// the `dashboard` server in production. It serves no MCP or user routes (the
// backend in src/server.ts does) and runs no queued turns.
export const mastra = new Mastra({
  agents: { clarifier },
  server: {
    // Production binds 127.0.0.1 behind Caddy; HOST and PORT come from the environment.
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 4113,
  },
});
