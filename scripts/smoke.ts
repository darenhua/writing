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

// 6. whoami returns a sign-in link to the dashboard.
assert.match(a.dashboard_url, /\/login\?username=alice-/);

// ---- Dashboard: username login with a signed session cookie ----
const base = url.origin;
const noFollow = { redirect: 'manual' as const };
const cookieFrom = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];

// 7. Signed out, a dashboard page redirects to /login and back to that page afterwards.
let r = await fetch(`${base}/research`, noFollow);
assert.equal(r.status, 303);
assert.equal(r.headers.get('location'), '/login?next=%2Fresearch');
// The old /dashboard URL points at /stories.
r = await fetch(`${base}/dashboard`, noFollow);
assert.match(r.headers.get('location') ?? '', /\/stories$/);

// 8. A bad username is rejected.
r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ username: 'a b' }), ...noFollow });
assert.equal(r.status, 400);

// 9. Logging in with the MCP user's name opens that account, case-insensitively.
r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ username: `Alice-${suffix}` }), ...noFollow });
assert.equal(r.status, 303);
const cookie = cookieFrom(r);
assert.match(cookie, /^writing_session=/);
const html = await (await fetch(`${base}/stories`, { headers: { cookie } })).text();
assert.match(html, new RegExp(`class="who">alice-${suffix}<`));
assert.match(html, /action="\/logout"/);
assert.match(html, /href="\/research"/);
console.log('dashboard login -> same account as MCP user');

// 10. The sign-in link from whoami works in one click.
r = await fetch(a.dashboard_url, noFollow);
assert.equal(r.status, 303);
assert.match(cookieFrom(r), /^writing_session=/);

// 11. Redirects never leave the site.
r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ username: `alice-${suffix}`, next: 'https://evil.example' }), ...noFollow });
assert.match(r.headers.get('location') ?? '', /^\/stories$/);

// 12. A forged cookie is refused.
r = await fetch(`${base}/stories`, { headers: { cookie: `writing_session=${a.user_id}.forged` }, ...noFollow });
assert.equal(r.status, 303);

// 13. Logging out clears the session.
r = await fetch(`${base}/logout`, { method: 'POST', headers: { cookie }, ...noFollow });
assert.match(r.headers.get('set-cookie') ?? '', /writing_session=;/);
assert.equal(r.headers.get('location'), '/login');
console.log('redirects, forged cookie and logout checked');

// ---- CLI API: same username, separate entry point ----
r = await fetch(`${base}/v1/whoami`);
assert.equal(r.status, 401);
r = await fetch(`${base}/v1/whoami`, { headers: { 'X-Username': `ALICE-${suffix}` } });
assert.equal((await r.json()).user_id, a.user_id);
r = await fetch(`${base}/v1/research/999999`, { headers: { 'X-Username': `alice-${suffix}` } });
assert.equal(r.status, 404);
console.log('CLI API: 401 without a username, same account with one, 404 for unknown runs');

console.log('\nauth smoke test passed');
