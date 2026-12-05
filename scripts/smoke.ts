// Smoke test for the auth flow. Run it against a running server.
// Usage: npx tsx scripts/smoke.ts [url]
import { MCPClient } from '@mastra/mcp';
import assert from 'node:assert/strict';

const url = new URL(process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? 4111}/api/mcp/bridge/mcp`);
const suffix = Date.now().toString(36);

async function whoami(headers: Record<string, string>, args: Record<string, unknown> = {}) {
  const client = new MCPClient({ id: `smoke-${Math.random()}`, servers: { bridge: { url, requestInit: { headers } } } });
  try {
    const tools = await client.listTools();
    return (await tools['bridge_whoami'].execute!(args as any, {} as any)) as any;
  } finally {
    await client.disconnect();
  }
}

// 1. Header identifies the user and creates them on first use.
const a = await whoami({ 'X-Username': `alice-${suffix}` });
assert.equal(a.username, `alice-${suffix}`);
assert.equal(a.source, 'header');
console.log('header   ->', a);

// 2. Same username again returns the same user (case-insensitive).
const a2 = await whoami({ 'X-Username': `ALICE-${suffix}` });
assert.equal(a2.user_id, a.user_id);
console.log('repeat   -> same user_id', a2.user_id);

// 3. Argument works when there is no header.
const b = await whoami({}, { username: `bob-${suffix}` });
assert.equal(b.source, 'argument');
assert.notEqual(b.user_id, a.user_id);
console.log('argument ->', b);

// 4. Header wins over the argument.
const c = await whoami({ 'X-Username': `alice-${suffix}` }, { username: `bob-${suffix}` });
assert.equal(c.user_id, a.user_id);
console.log('header beats argument -> user_id', c.user_id);

// 5. Neither header nor argument is an error that tells Claude what to do.
const none = await whoami({}).catch((e) => e);
const text = JSON.stringify(none?.message ?? none);
assert.match(text, /No username/);
console.log('no identity -> error:', text.slice(0, 120));

console.log('\nauth smoke test passed');
