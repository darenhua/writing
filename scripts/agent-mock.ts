// Runs the full clarification loop with a scripted fake model: the backend's
// HTTP app on an ephemeral port, its turn worker, and a real MCP client. It
// checks the MCP contract (start and reply return at once, wait_for_research
// returns the questions and then the report), the trace, evidence, statuses
// and user isolation, in a throwaway database. No API key or server needed.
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
  return { call, close: () => client.disconnect() };
}
const timed = async <T>(p: Promise<T>): Promise<[T, number]> => {
  const t0 = Date.now();
  const v = await p;
  return [v, Date.now() - t0];
};
async function waitDone(call: (t: string, a: Record<string, unknown>) => Promise<any>, research_id: number) {
  for (let i = 0; i < 10; i++) {
    const r = await call('wait_for_research', { research_id, wait_seconds: 10 });
    if (r.status !== 'still_running') return r;
  }
  throw new Error('research never finished');
}

const me = mcp('mocktest');
try {
  // start_clarification returns before the agent's (slow) first model call finishes.
  const [start, startMs] = await timed(
    me.call('start_clarification', { title: 'Working title', brief: 'A tool that mirrors a hackathon chat back as five fields.' }),
  );
  console.log(`start -> ${start.status} in ${startMs} ms`);
  assert.equal(start.status, 'running');
  assert.ok(startMs < 1000, `start_clarification took ${startMs} ms`);
  assert.ok(start.research_id && start.poll_after_ms >= 0);

  // A short wait comes back still_running; a longer one returns the questions.
  const early = await me.call('wait_for_research', { research_id: start.research_id, wait_seconds: 0 });
  assert.equal(early.status, 'still_running');
  const asked = await waitDone(me.call, start.research_id);
  console.log('wait  ->', asked.status, asked.questions);
  assert.equal(asked.status, 'needs_answers');
  assert.equal(asked.questions.length, 2);
  assert.ok(asked.evidence_upload?.token);

  // The CLI's upload, through the REST API.
  const up = await fetch(asked.evidence_upload.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: asked.evidence_upload.token,
      messages: [{ session_id: 's1', message_uuid: 'u-1', message_role: 'user', message_timestamp: '2026-12-05T10:00:00Z', content: 'it is for people at their first hackathon' }],
    }),
  });
  assert.equal(up.status, 200);
  const ev = (await up.json()).evidence;

  const [reply, replyMs] = await timed(
    me.call('reply_to_research', {
      research_id: start.research_id,
      answers: [
        { question_id: asked.questions[0].id, answer: 'First-time hackathon participants.', evidence_ids: [ev[0].id] },
        { question_id: asked.questions[1].id, answer: 'They dropped the pitch-deck idea for now.', evidence_ids: [ev[0].id] },
      ],
    }),
  );
  console.log(`reply -> ${reply.status} in ${replyMs} ms`);
  assert.equal(reply.status, 'running');
  assert.ok(replyMs < 1000, `reply_to_research took ${replyMs} ms`);

  // A second reply while the turn runs is refused, and so is another user.
  await assert.rejects(me.call('reply_to_research', { research_id: start.research_id, answers: [{ question_id: 1, answer: 'x' }] }), /still working/);
  const intruder = mcp('intruder');
  await assert.rejects(intruder.call('wait_for_research', { research_id: start.research_id, wait_seconds: 0 }), /No research/);
  await intruder.close();

  const done = await waitDone(me.call, start.research_id);
  console.log('wait  ->', done.status);
  assert.equal(done.status, 'complete', JSON.stringify(done));
  assert.match(done.report, /Pitch Mirror/);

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
} finally {
  await me.close();
  await worker.stop();
  server.close();
}

console.log('\nagent loop mock test passed');
});
process.exit(0);
