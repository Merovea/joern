# Post-Fix Confirmation Review - Lean Shared Invariants and Chaos Port Gate

Reviewer: fresh read-only Goldfish confirmation reviewer (no drafting history, no conversation context).
Worktree: `C:\Users\Someone\AppData\Local\Temp\opencode\joern-rust\lean-chaos`
Branch: `rust-lean-chaos`, commit `dfc152aed9f7ab022fa89ce6c0ecb8dc8e32951e` (remediation of `22639de7c7a6c2d20f8f889851c52353a45587e8`), base `d2fe5f467`.
Target: plan revision 6 (`docs/plans/joern-rust-lean-chaos.md`), PR-readiness findings `07_pr_readiness_review.md` / PR and PRR rows in `00_consolidated_review_report.md`, repository rules (`C:\Users\Someone\AGENTS.md`, repo `AGENTS.md`, guardrails integration/deep-PR plans).
Date: 2026-12-27

## Resolution status PR-01..PR-14 and PRR-01..PRR-10

| ID | Status | Evidence / verification |
| --- | --- | --- |
| PR-01 | **Resolved** | `run-lean.mjs:103-154,303,359` reads exact six-key `thresholds.lean` (integer >= absolute floors) and enforces invariant/theorem/observation/conformance-case/family floors, all 18 required families, and provider observation floor; `lean.test.mjs:945-1020` covers empty/pruned conformance, raised floors, and missing thresholds. Actual compiled checker passed 81/81 conformance cases. |
| PR-02 | **Resolved** | `check-lean.mjs:149-158` splits dotted identifiers and rejects any forbidden segment; `lean-schema.mjs:161-175` includes `sorryAx`. Negative test `lean.test.mjs:385-413` covers `Lean.sorryAx`, `Lean.ofReduceBool`, `Lean.trustCompiler`, `_root_.Lean.ofReduceBool`, comments and tokens. |
| PR-03 | **Resolved** | `provider.test.mjs:292-350` adds the required provider chaos negative test (malformed config, missing/corrupt markers, failed/ignored/missing/extra test lines, missing cargo for list/test, list/test timeouts, failed summary persisted); it passes in the 12 provider Node tests. |
| PR-04 | **Resolved** | `check-provider.mjs:51-67,411-422` pins the exact ordered 16-test allowlist and emits mismatch/missing/unexpected/position violations; `provider.test.mjs:236-247` swaps one required test for an old test name and asserts rejection. `evidence-lane.json` has the exact 16 sorted names. |
| PR-05 | **Resolved** | `lean-checker.mjs:18-149,275-312` validates exact top-level/invariant/observation keys, registry order/payloads, sorted unique observation keys, allowed codes, invariant/status consistency, conformance row keys/sorted ids/status-code rules including `canonical` only on accepted canonical-json rows; tests mutate rows/order/codes/invariant status (`lean.test.mjs:1003-1036`). Direct invocation of the compiled Lean executable passed this strict validation for 31 check observations and 81 conformance cases with zero violations. |
| PR-06 | **Resolved** | `.gitignore:133` and `slopbuster.config.json:70` ignore `guardrails/lean/lake-manifest.json`; `check-lean.mjs:231` tolerates only that generated file; `lean.test.mjs:377-380` asserts `checkLean` passes with it present. Verified after running `lake build`: the file exists in the worktree (ignored) and `check-lean` / `check-all` still pass. |
| PR-07 | **Resolved with residual CF2-01 Nit** | `run-chaos.mjs:242-282` catches config/threshold read/parse errors, validates top-level shape, and always writes a failed deterministic summary; `chaos.test.mjs:257-292` covers malformed JSON config/thresholds overwriting a stale passed summary. Residual: structurally malformed nested scenario entries (e.g. `scenarios:[null]`) still throw in `evaluateChaos` before summary write (see CF2-01). |
| PR-08 | **Resolved** | `Serialization.lean:322-333` removes `endpointMetadataUsableBool` and checks metadata pairs for any defined edge label; `Snapshot.lean:274-288` counts empty labels via `sortUniqueAll`; `Examples.lean:494` checks `["", "FILE", ""]`; conformance `serialization-graph-empty-node-label` is shared-accept and verified with both Node and compiled Lean; 81/81 conformance passed. |
| PR-09 | **Resolved** | `check-lean.mjs:491-524` only runs base comparisons when current invariants is an object with array sections; missing/invalid current file now reports only the missing/invalid JSON violation. Negative tests cover missing and malformed invariants with `--base-ref` (`lean.test.mjs:459-470`). |
| PR-10 | **Resolved** | Plan status line 3 now records revision 6 confirmation approved in `06_revision_review.md` and PR-readiness remediation complete with only post-fix confirmation pending; EGM line 418 and lifecycle lines 75/394/414 describe staged 130 with 07 staged (remediation added `07_pr_readiness_review.md` to `check-planning.mjs:209-220` and updated `planning.test.mjs` to 130); `check-planning` reports 130 reports. |
| PR-11 | **Resolved** | `check-lean.mjs:403-405` rejects `lean-only` agreement for clauses outside normalization families, lean-only mutations, or runtime kind; `lean-schema.mjs:148-160` holds the explicit allowlist; all 10 current lean-only cases are in the allowlist; negative test `lean.test.mjs:508-516` marks a shared schema case lean-only and asserts rejection. |
| PR-12 | **Resolved** | `ordered_json.rs:243-273` rejects leading-zero integers and accepts `-0` as `Number(0)`, with safe-integer bounds and unit test at `ordered_json.rs:378-397`; `cargo test --locked --lib strict_integer_grammar_matches_shared_json_rules` passes and `cargo fmt --check` is clean. Grammar matches Node strict number parsing and Lean `parseJsonNumber`. |
| PR-13 | **Resolved** | `lean-toolchain.mjs:7-20,92-99,120-170,304-312` wires `DEFAULT_TIMEOUTS.extraction` (120000) into extraction deadline checks; `lean-toolchain.mjs:384` passes `timeoutFor(options,'extraction')`; `lean.test.mjs:593-604` asserts default and timeout rejection. |
| PR-14 | **Resolved** | `check-lean.mjs:164-216,261-262` tracks namespace/section scopes, checks each required theorem declaration against expected file/namespace/name (unique), and requires exact root module import order via `lean-schema.mjs:177-200`; negative tests cover wrong namespace and missing import (`lean.test.mjs:422-436`). Actual Lean files satisfy both checks. |
| PRR-01 | **Resolved** | `lean-toolchain.mjs:101-118,153-169` applies POSIX modes from ZIP external attributes (directories 0755/attr|0700), forces `bin/lean` and `bin/lake` to 0755, defaults files to 0644, and skips chmod on win32; `lean.test.mjs:584-593` injects `platform:'linux'` and captures chmod modes for lean/lake/helper/data. Real Linux/macOS extraction remains unverified on this Windows host (see below). |
| PRR-02 | **Resolved** | `lean.test.mjs:84-92` builds the fixture checker with `executableName('joern-guardrails-lean', process.platform)`; `run-lean.mjs:338` and `lean-toolchain.mjs:265-267` use the same platform-aware naming. Full lean suite (16 cases) passes on Windows and will use no `.exe` suffix on POSIX. |
| PRR-03 | **Resolved** | `Basic.lean:468-505` rejects trailing commas after skipped whitespace in arrays/objects; `json-support.mjs:48-66` now rejects lone high/low surrogate escapes and accepts valid pairs, matching Lean (`Basic.lean:349-365`) and Rust (`ordered_json.rs:202-225`). `conformance.json` adds shared reject cases for trailing comma, lone high and lone low surrogates; `lean.test.mjs:1055-1095` asserts Node rejection/shared agreement; direct compiled Lean run passed all 81 cases with shared Node agreement. |
| PRR-04 | **Resolved** | `run-lean.mjs:139-154` enforces invariant/theorem/observation/conformance case/family floors and all required families; `run-chaos.mjs:102-137,186-223` enforces `thresholds.chaos` handler/scenario/runtime/coverage floors and suite floor `minTests`/`maxSkipped` validity; `chaos.test.mjs:230-286` covers raised chaos floors and missing/weakened suite floors, and `lean.test.mjs:945-1020` covers raised/missing lean floors. |
| PRR-05 | **Resolved** | `Serialization.lean:322-333` aligns endpoint-pair checks with Node `validateGraphEdges` (defined metadata pair checked whenever both endpoint labels are known; no `source`/nonempty-pairs skip guard); conformance adds `serialization-graph-unsorted-edges`, `serialization-graph-disallowed-endpoint-pair`, and `schema-endpoints-malformed` (`lean-conformance-mutations.mjs:428-432,499-541`), all shared agreement verified in `lean.test.mjs:1055-1075` and compiled Lean 81/81. |
| PRR-06 | **Resolved** | `run-provider-chaos.mjs:72-236,293-314` handles malformed/invalid config, marker JSON/metadata, missing/failed/ignored/extra lines, missing cargo, list/test timeouts and always writes summary; new negative test `provider.test.mjs:292-350` covers each listed mode and passes. Real `node rust-provider/scripts/run-provider-chaos.mjs` against cached release build printed `provider chaos: 5/5 scenarios, coverage 100.0 / floor 100`. |
| PRR-07 | **Resolved** | `lean-toolchain.mjs:297-327` extracts into a unique `.staging-*` directory, verifies staged `bin/lean`/`bin/lake`, removes any old root, atomically renames, and always cleans staging; cache hit checks both binaries exist before acceptance (`357`). Tests verify partial CRC failure leaves no staged/final root and no `.staging-*` entries (`lean.test.mjs:646-690`). |
| PRR-08 | **Resolved** | Duplicate of PR-02; dotted/qualified forbidden tokens rejected by segment scan and tested. |
| PRR-09 | **Resolved** | Duplicate of PR-13; extraction timeout constant wired through atomic extraction and tested. |
| PRR-10 | **Resolved** | Duplicate of PR-04; exact 16 sorted required provider evidence test names pinned in `check-provider.mjs:51-67,411-422` and covered by replacement-negative test. This is a static exact allowlist (check-provider has no `--base-ref` ratchet), which matches the plan's "exact pinned 16 provider evidence tests" requirement. |

## New findings

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| CF2-01 | Nit | `run-chaos.mjs` still throws on structurally malformed config entries before writing the deterministic failed summary, leaving a pre-existing stale `summary.json` intact. Reproduced with config `{"version":1,"handlers":[],"scenarios":[null]}` and a pre-seeded `summary.json` containing `{"status":"passed","stale":true}`: `runChaos` throws `Cannot read properties of null (reading 'providers')` in `targetSuiteNames`, and the summary file is unchanged. `configValid` only checks that `handlers`/`scenarios` are arrays, not entry shapes, and `evaluateChaos` is not wrapped by the error handler. | `guardrails/scripts/run-chaos.mjs:18-49,195-206,271-282`; `guardrails/scripts/test/chaos.test.mjs:257-292` | Validate scenario entries (object with string `id` and `providers.scala.suiteClass`) in `configValid` or wrap the `evaluateChaos` call in try/catch that calls `failedChaosRun`, and add a structurally malformed config negative test asserting the stale summary is replaced with `status:"failed"`. |
| CF2-02 | Nit | `00_consolidated_review_report.md` header/footer prose is stale after adding PR/PRR rows: it still states `119` findings (`15 Blocker, 70 Major, 34 Nit`, `119 fix`), omits `07_pr_readiness_review.md`/PR-01..PR-14/PRR-01..PRR-10 from Sources, and ends with "No fresh confirmation review of revision 6, PR-readiness review, or post-fix confirmation review is claimed here; a fresh confirmation reviewer must assess revision 6 next", even though the table now has 143 rows (17 Blocker, 78 Major, 48 Nit), `06_revision_review.md` contains the revision 6 confirmation, and `07_pr_readiness_review.md` is staged in `check-planning`. | `docs/plans/joern-rust-lean-chaos-reviews/00_consolidated_review_report.md:3-7,157` (parsed table count 143: 17/78/48) | Update the report title/source list, total counts/dispositions to 143 (17 Blocker, 78 Major, 48 Nit, all fix), and the trailing paragraph to reflect that revision 6 confirmation and PR-readiness are complete and post-fix confirmation is this report; keep row counts aligned with plan line 394. |

## Checks run / passed

- `git diff --check` clean; `git status --short` clean at commit `dfc152aed` before writing this report.
- `node guardrails/scripts/check-all.mjs --base-ref d2fe5f467` -> `guardrails check: 20 static checks passed` (all 20 in pinned order, `portOracle 12/12`).
- `node guardrails/scripts/check-lean.mjs` and `--base-ref d2fe5f467` -> `lean: 3 invariants, 4 theorems valid`; `check-chaos.mjs` -> `chaos: 14 scenarios valid`; `check-planning.mjs` -> `planning: 130 review reports... valid`; `check-inventory.mjs --base-ref d2fe5f467` and `check-tooling.mjs --base-ref d2fe5f467` passed; `check-provider.mjs` -> `rust provider: 13 checks and 6 lanes valid`.
- All 25 guardrail Node test files / 288 cases passed: 24 non-lean files (272 cases) passed, plus `lean.test.mjs` (16 cases) passed; provider Node tests 12 cases passed (`provider.test.mjs` 10 + `provider-lib.test.mjs` 2).
- Lean build/proofs: cached pinned Lean 4.37.1 toolchain `lake build JoernGuardrails joern-guardrails-lean` succeeded (25 jobs) and `lake env lean JoernGuardrails/CheckTheorems.lean` succeeded showing only `[propext, Classical.choice, Quot.sound]` for all four theorems. `CheckTheorems` has 4 theorem signature assertions; `check-lean` source hashes match current files.
- Direct compiled Lean checker verification through `guardrails/scripts/lean-checker.mjs`: materialized current `conformance.json` -> `cases: 81, passed: 81, allMatched: true, violations: []` (strict conformance report validation + shared Node agreement); current 31-observation `check-input.json` -> `passed: true, observations: 31, violations: []` (strict check report validation). Existing ignored `rust-provider/target/reports/lean/summary.json` at current commit shows provider scope `status: passed`, `15/15` observations, `81/81` conformance cases.
- Rust: `cargo test --manifest-path rust-provider/Cargo.toml --locked --lib strict_integer_grammar_matches_shared_json_rules` passed; `cargo fmt --manifest-path rust-provider/Cargo.toml --all --check` passed; `node rust-provider/scripts/run-provider-chaos.mjs` printed `provider chaos: 5/5 scenarios, coverage 100.0 / floor 100`.
- `lake build` created ignored `guardrails/lean/lake-manifest.json`; subsequent `check-lean`/`check-lean --base-ref d2fe5f467` still pass (PR-06 behavior verified with the generated file present).
- CF2-01 reproduction executed in a temporary directory (no repository files modified); discovered `scenarios:[null]` throws and leaves stale passed summary untouched.

## Unverified surfaces

- Full Scala/sbt executions: `run-evidence.mjs`, Scala fault suites (`FaultInjectionTests`, `ArtifactFetcherFaultTests`), schema/serialization suites (`CpgSchemaContractTests`, `JoernExportTests`, `SerializationContractSupport`), behavior contract suites, warm-cache repeated evidence-then-chaos `cached 0` integration, fresh marker/JUnit regeneration and upload conditions were not run on this Windows host.
- Full end-to-end `run-lean.mjs --scope monorepo --observe-rust-provider` with fresh Scala observations and fresh commit binding was not rerun; an existing ignored monorepo report predates the current manifest commit (commit mismatch violations only), while direct compiled checker validation on the 31-manifest check input and 81 conformance cases passed as above. Full provider scope report was inspected and matched current commit.
- Clean Lean rebuild after deleting `.lake` was not performed (incremental `lake build` replayed 25 jobs); fresh ~1 GB archive download, 3-retry/corrupt-cache recovery, real Linux/macOS extraction with actual POSIX `chmodSync` (tested only with injected `platform:'linux'`/`chmod` fixture), and `run-lean` full timeout/path integration on POSIX were not exercised here.
- Full Rust workspace tests/clippy/provider evidence suite (`run-provider-evidence.mjs`, `evidence.rs` golden parity hashes) were not rerun; only the targeted ordered_json unit test, fmt check, and real provider chaos release run were executed.
- SlopBuster commands (`npm run slop`, `slop:assurance`, `slop:pipeline`, `slop:doctor -- --require guardrails-fast`), GitHub required checks, branch protection and `npm run merge:check -- <pr>` were not run.

## Final verdict

- PR-01..PR-14 and PRR-01..PRR-10: all 24 findings are resolved in substance in `dfc152aed`; PR-07 has the residual non-blocking CF2-01 Nit for structurally malformed nested scenario entries.
- Open Blocker findings: **0**.
- Open Major findings: **0**.
- Open Nit findings: **2** (CF2-01, CF2-02).
- PR readiness under the plan's gate: the implementation is **PR-ready with 0 open Blocker/Major findings**, subject to required CI/merge gate green (`npm run merge:check -- <pr>` printing `merge gate: all required checks are green`). Before opening the PR, apply the plan's staged final-review wiring in the drafting session: append `docs/plans/joern-rust-lean-chaos-reviews/08_confirmation_review.md` to the `check-planning.mjs` `PLANS` entry and update `planning.test.mjs`/plan status-EGM/docs to final 12/131 reports, and resolve or accept the two Nits (CF2-02 doc count refresh and CF2-01 nested malformed chaos config). No implementation code, plan, or existing reports were modified by this review; only this `08_confirmation_review.md` was created.

## Final Commit Confirmation Addendum

Reviewer: fresh read-only Goldfish confirmation reviewer (no drafting history, no conversation context).
Worktree: `C:\Users\Someone\AppData\Local\Temp\opencode\joern-rust\lean-chaos`
Branch: `rust-lean-chaos`, final commit `2108842989cbe3c302031b9af8cc90dce1290f80`, diff range `dfc152aed9f7ab022fa89ce6c0ecb8dc8e32951e..2108842989cbe3c302031b9af8cc90dce1290f80`, base master `d2fe5f467`.
Date: 2026-12-27

### CF2 resolution status

| ID | Status | Evidence / verification |
| --- | --- | --- |
| CF2-01 | **Resolved for malformed input; valid-path execution blocked by FA-01** | `run-chaos.mjs:251-284` validates plain-object shapes, unique handler/scenario ids, handler references, non-empty Scala provider fields and integer coverage floors/suite floors; `run-chaos.mjs:307-320` rejects malformed config/thresholds before `evaluateChaos` and wraps evaluation in try/catch writing `failedChaosRun`. Independent temporary-root runs with array config, `scenarios:[null]`, missing `providers.scala`, array thresholds, missing `chaos` keys and string suite entries all returned a deterministic failed summary (identical bytes across two runs), replaced a pre-seeded `{"status":"passed","stale":true}` summary, removed the stale field, and preserved the runtime sentinel on pre-evaluation config rejection. New tests `chaos.test.mjs:289-332` cover nested invalid scenarios, null handler and null suite floor with stale-summary replacement; all pass. However every case also reports `chaos thresholds invalid` because valid repository thresholds are rejected by the parser (FA-01), and the new tests only assert `.includes(...)` for the expected violation, so they pass for the wrong reason. |
| CF2-02 | **Resolved** | Parsed `00_consolidated_review_report.md` findings table: 143 unique IDs, 17 Blocker / 78 Major / 48 Nit, 143 `fix`, 0 duplicate IDs; header/source list includes `07_pr_readiness_review.md` and `08_confirmation_review.md`, states 143 rows, and trailing paragraph records PR remediation `dfc152aed9f7ab022fa89ce6c0ecb8dc8e32951e`, post-fix confirmation with 0 open Blockers/Majors, both residual Nits fixed, and final 12 plans/131 reports. `check-planning.mjs:207-221` includes `08_confirmation_review.md`; `check-planning` returns 131 reports/0 violations and the `PLANS` list declares 12 plans; `planning.test.mjs:218-219,237-238` asserts 131 and missing-08 rejection; plan status/EGM/lifecycle counts and `docs/guardrails/README.md:13` say 12 planning entries/131 required reports (11 for this plan)/17 planning tests. |

### New findings

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| FA-01 | Blocker | `runChaos` rejects the repository's valid `guardrails/thresholds.json` on every run because `readChaosConfigFile` parses thresholds with `parseStrictJson` defaulting to `allowFloats: false`, while `thresholds.json` contains finite decimal coverage floors. `parseStrictJson` fails at `"line": 81.5`, so `readChaosConfigFile` records `chaos thresholds invalid`, validation returns `failedChaosRun`, and `evaluateChaos` (the actual 14-scenario suite execution and marker/JUnit coverage gate) is never reached. This is a regression introduced by `dfc152aed` switching from `readJson` to `parseStrictJson` and carried into final commit `210884298`; `.github/workflows/guardrails.yml:81` runs this script as the required `if: always()` chaos step in `guardrails-evidence`, so the required job exits 1 on all platforms. Reproduced independently at `210884298`: copying current `scenarios.json` + `thresholds.json` into a temporary root and calling `runChaos` with a stub runner returned `status:"failed"` with violations `["chaos thresholds invalid"]`; `parseStrictJson` on `thresholds.json` throws by default and parses successfully with `{allowFloats: true}`. The final commit's CF2-01 tests do not catch it because `chaos.test.mjs:289-332` only assert expected violation membership and the positive test at `:161-195` calls `evaluateChaos` directly instead of `runChaos`. | `guardrails/scripts/run-chaos.mjs:242-249,309-314`; `guardrails/scripts/json-support.mjs:76-93,139-153`; `guardrails/thresholds.json:6715`; `.github/workflows/guardrails.yml:81`; `guardrails/scripts/test/chaos.test.mjs:161-195,289-332` | Parse thresholds with finite floats enabled (for example pass `allowFloats: true` for the thresholds read, keeping integer strictness for config and all other validation), and add a positive `runChaos` test using repository `scenarios.json` + `thresholds.json` with injected runner/artifacts asserting no `chaos config/thresholds invalid` and reaching 14/14 coverage. Tighten the CF2-01 negative tests to assert exact violation arrays so unrelated parse failures cannot satisfy them (config-only malformed cases must be `["chaos config invalid"]`; thresholds-only malformed case `["chaos thresholds invalid"]`). |

### Checks run

- `git status --short` clean and HEAD `2108842989cbe3c302031b9af8cc90dce1290f80` before this addendum; `git diff --check dfc152aed..210884298` clean.
- `node guardrails/scripts/check-all.mjs --base-ref d2fe5f467` -> `guardrails check: 20 static checks passed` (including `chaos` and `lean`).
- `node guardrails/scripts/check-planning.mjs` -> `planning: 131 review reports, headings and dispositions valid`; direct `checkPlanning(ROOT)` -> `requiredReports: 131`, `violations: []`.
- `node --test guardrails/scripts/test/chaos.test.mjs guardrails/scripts/test/planning.test.mjs` -> 27/27 passed (10 chaos, 17 planning).
- Parsed consolidated report table and plan/README counts as recorded under CF2-02; `PLANS` array in `check-planning.mjs` contains 12 plans.
- Independent CF2-01 temporary-root malformed-config/thresholds matrix (array config, null scenario, missing Scala provider, array thresholds, missing chaos keys, invalid suite entry): all deterministic failed summaries replacing stale passed summary; all also emitted `chaos thresholds invalid`, exposing FA-01.
- Independent `runChaos(tempRoot)` on copied repository `scenarios.json`/`thresholds.json` with stub `runSbtCommands`: returned `failed` with `["chaos thresholds invalid"]`; direct `parseStrictJson` default parse of `thresholds.json` fails while `{allowFloats: true}` succeeds; `22639de7c` used `readJson` and did not have this rejection.

### Final verdict for `2108842989cbe3c302031b9af8cc90dce1290f80`

- CF2-01: resolved for malformed nested config/thresholds failing to deterministic failed summary without stale summary artifacts (guarded by new tests), but valid-path runtime is broken by FA-01.
- CF2-02: resolved (consolidated report 143 rows/17 Blocker/78 Major/48 Nit/all fix, header/footer updated; planning includes 08 at 12 plans/131 reports; plan/README counts consistent).
- Open Blocker findings: **1** (FA-01).
- Open Major findings: **0**.
- Open Nit findings: **0** (prior CF2-01/CF2-02 resolved).
- PR-readiness verdict: **NOT PR-ready** at `210884298` until FA-01 is fixed and the required chaos step is shown green in CI (`run-chaos.mjs` currently always fails on repository thresholds, blocking the required `guardrails-evidence` job). No implementation code, plan, or existing report content was modified by this addendum; only this section was appended to `08_confirmation_review.md`.

## FA-01 Fix Confirmation Review

Reviewer: fresh, read-only Goldfish confirmation reviewer (no drafting history, no conversation context).
Worktree: `C:\Users\Someone\AppData\Local\Temp\opencode\joern-rust\lean-chaos`
Branch: `rust-lean-chaos`, commit `229163949f15cf8f477f39bc59842eb7db23557c` (parent `2108842989cbe3c302031b9af8cc90dce1290f80`, base `d2fe5f467`).
Date: 2026-12-27

### FA-01 resolution status

| ID | Status | Evidence / verification |
| --- | --- | --- |
| FA-01 | **Resolved** | `run-chaos.mjs:242-247,312` reads thresholds through `readChaosConfigFile(..., { allowFloats: true })`, enabling finite decimal parsing for `guardrails/thresholds.json` (e.g. `:6715-6719`) while leaving config parsing at the default `allowFloats: false`. `validChaosThresholds` (`:279-287`) still requires integer `thresholds.chaos` floors and integer suite `minTests`/`maxSkipped`. Independent temp-root `runChaos` on repository `scenarios.json` + `thresholds.json` with an injected sbt runner reached evaluation, ran both sorted `testOnly` commands, and returned `status:"passed"`, `violations:[]`, `coveredScenarios:14`, `expectedScenarios:14`, `coverage:100`, `floor:100`, 2 suites, 14 scenarios, 2 JUnit copies, with `summary.json` matching the result. The new positive `runChaos` regression test (`chaos.test.mjs:195-218`) passed, and the CF2-01 tests now assert exact violation arrays (`:291-357`). |

### New findings

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| — | None | No new Blocker, Major, Nit, or regression found in `229163949`. The fix commit is limited to the thresholds parser option and chaos tests; malformed config/thresholds still fail closed deterministically. | `git diff 210884298..229163949` (`guardrails/scripts/run-chaos.mjs`, `guardrails/scripts/test/chaos.test.mjs`) | None. |

### Checks run

- `git rev-parse HEAD` confirmed `229163949f15cf8f477f39bc59842eb7db23557c` with parent `2108842989cbe3c302031b9af8cc90dce1290f80`; `git diff --stat 210884298..229163949` is only `guardrails/scripts/run-chaos.mjs` and `guardrails/scripts/test/chaos.test.mjs` (36 insertions, 8 deletions); `git diff --check 210884298..229163949` clean. `git status --short` showed only the pre-existing uncommitted append to `docs/plans/joern-rust-lean-chaos-reviews/08_confirmation_review.md`.
- `node guardrails/scripts/check-all.mjs --base-ref d2fe5f467` -> `guardrails check: 20 static checks passed` (including `chaos`, `lean`, `planning`).
- `node --test guardrails/scripts/test/chaos.test.mjs guardrails/scripts/test/planning.test.mjs` -> 27/27 passed (10 chaos, 17 planning).
- Direct strict JSON check on current `guardrails/thresholds.json`: default `parseStrictJson` fails, `{ allowFloats: true }` parses successfully and yields the expected `chaos` floors.
- Independent temporary-root positive path: copied repository `scenarios.json` + `thresholds.json`, injected `runSbtCommands`, verified runner reached with exact commands `console/testOnly io.joern.console.FaultInjectionTests` and `x2cpg/testOnly io.joern.x2cpg.utils.ArtifactFetcherFaultTests`, full summary and `summary.json` equality, 14/14 coverage.
- Independent temporary-root malformed matrix (10 cases: malformed config JSON, malformed thresholds JSON, array config, `scenarios:[null]`, missing `providers.scala`, array thresholds, missing `chaos`, null suite floor entry, decimal `chaos.minCoverage: 99.5`, both files malformed): all returned `status:"failed"`; identical summary bytes across two runs; exact expected violations (`["chaos config invalid"]`, `["chaos thresholds invalid"]`, or the sorted pair); pre-seeded stale passed `summary.json` replaced with `stale` removed; runtime sentinel preserved.
- Not run locally: real `runChaos` CLI with actual sbt suites, full guardrails CI jobs, and `npm run merge:check -- <pr>`.

### Final verdict for `229163949f15cf8f477f39bc59842eb7db23557c`

- FA-01: **Resolved**; positive repository-config `runChaos` path reaches evaluation and passes 14/14 with coverage 100/100, while malformed config/thresholds fail closed with deterministic summaries and exact violations.
- Open Blocker findings: **0**.
- Open Major findings: **0**.
- Open Nit findings: **0** (prior CF2-01 and CF2-02 remain resolved).
- PR-readiness verdict: **PR-ready with 0 open Blocker/Major findings** under the plan's gate, subject to required CI and merge gate green (`npm run merge:check -- <pr>` printing `merge gate: all required checks are green`). Because the real sbt chaos CLI and CI jobs were not run locally, CI must still demonstrate the required `guardrails-evidence` chaos step green before merging. No code, plan, or existing report content was modified; only this section was appended to `08_confirmation_review.md`.
