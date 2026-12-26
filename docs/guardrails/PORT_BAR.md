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

The Rust provider copies the four neutral checks and six required deep checks, followed by `rustfmt`, `clippy`, and `test (ubuntu-latest)` (13 names). It keeps `guardrails fast` meaning static checks and `slop gate` meaning the pinned SlopBuster gate plus assurance and pipeline. Shared provider-neutral artifacts are exported with `node guardrails/scripts/check-port-parity.mjs --export <dir>` (exactly 43 files, no manifest) and validated against a clean Rust checkout with `node guardrails/scripts/check-port-parity.mjs --candidate <dir> --candidate-repo <repo>`. The candidate bundle requires `manifest.json` with provider `rust`, implementation commit, clean tree, producer path and SHA-256, generator command starting with the producer path, Scala oracle commit, per-artifact SHA-256 hashes, and hash/count-bound `conformance` receipts for CLI and serialization runners and contracts; an exported oracle directory without a manifest, missing/wrong receipts, unsafe paths, or dirty provenance is rejected. Shared artifacts include `cpg-schema.json`, `cli.json` (version 2 with 21 baseline probes, 25 commands and 3 workflows), the provider-neutral behavior and fuzz config projections, 13 behavior fixture source files, 13 behavior snapshots, `fuzz/corpus.json`, `port/config.json` (11 local contract layers), `port-bar.json`, `ontology.json`, the workspace statechart and TLA+/cfg files, serialization format/roundtrip contracts (9 formats, 8 interchange, 7 roundtrips), the console contract (8 contracts), the CLI fixture, and the shipped CLI/serialization runner artifacts. This comparator is a static provenance-checked artifact gate, not evidence that the candidate executes or matches behavior; `portOracle` measures local Scala contract layers only, and new `serializationFormats`/`consoleContracts` coverage categories measure local contract shape. A Rust port must provide real provider implementations for model TLC coverage, mutation full, three-OS fuzz nightly, and DST nightly rather than fake jobs, then runs the same `merge:check` logic against its `requiredChecks` list. Remaining candidate execution, dataflow, querydb, expanded CLI/serialization corpus, interactive REPL TTY, plugin import across frontends, full frontend-server auth/network end-to-end and provider-lane work is listed in the roadmap.

The static parity bundle check still applies and does not prove runtime equivalence. The future Rust candidate integrates with the live differential harness by implementing the provider command contract (`parse`, `export`, and `query` subcommands with the flags and outputs defined in `docs/plans/joern-rust-live-differential.md`) and staged CLI launchers matching `guardrails/contracts/behavior/cli.json` binary names. Run `node guardrails/scripts/check-live-differential.mjs --candidate-repo <clean repo> --candidate-command <repo-relative provider> --candidate-bin-dir <repo-relative bin dir>` against a real staged distribution; a future Rust provider workflow should upload `guardrails/reports/live-differential/` after a manual run and may add a required check only with its real provider implementation. No fake Rust provider or readiness claim is added here.

Scala-specific suite counts, JaCoCo percentages, and Scala marker hooks are evidence of this provider and do not prove the port's behavior. Port evidence must come from its own test and coverage tooling against the shared contracts.

Private query-pack content, names, paths, fixtures, expected outputs, logs and unsanitized digests never enter tracked files, `guardrails/reports/`, public CI artifacts, PRs or issues; only sanitized aggregate counts or digests kept outside the repository are allowed. No private lane is implemented in this repository, and `.gitignore`/SlopBuster ignore synchronization is an accidental-commit guard, not a security boundary.

Provider differential lane artifacts use `guardrails/contracts/differential/config.json` with provenance-bound lane JSON files validated by `check-differential-lanes.mjs`; provider harness emission, provider check/workflow wiring and parity-bundle expansion are integration points owned by the provider and live differential workstreams. Required check names and the 37-artifact parity bundle count are unchanged in this increment, and budget ceilings / debt metadata are documented in `docs/guardrails/README.md`.
