import type { HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { MCPServer } from '@mastra/mcp';
import type { Context } from 'hono';
import { setRequestAuthFromHeader } from './identity';
import { clarifyProject, getClarification, listClarificationsTool, whoami } from './tools';

export const MCP_PATH = '/mcp';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'Writing Bridge',
  version: '0.4.0',
  description: "Bridge between a Claude Code session and the writing server's research agent",
  instructions:
    "clarify_project starts a clarification of the user's project in the background and returns a story link at once. Give the user the link and carry on; don't wait or poll. For the interactive version, where the research agent's questions are answered from the user's real conversation, use the writing plugin's /writing:clarify.",
  tools: {
    whoami,
    clarify_project: clarifyProject,
    get_clarification: getClarification,
    list_clarifications: listClarificationsTool,
  },
  // Also serve 2025-era clients (MCP Inspector, VS Code, Cursor) without sessions.
  legacy: 'stateless',
});

/** Hono handler for the Streamable HTTP endpoint: hands the raw Node request to the MCP server. */
export async function handleMcp(c: Context<{ Bindings: HttpBindings }>) {
  const req = c.env.incoming;
  setRequestAuthFromHeader(req);
  await bridge.startHTTP({ url: new URL(c.req.url), httpPath: MCP_PATH, req, res: c.env.outgoing });
  return RESPONSE_ALREADY_SENT;
}
