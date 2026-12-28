# Rust provider harness

This workspace is the in-repo Rust provider harness and candidate runner increment for Joern. It projects the shared provider-neutral contract artifacts into the 134-artifact candidate layout plus a provenance manifest and conformance receipts, and runs real provider-owned model, mutation, fuzz, DST, chaos, Lean observation, and evidence lanes. The Lean and chaos work adds no new provider check or lane: it keeps 13 checks and 6 lanes and extends the evidence lane with 16 sorted required tests and rendered-artifact observations.

## Workspace layout

- `crates/joern-provider` implements the `joern-provider` binary and library with contract projection, normalized provenance manifest generation, conformance receipts, staged writing, provider-owned `BundlePublish` model checking, seeded contract fuzzing, deterministic staged-writer simulation, the `lean-observe` CLI command, and rendered-artifact Lean observation rendering.
- The exporter derives its 25 bundle artifact definitions (20 direct and 5 expansion definitions for behavior fixtures, behavior snapshots, querydb fixtures, querydb expected files and CLI fixtures), 3 transforms (identity, behavior-config and fuzz-config) and all 134 candidate paths from `guardrails/contracts/port/config.json`. It validates schema version 3, behavior config version 2 with 13 dataflow fixtures and project manifests, CLI version 2, querydb config/traversal version 1, serialization formats/roundtrips version 1 with the embedded graph, console contracts version 1, differential config/fuzz-vectors version 1 and the port conformance declaration. Direct identity JSON preserves source key order with 2-space pretty JSON and one trailing LF, matching Node oracle bytes; the Lean/chaos update changes the bytes of `port/config.json` and `ontology.json` and updates their golden length/SHA entries.
- `guardrails/provider.json` maps the 13 canonical neutral/deep/producer check names to provider workflow jobs with the monorepo collision-safe prefix `rust-provider: ` and declares lane config/report paths. Both provider workflows filter on the exact broad path list covering all bundle inputs, fixtures, validators, ownership/mutation inputs, workflows and provider files.
- `guardrails/evidence-lane.json`, `guardrails/mutation/config.json`, `guardrails/fuzz/config.json` with `corpus.json`, `guardrails/dst/config.json`, `guardrails/chaos/scenarios.json`, and `guardrails/model/` own the provider lane inputs. The evidence lane has 16 sorted required tests including `lean_observations_match_shared_contract`; chaos has 5 provider-owned export/writer fault scenarios with deterministic `FileOps` injection and fresh runtime markers. The TLC jar pin and cache reuse the shared `guardrails/scripts/tlc.json` and `guardrails/.cache/tlc/tla2tools-1.7.4.jar`.
- `scripts/` contains provider fast validation, evidence/parity wiring, chaos and Lean runners, mutation/model runners, merge-gate fixture evaluation, and provider Node tests.
- Provider reports are written only under ignored `rust-provider/target/reports/`. The provider evidence job runs `run-provider-evidence.mjs` (no condition), `run-provider-chaos.mjs` (`if: always()`), and `run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json` (`if: always()`) with 120-minute timeout and `if: always()` error-on-missing uploads for evidence, chaos and Lean reports. The root required `guardrails evidence` job also runs provider chaos and Lean observations for the monorepo scope.

## Local commands

Run from the repository root:

- `node rust-provider/scripts/check-provider.mjs`
- `node --test "rust-provider/scripts/test/*.test.mjs"`
- `cargo fmt --manifest-path rust-provider/Cargo.toml --all --check`
- `cargo clippy --manifest-path rust-provider/Cargo.toml --workspace --all-targets --locked -- -D warnings`
- `cargo test --manifest-path rust-provider/Cargo.toml --workspace --locked`
- `node rust-provider/scripts/run-provider-evidence.mjs` on a clean committed checkout
- `node rust-provider/scripts/run-provider-chaos.mjs` (list timeout 600000 ms, test timeout 480000 ms)
- `node guardrails/scripts/run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json`
- `cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- lean-observe --source-root <root> --output <observations-dir> --implementation-commit <40-hex>`
- `node rust-provider/scripts/run-mutation.mjs --smoke`
- `node rust-provider/scripts/run-mutation.mjs --full`
- `node rust-provider/scripts/run-model.mjs`
- `cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- fuzz-nightly --config rust-provider/guardrails/fuzz/config.json --corpus rust-provider/guardrails/fuzz/corpus.json --report rust-provider/target/reports/fuzz/summary.json --mode nightly`
- `cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- dst-nightly --config rust-provider/guardrails/dst/config.json --source-root . --report rust-provider/target/reports/dst/summary.json --mode nightly`
- `node rust-provider/scripts/merge-gate.mjs --fixture <pr-shaped-json>`

## Scope and trust boundaries

The provider checks are advisory in this monorepo because branch protection keeps the 15 Scala provider contexts. Standalone extraction clears `checkNamePrefix` to an empty string, uses exact canonical check names, and enforces them through `merge-gate.mjs` and its own branch protection.

The candidate exporter reads only declared shared contract source paths under `--source-root` and never reads an exported oracle bundle. In this monorepo the candidate and oracle checkouts share a clean `HEAD`, so the evidence lane is a static projection/provenance self-consistency gate with a bounded oracle trust assumption; shared contract content changes remain gated by the Scala contract validators and review. The evidence lane requires exactly 134 exported artifacts plus `manifest.json`, verifies every artifact hash, recomputes the Node oracle rendered hashes for the CLI and serialization conformance receipts, runs the 16 sorted required tests, renders the provider's 15 Lean observation manifests from its rendered candidate artifacts (`graph-schema` and 13 `behavior-snapshot` subjects in `contract` mode, plus one `serialization-graph` subject in `contract` mode; runtime serialization observations belong to the Scala oracle only for this scope), and requires `port parity: 134/134 oracle artifacts matched`; missing, extra, partial or drifted artifacts fail closed. The observer uses non-trimming `contracts::normalize_lf` (CRLF and lone CR to LF, preserving missing or repeated trailing LF) for input SHA-256 digests, and each manifest payload must equal the parsed normalized input. `run-lean.mjs --scope rust-provider --observe-rust-provider` validates those manifests and runs the compiled Lean checker with a 600000 ms observer budget; monorepo runs validate 31 manifests (16 Scala oracle and 15 Rust provider).

The provider chaos lane (`tests/chaos.rs`, 5 scenarios) uses real `export_candidate_bundle`/`render_candidate_bundle` and a deterministic `FileOps` fault double to cover missing source, corrupt contract, unsafe output, nonempty destination, and publish I/O fault injection at first write, late write, cleanup and rename/publish. It writes fresh markers only after assertions to `rust-provider/target/reports/chaos/runtime/<id>.json` and `run-provider-chaos.mjs` validates exact test listing/results and writes `rust-provider/target/reports/chaos/summary.json` even on timeout or exit failure. It is a provider harness fault-handling gate, not parser/frontend parity.

The model lane checks the provider-owned `BundlePublish` TLA+/cfg state machine with pinned TLC and does not model or prove the Scala workspace lifecycle or a Rust workspace implementation. Mutation, fuzz, chaos, and DST lanes exercise provider harness Rust source and staged-writer/contract/path/manifest code; they are provider harness self-consistency lanes, not Joern parser, frontend, dataflow, querydb, CLI, or behavioral parity evidence. Lean proofs concern only the explicit formal invariants and checker definitions shared with the Scala oracle contract data; they do not prove parser, dataflow, query, format codec or behavioral equivalence.

Live differential and differential lane artifact emission remain separate oracle/scaffolding contracts: the provider harness does not fake live candidate results or differential lane artifacts, and those remain documented integration points for a real provider.

The workspace pins Rust 1.96.0 intentionally for the provider harness, independent of the Scala `rust2cpg` snapshot matrix toolchain 1.100.0. The implementation does not include the Rust Joern parser/rewrite or a separate provider repository; those remain roadmap dependencies.
