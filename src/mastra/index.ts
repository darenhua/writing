import { Mastra } from '@mastra/core/mastra';
import { clarifier } from './agent/clarifier';
import { dashboardRoutes } from './dashboard/routes';
import { evidenceRoute } from './evidence-route';
import { setRequestAuthFromHeader } from './identity';
import { bridge } from './mcp/bridge';

export const mastra = new Mastra({
  agents: { clarifier },
  mcpServers: { bridge },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.PORT) || 4111,
    mcpOptions: { setRequestAuth: setRequestAuthFromHeader },
    apiRoutes: [...dashboardRoutes, evidenceRoute],
  },
});
