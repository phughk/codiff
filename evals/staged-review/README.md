# Staged review evaluations

Acceptance runs for staged review (see the "Staged Review" section of the top-level README). Each
case generates a full staged review plan with a real agent and reports:

- **Coverage**: units assigned by the agent over all units. Units in the Unassigned stage count as
  misses; the target is 100%.
- **Unknown and duplicate ids** the agent returned (dropped by Codiff).
- **Refactor ordering**: whether each refactor named in `cases.json` has a stage whose title or
  summary mentions it, ahead of the first `core` stage. Read the printed stage list to confirm by
  hand; a keyword match is only a hint.
- **Pairs**: whether the expected delete + add pairs were detected as renames.
- **Duration and digest size**, for tuning the timeout.

```sh
# The monospace case needs a checkout of directus/monospace containing the PR commit.
CODIFF_EVAL_MONOSPACE=~/Projects/monospace/pr-1 \
  node evals/staged-review/run.mjs --agents claude,codex --repetitions 2

node evals/staged-review/run.mjs --case codiff-large --agents claude --model sonnet
```

Results are written to `evals/staged-review/results/` (one JSON per run plus `report.json`).
