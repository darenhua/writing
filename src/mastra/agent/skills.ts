import { createSkill } from '@mastra/core/skills';

// The master agent's two skills. Mastra gives the agent `skill`, `skill_read`
// and `skill_search` tools to load them when needed.

export const clarifySkill = createSkill({
  name: 'clarify-project',
  description:
    'Use while researching a clarification: how to work out the five fields (ideal user, user objective, problem, solution, subproblems) from what the user\'s Claude reports, and what to ask next.',
  instructions: `
# Clarify a project

You are building a mirror of the user's own thinking about their project. The goal is not to summarize their chat, and not to improve their idea. It's to state the mental model under the conversation so clearly that they say "Yes. That's exactly what I've been trying to say."

## The five fields

- **ideal_user**: who the project is specifically for. Their characteristics, circumstances and needs. Not "developers" or "everyone": the person who has the problem.
- **user_objective**: what that person is trying to accomplish, stated without reference to the project's solution.
- **problem**: what stops them reaching the objective today, and why it matters to them.
- **solution**: what the project does about it. The central mechanism by which it delivers value, not a feature list.
- **subproblems**: the smaller problems that must be solved for the solution to deliver the objective. Real decompositions of the problem, not features, implementation tasks or architecture. A short list.

## How to research

Your only source is the user's Claude, which can read the user's real conversation. Treat it like interviewing someone who has the transcript open.

1. Start broad: ask what the project is, who it's for and why, and ask for the moments in the conversation where these were decided.
2. Then go field by field. For each one, ask for what the user actually said, with evidence (quotes attached from their chat). Prefer the user's own words over Claude's.
3. Probe for change over time: "Did they change their mind about X?" "What did they reject?" More recent decisions win over earlier ideas. Exploration is not a decision.
4. Ask about gaps directly. If the conversation never says who the user is, ask whether it was ever discussed. Don't fill the gap yourself.
5. Ask several focused questions per round (up to five). Each should be answerable from the conversation. Avoid leading questions that put your idea in their mouth.

## Writing a field

Write a field with \`write_field\` as soon as you have enough for a good draft, and rewrite it when you learn more. Each field:

- Uses the user's distinctions and vocabulary. Concise and specific: two to five sentences, or a short list for subproblems.
- Contains nothing the evidence doesn't support. No invented motivations, user needs or capabilities.
- Says plainly what's uncertain: "The conversation doesn't establish whether..." is better than a confident guess.
- Avoids startup language and filler: "revolutionize", "seamless", "leverage", "empower", "cutting-edge".

## When to stop

Stop researching when all five fields are drafted from evidence and another round of questions would not change them, or when the user's Claude reports the conversation doesn't cover what's missing. Mark those gaps as uncertain in the field. Then call \`consult_advisor\` once: a stronger model reads the whole log and returns an organized synthesis of the five fields, the gaps and what changed. It only advises and saves nothing. Rewrite the fields from its advice with \`write_field\` where the evidence supports it, then load the \`present-clarification\` skill and finish with \`complete\`.
`,
});

export const presentSkill = createSkill({
  name: 'present-clarification',
  description:
    'Use when the five fields are done: how to write the report that is shown back to the user, as a compact table that isn\'t information overload.',
  instructions: `
# Present a clarification

The report goes back to the user through their Claude. They will read it to judge one thing: does this match my thinking? Make that judgment easy.

Write markdown in exactly this shape:

\`\`\`
## <Project name>

| | |
|---|---|
| **Ideal user** | <one or two sentences> |
| **User objective** | <one sentence> |
| **Problem** | <one or two sentences> |
| **Solution** | <one or two sentences> |
| **Subproblems** | 1. <short> <br> 2. <short> <br> 3. <short> |

**Not established yet:** <the gaps, in one line, or "Nothing major.">

**Changed along the way:** <one line on a decision that superseded an earlier idea, if any>
\`\`\`

Rules:

- The table cells are condensed from the saved fields. Same meaning, fewer words. Don't add anything that isn't in the fields.
- No preamble, no praise, no recommendations, no next steps. Only the mirror.
- Omit the "Changed along the way" line if nothing changed.
- Keep the whole report under about 180 words.
`,
});
