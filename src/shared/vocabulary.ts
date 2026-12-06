// Names shared by the database, the API and the frontend. Plain constants, no
// dependencies, so the frontend bundle can import them.

export const FIELDS = ['ideal_user', 'user_objective', 'problem', 'solution', 'subproblems'] as const;
export type Field = (typeof FIELDS)[number];

export const FIELD_LABELS: Record<Field, string> = {
  ideal_user: 'Ideal user',
  user_objective: 'User objective',
  problem: 'Problem',
  solution: 'Solution',
  subproblems: 'Subproblems',
};

export const CLARIFICATION_STATUSES = ['researching', 'needs_answers', 'complete', 'failed'] as const;
export const RESEARCH_STATUSES = ['running', 'waiting', 'done', 'failed'] as const;
export const EVENT_ACTORS = ['agent', 'user_agent', 'system'] as const;
export const EVENT_KINDS = ['reasoning', 'text', 'tool_call', 'tool_result', 'question', 'answer'] as const;
export const TURN_STATUSES = ['queued', 'running', 'done', 'failed'] as const;

/**
 * How a research run gets answers. interactive: the plugin's clarifier subagent answers
 * the agent's questions through the CLI. autonomous: the MCP tool clarify_project hands
 * over the context once and nobody answers; the agent must finish on its own.
 */
export const RESEARCH_MODES = ['interactive', 'autonomous'] as const;
