// Smoke test for the auth flow over MCP and the REST API. Run it against a running backend.
// Usage: npx tsx scripts/smoke.ts [mcp-url]
import { MCPClient } from '@mastra/mcp';
import assert from 'node:assert/strict';

const url = new URL(process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? 4111}/mcp`);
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
assert.match(a.dashboard_url, /\/api\/v1\/login\?username=alice-/);

// ---- REST API: username login with a signed session cookie ----
const api = `${url.origin}/api/v1`;
const noFollow = { redirect: 'manual' as const };
const cookieFrom = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${api}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...noFollow });

// 7. Signed out, the API answers 401.
let r = await fetch(`${api}/me`);
assert.equal(r.status, 401);

// 8. A bad username is rejected.
r = await post('/login', { username: 'a b' });
assert.equal(r.status, 400);

// 9. Logging in with the MCP user's name opens that account, case-insensitively.
r = await post('/login', { username: `Alice-${suffix}` });
assert.equal(r.status, 200);
const cookie = cookieFrom(r);
assert.match(cookie, /^writing_session=/);
const me: any = await (await fetch(`${api}/me`, { headers: { cookie } })).json();
assert.equal(me.user.id, a.user_id);
const list: any = await (await fetch(`${api}/clarifications`, { headers: { cookie } })).json();
assert.ok(Array.isArray(list.clarifications));
console.log('api login -> same account as MCP user');

// 10. The sign-in link from whoami works in one click.
r = await fetch(a.dashboard_url.replace(/^https?:\/\/[^/]+/, url.origin), noFollow);
assert.equal(r.status, 303);
assert.equal(r.headers.get('location'), '/stories');
assert.match(cookieFrom(r), /^writing_session=/);

// 11. Redirects never leave the site.
r = await fetch(`${api}/login?username=alice-${suffix}&next=${encodeURIComponent('https://evil.example')}`, noFollow);
assert.equal(r.headers.get('location'), '/stories');
r = await fetch(`${api}/login?username=alice-${suffix}&next=${encodeURIComponent('/research/7?field=problem')}`, noFollow);
assert.equal(r.headers.get('location'), '/stories', 'a query string is not a dashboard path');
r = await fetch(`${api}/login?username=alice-${suffix}&next=${encodeURIComponent('/research/7')}`, noFollow);
assert.equal(r.headers.get('location'), '/research/7');

// 12. The Research page's API: a list, and 404 for a run that isn't yours.
const runs: any = await (await fetch(`${api}/research`, { headers: { cookie } })).json();
assert.ok(Array.isArray(runs.runs));
r = await fetch(`${api}/research/999999`, { headers: { cookie } });
assert.equal(r.status, 404);

// 13. The CLI's API signs in by X-Username (the same account), never by cookie.
r = await fetch(`${api}/cli/whoami`, { headers: { cookie } });
assert.equal(r.status, 401);
r = await fetch(`${api}/cli/whoami`, { headers: { 'X-Username': 'a b' } });
assert.equal(r.status, 400);
const cliMe: any = await (await fetch(`${api}/cli/whoami`, { headers: { 'X-Username': `alice-${suffix}` } })).json();
assert.equal(cliMe.user_id, a.user_id);
r = await fetch(`${api}/cli/research/999999`, { headers: { 'X-Username': `alice-${suffix}` } });
assert.equal(r.status, 404);
console.log('research API and CLI API checked');

// 14. A forged cookie is refused.
r = await fetch(`${api}/me`, { headers: { cookie: `writing_session=${a.user_id}.forged` } });
assert.equal(r.status, 401);

// 15. Logging out clears the session.
r = await post('/logout', {}, { cookie });
assert.equal(r.status, 204);
assert.match(r.headers.get('set-cookie') ?? '', /writing_session=;/);
console.log('redirects, forged cookie and logout checked');

console.log('\nauth smoke test passed');
