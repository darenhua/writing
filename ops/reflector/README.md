# Dev-box reflector

Runs reflection batches on the dev box. A user presses **Reflect**, which queues a
batch in production. Every 5 minutes this reflector pulls the batch and runs Claude
Code headless on it (`/reflect <batch>`). The run tests a candidate playbook
against the user's unit evals, then either merges it through the internal API or
abandons it. Background: PRIMARY-SPEC "One reflection batch, per user".

The reflector holds a bearer token and nothing else: no database credentials and
no deploy keys. Its whole state is `.reflect/<batch>/`, which is gitignored, holds
user content, and uses file mode 0600.

## Pieces

| File | What it does |
|---|---|
| `run.sh` | One cycle: check the stop file, take the lock, run `reflect pull`, run `claude -p "/reflect <id>"` for each open local batch, classify each result |
| `writing-reflector.service` | systemd user oneshot that runs `run.sh` |
| `writing-reflector.timer` | Starts the service 5 minutes after the previous cycle ends |
| `scripts/reflect.ts` | The CLI that `run.sh` and the `/reflect` skill call: `pull`, `pending`, `eval`, `submit`, `abandon` |
| `.claude/skills/reflect/` | The workflow Claude follows for one batch |

## A batch's files (`.reflect/<batch>/`)

| File | Written by | Type |
|---|---|---|
| `snapshot.json` | `reflect pull` | `ReflectionSnapshot` |
| `inferences.json` | skill | `ReflectionResult['inferences']` |
| `new-evals.json` | skill | `ReflectionResult['new_unit_evals']` |
| `revised-evals.json` | skill, optional | `ReflectionResult['revised_unit_evals']`. `quarantined` drops the eval from the suite; a `spec` replaces it |
| `candidate.json` | skill | `PlaybookContent`, the full effective content |
| `summary.md`, `rationale.md` | skill, optional | `summary_md`; `rationale` comes from `rationale.md`, else the `## Rationale` section of `summary.md`, else all of `summary.md` (generated when missing) |
| `rounds.json` | `reflect eval` | one entry per round: both suite reports, the gate, and a hash of the inputs |
| `submitted` | `submit` / `abandon` | the server's response; marks the batch closed locally |

`reflect eval <batch>` runs the same suite on both sides. The suite is the
snapshot's active evals, with revisions applied, plus the new evals. It runs on
`snapshot.base_version.content` (the baseline) and on `candidate.json`. It
prints one table and the gate decision.

It exits 0 whether the gate merges or refuses. It exits 1 only on an error, and
an errored round, such as a failed Jev call, is not recorded.

`submit` checks two things before it sends anything:
- the last round's gate merges;
- the files haven't changed since that round.

The server then re-runs `decideGate` on the last round before it merges.

## Install (pdev-box, user scope)

```bash
cd ~/code/writing-evals && npm ci
mkdir -p ~/.config/writing-reflector
cat > ~/.config/writing-reflector/env <<'EOF'
WRITING_API_URL=https://<prod host>
INTERNAL_SERVICE_TOKEN=<same value as the API's>
# optional
REFLECTOR_ALERT_WEBHOOK=<slack incoming webhook>
REFLECT_MODEL=sonnet
JEV_MODE=llm
EOF
chmod 600 ~/.config/writing-reflector/env
cp ops/reflector/writing-reflector.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now writing-reflector.timer
```

Check on it:

```bash
systemctl --user list-timers writing-reflector.timer
systemctl --user show writing-reflector.service -p Result,ExecMainStatus
journalctl --user -u writing-reflector.service -n 50
```

Run one cycle by hand: `ops/reflector/run.sh`, with the env file's variables
exported.

## Failure handling

| Situation | What happens |
|---|---|
| Another cycle is running | Skips (lock directory `~/.local/state/writing-reflector/lock`; a dead holder's lock is reclaimed) |
| API returns 401/403 (bad token) or 503 / no token (config) | Writes `~/.local/state/writing-reflector/STOPPED`, alerts, exits 3. Later cycles skip until you `rm` it |
| Claude auth failure (401, credential or OAuth message in the result) | Same stop and alert. The batch's attempt is not counted |
| Rate limit (429/529, "rate limit", "overloaded") | Ends the cycle quietly; the batch retries next cycle, attempt not counted |
| A run ends without submit or abandon | Counts an attempt. After `REFLECT_MAX_ATTEMPTS` (3) the batch is abandoned, because a batch stuck in `pulled` blocks the user's next Reflect |
| API down or network error on pull | Exit 2, retried next cycle |

Results are classified from Claude's JSON (`is_error`, `api_error_status`), never
from the exit code alone. Each run's output is kept, at mode 0600, in
`~/.local/state/writing-reflector/runs/<batch>-<n>.{json,err}`. Alerts carry batch
ids and classifications only.

Kill switches:
- `touch ~/.local/state/writing-reflector/STOPPED`
- `systemctl --user disable --now writing-reflector.timer`

## Tool permissions

`run.sh` runs Claude with:
- `--setting-sources project`, which repo skills need (proven in the 05-loop spike);
- `--permission-mode dontAsk`;
- `--allowedTools Read Write Edit Glob Grep Skill "Bash(npm run reflect:*)" "Bash(npm run --silent reflect:*)" "Bash(npm run eval:*)"`;
- `--disallowedTools WebFetch WebSearch Task NotebookEdit`.

Write and Edit are not path-scoped. Path-scoped rules are unverified headless, and if
they denied every write, each batch would burn its 3 attempts and abandon. The
`Bash(npm run …:*)` prefix rules are also unverified headless. Override the list with
`REFLECT_ALLOWED_TOOLS` (comma-separated).
