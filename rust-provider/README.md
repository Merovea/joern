# Rust provider harness

This workspace is the in-repo Rust provider harness and candidate runner increment for Joern. It projects the shared provider-neutral contract artifacts into the 134-artifact candidate layout plus a provenance manifest and conformance receipts, and runs real provider-owned model, mutation, fuzz, DST, and evidence lanes.

## Workspace layout

- `crates/joern-provider` implements the `joern-provider` binary and library with contract projection, normalized provenance manifest generation, conformance receipts, staged writing, provider-owned `BundlePublish` model checking, seeded contract fuzzing, and deterministic staged-writer simulation.
- The exporter derives its 25 bundle artifact definitions (20 direct and 5 expansion definitions for behavior fixtures, behavior snapshots, querydb fixtures, querydb expected files and CLI fixtures), 3 transforms (identity, behavior-config and fuzz-config) and all 134 candidate paths from `guardrails/contracts/port/config.json`. It validates schema version 3, behavior config version 2 with 13 dataflow fixtures and project manifests, CLI version 2, querydb config/traversal version 1, serialization formats/roundtrips version 1 with the embedded graph, console contracts version 1, differential config/fuzz-vectors version 1 and the port conformance declaration. Direct identity JSON preserves source key order with 2-space pretty JSON and one trailing LF, matching Node oracle bytes.
- `guardrails/provider.json` maps the 13 canonical neutral/deep/producer check names to provider workflow jobs with the monorepo collision-safe prefix `rust-provider: ` and declares lane config/report paths. Provider workflows filter on all bundle input and validator paths plus provider files.
- `guardrails/evidence-lane.json`, `guardrails/mutation/config.json`, `guardrails/fuzz/config.json` with `corpus.json`, `guardrails/dst/config.json`, and `guardrails/model/` own the provider lane inputs. The TLC jar pin and cache reuse the shared `guardrails/scripts/tlc.json` and `guardrails/.cache/tlc/tla2tools-1.7.4.jar`.
- `scripts/` contains provider fast validation, evidence/parity wiring, mutation/model runners, merge-gate fixture evaluation, and provider Node tests.
- Provider reports are written only under ignored `rust-provider/target/reports/`.

## Local commands

Run from the repository root:

- `node rust-provider/scripts/check-provider.mjs`
- `node --test "rust-provider/scripts/test/*.test.mjs"`
- `cargo fmt --manifest-path rust-provider/Cargo.toml --all --check`
- `cargo clippy --manifest-path rust-provider/Cargo.toml --workspace --all-targets --locked -- -D warnings`
- `cargo test --manifest-path rust-provider/Cargo.toml --workspace --locked`
- `node rust-provider/scripts/run-provider-evidence.mjs` on a clean committed checkout
- `node rust-provider/scripts/run-mutation.mjs --smoke`
- `node rust-provider/scripts/run-mutation.mjs --full`
- `node rust-provider/scripts/run-model.mjs`
- `cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- fuzz-nightly --config rust-provider/guardrails/fuzz/config.json --corpus rust-provider/guardrails/fuzz/corpus.json --report rust-provider/target/reports/fuzz/summary.json --mode nightly`
- `cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- dst-nightly --config rust-provider/guardrails/dst/config.json --source-root . --report rust-provider/target/reports/dst/summary.json --mode nightly`
- `node rust-provider/scripts/merge-gate.mjs --fixture <pr-shaped-json>`

## Scope and trust boundaries

The provider checks are advisory in this monorepo because branch protection keeps the 15 Scala provider contexts. Standalone extraction clears `checkNamePrefix` to an empty string, uses exact canonical check names, and enforces them through `merge-gate.mjs` and its own branch protection.

The candidate exporter reads only declared shared contract source paths under `--source-root` and never reads an exported oracle bundle. In this monorepo the candidate and oracle checkouts share a clean `HEAD`, so the evidence lane is a static projection/provenance self-consistency gate with a bounded oracle trust assumption; shared contract content changes remain gated by the Scala contract validators and review. The evidence lane requires exactly 134 exported artifacts plus `manifest.json`, verifies every artifact hash, recomputes the Node oracle rendered hashes for the CLI and serialization conformance receipts, and requires `port parity: 134/134 oracle artifacts matched`; missing, extra, partial or drifted artifacts fail closed.

The model lane checks the provider-owned `BundlePublish` TLA+/cfg state machine with pinned TLC and does not model or prove the Scala workspace lifecycle or a Rust workspace implementation. Mutation, fuzz, and DST lanes exercise provider harness Rust source and staged-writer/contract/path/manifest code; they are provider harness self-consistency lanes, not Joern parser, frontend, dataflow, querydb, CLI, or behavioral parity evidence.

Live differential and differential lane artifact emission remain separate oracle/scaffolding contracts: the provider harness does not fake live candidate results or differential lane artifacts, and those remain documented integration points for a real provider.

The workspace pins Rust 1.96.0 intentionally for the provider harness, independent of the Scala `rust2cpg` snapshot matrix toolchain 1.100.0. The implementation does not include the Rust Joern parser/rewrite or a separate provider repository; those remain roadmap dependencies.
