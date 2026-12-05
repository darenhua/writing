import { MCPServer } from '@mastra/mcp';
import { hello } from '../tools/hello';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'My Bridge',
  version: '1.0.0',
  description: 'Hello world MCP server',
  tools: { hello },
  // Also serve 2025-era clients (MCP Inspector, VS Code, Cursor) without sessions.
  legacy: 'stateless',
});
