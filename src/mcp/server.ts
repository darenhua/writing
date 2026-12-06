import type { HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { MCPServer } from '@mastra/mcp';
import type { Context } from 'hono';
import { setRequestAuthFromHeader } from './identity';
import {
  getClarification,
  listClarificationsTool,
  replyToResearch,
  startClarification,
  waitForResearch,
  whoami,
} from './tools';

export const MCP_PATH = '/mcp';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'Writing Bridge',
  version: '0.3.0',
  description: "Bridge between a Claude Code session and the writing server's research agent",
  instructions:
    "Clarifications are long back-and-forths with a research agent. Run them in a subagent (the writing plugin's `clarifier`), not in the main conversation. start_clarification and reply_to_research return at once; wait_for_research returns the agent's questions or report.",
  tools: {
    whoami,
    start_clarification: startClarification,
    wait_for_research: waitForResearch,
    reply_to_research: replyToResearch,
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
