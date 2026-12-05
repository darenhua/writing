import { MCPServer } from '@mastra/mcp';
import { whoami } from '../tools/whoami';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'Writing Bridge',
  version: '0.1.0',
  description: 'Bridge between a Claude Code session and the writing server',
  tools: { whoami },
  // Also serve 2025-era clients (MCP Inspector, VS Code, Cursor) without sessions.
  legacy: 'stateless',
});
