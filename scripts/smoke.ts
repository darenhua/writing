// Smoke test: connects to the running server and calls `hello`.
// Usage: npx tsx scripts/smoke.ts [url]
import { MCPClient } from '@mastra/mcp';

const url = process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? 4111}/api/mcp/bridge/mcp`;
const client = new MCPClient({ servers: { bridge: { url: new URL(url) } } });
const tools = await client.listTools();
console.log('tools:', Object.keys(tools));
console.log('result:', JSON.stringify(await tools['bridge_hello'].execute!({ name: 'Daren' } as any, {} as any)));
await client.disconnect();
