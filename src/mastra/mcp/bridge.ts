import { MCPServer } from '@mastra/mcp';
import { clarifyProject, getClarificationTool, listClarificationsTool } from '../tools/clarifications';
import { whoami } from '../tools/whoami';

export const bridge = new MCPServer({
  id: 'bridge',
  name: 'Writing Bridge',
  version: '0.3.0',
  description: "Starts clarifications of the user's project on the writing server; results appear on the user's dashboard",
  instructions:
    "clarify_project returns at once and works in the background. Give the user the story_url it returns and carry on; don't wait or poll. For a back-and-forth clarification that reads the user's chat and reports back, use the writing plugin's /writing:clarify instead.",
  tools: {
    whoami,
    clarify_project: clarifyProject,
    get_clarification: getClarificationTool,
    list_clarifications: listClarificationsTool,
  },
  // Also serve 2025-era clients (MCP Inspector, VS Code, Cursor) without sessions.
  legacy: 'stateless',
});
