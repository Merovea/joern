# Port bar

The neutral guardrail names and lane names are provider-independent. A separate Rust port emits the same neutral
check names and maps its own provider checks, keeping the same merge-gate algorithm.

## Neutral required checks

- `slop gate`
- `guardrails fast`
- `guardrails evidence`
- `guardrails mutation`

## Deep lanes

- `guardrails assurance nightly`
- `guardrails mutation full`
- `guardrails fuzz nightly (ubuntu-latest)`
- `guardrails fuzz nightly (windows-latest)`
- `guardrails fuzz nightly (macos-latest)`
- `guardrails dst nightly`
- `guardrails model nightly`

## Scala provider checks

The classic Joern provider requires the neutral checks plus `lint-and-format`, `validate-citation`,
`test (ubuntu-latest)`, `test (windows-latest)`, and `test (macos-latest)`. These names are recorded in
`guardrails/port-bar.json` and `slopbuster.config.json`.

A Rust port copies the neutral check and lane names, keeps `guardrails fast` meaning static checks, `slop gate`
meaning the pinned SlopBuster gate plus assurance and pipeline, and replaces provider checks with its own lint and
test jobs. It reuses `guardrails/contracts/cpg-schema.json`, the behavior snapshot shape, the workspace statechart
JSON, `guardrails/ontology.json`, and the inventory shapes, then runs the same `merge:check` logic against its
`requiredChecks` list.

Scala-specific suite counts and JaCoCo percentages are evidence of this provider and do not prove the port's
behavior. Port evidence must come from its own test and coverage tooling against the shared contracts.
