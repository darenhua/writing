// Runs both clarification paths with a scripted fake model: the backend's HTTP
// app on an ephemeral port and its turn worker.
//  - interactive: the plugin's real writing-chat CLI against /api/v1/cli (start
//    and reply return at once, status --wait returns the questions and then the
//    report), with evidence, the trace, statuses and user isolation.
//  - autonomous: a real MCP client calls clarify_project, which returns at once;
//    the run then completes with no further calls and refuses answers.
// In a throwaway database. No API key or server needed.
// Usage: npm run test:agent   (needs the local Postgres: npm run db:up)
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { withTestDatabase } from './test-db';

const MODEL_DELAY_MS = 1200;

await withTestDatabase(async () => {
const { setClarifierModelForTests } = await import('../src/mastra/agent/clarifier');
const db = await import('../src/domain');

// ---- scripted model (AI SDK LanguageModelV2) ----
let callId = 0;
type Part = Record<string, unknown>;
const text = (t: string): Part[] => [
  { type: 'text-start', id: 't' },
  { type: 'text-delta', id: 't', delta: t },
  { type: 'text-end', id: 't' },
];
const reasoning = (t: string): Part[] => [
  { type: 'reasoning-start', id: 'r' },
  { type: 'reasoning-delta', id: 'r', delta: t },
  { type: 'reasoning-end', id: 'r' },
];
const call = (toolName: string, input: unknown): Part => ({
  type: 'tool-call',
  toolCallId: `call_${++callId}`,
  toolName,
  input: JSON.stringify(input),
});

function script(prompt: any[]): { parts: Part[]; finish: 'tool-calls' | 'stop' } {
  const userText = prompt.filter((m) => m.role === 'user').flatMap((m) => m.content).map((c: any) => c.text ?? '').join('\n');
  // Tool results since the last user message = how far into this turn we are.
  const lastUser = prompt.map((m) => m.role).lastIndexOf('user');
  const toolMsgs = prompt.slice(lastUser).filter((m) => m.role === 'tool').length;
  const firstTurn = userText.includes('Rounds of questions used: 0');
  if (firstTurn) {
    // The clarify-project guide is in the instructions, so the first response asks right away.
    if (toolMsgs === 0)
      return {
        parts: [
          ...reasoning('The brief names the project but not who it is for.'),
          ...text('I know what it does, not who it serves. Asking.'),
          call('ask_user_agent', {
            questions: [
              { question: 'Who did the user say this is for?', field: 'ideal_user' },
              { question: 'Did any decision change along the way?' },
            ],
          }),
        ],
        finish: 'tool-calls',
      };
    return { parts: text('Waiting for answers.'), finish: 'stop' };
  }
  if (toolMsgs === 0)
    return { parts: [...text('Enough gathered. Asking the advisor to organize it.'), call('consult_advisor', {})], finish: 'tool-calls' };
  if (toolMsgs === 1)
    return {
      parts: [
        ...text('The advice matches the answers; saving all five fields.'),
        call('set_title', { title: 'Pitch Mirror' }),
        call('write_field', { field: 'ideal_user', value: 'First-time hackathon participants.', why: 'answer #1 + quote' }),
        call('write_field', { field: 'user_objective', value: 'Explain their project clearly.', why: 'brief' }),
        call('write_field', { field: 'problem', value: 'Their thinking is scattered across a long chat.', why: 'brief' }),
        call('write_field', { field: 'solution', value: 'Mirror the chat back as five fields.', why: 'answer #2' }),
        call('write_field', { field: 'subproblems', value: '1. Find the decisions\n2. Drop superseded ideas', why: 'answer #2' }),
      ],
      finish: 'tool-calls',
    };
  if (toolMsgs === 2) return { parts: [call('skill', { name: 'present-clarification' })], finish: 'tool-calls' };
  if (toolMsgs === 3)
    return {
      parts: [call('complete', { report: '## Pitch Mirror\n\n| | |\n|---|---|\n| **Ideal user** | First-timers |' })],
      finish: 'tool-calls',
    };
  return { parts: text('Done.'), finish: 'stop' };
}

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const fakeModel = {
  specificationVersion: 'v2',
  provider: 'mock',
  modelId: 'scripted',
  supportedUrls: {},
  async doGenerate(options: any) {
    const { parts, finish } = script(options.prompt);
    const content: Part[] = [];
    for (const p of parts) {
      if (p.type === 'text-delta') content.push({ type: 'text', text: p.delta });
      else if (p.type === 'reasoning-delta') content.push({ type: 'reasoning', text: p.delta });
      else if (p.type === 'tool-call') content.push(p);
    }
    return { content, finishReason: finish, usage, warnings: [] };
  },
  async doStream(options: any) {
    // Slow on purpose: the MCP calls must return before a turn's model call does.
    await new Promise((r) => setTimeout(r, MODEL_DELAY_MS));
    const { parts, finish } = script(options.prompt);
    const all = [{ type: 'stream-start', warnings: [] }, ...parts, { type: 'finish', finishReason: finish, usage }];
    return {
      stream: new ReadableStream({
        start(controller) {
          for (const p of all) controller.enqueue(p);
          controller.close();
        },
      }),
    };
  },
};
setClarifierModelForTests(fakeModel);

// The advisor: one scripted answer, with a thought summary.
const { setAdvisorModelForTests } = await import('../src/mastra/agent/advisor');
let advisorPrompt = '';
const advisorParts = [...reasoning('Answer #1 settles the user; #2 shows the pitch deck was dropped.'), ...text('## Fields\n- ideal_user: First-time hackathon participants.')];
setAdvisorModelForTests({
  ...fakeModel,
  modelId: 'scripted-advisor',
  async doGenerate(options: any) {
    advisorPrompt = JSON.stringify(options.prompt);
    return { content: [{ type: 'reasoning', text: advisorParts[1].delta }, { type: 'text', text: advisorParts[4].delta }], finishReason: 'stop', usage, warnings: [] };
  },
  async doStream(options: any) {
    advisorPrompt = JSON.stringify(options.prompt);
    const all = [{ type: 'stream-start', warnings: [] }, ...advisorParts, { type: 'finish', finishReason: 'stop', usage }];
    return { stream: new ReadableStream({ start(c) { for (const p of all) c.enqueue(p); c.close(); } }) };
  },
});

// ---- the backend, in-process ----
const { serve } = await import('@hono/node-server');
const { createApp } = await import('../src/api/app');
const { startTurnWorker } = await import('../src/worker');
const { runTurn } = await import('../src/mastra/agent/run');
const { MCPClient } = await import('@mastra/mcp');

const server = serve({ fetch: createApp().fetch, port: 0, hostname: '127.0.0.1' });
await once(server, 'listening');
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.PUBLIC_URL = origin; // the evidence upload URL; in production the frontend proxies /api
const worker = startTurnWorker({ run: ({ research, userId }) => runTurn(userId, research), pollMs: 200, log: () => {} });

function mcp(username: string) {
  const client = new MCPClient({
    id: `mock-${username}`,
    servers: { w: { url: new URL(`${origin}/mcp`), requestInit: { headers: { 'X-Username': username } } } },
  });
  const call = async (tool: string, args: Record<string, unknown>): Promise<any> => {
    const tools = await client.listTools();
    const r: any = await tools[`w_${tool}`].execute!(args as any, {} as any);
    const text = r?.content?.[0]?.text;
    if (r?.isError) throw new Error(text ?? JSON.stringify(r));
    return text !== undefined ? JSON.parse(text) : r;
  };
  return { call, listTools: () => client.listTools(), close: () => client.disconnect() };
}
const timed = async <T>(p: Promise<T>): Promise<[T, number]> => {
  const t0 = Date.now();
  const v = await p;
  return [v, Date.now() - t0];
};

// The plugin's CLI, run as the clarifier subagent runs it.
const { execFile } = await import('node:child_process');
const CLI = new URL('../plugin/bin/writing-chat', import.meta.url).pathname;
function cli(username: string, ...args: string[]): Promise<any> {
  return new Promise((resolve, reject) =>
    execFile('node', [CLI, ...args, '--json', '--server', origin, '--username', username], { timeout: 60_000 }, (err, stdout, stderr) =>
      err ? reject(new Error(`writing-chat ${args[0]}: ${stderr || err.message}`)) : resolve(JSON.parse(stdout)),
    ),
  );
}
/** A raw call to the CLI's API, for the cases the CLI itself turns into an exit code. */
const cliApi = (username: string, method: string, route: string, body?: unknown) =>
  fetch(`${origin}/api/v1/cli${route}`, {
    method,
    headers: { 'X-Username': username, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const me = mcp('mocktest');
try {
  // ---- interactive: plugin -> writing-chat -> /api/v1/cli ----

  const who = await cli('mocktest', 'whoami');
  assert.equal(who.username, 'mocktest');
  assert.equal((await cliApi('', 'GET', '/whoami')).status, 401, 'the CLI API needs a username');

  // start returns before the agent's (slow) first model call finishes.
  const [start, startMs] = await timed(
    cli('mocktest', 'start', '--title', 'Working title', '--brief', 'A tool that mirrors a hackathon chat back as five fields.', '--no-wait'),
  );
  console.log(`start -> ${start.status} in ${startMs} ms`);
  assert.equal(start.status, 'running');
  assert.ok(start.research_id && start.story_id);
  const early = await cli('mocktest', 'status', String(start.research_id));
  assert.equal(early.status, 'running');

  const asked = await cli('mocktest', 'status', String(start.research_id), '--wait');
  console.log('status ->', asked.status, asked.questions);
  assert.equal(asked.status, 'needs_answers');
  assert.equal(asked.mode, 'interactive');
  assert.equal(asked.questions.length, 2);
  assert.ok(asked.evidence_upload?.token);
  assert.match(asked.story_url, new RegExp(`next=${encodeURIComponent(`/stories/${start.story_id}`)}`));

  // The CLI's attach reads the message from a Claude Code transcript and uploads it verbatim.
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const projectDir = mkdtempSync(`${tmpdir()}/writing-mock-`);
  const said = 'it is for people at their first hackathon';
  writeFileSync(
    `${projectDir}/s1.jsonl`,
    JSON.stringify({ type: 'user', sessionId: 's1', uuid: 'u-1', timestamp: '2026-12-05T10:00:00Z', message: { role: 'user', content: said } }) + '\n',
  );
  const attached = await cli('mocktest', 'attach', '--research', String(start.research_id), '--project-dir', projectDir, '--session', 's1', 'u-1');
  const ev = attached.evidence ?? attached;
  assert.ok(ev[0]?.id, `attach returned evidence: ${JSON.stringify(attached)}`);
  // Uploading needs the run's token, not a username.
  const forged = await fetch(asked.evidence_upload.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'nope', messages: [{ session_id: 's1', message_uuid: 'u-2', message_role: 'user', content: 'x' }] }),
  });
  assert.equal(forged.status, 401);

  const answers = [
    { question_id: asked.questions[0].id, answer: 'First-time hackathon participants.', evidence_ids: [ev[0].id] },
    { question_id: asked.questions[1].id, answer: 'They dropped the pitch-deck idea for now.', evidence_ids: [ev[0].id] },
  ];
  const [reply, replyMs] = await timed(cli('mocktest', 'reply', String(start.research_id), '--answers', JSON.stringify(answers), '--no-wait'));
  console.log(`reply -> ${reply.status} in ${replyMs} ms`);
  assert.equal(reply.status, 'running');

  // A second reply while the turn runs is refused, and another user can't see the run.
  const again = await cliApi('mocktest', 'POST', `/research/${start.research_id}/answers`, { answers: [{ question_id: 1, answer: 'x' }] });
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /still working/);
  assert.equal((await cliApi('intruder', 'GET', `/research/${start.research_id}`)).status, 404);
  assert.equal((await cliApi('intruder', 'POST', `/research/${start.research_id}/answers`, { answers })).status, 404);

  const done = await cli('mocktest', 'status', String(start.research_id), '--wait');
  console.log('status ->', done.status);
  assert.equal(done.status, 'complete', JSON.stringify(done));
  assert.match(done.report, /Pitch Mirror/);
  // Answering a finished run is refused.
  assert.equal((await cliApi('mocktest', 'POST', `/research/${start.research_id}/answers`, { answers })).status, 409);
  start.clarification_id = start.story_id;

  const user = await db.getOrCreateUser('mocktest');
  const detail = (await db.getClarificationDetail(user.id, start.clarification_id))!;
  assert.equal(detail.clarification.title, 'Pitch Mirror');
  assert.equal(detail.clarification.status, 'complete');
  for (const f of db.FIELDS) assert.ok(detail.clarification[f], `field ${f} saved`);
  const log = detail.logs[0];
  console.log('\ntrace:');
  for (const e of log.events) console.log(`  ${String(e.seq).padStart(2)} ${e.actor.padEnd(10)} ${e.kind.padEnd(11)} ${e.field ?? ''} ${e.content.slice(0, 60)}`);
  const kinds = new Set(log.events.map((e) => `${e.actor}:${e.kind}`));
  for (const k of ['user_agent:answer', 'agent:reasoning', 'agent:text', 'agent:tool_call', 'agent:tool_result', 'agent:question'])
    assert.ok(kinds.has(k), `trace has ${k}`);
  // The same message can back two answers: both keep the quote.
  const answerIds = log.events.filter((e) => e.actor === 'user_agent' && e.seq > 1).map((e) => e.id);
  for (const id of answerIds) {
    assert.ok(log.evidence.some((e) => e.id === ev[0].id && e.event_id === id), `answer ${id} keeps its evidence`);
  }
  assert.equal(log.research.status, 'done');

  // clarify-project is in the instructions; present-clarification is loaded with the skill tool.
  const skillResults = log.events.filter((e) => e.kind === 'tool_result' && JSON.parse(e.data!).name === 'skill').map((e) => e.data!);
  assert.equal(skillResults.length, 1, 'one skill load');
  assert.ok(skillResults[0].includes('Present a clarification'), 'present-clarification instructions loaded');

  // The advisor got the whole log (answers and quotes) and its advice + thought summary are in the trace.
  assert.ok(advisorPrompt.includes('First-time hackathon participants.') && advisorPrompt.includes('first hackathon'), 'advisor saw answers and quotes');
  assert.ok(log.evidence.some((e) => e.content === said), 'the quote is stored verbatim');
  const advice = log.events.find((e) => e.kind === 'tool_result' && JSON.parse(e.data!).name === 'consult_advisor');
  assert.ok(advice, 'advisor result logged');
  const adviceData = JSON.parse(advice!.data!).result;
  assert.match(adviceData.advice, /## Fields/);
  assert.match(adviceData.advisor_reasoning, /pitch deck was dropped/);

  // ask_user_agent refuses once all rounds are used.
  const { askUserAgent, CTX, MAX_ROUNDS } = await import('../src/mastra/agent/tools');
  const { RequestContext } = await import('@mastra/core/request-context');
  const c2 = await db.createClarification(user.id, 'Round limit');
  const r2 = await db.createResearch(c2.id);
  for (let i = 0; i < MAX_ROUNDS; i++) await db.appendEvent(r2.id, { actor: 'agent', kind: 'tool_call', content: 'ask_user_agent', data: { name: 'ask_user_agent', args: {} } });
  const rc = new RequestContext();
  rc.set(CTX.userId, user.id);
  rc.set(CTX.clarificationId, c2.id);
  rc.set(CTX.researchId, r2.id);
  const limited: any = await askUserAgent.execute!({ questions: [{ question: 'one more?' }] } as any, { requestContext: rc } as any).catch((e: Error) => e);
  assert.match(String(limited?.message ?? JSON.stringify(limited)), /No questions left/, 'round limit enforced');

  // ---- autonomous: MCP clarify_project, fire and forget ----

  const toolNames = Object.keys(await me.listTools());
  assert.ok(toolNames.includes('w_clarify_project'), 'clarify_project is served');
  for (const gone of ['start_clarification', 'wait_for_research', 'reply_to_research']) {
    assert.ok(!toolNames.includes(`w_${gone}`), `${gone} is no longer an MCP tool`);
  }
  const [fired, firedMs] = await timed(
    me.call('clarify_project', { title: 'Mirror', context: 'The user wants a tool that mirrors a hackathon chat back as five fields, for first-timers.' }),
  );
  console.log(`clarify_project -> ${fired.status} in ${firedMs} ms`);
  assert.equal(fired.status, 'started');
  assert.ok(firedMs < 1000, `clarify_project took ${firedMs} ms`);
  assert.match(fired.story_url, new RegExp(encodeURIComponent(`/stories/${fired.story_id}`)));

  // Nobody answers an autonomous run.
  const refused = await cliApi('mocktest', 'POST', `/research/${fired.research_id}/answers`, { answers: [{ question_id: 1, answer: 'x' }] });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /autonomous/);

  // It completes with no further calls (status here only observes it).
  const auto = await db.waitForResearch(user.id, fired.research_id, 30_000);
  assert.equal(auto.outcome.status, 'complete', JSON.stringify(auto.outcome));
  const autoLog = (await db.getResearchLog(fired.research_id))!;
  assert.equal(autoLog.research.mode, 'autonomous');
  assert.ok(!autoLog.events.some((e) => e.kind === 'question'), 'an autonomous run asks no questions');

  // ask_user_agent refuses in an autonomous run.
  const c3 = await db.createClarification(user.id, 'Autonomous');
  const r3 = await db.createResearch(c3.id, { mode: 'autonomous' });
  const rc3 = new RequestContext();
  rc3.set(CTX.userId, user.id);
  rc3.set(CTX.clarificationId, c3.id);
  rc3.set(CTX.researchId, r3.id);
  const noAsk: any = await askUserAgent.execute!({ questions: [{ question: 'who?' }] } as any, { requestContext: rc3 } as any).catch((e: Error) => e);
  assert.match(String(noAsk?.message ?? JSON.stringify(noAsk)), /autonomous/, 'ask_user_agent refuses in autonomous runs');
} finally {
  await me.close();
  await worker.stop();
  server.close();
}

console.log('\nagent loop mock test passed');
});
process.exit(0);
