// Times one real research turn (the agent's first turn on a fresh brief) against the configured
// model, in a throwaway database, and prints per-call timing, the status and the questions.
// Usage: npx tsx --env-file=.env scripts/check-turn.ts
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

const calls: Array<{ model: string; kind: string; firstChunkMs: number; hedged: boolean; at: number }> = [];
onModelCall((call) => calls.push(call));

const t0 = Date.now();
const result: any = await runTurn(user.id, research);
const total = Date.now() - t0;

const full = turnOutput ? await turnOutput.getFullOutput() : undefined;
const usage = full?.totalUsage;
console.log(`stream reasoning chars: ${(full?.reasoningText ?? '').length}, text chars: ${(full?.text ?? '').length}`);
const log = (await db.getResearchLog(research.id))!;
console.log(`model: ${MASTER_MODEL}`);
console.log(`turn: ${total} ms, ${calls.length} model call(s), status ${result.status}`);
// Each call ends when the next one starts (tools are local and fast); the last ends with the turn.
calls.forEach((call, i) => {
  const end = i + 1 < calls.length ? calls[i + 1].at : t0 + total;
  console.log(
    `  call ${i + 1}: ${call.model}${call.hedged ? ' (hedged)' : ''} via ${call.kind}, first output ${call.firstChunkMs} ms, ~${end - call.at} ms total`,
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
process.exit(result.status === 'failed' ? 1 : 0);
