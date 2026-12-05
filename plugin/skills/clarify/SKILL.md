---
name: clarify
description: Get a clear, five-part clarification of the hackathon project discussed in this conversation (ideal user, objective, problem, solution, subproblems), written by the writing server's research agent from the user's own words. Use when the user asks to clarify, mirror or sum up what they're building, or runs /writing:clarify.
---

# Clarify the project

A clarification is a long back-and-forth between the writing server's research agent and a subagent that reads this conversation and answers with quotes from it. Run it in the `clarifier` subagent so the back-and-forth stays out of this conversation.

1. Start the `writing:clarifier` subagent (Task/Agent tool, subagent type `writing:clarifier`) with this prompt, filling in the brackets:

   ```
   Clarify the project discussed in the parent conversation.
   CLI: ${CLAUDE_PLUGIN_ROOT}/bin/writing-chat
   Session: <the CLAUDE_CODE_SESSION_ID of this conversation, if you know it; otherwise omit>
   Project name, if known: <name or "unknown">
   Anything the user just asked to focus on: <or "nothing">
   ```

   Don't summarize the project for it. It reads the conversation itself, so the evidence is the user's own words, not yours.

2. When it returns, show the user its report as is, followed by the trace link. Then ask one question: "Does this match what you've been trying to say?"

3. If the user corrects something, run `/writing:clarify` again with the correction as the focus. The new research reads the correction from this conversation.

If the subagent reports that no username is set, tell the user to run `/plugin configure writing@writing-marketplace`.
