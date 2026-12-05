import { Mastra } from '@mastra/core/mastra';
import { bridge } from './mcp/bridge';

export const mastra = new Mastra({
  mcpServers: { bridge },
  server: { host: '127.0.0.1', port: Number(process.env.PORT) || 4111 },
});
