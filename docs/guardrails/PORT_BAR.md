# Port bar

The neutral guardrail names and required deep-lane names are provider-independent. A separate Rust port emits the same neutral check names, implements equivalent provider harnesses behind the same required deep-lane names, and maps its own provider checks, keeping the same merge-gate algorithm.

## Neutral required checks

- `slop gate`
- `guardrails fast`
- `guardrails evidence`
- `guardrails mutation`

## Required deep checks

- `guardrails model nightly`
- `guardrails mutation full`
- `guardrails fuzz nightly (ubuntu-latest)`
- `guardrails fuzz nightly (windows-latest)`
- `guardrails fuzz nightly (macos-latest)`
- `guardrails dst nightly`

## Scheduled nightly-only lane

- `guardrails assurance nightly` in `guardrails-nightly.yml`; it is scheduled and dispatch-only, not a PR check.

Job display names and matrix suffixes map one-to-one to GitHub check names: the `fuzz-nightly` YAML job has matrix `os: [ubuntu-latest, windows-latest, macos-latest]` and emits the three required `guardrails fuzz nightly (<os>)` checks. The other five required deep checks are single YAML jobs.

## Scala provider checks

The classic Joern provider requires the four neutral checks, the six required deep checks, then `lint-and-format`, `validate-citation`, `test (ubuntu-latest)`, `test (windows-latest)`, and `test (macos-latest)` (15 names). These names are recorded in `guardrails/port-bar.json` and `slopbuster.config.json`.

## Rust example checks

The Rust provider copies the four neutral checks and six required deep checks, followed by `rustfmt`, `clippy`, and `test (ubuntu-latest)` (13 names). It keeps `guardrails fast` meaning static checks, `slop gate` meaning the pinned SlopBuster gate plus assurance and pipeline, and reuses `guardrails/contracts/cpg-schema.json`, the behavior snapshot shape, the workspace statechart JSON, `guardrails/ontology.json`, and the inventory shapes. A Rust port must provide real provider implementations for model TLC coverage, mutation full, three-OS fuzz nightly, and DST nightly rather than fake jobs, then runs the same `merge:check` logic against its `requiredChecks` list.

Scala-specific suite counts, JaCoCo percentages, and Scala marker hooks are evidence of this provider and do not prove the port's behavior. Port evidence must come from its own test and coverage tooling against the shared contracts.
