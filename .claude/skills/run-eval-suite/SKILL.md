---
name: run-eval-suite
description: Run and read a user's unit-eval suite with `npm run eval`, either against their active playbook, a candidate content file, or a pulled reflection batch, and explain the per-principle table, Jev latency and gate decision. Use when asked to "run the evals", "check the suite for <user>", "does this candidate pass", or to read an eval table.
argument-hint: --user <name> [--candidate file.json] | --batch <dir>
allowed-tools: Read, Glob, Grep, Bash(npm run eval:*)
---

# Run the eval suite

Each user owns a suite of pairwise unit evals (`unit_evals`, status `active`).
One eval passes when Jev, asked only about its principle, gives the preferred
sentence at least `threshold` probability of beating the rejected one
(`src/jev/pairwise.ts`). The suite is what gates playbook changes
(`src/evals/gate.ts`). Read `.claude/skills/reflect/SKILL.md` for the batch flow.

## Commands

```bash
# The user's active suite against their active playbook version
npm run eval -- --user daren

# The same suite against a candidate PlaybookContent file (baseline vs candidate)
npm run eval -- --user daren --candidate .reflect/42/candidate.json

# A pulled batch: snapshot evals + new-evals.json, active version vs candidate.json
npm run eval -- --batch .reflect/42

# Inside a batch, record a round and print the gate (what the reflect skill uses;
# it writes rounds.json, so leave it to the reflector unless you mean to)
npm run reflect -- eval 42
```

`--user` reads the local database (`POSTGRES_URL`, loopback only). `--batch`
needs no database and records nothing. `--concurrency N` sets Jev calls in
flight (default 4).

Jev mode comes from the environment (`src/jev/index.ts`): `JEV_MODE=fake` is
deterministic heuristics and free; `llm` uses the Vertex model from `.env`
(may 403 locally); `http` needs `JEV_BASE_URL`. Say which mode a result came
from when you report it. Fake-mode numbers say whether the plumbing works, not
whether the playbook is good.

## Reading the output

One table, principles × {baseline, candidate}, then the gate (real output, fake mode):

```
Batch 7 · alex · 16 evals (8 new) · 1 round(s) recorded
Retuned principles: mirrors_user_terms

Principle                   v2   candidate  Δ pts  v2 p50/p95 ms  candidate p50/p95 ms
------------------  ----------  ----------  -----  -------------  --------------------
plain_words           4/4 100%    4/4 100%      0            0/1                   0/0
mirrors_user_terms  12/12 100%  12/12 100%      0            0/1                   0/1
(new evals)           8/8 100%    8/8 100%      0              -                     -
------------------  ----------  ----------  -----  -------------  --------------------
TOTAL               16/16 100%  16/16 100%      0            0/1                   0/1

GATE: MERGE
  ok   pass rate 16/16 (100%) vs baseline 16/16 (100%)
  ok   no principle dropped more than 5 pts
  ok   8 new eval(s) pass on the candidate
  ok   retuned principles have >= 5 evals each (mirrors_user_terms)
```

- **Pass rate** is passed/total per principle and overall. `(new evals)` are this
  batch's evals (no id yet); they also count in their principle's row.
- **Δ pts** is candidate minus baseline in percentage points. Any principle
  below −5 fails the gate (`GATE.maxPrincipleDropPts`).
- **Latency** (`p50/p95 ms`, per principle and total): always report p95 with p50. A high p95 in `llm` mode usually
  means retries or a cold model, not a slow suite.
- **Gate** (with a candidate or batch): merge only if the candidate's pass rate
  ≥ baseline's, no principle drops more than 5 points, every new eval passes on
  the candidate, and any principle whose question, threshold or weight changed
  has ≥ 5 evals. The output lists one reason per condition.

## What to look at when something fails

- **An eval fails on both columns:** the eval is probably wrong (principle,
  missing context), or the principle's question cannot see the difference.
  Read its spec before changing the playbook.
- **An eval passes on baseline and candidate:** it guards an existing win; fine,
  but it is not evidence the candidate improved anything.
- **A principle with one or two evals swings 50 points:** small suites are
  noisy. Prefer more evals over retuning; retunes need 5+.
- **Everything passes in fake mode, fails in llm mode:** the fake heuristics
  are not the real judge. Trust the llm run, and check its p95 for timeouts.

## Reporting

One table across everything compared (users or rounds × principles ×
baseline/candidate, plus pass rate and p50/p95), not one table per run. State
the Jev mode, the playbook version numbers compared, and the gate decision.
