// Times one real research turn (the agent's first turn on a fresh brief) against the configured
// model, in a throwaway database, and prints per-call timing, the status and the questions.
// Usage: npx tsx --env-file=.env scripts/check-turn.ts [--advise]
// --advise also answers the questions (with quoted evidence) and times one advisor call on that log.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'writing-turn-'));
delete process.env.DATABASE_URL;

const db = await import('../src/mastra/db');
const { runTurn } = await import('../src/mastra/agent/run');
const { MASTER_MODEL, clarifier } = await import('../src/mastra/agent/clarifier');

// Capture token usage from the turn's stream.
let turnOutput: any;
const stream = clarifier.stream.bind(clarifier);
(clarifier as any).stream = async (...args: any[]) => (turnOutput = await (stream as any)(...args));
const { onModelCall } = await import('../src/mastra/agent/model');

const brief =
  'Pitch Mirror is a web app for people at their first hackathon who struggle to explain what they are building. ' +
  'It reads their Claude Code chat history and plays back the project as five short fields: who it is for, what they want, the problem, the solution and the subproblems. ' +
  'The user said early on that judges kept misunderstanding their demos, and later dropped an idea for auto-generating pitch decks. ' +
  'They are building it solo over a weekend and want something they can check in under a minute.';

const user = await db.getOrCreateUser('turncheck');
const c = await db.createClarification(user.id, 'Pitch Mirror');
const research = await db.createResearch(c.id);
await db.appendEvent(research.id, { actor: 'user_agent', kind: 'answer', content: brief });

const calls: Array<{ model: string; kind: string; firstChunkMs: number; at: number; error?: string }> = [];
onModelCall((call) => calls.push(call));

const t0 = Date.now();
const result: any = await runTurn(user.id, research);
const total = Date.now() - t0;

const full = turnOutput ? await turnOutput.getFullOutput() : undefined;
const usage = full?.totalUsage;
console.log(`stream reasoning chars: ${(full?.reasoningText ?? '').length}, text chars: ${(full?.text ?? '').length}`);
const log = (await db.getResearchLog(research.id))!;
console.log(`model: ${MASTER_MODEL}`);
console.log(`turn: ${total} ms, ${calls.filter((c) => !c.error).length} model call(s) (${calls.length} request(s)), status ${result.status}`);
// Each call ends when the next one starts (tools are local and fast); the last ends with the turn.
calls.forEach((call, i) => {
  const end = i + 1 < calls.length ? calls[i + 1].at : t0 + total;
  console.log(
    call.error
      ? `  request ${i + 1}: ${call.model} FAILED after ${call.firstChunkMs} ms (${call.error}); Mastra retries/falls back`
      : `  request ${i + 1}: ${call.model} via ${call.kind}, first output ${call.firstChunkMs} ms, ~${end - call.at} ms total`,
  );
});
if (usage) console.log(`tokens: in ${usage.inputTokens}, out ${usage.outputTokens} (reasoning ${usage.reasoningTokens ?? '?'})`);
console.log('trace:');
for (const e of log.events.slice(1)) console.log(`  ${e.kind.padEnd(11)} ${e.field ?? ''} ${e.content.replace(/\s+/g, ' ').slice(0, 110)}`);
if (result.status === 'needs_answers') {
  console.log('questions:');
  for (const q of result.questions) console.log(`  - [${q.field ?? '-'}] ${q.question}`);
} else if (result.status === 'complete') console.log(result.report);
else console.log(`error: ${result.error}`);
const hasReasoning = log.events.some((e) => e.kind === 'reasoning');
console.log(`reasoning events logged: ${hasReasoning}`);

if (process.argv.includes('--advise') && result.status === 'needs_answers') {
  // Answer every question as the user's Claude would, with verbatim quotes as evidence.
  const quotes: Record<string, string> = {
    ideal_user: "honestly it's for people like me at their first hackathon, who can build but freeze when a judge asks what it is",
    user_objective: 'I just want judges to get it in the first 30 seconds',
    problem: "every demo, the judges asked 'so what is it?' and I'd ramble about the tech stack",
    solution: "forget the pitch deck generator, too much. Just show me my own idea back in five lines I can check",
    subproblems: 'the hard part is telling apart what I decided from stuff I just tried and dropped',
  };
  let n = 0;
  for (const q of result.questions) {
    const quote = quotes[q.field ?? ''] ?? quotes.problem;
    const answer = await db.appendEvent(research.id, {
      actor: 'user_agent',
      kind: 'answer',
      content: `The user addressed this directly; see the quote. (${q.field ?? 'general'})`,
      data: { question_id: q.id },
    });
    const ev = await db.addEvidence(research.id, [
      { session_id: 's1', message_uuid: `u-${++n}`, message_role: 'user', message_timestamp: '2026-12-05T10:00:00Z', content: quote },
    ]);
    await db.attachEvidence(research.id, answer.id, [ev[0].id]);
  }
  const { consultAdvisor, ADVISOR_MODEL } = await import('../src/mastra/agent/advisor');
  const fresh = (await db.findClarification(user.id, c.id))!;
  const a0 = Date.now();
  const advice = await consultAdvisor(fresh, (await db.getResearchLog(research.id))!);
  console.log(`\nadvisor (${ADVISOR_MODEL}): answered by ${advice.model} in ${Date.now() - a0} ms${advice.note ? `\n  note: ${advice.note}` : ''}`);
  console.log(`advisor thought summary: ${advice.reasoning.length} chars`);
  console.log(advice.advice);
}
process.exit(result.status === 'failed' ? 1 : 0);
