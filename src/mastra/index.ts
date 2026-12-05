import { Mastra } from '@mastra/core/mastra';
import { dashboardRoutes } from './dashboard/routes';
import { setRequestAuthFromHeader } from './identity';
import { bridge } from './mcp/bridge';

export const mastra = new Mastra({
  mcpServers: { bridge },
  server: {
    // Production binds 127.0.0.1 behind Caddy; HOST and PORT come from the environment.
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 4111,
    // The X-Username header (set by the Claude Code plugin) becomes MCP authInfo.
    mcpOptions: { setRequestAuth: setRequestAuthFromHeader },
    apiRoutes: dashboardRoutes,
  },
});
