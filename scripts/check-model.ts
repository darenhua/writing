// Checks the research loop's model (MASTER_MODEL) with one real call through the project's code path.
// Usage: npx tsx --env-file=.env scripts/check-model.ts
import { Agent } from '@mastra/core/agent';
import { MASTER_MODEL } from '../src/mastra/agent/clarifier';
import { loopModels, loopProviderOptions, onModelCall } from '../src/mastra/agent/model';

const served: string[] = [];
onModelCall((c) => served.push(`${c.model} ${c.error ? `failed after ${c.firstChunkMs} ms (${c.error})` : `answered, first output ${c.firstChunkMs} ms`}`));
const agent = new Agent({ id: 'check', name: 'check', instructions: 'Answer tersely.', model: loopModels() as any });
const t0 = Date.now();
const r: any = await agent.generate('What is 17*3? Just the number.', { providerOptions: loopProviderOptions() } as any);
console.log(`model: ${MASTER_MODEL}${served.length ? `, requests: ${served.join('; ')}` : ''}`);
console.log(`answer: ${JSON.stringify(r.text)} (${Date.now() - t0} ms)`);
console.log(`thought summary returned: ${Boolean((r.reasoningText ?? '').trim())}`);
if (r.text.trim() !== '51') process.exit(1);
process.exit(0);
