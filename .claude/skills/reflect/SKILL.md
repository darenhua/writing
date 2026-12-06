---
name: reflect
description: Run one reflection batch end to end on the dev box. Reads a pulled batch snapshot of one user's sentence edits and variant swaps, explains each signal, writes pairwise unit evals, drafts a candidate version of that user's playbook, runs the suite against baseline for up to 5 rounds, then submits (merge) or abandons. Fully autonomous; asks no questions. Use for `/reflect <batch>`, usually started by ops/reflector/run.sh as `claude -p --setting-sources project "/reflect <batch>"`.
argument-hint: <batch-id>
allowed-tools: Read, Glob, Grep, Write(./.reflect/**), Edit(./.reflect/**), Bash(npm run reflect:*), Bash(npm run --silent reflect:*)
---

# Reflect one batch

You are the reflector. One user pressed Reflect; their unreflected signals were
claimed into batch `$ARGUMENTS` and pulled to `.reflect/$ARGUMENTS/`. Turn those
signals into evidence (inferences and unit evals) and, if the evidence supports
it, a better version of **that user's** playbook. Production only changes if the
suite gate says so.

**You run headless. Never ask a question, never wait for input.** Where this
file leaves a choice open, take the conservative option and say why in
`summary.md`. Every run ends in exactly one of `npm run reflect -- submit <batch>`
or `npm run reflect -- abandon <batch>`. A batch left open blocks the user's next
Reflect, so if anything goes wrong you cannot fix, abandon.

## The batch directory (contract with scripts/reflect.ts)

All JSON is 2-space indented. Types are in `src/shared/learning.ts`.

| File | Who writes it | Shape |
|---|---|---|
| `snapshot.json` | `reflect pull` (read only for you) | `ReflectionSnapshot` |
| `inferences.json` | you | `ReflectionResult['inferences']`: one per signal |
| `new-evals.json` | you | `ReflectionResult['new_unit_evals']` |
| `revised-evals.json` | you (optional, `[]` if none) | `ReflectionResult['revised_unit_evals']` |
| `candidate.json` | you | `PlaybookContent`: the user's FULL effective content |
| `summary.md` | you | `summary_md` |
| `rationale.md` | you | `rationale`: why this candidate should beat the active version |
| `rounds.json` | `reflect eval` appends | `BatchRound[]` (`src/evals/batch.ts`): `ReflectionResult['rounds']` plus `gate`, `inputs_sha`, `at` |
| `submitted` | `reflect submit` / `abandon` | marker; never write or delete it |

`reflect submit` fills the rest of `ReflectionResult`: `batch_id` and
`base_version_id` from the snapshot, `outcome: 'merge'`, `candidate_content`
from `candidate.json`, `diff_md` from `diffContent(snapshot.base_version.content,
candidate)`. Each round pins the files it judged (`inputs_sha`), so after any
edit to `candidate.json`, `new-evals.json` or `revised-evals.json` you must run
`reflect eval` again before `submit`; submit refuses an unevaluated edit. `reflect abandon` sends `outcome: 'abandon'` with whatever
inferences exist, so the user still sees the "why" for each signal.

Shapes in brief:

```jsonc
// inferences.json: one entry per signal, in snapshot order (edits, then swaps)
[{ "signal": { "kind": "edit", "id": 12 },          // kind 'mirror_choice' for swaps
   "why_before_worse": "Spends nine words before the subject appears.",
   "why_after_better": "Says the same thing in five words, subject first.",
   "principle_keys": ["brevity", "leads_with_subject"],
   "new_principle_proposal": null,
   "confidence": 0.8 }]

// new-evals.json: pairwise tests, Jev must prefer `preferred` under principle_key
[{ "principle_key": "brevity",
   "spec": { "context": "<field + point + evidence quotes>",
             "preferred": "<after_text>", "rejected": "<before_text>",
             "principle_key": "brevity", "threshold": 0.5,
             "note": "edit 12: cut filler" },
   "source": "edit", "source_id": 12, "inference_index": 0 }]

// revised-evals.json
[{ "id": 7, "status": "quarantined", "reason": "Contradicts edits 12 and 15: the user now prefers the longer form when it carries a number." }]
```

## Hard rules

1. **Per user only.** `candidate.json` starts as a copy of
   `snapshot.base_version.content`. Never write to, or propose changes for,
   `snapshot.base_playbook`; it is read-only context. Unit evals belong to this
   user only.
2. **Retuning needs evidence.** You may change a principle's `question`,
   `threshold` or `weight` only when that principle will have at least
   **5** evals (`GATE.minEvalsToRetunePrinciple`): active evals in the snapshot
   plus your new ones, minus anything you quarantine. Examples, `statement`
   wording and section markdown may change freely.
3. **Contradictions are quarantined, never deleted.** When a snapshot eval and
   this batch's signals disagree (the user now prefers what the eval rejects),
   put the old eval in `revised-evals.json` with `status: "quarantined"` and a
   reason naming the signals. If the old eval was simply mis-specified (wrong
   principle, missing context) revise its `spec` and keep it `active`.
4. **Hard rules stay hard.** Do not change a principle's `kind`, and do not
   delete a base principle; set a lower weight instead (rule 2 applies).
5. **Evals test the user's taste, not your own.** `preferred` is always what
   the user chose (`after_text`, `picked_text`). Never invent a pair the user did
   not produce.
6. **No new dependencies, no code edits.** You write only inside
   `.reflect/<batch>/`.

## Steps

### 1. Load

Use Glob and Read on `.reflect/$ARGUMENTS/` (ops/reflector/run.sh allows only
Read, Glob, Grep, Write/Edit under `.reflect/`, and `npm run reflect`; no other
shell command will run). Read `snapshot.json`. If it is missing, run `npm run reflect -- pull` once and
look again; if it is still missing, stop (there is nothing to abandon). If
`signals.edits` and `signals.swaps` are both empty, run
`npm run reflect -- abandon $ARGUMENTS` and stop.

Note the user's principles (`base_version.content.principles`: key, kind,
question, threshold, weight, examples) and count active evals per principle.

### 2. Infer, one signal at a time

For each edit (`before_text` → `after_text`, with `field` and `context`) and
each swap (`shown_text` → `picked_text`), write one inference:

- `why_before_worse` / `why_after_better`: one concrete sentence each, about
  these words, not a generic style rule. "Drops 'in order to' and 'is able to'"
  beats "more concise".
- `principle_keys`: the existing principles this signal is evidence for, best
  first. Usually one or two. Use the existing keys whenever one fits; the base
  set is brevity, plain_words, leads_with_subject, mirrors_user_terms,
  no_banned_words.
- `new_principle_proposal`: only when no existing principle explains the edit
  and the same pattern shows up in at least two signals. Give a complete
  `Principle` (snake_case key, `kind: "preference"`, a choice question, threshold
  0.6, weight 1, the signals as examples). Otherwise `null`.
- `confidence`: 0..1. Below 0.5 for edits that are pure fact corrections,
  typos, or content changes rather than wording; those get no evals.

Pure insertions or deletions (`before_text` or `after_text` is `''`) are
evidence only for brevity (deletion) or for content, never for wording
principles; most get confidence below 0.5.

### 3. Write unit evals

For each inference with confidence ≥ 0.5, one eval per principle key (at most
two): `preferred` = the user's text, `rejected` = the replaced text, `context` =
the signal's field plus its context. An edit's `context` is the field text
before the save, then `\n\nEvidence:\n- quote` lines from the writer's slot
when there were any; keep the evidence, since `mirrors_user_terms` is judged
against it. If `context` is null or has no evidence, use the field name and the
surrounding sentences you can see, and do not write `mirrors_user_terms` evals
from that signal (Jev would have no user terms to compare against).
`threshold` 0.5 unless the principle's existing evals use another value.
`source` is `edit` or `mirror_choice`, `source_id` the signal id,
`inference_index` its index in `inferences.json`.

Then read the snapshot's active evals for the touched principles and apply
hard rule 3.

### 4. Draft the candidate

Copy `snapshot.base_version.content` to `candidate.json`, then:

- Add the strongest one or two signals per touched principle to its
  `examples` (`{ before, after, edit_id, note }`; `edit_id` only for edits).
  Keep at most 6 examples per principle; drop the oldest.
- If a principle reaches 5+ evals and the signals consistently push one way,
  you may: raise its `weight` (in steps of 0.25–0.5, max 3), sharpen its
  `question.instructions` with the user's own pattern (the spec's example:
  "Which candidate says it in the fewest words without losing meaning?"), or
  move its `threshold` by at most 0.1.
- Add an accepted `new_principle_proposal` as a new principle.
- Edit `sections.writer` only to add a short user-specific line the signals
  clearly support.

Write `summary.md`:

```md
# Batch <id> for <username>: <one-line outcome>

<2–4 sentences: what the signals show about this user's taste.>

## Changes
- <principle>: <what changed and on how many evals>
```

and `rationale.md`: a short paragraph on why this candidate should beat the
active version and which evals it rests on.

### 5. Run the gate, revise up to 5 rounds

```bash
npm run reflect -- eval $ARGUMENTS
```

It runs the suite twice (active version vs `candidate.json`, with
`new-evals.json` and `revised-evals.json` applied), appends a round to
`rounds.json`, and prints the per-principle table and the gate decision. The
gate merges only if all hold:

- candidate pass rate ≥ baseline pass rate,
- no principle drops by more than 5 points,
- every new eval passes on the candidate,
- every principle whose question, threshold or weight changed has ≥ 5 evals.

If it fails, read which condition failed and revise, smallest change first:

| Failure | Revise |
|---|---|
| A new eval fails | Check the eval is right (principle, context). If it is right, sharpen that principle's question or add the pair as an example. If the pair does not really show that principle, drop the eval and lower the inference's confidence. |
| A principle dropped | Undo the change to that principle, or narrow its question. |
| Too few evals for a retune | Revert the question/threshold/weight change; keep the examples. |
| Pass rate fell | Revert the last change. |

Run `eval` again after each revision. Stop after round 5 (`GATE.maxRounds`).

### 6. Submit or abandon

- The last round's gate says merge: `npm run reflect -- submit $ARGUMENTS`.
- Otherwise, or on any error you cannot fix:
  `npm run reflect -- abandon $ARGUMENTS --reason "<one paragraph: why>"`. The
  reason becomes the batch's summary on the dashboard. Abandon still sends
  `inferences.json` and the evals, so write those first when you can.

`submit` refuses locally when the last round does not pass the gate or the
files changed since it. The server can still refuse (the user's active version
moved since the pull, or its re-check of the gate disagrees); that ends the
batch as abandoned on the server. Do not retry a server refusal.

### 7. Report

End with a short plain-text report on stdout (run.sh logs it): batch id, user,
signals, inferences, new and quarantined evals, rounds with baseline →
candidate pass rates, and merged vN or abandoned with the reason.
