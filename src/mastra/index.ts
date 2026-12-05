import { Mastra } from '@mastra/core/mastra';
import { clarifier } from './agent/clarifier';
import { dashboardRoutes } from './dashboard/routes';
import { cliRoutes } from './cli-routes';
import { evidenceRoute } from './evidence-route';
import { setRequestAuthFromHeader } from './identity';
import { bridge } from './mcp/bridge';

export const mastra = new Mastra({
  agents: { clarifier },
  mcpServers: { bridge },
  server: {
    // Production binds 127.0.0.1 behind Caddy; HOST and PORT come from the environment.
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 4111,
    mcpOptions: { setRequestAuth: setRequestAuthFromHeader },
    apiRoutes: [...dashboardRoutes, evidenceRoute, ...cliRoutes],
  },
});
