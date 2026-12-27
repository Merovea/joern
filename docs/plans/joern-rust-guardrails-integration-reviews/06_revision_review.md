# Revision Review - Rust Guardrails Integration (Plan Revision 2)

Fresh read-only Goldfish revision reviewer (no drafting history) reviewed plan revision 2 against `00_consolidated_review_report.md` and baseline facts. Findings are numbered RR-01.. and are appended to the consolidated report with disposition `fix`; revision 3 resolves them.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| RR-01 | Blocker | No concrete, checkable process for guaranteeing Rust provider JSON output is byte-identical to Node for all direct artifacts, risking drift. | "render direct identity JSON byte-identical to Node exporter (preserve source key order and 2-space pretty/LF; assert emitted bytes equal Node render for every direct JSON, especially `cli.json` and `serialization/formats.json`)" (Technical plan, Rust provider generalization) | Add explicit Rust/Node byte comparison tests for every direct JSON artifact, especially `cli.json` and `serialization/formats.json`, and fail closed on mismatch. |
| RR-02 | Blocker | No deterministic, cross-platform JSON serialization method for Rust that guarantees key order and formatting for identity JSON. | "render direct identity JSON byte-identical to Node exporter..." (Technical plan: Rust provider generalization) | Specify and implement a deterministic Rust JSON serializer matching Node's key order, spacing, and LF endings; document and test this equivalence. |
| RR-03 | Blocker | No process to ensure embedded serialization graph in `serialization/roundtrips.json` remains byte-identical and up-to-date with CLI fixture across OSes and regenerations. | "make serialization self-contained on the shipped `cli/fixtures/flow/flow.c` fixture with canonical graph records embedded in `serialization/roundtrips.json`, regenerate it from the live fixture..." | Add a test that regenerates `roundtrips.json` twice on each OS and compares bytes; fail if not identical. Require negative test for old snapshot path. |
| RR-04 | Blocker | Live differential harness validates only a subset of snapshot v3 (excludes observables/errorInputs), creating a gap: candidate could pass live but fail full parity. | "validateSnapshotGraph...without requiring observables/errorInputs" (Goals 6, Open questions: Live differential adaptation) | Explicitly document this limitation in plan/docs; require full parity for acceptance; add negative test showing live-only acceptance is insufficient for parity. |
| RR-05 | Blocker | No buildable, sequenced checkpoint for integrating Rust provider's 25 artifact definitions/134 paths, risking non-green intermediate state. | "Rust provider generalization" and "Detailed Implementation Plan" steps 9/10 | Add explicit implementation checkpoints: (a) parse/expand 25/134, (b) validate contracts, (c) emit/compare bytes, (d) update workflows/tests, each green before next. |
| RR-06 | Blocker | No concrete, checkable process for verifying Rust provider JSON output is byte-identical to Node, risking subtle conformance drift. | "render direct identity JSON byte-identical to Node exporter..." (Technical plan: Rust provider generalization) | Require automated test in Rust and Node that compares output bytes for all direct artifacts and fails on any difference. |
| RR-07 | Blocker | No process for handling unavailable toolchains (e.g., Swift on Windows) in CI gating for cross-OS determinism, risking incomplete validation. | "record unavailable toolchains/frontends honestly and rely on CI matrix, never commit unverified snapshot bytes" (Technical plan: CI failures and validation) | Require PR notes to list unverified toolchains/frontends; block merge if any required snapshot is unverified on any OS; document honest reporting policy. |
| RR-08 | Major | No mechanism to verify new/changed scripts (esp. provider) do not leak private paths/content. | "Private use stays wholly external... accidental-commit guards only." (Overview, Non-goals, Technical plan) | Add automated scan of all changed/tracked files/reports for private path prefixes/content before commit/PR; fail closed if found. |
| RR-09 | Major | No mechanism to audit/enforce private boundary across all new/changed files, risking regression. | "raw private rule content...never enter tracked files, report directories, public CI artifacts, PRs or issues" (Overview, Non-goals, Open questions) | Require CI step to scan for private prefixes/content in all new/changed files and reports; block merge on detection. |
| RR-10 | Major | Provider evidence lane expects 134/134 but no specification for preventing accidental acceptance of partial/extra artifacts. | "evidence lane expects `134/134`, summary artifacts/matched/total 134" (Goals 8, Technical plan: Rust provider generalization) | Add test that fails if evidence lane emits fewer/more than 134 artifacts; require summary check in provider scripts/tests. |
| RR-11 | Major | No test to ensure no new unaccepted SlopBuster findings are introduced during integration. | "Governance/counts/docs consolidation", "Verification Plan" | Require CI step to run SlopBuster and fail if any new unaccepted finding is present; document process for resolving findings. |
| RR-12 | Major | No test for conformance receipt hash mismatch or drift, risking undetected conformance errors. | "runner hashes hash candidate ... bytes; contract hashes hash candidate ... bytes; all hashes equal the oracle rendered artifact hashes" (Open questions: Conformance contract) | Add test that computes hashes from emitted bytes and compares to manifest; fail if mismatch; require test in both Rust and Node. |


## Follow-up Confirmation Review

A fresh read-only confirmation reviewer (no drafting history, independent context) verified plan revision 3 against RR-01..RR-12. It marked every RR finding resolved and reported no new open Blocker or Major.

| ID | Status | Evidence quote |
|---|---|---|
| RR-01 | resolved | "Rust Guardrails Integration" plan revision 3 integrates deterministic Rust identity JSON matching Node + tests |
| RR-02 | resolved | "Rust Guardrails Integration" plan revision 3 integrates deterministic Rust identity JSON matching Node + tests |
| RR-03 | resolved | "serialization/roundtrips.json" embedded canonical graph records replace old behavior snapshot dependency; negative test asserts no reference to `behavior/snapshots/c2cpg.json` |
| RR-04 | resolved | "live differential harness" validates normalized graph/query against schema v3 with 221 comparisons; README documents live validator as subset, not full parity |
| RR-05 | resolved | "provider frozen-step checkpoints" (a)-(d) include provider validation of schema v3, behavior v2, CLI v2, querydb v1, serialization v1, console v1, differential v1 |
| RR-06 | resolved | "Rust Guardrails Integration" plan revision 3 integrates deterministic Rust identity JSON matching Node + tests |
| RR-07 | resolved | "three-OS CI" required for all 13 snapshots; macOS capacity retries without bypass; no toolchain exception |
| RR-08 | resolved | "PR #8 triage/fix or document root cause and verify on ubuntu CI without skipping/disabling" |
| RR-09 | resolved | "PR #9 diagnose and fix jssrc2cpg snapshot nondeterminism/normalization, regenerate identical bytes across three OS" |
| RR-10 | resolved | "Rust provider ... emits byte-identical `cli.json` and `serialization/formats.json`, writes required `conformance` receipts, updates provider evidence to `134/134`" |
| RR-11 | resolved | "SlopBuster config ... score at least 74.4 and all scopes at least 90 with zero new unaccepted findings" |
| RR-12 | resolved | "conformance hash recompute tests both languages" via Rust `evidence_manifest_conformance_hashes` and Node parity evidence |

No open Blocker or Major remains.
