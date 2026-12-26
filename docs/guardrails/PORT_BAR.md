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

The Rust provider copies the four neutral checks and six required deep checks, followed by `rustfmt`, `clippy`, and `test (ubuntu-latest)` (13 names). It keeps `guardrails fast` meaning static checks and `slop gate` meaning the pinned SlopBuster gate plus assurance and pipeline. Shared provider-neutral artifacts are exported with `node guardrails/scripts/check-port-parity.mjs --export <dir>` (exactly 37 files, no manifest) and validated against a clean Rust checkout with `node guardrails/scripts/check-port-parity.mjs --candidate <dir> --candidate-repo <repo>`. The candidate bundle requires `manifest.json` with provider `rust`, implementation commit, clean tree, producer path and SHA-256, generator command starting with the producer path, Scala oracle commit and per-artifact SHA-256 hashes; an exported oracle directory without a manifest is rejected. Shared artifacts include `cpg-schema.json` version 3 with reflection-derived edge endpoint metadata, `cli.json`, the provider-neutral behavior version 2 and fuzz config projections, 13 multi-file project manifest fixture artifacts, 13 version 3 behavior snapshots with observables/error inputs/dataflow flows, `fuzz/corpus.json`, `port/config.json`, `port-bar.json`, `ontology.json`, the workspace statechart and TLA+/cfg files. Behavior config divergences are oracle-only leaf-level acceptance entries validated by the behavior layer, rejected on growth against base by the inventory ratchet, and applied by the comparator only after candidate snapshot structural validation; unlisted, stale, expected-mismatched or structurally invalid snapshots fail. Behavior-fixture project manifests are exported and byte-compared as opaque text; parity does not JSON-validate those fixture artifacts. This comparator is a static provenance-checked artifact gate, not evidence that the candidate executes or matches behavior; `portOracle` measures local Scala contract layers only. A Rust port must provide real provider implementations for model TLC coverage, mutation full, three-OS fuzz nightly, and DST nightly rather than fake jobs, then runs the same `merge:check` logic against its `requiredChecks` list. Remaining candidate execution, product CLI/pass-config dataflow, deeper corpora, compile/dependency matrices, full resolver and semantics libraries, querydb, CLI, serialization, console/REPL/script/plugin/workspace/API and provider-lane work is listed in the roadmap.

Scala-specific suite counts, JaCoCo percentages, and Scala marker hooks are evidence of this provider and do not prove the port's behavior. Port evidence must come from its own test and coverage tooling against the shared contracts.

Private query-pack content, names, paths, fixtures, expected outputs, logs and unsanitized digests never enter tracked files, `guardrails/reports/`, public CI artifacts, PRs or issues; only sanitized aggregate counts or digests kept outside the repository are allowed. No private lane is implemented in this repository, and `.gitignore`/SlopBuster ignore synchronization is an accidental-commit guard, not a security boundary.
