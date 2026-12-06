// Prints SQL that gives one user (default daren) realistic clarifications with
// finished research runs and traces, using only the tables that exist before
// the learning migration (users, clarifications, research, research_events,
// evidence). Idempotent per project title. Pair with scripts/showcase-sql.ts,
// which adds the learning rows once migration 0002 is applied.
//   npx tsx scripts/showcase-core-sql.ts [username] > core.sql
//   psql "$POSTGRES_URL" -v ON_ERROR_STOP=1 -f core.sql
import { randomBytes } from 'node:crypto';

const user = (process.argv[2] || 'daren').replace(/[^A-Za-z0-9_-]/g, '');
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const day = (d: number, m = 0) => `now() - interval '${d} days' + interval '${m} minutes'`;

type Ev = [actor: 'agent' | 'user_agent' | 'system', kind: string, content: string, field?: string, data?: unknown];
const PROJECTS: { title: string; fields: Record<string, string>; mode: string; events: Ev[]; quotes: string[] }[] = [
  {
    title: 'Sleep coach for shift workers',
    mode: 'interactive',
    fields: {
      ideal_user: 'Nurses on rotating night shifts. They sleep at odd hours and wake up tired.',
      user_objective: 'Wake up rested after a night shift.',
      problem: 'Sleep apps assume a 9-to-5 day. Their advice breaks the week a shift flips.',
      solution: 'It plans sleep around the next shift. It shows people their sleep patterns.',
      subproblems: 'Reading the shift roster. Nudging naps before a flip. Explaining the plan in one line.',
    },
    quotes: ['we call them night nurses, they flip shifts every week', 'every app tells me to go to bed at 10pm lol'],
    events: [
      ['system', 'text', 'Research started.'],
      ['agent', 'reasoning', 'The user mentions shift work and generic sleep advice. Start with who exactly.'],
      ['agent', 'tool_call', 'read_clarification', undefined, { name: 'read_clarification', args: {} }],
      ['agent', 'question', 'Who is this for: anyone with irregular hours, or a specific job?'],
      ['user_agent', 'answer', 'Night nurses mainly — they flip shifts every week.'],
      ['agent', 'tool_call', 'write_field ideal_user', 'ideal_user', { name: 'write_field', args: { field: 'ideal_user' } }],
      ['agent', 'tool_result', 'Saved ideal_user (Jev climb: 3 iterations, score 0.91).', 'ideal_user'],
      ['agent', 'question', 'What breaks today when they use a normal sleep app?'],
      ['user_agent', 'answer', 'Every app tells them to go to bed at 10pm. Useless the week the shift flips.'],
      ['agent', 'tool_call', 'write_field problem', 'problem', { name: 'write_field', args: { field: 'problem' } }],
      ['agent', 'tool_result', 'Saved problem (Jev climb: 3 iterations, score 0.89).', 'problem'],
      ['agent', 'tool_call', 'consult_advisor', undefined, { name: 'consult_advisor', args: {} }],
      ['agent', 'tool_call', 'write_field solution', 'solution', { name: 'write_field', args: { field: 'solution' } }],
      ['agent', 'tool_result', 'Saved solution (Jev climb: 2 iterations, early stop, score 0.94).', 'solution'],
      ['agent', 'text', 'Done. The mirror is ready for review.'],
    ],
  },
  {
    title: 'Invoice chaser for freelancers',
    mode: 'autonomous',
    fields: {
      ideal_user: 'Solo designers who bill monthly.',
      user_objective: 'Get paid on time without awkward emails.',
      problem: 'Chasing late invoices takes 1–2 hours a week. Most of it is awkward follow-up email.',
      solution: 'It sends the reminders for you. You approve each one with a tap.',
      subproblems: 'Detecting overdue invoices. Writing a polite reminder. Escalating after two weeks.',
    },
    quotes: ['I spend like 1-2 hours a week just chasing people for money', 'I hate writing the "just following up" email'],
    events: [
      ['system', 'text', 'Research started (autonomous).'],
      ['agent', 'reasoning', 'Evidence quotes say 1–2 hours a week chasing payments. Use the number.'],
      ['agent', 'tool_call', 'write_field problem', 'problem', { name: 'write_field', args: { field: 'problem' } }],
      ['agent', 'tool_result', 'Saved problem (Jev climb: 3 iterations, score 0.87).', 'problem'],
      ['agent', 'tool_call', 'write_field solution', 'solution', { name: 'write_field', args: { field: 'solution' } }],
      ['agent', 'tool_result', 'Saved solution (Jev climb: 3 iterations, score 0.90).', 'solution'],
      ['agent', 'text', 'Done.'],
    ],
  },
  {
    title: 'Lab notebook search',
    mode: 'interactive',
    fields: {
      ideal_user: 'Grad students with years of lab notes.',
      user_objective: 'Find an old protocol in seconds.',
      problem: "They can't find last year's protocol.",
      solution: 'It searches every notebook page at once.',
      subproblems: 'Reading handwriting. Linking protocols to results.',
    },
    quotes: ['I literally redid a whole protocol because I could not find my notes from last spring'],
    events: [
      ['system', 'text', 'Research started.'],
      ['agent', 'question', 'Are the notebooks paper, digital, or both?'],
      ['user_agent', 'answer', 'Both. Mostly scanned paper from the last four years.'],
      ['agent', 'tool_call', 'write_field ideal_user', 'ideal_user', { name: 'write_field', args: { field: 'ideal_user' } }],
      ['agent', 'tool_result', 'Saved ideal_user (Jev climb: 3 iterations, score 0.92).', 'ideal_user'],
      ['agent', 'question', 'What happens today when they need an old protocol?'],
      ['user_agent', 'answer', 'They redo it from scratch, sometimes a whole week of work.'],
      ['agent', 'tool_call', 'write_field problem', 'problem', { name: 'write_field', args: { field: 'problem' } }],
      ['agent', 'tool_result', 'Saved problem (Jev climb: 3 iterations, score 0.88).', 'problem'],
      ['agent', 'text', 'Done.'],
    ],
  },
  {
    title: 'Writing: playbooks that learn your voice',
    mode: 'interactive',
    fields: {
      ideal_user: 'Founders who explain their project to Claude Code. They know what they mean but not how to say it.',
      user_objective: 'Get a project mirror that sounds like them.',
      problem: 'AI drafts read like AI. Every user fixes the same habits by hand, and nothing learns from the fixes.',
      solution: 'A writer drafts each sentence three ways and Jev picks the one this user prefers. Each edit becomes a small eval, and Reflect updates only that user\'s playbook when the evals pass.',
      subproblems: 'Scoring sentences fast. Turning a diff into a principle. Never breaking an earlier preference. Showing why a sentence won.',
    },
    quotes: [
      'each diff should teach the system what I prefer',
      'jev can judge but cant write, the llm can write but doesnt know what i like',
      'iterate on the user\'s playbook, never the shared one',
    ],
    events: [
      ['system', 'text', 'Research started.'],
      ['agent', 'reasoning', 'The user wants writing that adapts per person. Find out what signal they trust.'],
      ['agent', 'question', 'When a draft is wrong, what do you do today?'],
      ['user_agent', 'answer', 'I rewrite the sentence myself. Each diff should teach the system what I prefer.'],
      ['agent', 'tool_call', 'write_field problem', 'problem', { name: 'write_field', args: { field: 'problem' } }],
      ['agent', 'tool_result', 'Saved problem (Jev climb: 3 iterations, score 0.90).', 'problem'],
      ['agent', 'question', 'Who should judge a sentence: the writer model, or something else?'],
      ['user_agent', 'answer', "Jev can judge but can't write; the LLM can write but doesn't know what I like."],
      ['agent', 'tool_call', 'consult_advisor', undefined, { name: 'consult_advisor', args: {} }],
      ['agent', 'tool_call', 'write_field solution', 'solution', { name: 'write_field', args: { field: 'solution' } }],
      ['agent', 'tool_result', 'Saved solution (Jev climb: 3 iterations, score 0.93).', 'solution'],
      ['agent', 'question', 'Should one user\'s edits change anyone else\'s writing?'],
      ['user_agent', 'answer', "No. Iterate on the user's playbook, never the shared one."],
      ['agent', 'tool_call', 'write_field ideal_user', 'ideal_user', { name: 'write_field', args: { field: 'ideal_user' } }],
      ['agent', 'tool_result', 'Saved ideal_user (Jev climb: 2 iterations, early stop, score 0.95).', 'ideal_user'],
      ['agent', 'text', 'Done. The mirror is ready for review.'],
    ],
  },
];

const out: string[] = [`-- Core showcase data for ${user}. Generated by scripts/showcase-core-sql.ts.`, 'BEGIN;'];
out.push(`INSERT INTO users (username) SELECT ${q(user)} WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(username) = lower(${q(user)}));`);
const uid = `(SELECT id FROM users WHERE lower(username) = lower(${q(user)}))`;
PROJECTS.forEach((p, pi) => {
  const d = 4 - pi;
  const cid = `(SELECT id FROM clarifications WHERE user_id = ${uid} AND title = ${q(p.title)})`;
  out.push(`DELETE FROM clarifications WHERE user_id = ${uid} AND title = ${q(p.title)} AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'generations');`);
  out.push(`INSERT INTO clarifications (user_id, title, status, ideal_user, user_objective, problem, solution, subproblems, report, created_at, updated_at)
  SELECT ${uid}, ${q(p.title)}, 'complete', ${Object.values(p.fields).map(q).join(', ')}, ${q(`## ${p.title}\n\n${Object.values(p.fields).join('\n\n')}`)}, ${day(d)}, ${day(d, 40)}
  WHERE NOT EXISTS (SELECT 1 FROM clarifications WHERE user_id = ${uid} AND title = ${q(p.title)});`);
  out.push(`INSERT INTO research (clarification_id, status, evidence_token, mode, created_at)
  SELECT ${cid}, 'done', ${q('showcase_' + randomBytes(12).toString('hex'))}, ${q(p.mode)}, ${day(d, 1)}
  WHERE NOT EXISTS (SELECT 1 FROM research WHERE clarification_id = ${cid});`);
  const rid = `(SELECT min(id) FROM research WHERE clarification_id = ${cid})`;
  out.push(`DELETE FROM research_events WHERE research_id = ${rid};`);
  p.events.forEach(([actor, kind, content, field, data], i) => {
    out.push(`INSERT INTO research_events (research_id, seq, actor, kind, field, content, data, created_at)
  VALUES (${rid}, ${i + 1}, ${q(actor)}, ${q(kind)}, ${field ? q(field) : 'NULL'}, ${q(content)}, ${data ? q(JSON.stringify(data)) : 'NULL'}, ${day(d, 2 + i)});`);
  });
  p.quotes.forEach((quote, i) => {
    out.push(`INSERT INTO evidence (research_id, session_id, message_uuid, message_role, message_timestamp, content, created_at)
  VALUES (${rid}, 'showcase', ${q(`showcase-${pi}-${i}`)}, 'user', NULL, ${q(quote)}, ${day(d, 1)})
  ON CONFLICT (research_id, message_uuid) DO NOTHING;`);
  });
});
out.push('COMMIT;');
out.push(`SELECT (SELECT count(*) FROM clarifications WHERE user_id = ${uid}) AS clarifications,
  (SELECT count(*) FROM research r JOIN clarifications c ON c.id = r.clarification_id WHERE c.user_id = ${uid}) AS research_runs,
  (SELECT count(*) FROM research_events e JOIN research r ON r.id = e.research_id JOIN clarifications c ON c.id = r.clarification_id WHERE c.user_id = ${uid}) AS events;`);
console.log(out.join('\n'));
