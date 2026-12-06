---
name: author-unit-eval
description: Hand-author a pairwise wording unit eval for one user's playbook from a before/after sentence pair. Leads a short conversation to agree the pair, the principle it tests and its context, checks the user's existing evals for duplicates and contradictions, writes the eval into an open reflection batch, and proves it discriminates by running the suite. Use when someone says "add this as an eval", "make a unit eval from this edit", "Jev should prefer this sentence", or brings a sentence pair that must keep winning.
argument-hint: <username> [batch-id]
---

# Author a unit eval

A unit eval is a pairwise test owned by one user: under one principle, Jev
should prefer the user's sentence (`preferred`) over the one they rejected
(`rejected`) for a given context. `P(preferred beats rejected)` must reach the
eval's `threshold`. The suite of a user's evals gates every change to their
playbook, so a bad eval blocks good changes and a vague one lets bad changes
through. Types: `UnitEvalSpec` in `src/shared/learning.ts`.

The reflect skill writes evals automatically from signals. This skill is for
the pairs a person brings by hand. It has two halves: a conversation, because
the requester knows which sentence is right and why; then the write and the
proof. Do not write anything until the requester says yes to the spec.

## 1. The conversation

### Open with one loose answer

> Paste the sentence you don't want and the one you do, and tell me in your own
> words why the second is better for this user. Which field was it in, what was
> the sentence for, and is there a case where the first version would be right?

Aids, not a questionnaire:

- Which principle does this test? (brevity, plain_words, leads_with_subject,
  mirrors_user_terms, no_banned_words, or one the user's playbook added)
- What is the context Jev sees: the field, the point the sentence makes, and
  any evidence quotes? `mirrors_user_terms` needs the user's own terms in the
  context, or the eval tests nothing.
- The counter: where should the opposite still win? (A longer sentence that
  carries a number the short one drops.) A counter usually becomes a second
  eval under another principle, not a weaker threshold.

### Check the user's suite before proposing

```bash
npm run eval -- --user <username>            # current suite, pass/fail per principle
```

Read the user's existing evals for the same principle (the `/dashboard/evals`
page or `GET /api/v1/learning/evals?user=<username>` lists them with specs). A
near-duplicate adds nothing. An eval that prefers the opposite is a conflict:
name it, and let the requester decide whether it is quarantined.

### Propose, then wait for a yes

```
EVAL for <username>  principle: <key>  threshold: <0.5 default>
Context:   <field> — <point>; evidence: "<quote>"
Preferred: <the user's sentence>
Rejected:  <the sentence it replaces>
Why:       <the requester's reason, in their words>
Counter:   <eval under another principle, or "none">
Conflicts: <existing eval ids that disagree, and the suggested quarantine>
```

- Use the requester's words for the pair and the reason. Your additions are the
  context assembly, the principle choice if they did not name one, and the
  counter; say which lines are yours.
- Never invent the preferred sentence. If the requester only has a complaint,
  ask for the sentence they would have written.
- One eval tests one principle. A pair that shows two becomes two evals with the
  same texts.

## 2. Write it

Evals reach production only through a reflection batch: the merge writes them
in the same transaction as the playbook version they gate. So an authored eval
rides in a batch's `new-evals.json` with `source: "authored"`.

- **A batch is open for this user** (`.reflect/<batch>/snapshot.json` exists):
  append to `.reflect/<batch>/new-evals.json`:

  ```json
  { "principle_key": "brevity",
    "spec": { "context": "...", "preferred": "...", "rejected": "...",
              "principle_key": "brevity", "threshold": 0.5,
              "note": "authored: <requester's reason, one line>" },
    "source": "authored", "source_id": null }
  ```

  Conflicting evals the requester agreed to quarantine go in
  `revised-evals.json` with `status: "quarantined"` and the reason.

- **No batch is open:** the user needs at least one unreflected signal for
  Reflect to open one. Tell the requester; do not create batches or write to the
  database yourself.

## 3. Prove it

```bash
npm run reflect -- eval <batch>      # baseline vs candidate, with the new eval
```

- The new eval must **pass on the candidate**, or the gate refuses the merge.
- It should also **fail on a playbook that lacks the taste**: if it passes on
  the baseline too, it guards nothing new. That is fine for a regression guard
  (the requester wants to keep a win), but say so.
- If it fails on both, check the context and principle first; then sharpen the
  principle's question or add the pair as an example in `candidate.json`.
  Changing a question, threshold or weight needs 5+ evals on that principle.

Jev costs real tokens in `llm` mode. One suite run per change is small; run
with `JEV_MODE=fake` while iterating on the spec's shape.

## 4. Hand off

Report the eval (principle, pair, context), its result on baseline and
candidate, any quarantines, and which spec lines came from the requester versus
you. The eval ships when the batch is submitted (`npm run reflect -- submit
<batch>`), not before. Keep real user text out of commit messages and PR text.
