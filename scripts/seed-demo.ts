// Seeds a demo user with one finished clarification and its research trace,
// so the dashboard has something realistic to show. It writes to POSTGRES_URL
// and refuses anything but a loopback database unless given --prod.
// Usage: npm run seed:demo   (creates a new clarification each run)
import { assertLoopback } from './test-db';
if (!process.argv.includes('--prod')) assertLoopback(process.env.POSTGRES_URL ?? '');
const { dashboardLink, dashboardPath } = await import('../src/config');
const {
  addEvidence,
  appendEvent,
  attachEvidence,
  createClarification,
  createResearch,
  getOrCreateUser,
  setResearchStatus,
  updateClarification,
  closeDatabase,
} = await import('../src/domain');

const session = `demo-${Date.now().toString(36)}-4f1c9a2e`;
let n = 0;
const msg = (role: 'user' | 'assistant', minutesAgo: number, content: string) => ({
  session_id: session,
  message_uuid: `${session}-msg-${++n}`,
  message_role: role,
  message_timestamp: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  content,
});

const user = await getOrCreateUser('demo');
const c = await createClarification(user.id, 'ShiftSwap: covering hospital night shifts');
await updateClarification(user.id, c.id, {
  status: 'complete',
  ideal_user: 'Charge nurses on medical-surgical wards in mid-sized hospitals who build the weekly rota by hand.',
  user_objective: 'Fill a sick call for tonight\'s night shift within 30 minutes, without phoning down a list.',
  problem:
    'When someone calls in sick, the charge nurse phones colleagues one by one. It takes 1–2 hours, often fails, and the ward runs short-staffed.',
  solution:
    'A text-message broadcast to every nurse qualified for the shift; the first to accept gets it, and the rota updates automatically.',
  subproblems:
    '1. Knowing who is qualified and under their overtime cap\n2. Fairness: not always offering to the same people\n3. Getting approval from the nurse manager after hours',
  report: `# ShiftSwap in one page

**Who it is for:** charge nurses who fill sick calls by phone.

## What we learned

- Filling one night shift takes **1–2 hours** of calls today.
- Most nurses would accept extra shifts if asked by text.
- The rota lives in a spreadsheet, so updates are manual.

## Field summary

| Field | Status | Confidence |
| --- | --- | --- |
| Ideal user | Established | High |
| Problem | Established | High |
| Subproblems | Partly established | Medium |

Next step: build the broadcast flow and test it with *one* ward.`,
});

const r = await createResearch(c.id);
const ev = (e: Parameters<typeof appendEvent>[1]) => appendEvent(r.id, e);

await ev({ actor: 'system', kind: 'text', content: 'Research started from /writing:clarify in Claude Code.' });
await ev({
  actor: 'agent',
  kind: 'reasoning',
  content:
    'The conversation mentions nurses and rotas, but not who builds the rota. Ideal user is the weakest field; ask about that first, then pin down the problem.',
});
await ev({ actor: 'agent', kind: 'text', content: "I've read the summary of your project. A couple of questions before I write anything down." });
await ev({
  actor: 'agent',
  kind: 'tool_call',
  field: 'ideal_user',
  data: { name: 'ask_user_agent', args: { field: 'ideal_user', question: 'Who exactly fills an empty shift today?' } },
});
const q1 = await ev({
  actor: 'agent',
  kind: 'question',
  field: 'ideal_user',
  content: 'Who exactly fills an empty shift today: a scheduler, the nurse manager, or the charge nurse on duty?',
});
const a1 = await ev({
  actor: 'user_agent',
  kind: 'answer',
  field: 'ideal_user',
  content: 'The charge nurse on duty. The user said this directly when describing their old job; quotes attached.',
});
const e1 = await addEvidence(r.id, [
  msg(
    'user',
    95,
    "I was a charge nurse on a med-surg floor for six years. Every time someone called in sick for nights it was on me to find cover — I'd sit at the desk with the phone list and just go down it.",
  ),
  msg(
    'assistant',
    94,
    'So the person who feels this pain most is the charge nurse on duty, not the central scheduling office. Is that right for most hospitals you know?',
  ),
]);
await attachEvidence(r.id, a1.id, e1.map((e) => e.id));
await ev({
  actor: 'agent',
  kind: 'tool_result',
  field: 'ideal_user',
  data: { name: 'ask_user_agent', result: { answer_event: a1.seq, question_event: q1.seq, evidence: e1.length } },
});
await ev({
  actor: 'agent',
  kind: 'tool_call',
  field: 'ideal_user',
  data: { name: 'write_field', args: { field: 'ideal_user', value: 'Charge nurses on medical-surgical wards…' } },
});
await ev({ actor: 'agent', kind: 'tool_result', field: 'ideal_user', data: { name: 'write_field', result: { ok: true } } });
const q2 = await ev({
  actor: 'agent',
  kind: 'question',
  field: 'problem',
  content: 'How long does it take to fill a sick call today, and what happens when it fails?',
});
const a2 = await ev({
  actor: 'user_agent',
  kind: 'answer',
  field: 'problem',
  content: 'One to two hours of phone calls; if nobody says yes, the ward runs a nurse short for the night.',
});
const long = [
  'Honestly the worst part is the time. It takes an hour, sometimes two, and you are doing it while also running the floor.',
  '',
  'Half the people on the list do not pick up because they are asleep or they just worked. The other half say no because they feel like they always get asked.',
  '',
  'And if nobody says yes by about 9pm we just go short. Everyone takes an extra patient. That is when mistakes happen, and that is what I actually want to fix.',
  '',
  'We tried a WhatsApp group once but it got noisy and the manager could not see who had agreed to what.',
].join('\n');
const e2 = await addEvidence(r.id, [msg('user', 80, long)]);
await attachEvidence(r.id, a2.id, e2.map((e) => e.id));
await ev({
  actor: 'agent',
  kind: 'tool_call',
  field: 'problem',
  data: { name: 'write_field', args: { field: 'problem', value: 'When someone calls in sick, the charge nurse phones colleagues one by one…' } },
});
await ev({ actor: 'agent', kind: 'tool_result', field: 'problem', data: { name: 'write_field', result: { ok: true } } });
await ev({
  actor: 'agent',
  kind: 'text',
  content: `Thanks. I have all five fields now (question ${q2.seq} settled the problem). The report is on the clarification page.`,
});
await ev({ actor: 'system', kind: 'text', content: 'Research finished. Clarification marked complete.' });

// Uploaded by the CLI but never attached to an answer.
await addEvidence(r.id, [msg('user', 70, 'Also: nurse managers have to approve overtime, even at 2am. That might be a whole separate problem.')]);
await setResearchStatus(r.id, 'done');

console.log(`Seeded clarification ${c.id} for user "demo".`);
console.log(dashboardLink('demo', dashboardPath(c.id)));
await closeDatabase();
