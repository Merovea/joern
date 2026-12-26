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

The Rust provider copies the four neutral checks and six required deep checks, followed by `rustfmt`, `clippy`, and `test (ubuntu-latest)` (13 names). It keeps `guardrails fast` meaning static checks and `slop gate` meaning the pinned SlopBuster gate plus assurance and pipeline. Shared provider-neutral artifacts are exported with `node guardrails/scripts/check-port-parity.mjs --export <dir>` (exactly 134 files from 25 definitions, no manifest) and validated against a clean Rust checkout with `node guardrails/scripts/check-port-parity.mjs --candidate <dir> --candidate-repo <repo>`. The candidate bundle requires `manifest.json` with provider `rust`, implementation commit, clean tree, producer path and SHA-256, normalized generator command starting with the producer path, Scala oracle commit, per-artifact SHA-256 hashes and conformance receipts binding candidate CLI/serialization runner and contract hashes plus exact counts to oracle rendered bytes; an exported oracle directory without a manifest is rejected. Shared artifacts include `cpg-schema.json`, `cli.json`, the provider-neutral behavior and fuzz config projections, 13 behavior fixture manifests, 13 behavior snapshots, `fuzz/corpus.json`, querydb config/traversal/fixtures/expected files (37 scanners, 50 fixtures, 37 expected files), serialization formats/roundtrips with embedded graph, console contracts, CLI fixture/runner and serialization runner, differential config/fuzz vectors, `port/config.json`, `port-bar.json`, `ontology.json`, the workspace statechart and TLA+/cfg files. This comparator is a static provenance-checked artifact gate, not evidence that the candidate executes or matches behavior; `portOracle` measures 11 local Scala contract layers only. A Rust port must provide real provider implementations for model TLC coverage, mutation full, three-OS fuzz nightly, and DST nightly rather than fake jobs, then runs the same `merge:check` logic against its `requiredChecks` list. Remaining candidate execution, live differential provider observations, differential lane artifact emission, dataflow, querydb/CLI/serialization/console runtime and provider-lane work is listed in the roadmap.

This repository now contains the in-repo provider harness workspace `rust-provider/`: `rust-provider/guardrails/provider.json` maps the 13 canonical names to provider workflow jobs whose check names are prefixed `rust-provider: ` to avoid duplicate GitHub check contexts in the monorepo; `rust-provider/scripts/check-provider.mjs` validates the mapping, workflows (including filter coverage for every bundle input and validator path), and lane configs; `rust-provider/scripts/merge-gate.mjs` wraps the shared merge-gate evaluator for standalone provider enforcement and fixture tests. The provider checks are advisory in this monorepo because branch protection remains the 15 Scala contexts; standalone repository extraction clears the prefix and enforces the 13 provider checks. The producer exports the 134-artifact candidate bundle plus provenance manifest and conformance receipts, and the evidence lane independently recomputes Node oracle rendered hashes and runs `check-port-parity.mjs` on a clean checkout as a static projection/provenance self-consistency gate with a bounded trust assumption that shared contract content changes are gated by Scala contract validators and review; it is not an independent behavioral oracle. Deep lanes execute real provider harness work: the model lane checks the provider-owned `BundlePublish` TLA+/cfg with pinned TLC (19 operators), mutation mutates provider Rust source, fuzz runs seeded provider contract/path/manifest checks on ubuntu/windows/macos, and DST simulates the staged bundle writer; these are provider harness self-consistency lanes, not Joern parser/frontend parity. The provider workspace pins Rust 1.96.0 intentionally and independently of the Scala `rust2cpg` 1.100.0 snapshot matrix. Remaining standalone repository extraction, live candidate execution, differential lane artifact emission, dataflow, querydb, CLI, serialization, console/REPL/script/plugin/workspace/API and full parser/rewrite work is listed in the roadmap.

Scala-specific suite counts, JaCoCo percentages, and Scala marker hooks are evidence of this provider and do not prove the port's behavior. Port evidence must come from its own test and coverage tooling against the shared contracts.

Private query-pack content, names, paths, fixtures, expected outputs, logs and unsanitized digests never enter tracked files, `guardrails/reports/`, public CI artifacts, PRs or issues; only sanitized aggregate counts or digests kept outside the repository are allowed. No private lane is implemented in this repository, and `.gitignore`/SlopBuster ignore synchronization is an accidental-commit guard, not a security boundary.
