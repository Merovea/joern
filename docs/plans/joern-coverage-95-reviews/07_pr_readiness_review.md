# PR Readiness Review: Raise Guardrail Coverage to 95 Percent Minimum

Scope: plan revision 5 (`docs/plans/joern-coverage-95.md`), all prior EGM stage reports and `00_consolidated_review_report.md`, the current working tree (modified scanner/guardrail/planning/config files and nine new querydb test suites), and the cited guardrail scripts, thresholds, inventory, policy, SlopBuster and CODEOWNERS files. Read-only static review; no test suite, sbt, Node, coverage or SlopBuster command was run.

## Prior Blocker and Major verification

All prior Blockers and Majors are fixed in the working tree:

- RR-01/RR-02: PHP and SpEL tests assert source-side call/parameter evidence; Java `SQLInjection` uses a `String` `query` helper and asserts `("handle", 1)`.
- ZO-01/S01: `java/DangerousFunctions.scala` matches `cpg.call.methodFullName("java\\.lang\\.Runtime\\.exec:.*")` with exact positive and structural/semantic negative calls.
- IC-01/ZO-02/DC-01/S08: `check-inventory.mjs` requires scanner wiring, an assertion token, a counted case and a hollow-test negative fixture; alias validation uses the same `isQueryTestForScanner` contract.
- RR-03: `CertificateChecks` returns a non-prologue starting CFG node and restricts the `Return` catch-all to `evalTypeExact("void").nonEmpty`, covered by the three exact tests.
- RR-04: results-mode `querydbCoverage` requires each matched test suite in `thresholds.testExecuted.suites`; all nine new suites have `minTests: 3, maxSkipped: 0`, and all 39 querydb `*Tests.scala` suite names are registered with valid positive `minTests` and non-negative `maxSkipped`.
- ZO-03/ZO-04/IC-02..IC-07/CR-01..CR-08/DC-02..DC-05/S02..S09/ST-01..ST-04/IR-02..IR-07: exact three-case test contracts, nine suites and thresholds (`querydb.minTests: 41`, `testProjects.querydb: 39/117`, `testFiles` 887, closures 18), updated Node fixtures/ratchet/absolute floor invariant, planning/config/CODEOWNERS wiring and governance reports are present and consistent with plan revision 5. Prior `MisconfigurationsTests` retains `maxSkipped: 2` with two upstream ignored cases and `evaluateJUnit` compares actual skipped counts against each configured ceiling.

## Findings

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |

No remaining findings.

## Resolution of prior PR-01..PR-04

- **PR-01 — resolved.** `guardrails/scripts/check-inventory.mjs:262-273` now requires a registered suite with positive integer `minTests` and non-negative integer `maxSkipped` (no unconditional `maxSkipped === 0`); `guardrails/scripts/lib.mjs:341-349` still enforces actual skipped counts against every configured ceiling; `guardrails/thresholds.json:5863-5866` keeps `MisconfigurationsTests` `maxSkipped: 2`, and lines 6543-6577 give the nine new suites `maxSkipped: 0`. `guardrails/scripts/test/inventory.test.mjs:157-158` asserts repository-wide `querydbCoverage(ROOT, ..., { results: ROOT })` has no violations, and lines 324-334 cover missing floor, invalid `minTests`/`maxSkipped`, and synthetic `maxSkipped: 2` and `0` ceilings passing. Plan revision 5 (`docs/plans/joern-coverage-95.md:20,42,132,201`) and the consolidated report single table (`00_consolidated_review_report.md:7-84`) reflect the contract.
- **PR-02 — resolved.** Plan lines 82-87 match `CrossSiteScriptingTests.scala`: JDK-resolved `java.io.PrintWriter`, `HttpServletRequest`/`HttpServletResponse` stubs, `safeWriter = response.getWriter()` in the structural negative, and the `String name = "safe"` semantic negative.
- **PR-03 — resolved.** `00_consolidated_review_report.md` now has one five-column findings table (74 rows, validated statically for five cells per row) with valid severities/dispositions, including PR-01..PR-04.
- **PR-04 — resolved.** `guardrails/scripts/check-planning.mjs:56-72` now lists `'07_pr_readiness_review.md'` at line 68 in the coverage plan's `PLANS` reports array, and the parent reported `node guardrails/scripts/check-planning.mjs` outputs `planning: 35 review reports, headings and dispositions valid`. No unresolved action remains before merge.

## Verdict

Verdict: Approved. No open Blocker, Major, Nit, or unresolved action remains before merge.

## Not inspected

- Did not run `npm run guardrails:test`, `node guardrails/scripts/check-all.mjs`, `npm run guardrails:coverage`, `node guardrails/scripts/coverage.mjs --run`, SlopBuster commands, `sbt` compilation/tests/scalafmt/scalafix, or CI/branch-protection/merge-gate commands; static review only.
- Did not execute the nine new Scala suites or observe actual CPG evidence; assertions and fixture feasibility were checked against scanner queries, fixture helpers, frontend source, and prior review text.
- Did not inspect private query pack contents, remote GitHub runners/branch protection, full SlopBuster baseline ledger/report contents, or unrelated workflow jobs beyond the cited coverage job.
- Did not run scalafmt/scalafix; fixture/JavaScript formatting was checked manually only.
