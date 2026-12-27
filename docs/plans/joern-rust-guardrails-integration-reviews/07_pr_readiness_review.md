# PR-Readiness Review - Rust Guardrails Integration

Fresh read-only Goldfish PR-readiness reviewers (no drafting history) inspected integrated branch `rust-guardrails-integration` at commit `d28a5d3ec3a41f38c95a5a5e3c70de26e7968dea` against base `68ded5c92cc50bf762f772a47b99280d3ae225c5` and plan `docs/plans/joern-rust-guardrails-integration.md` revision 3.

## Contract/Governance Review

| ID | Severity | Finding | Citation | Disposition |
| --- | --- | --- | --- | --- |
| PR-01 | Nit | `isSafeRelativePath` duplicated in `check-behavior.mjs`, `lib.mjs`, and `rust-provider/scripts/provider-lib.mjs`. | `guardrails/scripts/check-behavior.mjs:89`, `guardrails/scripts/lib.mjs:233`, `rust-provider/scripts/provider-lib.mjs:5` | fix |
| PR-02 | Nit | Eight CLI serialization stream review documents end with an extra blank line; `git diff --check` reports it. | `docs/plans/joern-rust-cli-serialization-api-reviews/{01_inventive_catalyst_report,01_zoom_out_report,02_comprehension_report,03a_design_critic,03b_structural,03c_style,05a_implementation_readiness,06_revision_review}.md` | fix |
| PR-03 | Nit | Planning is at 118 tracked review reports until fresh `07_pr_readiness_review.md` and `08_confirmation_review.md` are added. | `docs/guardrails/README.md:11`; `guardrails/scripts/check-planning.mjs` | fix |
| PR-04 | Nit | SlopBuster check exits 0 at score 74.5 against floor 70 and baseline 74.4 with zero unaccepted errors/warnings; 158 new info findings remain informational. | `slopbuster.config.json`, `slopbuster.baseline.json` | accept |

Contract/governance reviewer checks passed: `check-all --base-ref 68ded5c92cc50bf762f772a47b99280d3ae225c5` 19/19; port oracle 11 layers; contract, querydb oracle, CLI/serialization/console, planning, policy, ontology, inventory, differential lanes, debt, live contract, tooling, model, coverage score; parity export 134 byte-identical files twice; `npm run guardrails:test` 260/260; provider contract 13 checks/6 lanes; provider Node tests 9/9; SlopBuster assurance/pipeline/check exit 0. Verdict: 0 open Blocker, 0 open Major.

## Runtime/CI/Cross-Platform Review

| ID | Severity | Finding | Citation | Disposition |
| --- | --- | --- | --- | --- |
| PRR-01 | Major | PR #8 Swift `CallTests` infrastructure triage was not recorded as evidence in integration plan/reviews or aggregate PR notes; required Ubuntu CI confirmation is still pending. | `docs/plans/joern-rust-guardrails-integration.md:169`; integration review directory | fix |
| PRR-02 | Major | Live differential failure-matrix test applied 2500ms timeouts globally to healthy operations and one full Node run timed out `jssrc2cpg` under parallel load (`259/260`); isolated and subsequent runs passed `260/260`. | `guardrails/scripts/test/live-differential.test.mjs:434` | fix |

Runtime/CI reviewer verified #7 overflow fixture fix and #9 resolved-call normalization fix are present; #8 did not disable tests or change Swift code; provider 25/134 generalization, byte equality, conformance receipts, strict evidence checks, workflow path filters present; provider `check-provider`, 9 provider tests, `cargo test` 22 tests, `cargo fmt --check`, `cargo clippy -D warnings`, evidence 134/134 with 2 suites passed; 19 static checks, planning/policy/ontology/inventory/querydb/CLI/serialization/live/differential/debt/port-oracle checks passed; coverage score `min 95.4 / floor 95.4, average 99.6, uncovered 2`; full Node suite 260/260; SlopBuster gates passed; private-boundary scan clean. Verdict: 0 Blockers, 2 Majors before fixes.

## PR #8 Swift Failure Triage Evidence

- Run: PR #8 `run-tests (ubuntu-latest)`, run `51897819886`, job `160454002663`.
- Toolchain: `Swift version 6.4.4 (swift-6.4.4-RELEASE)`.
- Failure: `swift-package` crashed with `*** Signal 11: Backtracing ... ***`, `*** Program crashed: Bad pointer dereference at 0xffffaa20184d94b2 ***`, `Process exited with code 139`, stack frames in `Substring.subscript.getter`, `Path._isAllNormalized`, `Path.normalize(removeDotDotFromRelativePath:)`, and `MacroEvaluationScope.evaluate`.
- Downstream assertion: `io.joern.swiftsrc2cpg.passes.ast.CallTests` `should be correct for static member access` failed with `scala.MatchError: List()` at `CallTests.scala:348` after the helper's `swift build --verbose` crashed; suite summary was 719 succeeded, 1 failed of 720 tests.
- Scope: branch diff touched no `swiftsrc2cpg` files and no `x2cpg/src/main` files; only guardrails scripts/docs/fixtures and `GuardrailFuzzSupport.scala` under `x2cpg/src/test`.
- Comparison: other PR runs with the same Swift 6.4.4 toolchain passed `run-tests (ubuntu-latest)`; PR #8 `run-tests (windows-latest)` and `run-tests (macos-latest)` passed.
- Triage: intermittent Swift 6.4.4 `swift-package` build-planning segfault on the Ubuntu hosted runner, not a branch regression. No test was skipped or disabled and no Swift code was changed. Failed run was retried; aggregate merge remains blocked until required `run-tests (ubuntu-latest)` including `swiftsrc2cpg...CallTests` is green.

## Fixes Applied After PR-Readiness Findings

- PR-01: removed duplicate `isSafeRelativePath` in `guardrails/scripts/check-behavior.mjs` and imported shared helper from `lib.mjs`; provider copy remains isolated in `rust-provider/scripts/` to keep provider harness self-contained.
- PR-02: removed extra trailing blank lines from the eight CLI serialization review reports; `git diff --check` clean.
- PR-03: this 07 report and the subsequent fresh `08_confirmation_review.md` bring planning to the final 11 entries/120 reports; `docs/guardrails/README.md`, `check-planning.mjs`, and planning test were updated for final counts in the final governance commit.
- PRR-01: recorded triage evidence above and in plan EGM Review/CI section; aggregate PR body includes the same evidence; merge remains blocked on required three-OS CI including Linux `run-tests`/`CallTests`.
- PRR-02: raised failure-matrix test operation/probe timeout margin from 2500ms to 15000ms so healthy provider operations are not timed out under parallel load while the intentional `csharpsrc2cpg` hang still triggers timeout classification.
