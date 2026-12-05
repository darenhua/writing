import { Mastra } from '@mastra/core/mastra';
import { bridge } from './mcp/bridge';

export const mastra = new Mastra({
  mcpServers: { bridge },
  // Production binds 127.0.0.1 behind Caddy; HOST and PORT come from the environment.
  server: { host: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT) || 4111 },
});
