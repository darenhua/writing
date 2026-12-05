import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

export const hello = createTool({
  id: 'hello',
  description: 'Says hello to someone.',
  inputSchema: z.object({ name: z.string().default('world') }),
  outputSchema: z.object({ message: z.string() }),
  execute: async ({ name }) => ({ message: `Hello, ${name}!` }),
});
