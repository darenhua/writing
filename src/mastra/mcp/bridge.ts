import { MCPServer } from '@mastra/mcp';
import {
  getClarificationTool,
  listClarificationsTool,
  replyToResearch,
  startClarification,
} from '../tools/clarifications';
import { whoami } from '../tools/whoami';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'Writing Bridge',
  version: '0.2.0',
  description: "Bridge between a Claude Code session and the writing server's research agent",
  instructions:
    "Clarifications are long back-and-forths with a research agent. Run them in a subagent (the writing plugin's `clarifier`), not in the main conversation.",
  tools: {
    whoami,
    start_clarification: startClarification,
    reply_to_research: replyToResearch,
    get_clarification: getClarificationTool,
    list_clarifications: listClarificationsTool,
  },
  // Also serve 2025-era clients (MCP Inspector, VS Code, Cursor) without sessions.
  legacy: 'stateless',
});
