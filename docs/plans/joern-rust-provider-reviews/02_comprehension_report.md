# Comprehension Review — Rust Provider Harness

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| CR-01 | Major | The provider mutation lane cannot run as written: the shared `mutation.mjs` `executeCommand` resolves any non-`node` command head to `resolve(root, head)` and returns `{ missing: true }` when that path does not exist. The plan's provider mutants use `providers.rust.testCommand = ["cargo","test",...]`, so `head === 'cargo'` resolves to `<root>/cargo`, `existsSync` fails, and every mutant is reported `invalid` (baseline precheck fails). The plan only describes adding a `commandFor` Rust branch and a generic `runMutationSuiteFromManifest`, but never mentions extending `executeCommand` to invoke system binaries. | Plan line 151 ("holds current selection/prepare/baseline-cache/restore/score/coverage/requiredKilled/report logic"; testCommand `["cargo","test",...]`); `guardrails/scripts/mutation.mjs:59-67` (`const command = head === 'node' ? process.execPath : resolve(root, head); if (head !== 'node' && !existsSync(command)) return { missing: true, ... }`). | Extend `executeCommand` (or the generic runner) to run non-`node` heads as system binaries via `runProcess(head, rest, ...)` without the `resolve(root, head)`/`existsSync` pre-check, or document and implement a `cargo`-aware command resolution path in the shared `mutation.mjs` change. |
| CR-02 | Nit | The provider workspace pins Rust `1.96.0` (`rust-toolchain.toml` and workflow `dtolnay/rust-toolchain`), which is older than the repository's existing Rust toolchain `1.100.0` used in `pr.yml` and the port-contracts plan. The plan does not explain why the provider workspace diverges to an older toolchain. | Plan line 92 ("pins channel `1.96.0`"); `.github/workflows/pr.yml:79` (`toolchain: 1.100.0`); `docs/plans/joern-rust-port-contracts.md:145` ("Rust 1.100.0 with rust-src"). | Either align the provider toolchain to `1.100.0` or add an explicit justification for the `1.96.0` pin (e.g., a specific MSRV or dependency constraint). |
| CR-03 | Nit | The plan introduces `rust-provider/scripts/run-evidence.mjs`, which shares its basename with the existing shared `guardrails/scripts/run-evidence.mjs` (referenced in `inventory.json` closures and `check-all.mjs`). The two files are distinct but the identical basename is a readability/confusion risk in logs and citations. | Plan line 96 ("`rust-provider/scripts/` owns ... `run-evidence.mjs`"); `guardrails/inventory.json:731-732` (closure `guardrails/evidence.json` -> `guardrails/scripts/run-evidence.mjs`); `guardrails/scripts/check-all.mjs:76`. | Consider a distinct name (e.g., `run-provider-evidence.mjs`) or add an explicit note in the plan distinguishing the provider script from the shared one. |

## Verified locally (not findings)

- **37-artifact bundle** and the exact 37 candidate paths match `check-port-oracle.mjs` `EXPECTED_BUNDLE_CANDIDATE_PATHS` (lines 77-115) and `check-port-parity.mjs` `TOTAL_ARTIFACTS = 37`.
- **13-check partition** (4 neutral + 6 deep + 3 producer) matches `port/config.json` `rustProvider` and `port-bar.json` `providers.rust.exampleRequiredChecks` (13 entries).
- **19 model operators** = `Init, Acquire, Release` + `T0..T9` (10 transitions) + `TypeOK` + 5 invariants, matching `model-template.mjs:134` and `WorkspaceLifecycle.tla`.
- **Report-count arithmetic**: current 46 required reports (13 + 12 + 10 + 11) + 10 new = 56, matching plan line 166.
- **Test-count arithmetic**: `guardrailTests.minCases` 183 → 185 (planning 9→10, mutation 11→12); `minClosures` 20→22; `minConcepts` 19→20; all match `thresholds.json` and the test files.
- **`test (ubuntu-latest)` collision** rationale is correct: `pr.yml` `test` job (line 158) emits `test (ubuntu-latest)` via its `os` matrix.
- **TLC pin** `1.7.4` / `tla2tools.jar` / 64-hex sha256 matches `guardrails/scripts/tlc.json`.
- **Shared lib helpers** (`fetchPinned`, `runProcess`, `violationsToError`, `readJson`, `writeJson`, `ROOT`, `normalizeLf`, `sha256Bytes`, `cliMain`) all exist in `guardrails/scripts/lib.mjs`.
- **`check-all.mjs` 15 checks** and coverage headline `min 95.4 (cliProbes) / floor 95.4, average 99.5, uncovered 2` match `check-coverage-score.mjs` and `coverage-score.test.mjs`.

## Not inspected

- `docs/guardrails/README.md`, `docs/guardrails/PORT_BAR.md`, `docs/guardrails/ONTOLOGY.md` (referenced for doc-table/row updates; not read in full).
- `guardrails/contracts/behavior/config.json`, `guardrails/contracts/behavior/cli.json`, `guardrails/contracts/cpg-schema.json`, `guardrails/fuzz/config.json`, `guardrails/fuzz/corpus.json`, `guardrails/dst/config.json`, `guardrails/chaos/scenarios.json`, `guardrails/mutation/config.json`, `guardrails/evidence.json` (shared configs; only their shapes were inferred from validators).
- `guardrails/scripts/check-fuzz.mjs`, `check-dst.mjs`, `check-chaos.mjs`, `check-contract.mjs`, `check-statechart.mjs`, `check-policy.mjs`, `run-evidence.mjs`, `sbt-test.mjs`, `merge-gate.mjs`, `coverage.mjs`.
- `guardrails/scripts/test/port-contracts.test.mjs`, `tooling.test.mjs`, `statechart.test.mjs`, `policy.test.mjs`, `model.test.mjs`, `merge-gate.test.mjs`, `lib.test.mjs`, `fuzz.test.mjs`, `evidence.test.mjs`, `dst.test.mjs`, `coverage.test.mjs`, `contract.test.mjs`, `cli-contract.test.mjs`, `chaos.test.mjs`.
- `slopbuster.baseline.json`, `package.json`, `package-lock.json`, `build.sbt`, `project/Projects.scala`.
- `.github/workflows/guardrails-deep.yml`, `guardrails-nightly.yml`, `master.yml`, `containers.yml`, `release*.yml`, `upgrade-deps.yml`.
- The `rust-provider/` workspace itself (does not exist yet — expected, as this is a new plan).
- No build/test/mutation/network commands were executed (read-only review).
