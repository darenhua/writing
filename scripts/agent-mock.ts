// Runs the full clarification loop in-process with a scripted fake model, so
// the turn loop, trace logging, evidence and statuses can be checked without
// an API key. Uses a throwaway database.
// Usage: npx tsx scripts/agent-mock.ts
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'writing-mock-'));
delete process.env.DATABASE_URL;

const { setClarifierModelForTests } = await import('../src/mastra/agent/clarifier');
const svc = await import('../src/mastra/clarify-service');
const db = await import('../src/mastra/db');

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

// ---- run the loop through the service the CLI API and MCP tool use ----
const user = await db.getOrCreateUser('mocktest');
const s1 = await svc.startClarification(user, {
  title: 'Working title',
  brief: 'A tool that mirrors a hackathon chat back as five fields.',
  mode: 'interactive',
});
// The turn runs in the background; status reports running until it ends.
assert.equal((await svc.researchStatus(user, s1.research_id)).status, 'running');
await s1.done;
const start: any = await svc.researchStatus(user, s1.research_id);
console.log('start ->', start.status, start.questions);
assert.equal(start.status, 'needs_answers');
assert.equal(start.questions.length, 2);
assert.ok(start.evidence_upload?.token);

const ev = await db.addEvidence(start.research_id, [
  { session_id: 's1', message_uuid: 'u-1', message_role: 'user', message_timestamp: '2026-12-05T10:00:00Z', content: 'it is for people at their first hackathon' },
]);
const r1 = await svc.replyToResearch(user, start.research_id, [
  { question_id: start.questions[0].id, answer: 'First-time hackathon participants.', evidence_ids: [ev[0].id] },
  { question_id: start.questions[1].id, answer: 'They dropped the pitch-deck idea for now.', evidence_ids: [ev[0].id] },
]);
// A second reply while the turn runs is refused.
const busy = await svc.replyToResearch(user, start.research_id, [{ question_id: 1, answer: 'x' }]).catch((e: Error) => e);
assert.ok(busy instanceof Error && /running|not waiting/.test(busy.message), 'concurrent reply refused');
await r1.done;
const reply: any = await svc.researchStatus(user, start.research_id);
console.log('reply ->', reply.status);
assert.equal(reply.status, 'complete', JSON.stringify(reply));
assert.match(reply.report, /Pitch Mirror/);

const detail = (await db.getClarificationDetail(user.id, start.story_id))!;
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

// Another user can't reach this research.
const intruder = await db.getOrCreateUser('intruder');
const other = await svc.replyToResearch(intruder, start.research_id, [{ question_id: 1, answer: 'x' }]).catch((e: Error) => e);
assert.ok(other instanceof Error && /No research/.test(other.message), 'other user is refused');
const otherStatus = await svc.researchStatus(intruder, start.research_id).catch((e: Error) => e);
assert.ok(otherStatus instanceof Error, 'other user cannot read status');

// Autonomous (MCP) run: no questions, finishes by itself.
const a1 = await svc.startClarification(user, { title: 'Async', brief: 'Pitch Mirror, from an MCP context dump.', mode: 'autonomous' });
await a1.done;
const auto: any = await svc.researchStatus(user, a1.research_id);
console.log('autonomous ->', auto.status);
assert.equal(auto.status, 'complete', JSON.stringify(auto));
assert.equal(auto.mode, 'autonomous');
const noAnswers = await svc.replyToResearch(user, a1.research_id, [{ question_id: 1, answer: 'x' }]).catch((e: Error) => e);
assert.ok(noAnswers instanceof Error && /autonomous/.test(noAnswers.message), 'autonomous run takes no answers');
const c3 = await db.createClarification(user.id, 'Autonomous guard');
const r3 = await db.createResearch(c3.id, { mode: 'autonomous' });
const rc3 = new RequestContext();
rc3.set(CTX.userId, user.id);
rc3.set(CTX.clarificationId, c3.id);
rc3.set(CTX.researchId, r3.id);
const asked: any = await askUserAgent.execute!({ questions: [{ question: 'who?' }] } as any, { requestContext: rc3 } as any).catch((e: Error) => e);
assert.match(String(asked?.message ?? JSON.stringify(asked)), /autonomous/, 'ask_user_agent refuses in autonomous runs');

console.log('\nagent loop mock test passed');
