// The shared base playbook every user's playbook inherits from: the per-role
// sections (markdown the agents load) and the seed principles Jev judges
// sentences by. The writing rules come from the clarify-project skill
// (src/mastra/agent/skills.ts). Code changes this file by hand; no user code
// path ever writes the base (see src/domain/playbooks.ts).

import type { PlaybookContent } from '../shared/learning';

/** Startup words the hard rule bans. FakeJev and the writer can import the same list. */
export const BANNED_WORDS = [
  'revolutionize',
  'seamless',
  'leverage',
  'empower',
  'cutting-edge',
  'game-changing',
  'synergy',
  'best-in-class',
  'next-generation',
  'unlock',
] as const;

const INTENT_READER = `
# Read the user's intent

You are building a mirror of the user's own thinking about their project. The goal is not to summarize their chat, and not to improve their idea. It is to state the mental model under the conversation so clearly that they say "Yes. That's exactly what I've been trying to say."

- **ideal_user**: who the project is specifically for. The person who has the problem, not "developers" or "everyone".
- **user_objective**: what that person is trying to accomplish, stated without reference to the project's solution.
- **problem**: what stops them reaching the objective today, and why it matters to them.
- **solution**: the central mechanism by which the project delivers value, not a feature list.
- **subproblems**: the smaller problems that must be solved for the solution to deliver the objective. Not features or implementation tasks.

Prefer the user's own words over their Claude's. More recent decisions win over earlier ideas; exploration is not a decision.
`.trim();

const WRITER = `
# Write a field, one sentence at a time

Each sentence states one point of a field. Write it so the user recognizes their own thinking.

- Use the user's distinctions and vocabulary. If the evidence says "coordinator", don't write "operator".
- Be concise and specific. A field is two to five sentences, or a short list for subproblems; each sentence carries one point.
- Say nothing the evidence doesn't support. No invented motivations, user needs or capabilities.
- Say plainly what's uncertain: "The conversation doesn't establish whether..." is better than a confident guess.
- Avoid startup language and filler: ${BANNED_WORDS.map((w) => `"${w}"`).join(', ')}.
- Lead with who or what the sentence is about, then what is true of it.
- Don't repeat a sibling point. If two points say the same thing, keep the sharper one.
`.trim();

const SLIDES = `
# Slides

Not used yet. When slides exist, each slide states one claim in its title and supports it with the user's own evidence.
`.trim();

const TONE = `
# Tone

Not used yet. Default: plain, direct and calm. No praise, no hype, no hedging the evidence doesn't call for.
`.trim();

export const BASE_PLAYBOOK: PlaybookContent = {
  sections: {
    intent_reader: INTENT_READER,
    writer: WRITER,
    slides: SLIDES,
    tone: TONE,
  },
  principles: [
    {
      key: 'brevity',
      statement: 'Say the point in as few words as it needs.',
      kind: 'preference',
      question: {
        type: 'choice',
        instructions:
          'Which candidate states the point in the fewest words without dropping any meaning the evidence supports? Prefer the candidate with no qualifiers, throat-clearing or restated context.',
      },
      threshold: 0.5,
      weight: 1,
      examples: [
        {
          before: 'In terms of who this is for, it is essentially aimed at people who coordinate clinical trial visits.',
          after: 'It is for people who coordinate clinical trial visits.',
          note: 'Cut the lead-in and the hedge.',
        },
      ],
    },
    {
      key: 'plain_words',
      statement: 'Use everyday words, not jargon or startup language.',
      kind: 'preference',
      question: {
        type: 'choice',
        instructions:
          'Which candidate uses the plainest words: short, common words a non-specialist reads without pausing, and no business jargon or abstract nouns where a verb would do?',
      },
      threshold: 0.5,
      weight: 1,
      examples: [
        {
          before: 'The solution facilitates the operationalization of feedback loops.',
          after: 'It turns feedback into changes the next day.',
        },
        {
          before: 'Users experience friction in the ideation phase.',
          after: 'Users get stuck before they have an idea worth testing.',
        },
      ],
    },
    {
      key: 'leads_with_subject',
      statement: 'Open with who or what the sentence is about.',
      kind: 'preference',
      question: {
        type: 'choice',
        instructions:
          'Which candidate opens with its subject (the person, thing or problem it is about) rather than with a clause, a qualifier or "It is" / "There is"?',
      },
      threshold: 0.5,
      weight: 0.7,
      examples: [
        {
          before: 'Because they track visits by hand, coordinators lose an hour a day.',
          after: 'Coordinators lose an hour a day tracking visits by hand.',
        },
      ],
    },
    {
      key: 'mirrors_user_terms',
      statement: "Use the user's own words and distinctions from the evidence.",
      kind: 'preference',
      question: {
        type: 'choice',
        instructions:
          "Which candidate reuses the user's own terms from the context and evidence quotes, instead of synonyms or Claude's paraphrase? A candidate that renames a concept the user named is worse.",
      },
      threshold: 0.5,
      weight: 1.2,
      examples: [
        {
          before: 'The tool helps operators manage their workload.',
          after: 'The tool helps coordinators get through their visit list.',
          note: 'The evidence says "coordinator" and "visit list".',
        },
      ],
    },
    {
      key: 'no_banned_words',
      statement: 'Never use startup language or filler words.',
      kind: 'hard_rule',
      question: {
        type: 'yes_no',
        instructions: `Does the candidate use any of these words or phrases, in any form (e.g. "leveraging", "seamlessly"): ${BANNED_WORDS.map((w) => `"${w}"`).join(', ')}? Answer yes if it does (a violation), no if it does not.`,
      },
      threshold: 0.8,
      weight: 1,
      examples: [
        {
          before: 'It seamlessly empowers teams to leverage their data.',
          after: 'Teams can search their own data.',
        },
      ],
    },
  ],
};
