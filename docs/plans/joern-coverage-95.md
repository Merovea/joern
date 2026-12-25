# Raise Guardrail Coverage to 95 Percent Minimum

Status: plan revision 5
Date: 2026-12-24
Repository: `Merovea/joern`
Supersedes: coverage baseline, querydb debt entries, querydb coverage floor, and reset/report details in `docs/plans/joern-deep-pr-checks.md`

## Overview

Raise every evidence surface in the guardrail coverage score to at least 95 percent. The only surface below 95 is `querydbScanners` at 28/37 = 75.6 truncated. All nine scanners listed in `querydb.knownUntested` receive package-local regression tests, the debt list becomes empty, the querydb surface becomes 37/37 = 100, and its floor rises from 75.6 to 100. Two scanners receive targeted predicate fixes: `java/DangerousFunctions` because its current query looks up a method name instead of the documented `java.lang.Runtime.exec` call full name, and `java/CertificateChecks` because it skipped a non-prologue starting CFG node and matched boolean `return false`. The weakest remaining surface is `cliProbes` at 21/22 = 95.4, so every category floor is at least 95.4 and the informational average rises to 99.5.

## Problem

The coverage report shows `min 75.6 (querydbScanners), average 97.1, uncovered 11`. Nine of the eleven uncovered units are querydb scanners without package-local tests: one C scanner, five Java scanners, and three PHP scanners. Before using the guardrails as the porting bar for a Rust port, every surface must be at least 95 percent; the querydb surface is the only one below that threshold. The existing querydb coverage metric also only matches test filenames to scanner names, so it must verify scanner wiring/assertions and executed JUnit floors before claiming 100 percent.

## Goals

1. Add three package-local ScalaTest cases (positive, structural negative, semantic negative) for each of the nine untested querydb scanners using the existing C, Java, and PHP query suites, with exact evidence assertions and unique case names.
2. Fix `java/DangerousFunctions.execUsed()` to match calls whose `methodFullName` starts with `java.lang.Runtime.exec:` rather than methods named `java.lang.Runtime.exec`; fix `java/CertificateChecks` so a non-prologue starting CFG node is eligible and only void-returning methods match the `Return` catch-all; test both fixes with positive and negative cases.
3. Strengthen `querydbScanners` coverage in `check-inventory.mjs`: same-package tests must extend a query suite with the scanner object, contain an assertion token, have at least one test case, and (when `--results` runs) be present in `thresholds.testExecuted.suites` with positive integer `minTests` and a non-negative integer `maxSkipped` ceiling enforced by JUnit evaluation; the nine new suites set `maxSkipped: 0`, while the existing `io.joern.scanners.android.MisconfigurationsTests` retains its configured ceiling `2` for two upstream ignored cases. Restore `testExecuted` base-ref ratchet comparison.
4. Remove all entries from `inventory.querydb.knownUntested`; keep `querydb.aliases` and exact package/test mapping.
5. Raise `thresholds.coverageScore.categories.querydbScanners` and `check-coverage-score` absolute querydb floor to 100; export a `MIN_CATEGORY_FLOOR = 95` invariant validated against both `ABSOLUTE_FLOORS` and configured floors.
6. Update the measured baseline: `querydbScanners` 37/37 = 100, `testFiles` 886/887 = 99.8, `closures` 18/18 = 100, `cliProbes` 21/22 = 95.4, minimum score 95.4 (`cliProbes`), average 99.5, uncovered count 2 (`joern-cpg2scpg` and `LazyBlocksTests.scala`).
7. Update all Node tests, exact Node case floors, planning/policy/closure/CODEOWNERS/SlopBuster wiring, and refreshed EGM artifacts.

## Non-goals

- No general query scanner redesign. The only production scanner changes are targeted predicate fixes in `java/DangerousFunctions` (match call method full names) and `java/CertificateChecks` (inspect a non-prologue starting CFG node and restrict the `Return` catch-all to void-returning methods), each covered by positive and negative tests; no other production query behavior changes, CPG schema changes, private query pack content, or new dependencies.
- No new probe for `joern-cpg2scpg`: upstream launcher points at a nonexistent `bin/cpg-2-scpg` executable, so it remains one explicit CLI debt unit; `cliProbes` remains 21/22 = 95.4, above 95.
- No change to upstream `@Ignore` placeholder `LazyBlocksTests.scala`; it remains one zero-case test-file debt unit and `testFiles` remains 886/887 = 99.8, above 95.
- The two residual debt units are explicitly accepted because every surface is at least 95.4; they stay visible in output and are not described as covered.
- No change to JaCoCo line/branch floors or mutation score threshold; those are separate existing gates, not guardrail coverage score categories.
- No Rust port implementation.

## Open questions

All resolved:

- Cover all nine scanners (37/37 = 100) with the targeted `DangerousFunctions` call full-name fix; do not leave querydb debt.
- Each new suite has exactly three ScalaTest cases (`in { ... }`) and exact evidence assertions; all positive assertions name exact evidence, negative assertions require empty evidence. `CertificateChecks` predicate corrections include returning a non-prologue starting CFG node so bare void returns are detected and restricting `Return` matches to void-returning methods so boolean `return false` is ignored. Duplicate identical evidence entries emitted by `MissingLengthCheck` and PHP `SQLInjection` for one flow are normalized with `.distinct` while retaining exact positive and empty negative assertions.
- New `testFiles` floors are `minCases: 3` each; `testExecuted.suites` entries are `minTests: 3, maxSkipped: 0` each; `testProjects.querydb` becomes `minSuites: 39, minCases: 117`; `querydb.minTests` becomes 41.
- Results-mode suite-floor validation requires a registered suite with positive integer `minTests` and non-negative integer `maxSkipped`; JUnit evaluation enforces actual skipped counts against each configured ceiling. Existing `io.joern.scanners.android.MisconfigurationsTests` keeps `maxSkipped: 2` for its two upstream ignored cases; all nine new suites keep `maxSkipped: 0`.
- Node guardrail tests become exactly 11 in `coverage-score.test.mjs`, 19 in `inventory.test.mjs`, 8 in `planning.test.mjs`, and `guardrailTests.minCases` becomes 166 while `minFiles` remains 18.
- New required planning reports are exactly `01_zoom_out_report.md`, `01_inventive_catalyst_report.md`, `02_comprehension_report.md`, `03a_design_critic.md`, `03b_structural.md`, `03c_style.md`, `05a_implementation_readiness.md`, `06_revision_review.md`, `07_pr_readiness_review.md`, and `00_consolidated_review_report.md`; `07` is added to `check-planning` only after implementation and before final static checks.
- Only `guardrails/reports/` stays git-ignored; the new plan, consolidated report, and all EGM review reports are tracked governance evidence.
- `MIN_CATEGORY_FLOOR = 95` is exported and validated against `ABSOLUTE_FLOORS`; configured floors remain validated against `ABSOLUTE_FLOORS`.

## Glossary

- **Guardrail coverage surface**: One of the ten categories in `thresholds.coverageScore.categories`.
- **Covered scanner**: A non-framework `querydb/src/main/scala/io/joern/scanners/**/*.scala` scanner with a same-package `*Tests.scala` or explicit alias test that extends a query suite constructor with the scanner object, contains an assertion token, has at least one static test case, and has an executed JUnit suite floor when `--results` verification runs.
- **Debt**: Entries in `querydb.knownUntested`, `cliKnownUncovered`, or zero-case `thresholds.testFiles` entries with written reasons.
- **MIN_CATEGORY_FLOOR**: The absolute minimum `95` required for every guardrail coverage category floor; missing/non-numeric floors are rejected by existing validation.
- **Truncation rule**: Displayed percentages use one-decimal truncation; floors are compared against the exact fraction.

## Critical user journeys

1. **Maintainer runs coverage score**: `npm run guardrails:coverage-score` prints `min 95.4 (cliProbes) / floor 95.4, average 99.5, uncovered 2`; querydb shows `37/37 100.0 / floor 100.0`; every category score and floor is at least 95.4.
2. **New scanner is added**: Without a same-package test that wires the query suite to the scanner, asserts behavior, and has a JUnit floor, `check-inventory` fails and `querydbScanners` falls below its 100 floor; adding new known debt fails the base debt ratchet.
3. **Future maintainer lowers a floor**: `check-coverage-score` `MIN_CATEGORY_FLOOR`/absolute floor validation, the new Node regression test, and the base-ref threshold ratchet fail against the merged baseline.
4. **PR runs guardrails**: Node suites, static checks, coverage `--results`, deep lanes, SlopBuster, and branch protection stay green with new tests and floors.

## Technical plan

### Querydb test contract

All nine test classes are under `querydb/src/test/scala/io/joern/scanners/{c,java,php}/` with package `io.joern.scanners.{c,java,php}`, class `<Scanner>Tests`, unique case names, three `in { ... }` cases, and imports only needed packages plus `io.joern.console.scan.*` where needed. No comments in test snippets. Every test creates its own `val testCpg = code(...)` (multi-file via `.moreCode`) and calls the query explicitly; do not use `CQueryTestSuite.findMatchingCalls` because it closes over the suite-level CPG.

1. `querydb/src/test/scala/io/joern/scanners/c/MissingLengthCheckTests.scala`
   - `class MissingLengthCheckTests extends CQueryTestSuite(MissingLengthCheck)`
   - Query: `constantArrayAccessNoCheck()`; assertion: `queryBundle.constantArrayAccessNoCheck()(testCpg).flatMap(_.evidence).collect { case call: nodes.Call => call.code }.toList`.
   - Positive: `void bad(char *arr, int arrLen) { char value = arr[4]; }` expecting `List("arr[4]")`.
   - Structural negative: `void guarded(char *arr, int arrLen) { if (arrLen > 4) { char value = arr[4]; } }` expecting empty.
   - Semantic negative: `void noLength(char *arr, int other) { char value = arr[4]; }` expecting empty.
2. `querydb/src/test/scala/io/joern/scanners/java/CertificateChecksTests.scala`
   - `class CertificateChecksTests extends JavaQueryTestSuite(CertificateChecks)`
   - Query: `certChecks()`; helper: `queryBundle.certChecks()(testCpg).flatMap(_.evidence).collect { case ret: nodes.Return => ret.method.name }.toList`.
   - Positive: class `AlwaysTrust` with `public void checkServerTrusted(java.security.cert.X509Certificate[] chain, java.lang.String authType, javax.net.ssl.SSLEngine engine) { return; }` expecting `List("checkServerTrusted")`.
   - Structural negative: `BranchingTrust` with same `checkClientTrusted(..., SSLEngine)` signature but `if (engine != null) { return; }` expecting empty.
   - Semantic negative: `FalseVerifier` with `public boolean verify(java.lang.String hostname, javax.net.ssl.SSLSession session) { return false; }` expecting empty.
   - Scanner fix: `skipPrologue` returns `Iterator.single(node)` for a non-prologue starting CFG node and otherwise keeps the repeat until the first non-prologue descendant; the `Return` catch-all becomes `case ret: nodes.Return => ret.method.methodReturn.evalTypeExact("void").nonEmpty`; positive and both negatives must pass.
3. `querydb/src/test/scala/io/joern/scanners/java/CrossSiteScriptingTests.scala`
   - `class CrossSiteScriptingTests extends JavaQueryTestSuite(CrossSiteScripting)` using multi-file stub sources: `javax/servlet/http/HttpServletRequest.java` interface with `String getParameter(String name);`, `HttpServletResponse.java` interface with `java.io.PrintWriter getWriter();`, plus main servlet file; `java.io.PrintWriter` resolves through the JDK type solver.
   - Query: `xssServlet()`; assertion: `findMatchingCalls(testCpg, query)` expected exact call codes.
   - Positive: servlet `doGet` assigns `String name = request.getParameter("name");`, gets `java.io.PrintWriter writer = response.getWriter();`, calls `writer.println(name)`; expected `List("writer.println(name)")`.
   - Structural negative: same tainted `name` and a `java.io.PrintWriter safeWriter = response.getWriter();` declaration so the response-writer source is present, then `java.io.PrintWriter writer = new java.io.PrintWriter(); writer.println(name);` (sink call full name matches but writer is not from `getWriter`) expecting empty.
   - Semantic negative: same servlet with `String name = "safe";` expecting empty.
4. `querydb/src/test/scala/io/joern/scanners/java/DangerousFunctionsTests.scala`
   - `class DangerousFunctionsTests extends JavaQueryTestSuite(DangerousFunctions)`
   - Fix scanner `querydb/src/main/scala/io/joern/scanners/java/DangerousFunctions.scala` to `cpg.call.methodFullName("java\\.lang\\.Runtime\\.exec:.*")`; query: `execUsed()`; assertion: `findMatchingCalls(testCpg, query)`.
   - Positive: `class ExecCaller { public void run() throws Exception { java.lang.Runtime.getRuntime().exec("ls"); } }` expecting exact call code `List("java.lang.Runtime.getRuntime().exec(\"ls\")")`.
   - Structural negative: `new ProcessBuilder("ls").start();` expecting empty.
   - Semantic negative: `java.lang.Runtime.getRuntime().availableProcessors();` expecting empty.
5. `querydb/src/test/scala/io/joern/scanners/java/SQLInjectionTests.scala`
   - `class SQLInjectionTests extends JavaQueryTestSuite(SQLInjection)` using a stub `org/springframework/web/servlet/ModelAndView.java` class and main `Controller` with `public ModelAndView handle(String userInput)` building `String sql = "select " + userInput; return query(sql);` and private `ModelAndView query(String statement)`.
   - Fixture: main `Controller` has `public ModelAndView handle(String userInput) { String sql = "select " + userInput; query(sql); return null; }` and `private String query(String statement) { return statement; }`, so `query` is not a `ModelAndView` source.
   - Query: `sqlInjection()`; assertion on evidence source parameter node: `queryBundle.sqlInjection()(testCpg).flatMap(_.evidence).collect { case p: nodes.MethodParameterIn => (p.method.name, p.order) }.toList` (reachableBy returns source nodes).
   - Positive: `handle(userInput)` flowing to `query(sql)` expecting `List(("handle", 1))`.
   - Structural negative: `public String handle(String userInput) { String sql = "select " + userInput; query(sql); return null; }` (return type String, not ModelAndView) expecting empty.
   - Semantic negative: `public ModelAndView handle(String userInput) { String sql = "select 1"; query(sql); return null; }` expecting empty.
6. `querydb/src/test/scala/io/joern/scanners/java/SpringExpressionLanguageInjectionTests.scala`
   - `class SpringExpressionLanguageInjectionTests extends JavaQueryTestSuite(SpringExpressionLanguageInjection)`
   - Query: `SpelInject()`; assertion on source parameter evidence: `queryBundle.SpelInject()(testCpg).flatMap(_.evidence).collect { case p: nodes.MethodParameterIn => p.name }.toList` (reachableBy returns source nodes).
   - Positive: `class SpelController { Object parser; public void evaluate(@RequestParam String expression) { parser.parseExpression(expression); } }` with import `org.springframework.web.bind.annotation.RequestParam`, expecting `List("expression")`.
   - Structural negative: same class with `public void evaluate(String expression)` (no `@RequestParam`) expecting empty.
   - Semantic negative: same annotated method with `parser.parseExpression("literal")` expecting empty.
7. `querydb/src/test/scala/io/joern/scanners/php/SQLInjectionTests.scala`
   - `class SQLInjectionTests extends PHPQueryTestSuite(SQLInjection)` (query accessor is `shellExec()`).
   - Query: `shellExec()`; assertion on source call evidence: `queryBundle.shellExec()(testCpg).flatMap(_.evidence).collect { case call: nodes.Call => call.code }.toList`.
   - Positive: `<?php $input = $_GET["username"]; $pdo->query($input); ?>` expecting `List("$_GET[\"username\"]")`.
   - Structural negative: `<?php $input = $_GET["username"]; query($input); ?>` (unqualified call has no receiver) expecting empty.
   - Semantic negative: `<?php $input = "safe"; $pdo->query($input); ?>` expecting empty.
8. `querydb/src/test/scala/io/joern/scanners/php/ShellExecTests.scala`
   - `class ShellExecTests extends PHPQueryTestSuite(ShellExec)`
   - Query: `shellExec()`; assertion on source call evidence: `queryBundle.shellExec()(testCpg).flatMap(_.evidence).collect { case call: nodes.Call => call.code }.toList`.
   - Positive: `<?php $cmd = $_GET["cmd"]; shell_exec($cmd); ?>` expecting `List("$_GET[\"cmd\"]")`.
   - Structural negative: `<?php $cmd = $_GET["cmd"]; system($cmd); ?>` expecting empty.
   - Semantic negative: `<?php $cmd = "ls"; shell_exec($cmd); ?>` expecting empty.
9. `querydb/src/test/scala/io/joern/scanners/php/TwigTemplateInjectionTests.scala`
   - `class TwigTemplateInjectionTests extends PHPQueryTestSuite(TwigTemplateInjection)`
   - Query: `TwigTemplateInjection()`; assertion on source call evidence: `queryBundle.TwigTemplateInjection()(testCpg).flatMap(_.evidence).collect { case call: nodes.Call => call.code }.toList`.
   - Positive: `<?php class Twig { public static function createTemplate($template) { return $template; } } $name = $_REQUEST["name"]; Twig::createTemplate($name); ?>` expecting `List("$_REQUEST[\"name\"]")`.
   - Structural negative: same request assignment but `class Other { public static function createTemplate($template) { return $template; } } Other::createTemplate($name);` expecting empty.
   - Semantic negative: `$name = "safe"; Twig::createTemplate($name);` expecting empty.

Implementation may add optional `enableTypeRecovery: Boolean = false` constructor parameter to `querydb/src/test/scala/io/joern/suites/JavaQueryTestSuite.scala` (test helper only) and pass `true` for the type-sensitive Java suites if needed; default remains false so existing tests are unchanged. Fixture stubs and exact expectations are verified by compiling and running the nine suites; if an exact evidence string differs because of CPG naming, update the test expectation to the actual CPG code/name and keep exact assertions (never non-empty-only). C `MissingLengthCheck` and PHP `SQLInjection` currently emit duplicate identical evidence codes for a single flow, so their test helpers normalize with `.distinct` and assert exact unique evidence codes; all negative assertions still require empty results. Any additional production query fix requires evidence that the documented query behavior is broken and must be paired with positive and negative tests.

### Coverage metric and floor changes

- `guardrails/inventory.json`: `querydb.knownUntested` becomes `[]`; retain `querydb.aliases`; add closure `{ "artifact": "docs/plans/joern-coverage-95.md", "check": "guardrails/scripts/check-planning.mjs" }`. Runtime reports under `guardrails/reports/` remain git-ignored; `docs/plans/joern-coverage-95*` reports are tracked governance evidence.
- `guardrails/scripts/check-inventory.mjs`:
  - `querydbCoverage`: for normal and alias test candidates, require `countTestsInFile(root, testPath) > 0`, source matching `extends\s+[A-Za-z0-9_]*QueryTestSuite\s*\(\s*<escaped scanner base>\s*\)`, and source containing `shouldBe`/`shouldEqual`/`should`/`assert`. A hollow or unrelated same-package test does not count covered. Accept `options` and pass it from `checkInventory`; when `options.results !== undefined`, also require each matched test file's fully qualified class name `io.joern.scanners.<package>.<Class>` to exist in `thresholds.testExecuted.suites` with positive integer `minTests` and non-negative integer `maxSkipped`, emitting `querydb suite <fqcn> missing testExecuted floor`, `querydb suite <fqcn> minTests must be positive`, or `querydb suite <fqcn> maxSkipped must be non-negative integer`. The nine new suites configure `maxSkipped: 0`; existing `MisconfigurationsTests` keeps `maxSkipped: 2` and `evaluateJUnit` enforces every configured ceiling.
  - Restore `compareExecutedSuites(previous.testExecuted.suites, thresholds.testExecuted.suites, violations)` in `checkRatchet` with exact historical messages `thresholds.testExecuted suite removed: <suite>`, `thresholds.testExecuted.<suite>.minTests lowered`, and `thresholds.testExecuted.<suite>.maxSkipped loosened`; add all nine new suite names to `thresholds.testExecuted.suites` with `minTests: 3, maxSkipped: 0`.
  - Update `ABSOLUTE_INVENTORY_FLOORS.minClosures` from 17 to 18.
- `guardrails/thresholds.json`:
  - `testFiles` add nine entries each `{ "minCases": 3 }`; keep the existing zero-case reason for `LazyBlocksTests.scala`.
  - `testProjects.querydb` becomes `{ "minSuites": 39, "minCases": 117 }`; `querydb` becomes `{ "minScanners": 37, "minTests": 41 }`.
  - `inventory.minClosures` becomes 18.
  - `testExecuted.suites` add `io.joern.scanners.c.MissingLengthCheckTests`, `io.joern.scanners.java.CertificateChecksTests`, `io.joern.scanners.java.CrossSiteScriptingTests`, `io.joern.scanners.java.DangerousFunctionsTests`, `io.joern.scanners.java.SQLInjectionTests`, `io.joern.scanners.java.SpringExpressionLanguageInjectionTests`, `io.joern.scanners.php.SQLInjectionTests`, `io.joern.scanners.php.ShellExecTests`, `io.joern.scanners.php.TwigTemplateInjectionTests`, each `{ "minTests": 3, "maxSkipped": 0 }`.
  - `coverageScore.categories.querydbScanners` becomes 100; all other category floors stay 100 except `testFiles: 99.8` and `cliProbes: 95.4` (all at least 95.4).
  - `guardrailTests.files`: `guardrails/scripts/test/coverage-score.test.mjs` minCases 11, `guardrails/scripts/test/inventory.test.mjs` minCases 19, `guardrails/scripts/test/planning.test.mjs` minCases 8; `guardrailTests.minCases` 166, `minFiles` 18.
- `guardrails/scripts/check-coverage-score.mjs`:
  - Export `MIN_CATEGORY_FLOOR = 95`, `ABSOLUTE_FLOORS`, and `validateAbsoluteFloors(floors, violations)`; set `ABSOLUTE_FLOORS.querydbScanners = 100`, `testFiles = 99.8`, `cliProbes = 95.4`, `closures = 100`, and all others 100. `validateAbsoluteFloors` checks every `CATEGORY_ORDER` entry has a numeric floor >= `MIN_CATEGORY_FLOOR` with violation `absolute coverage floor <id> below minimum 95`; `validateFloors` calls it with `ABSOLUTE_FLOORS`, then validates configured floors against absolute floors (existing message `thresholds.coverageScore.categories.<id> must be >= <floor> and <= 100`), missing categories (`... missing`), and unknown categories.
  - Expected output: `guardrail coverage: min 95.4 (cliProbes) / floor 95.4, average 99.5, uncovered 2`; category lines include `testFiles: 886/887 99.8 / floor 99.8`, `cliProbes: 21/22 95.4 / floor 95.4`, `querydbScanners: 37/37 100.0 / floor 100.0`, `closures: 18/18 100.0 / floor 100.0`.
- `guardrails/scripts/test/coverage-score.test.mjs` (10 -> 11 anchored tests):
  - Update baseline assertions: minScore/minFloor 95.4, minCategory `cliProbes`, average 99.5, uncoveredCount 2, debt length 2, expected counts projects [24,24], testFiles [886,887], guardrailTests [18,18], behavior [13,13], fuzz [13,13], cli [21,22], querydb [37,37], closures [18,18], ontology [18,18], requiredDeep [6,6].
  - Update `validateFloors` error expectation from `querydbScanners must be >= 75.6` to `>= 100`, and direct category floor failures using 100/95.4 values.
  - Add one test asserting `MIN_CATEGORY_FLOOR === 95`, every `ABSOLUTE_FLOORS` key is at least 95, every configured floor in `thresholds.coverageScore.categories` is at least 95, `validateAbsoluteFloors({ ...ABSOLUTE_FLOORS, cliProbes: 94.9 }, violations)` emits `absolute coverage floor cliProbes below minimum 95`, a configured floor of 94.9 for `cliProbes` is rejected with `must be >= 95.4`, and current evaluated categories all have score >= 95.4.
  - Update standalone CLI asserted stdout to the new headline/category lines; existing failure-summary and fast-check tests remain.
- `guardrails/scripts/test/inventory.test.mjs` (17 -> 19 anchored tests):
  - Update querydb coverage test: `covered === 37`, `total === 37`, `uncovered` empty, `java/DangerousFunctions.scala` no longer uncovered.
  - Seed base fixture debt before committing in the pruning/new-debt test and the one-for-one replacement test so both still exercise the ratchet when repository `knownUntested` is empty; assert replacement without `replaces` fails and with `replaces` succeeds.
  - Update closure fixture to `minClosures: 18` and `Array(18)`; closure assertions remain.
  - Add test that a same-package hollow `DemoTests.scala` without `QueryTestSuite(Demo)`/assertion is uncovered while a wired/extended test is covered; assert results-mode rejects missing/negative generated floors, accepts a non-negative skipped ceiling, and reports no violations for the current repository querydb scanner suites.
  - Add test that lowering/removing a `testExecuted` suite floor or raising `maxSkipped` fails base-ref ratchet, and adding a suite floor passes.
- `guardrails/scripts/test/planning.test.mjs` (7 -> 8 anchored tests): add coverage-plan validation test for missing report/heading; existing tests pass with new plan.
- Planning/governance:
  - Create `docs/plans/joern-coverage-95-reviews/00_consolidated_review_report.md` with five-column table for all stage findings (all Blockers `fix`, all Majors `fix`/`accept`, Nits dispositioned).
  - Extend `check-planning.mjs` `PLANS` with `{ plan: 'docs/plans/joern-coverage-95.md', dir: 'docs/plans/joern-coverage-95-reviews', reports: ['01_zoom_out_report.md','01_inventive_catalyst_report.md','02_comprehension_report.md','03a_design_critic.md','03b_structural.md','03c_style.md','05a_implementation_readiness.md','06_revision_review.md','00_consolidated_review_report.md'] }` during implementation; after step 6 creates `07_pr_readiness_review.md`, append `'07_pr_readiness_review.md'` to that reports array before final static checks. Targeted Node tests during development may skip planning until `07` exists.
  - Add `docs/plans/joern-coverage-95.md` and `docs/plans/joern-coverage-95-reviews/00_consolidated_review_report.md` to `guardrails/policy.json` governanceFiles and `slopbuster.config.json` pipeline.planning.evidence; add `docs/plans/joern-coverage-95* @Merovea` to `.github/CODEOWNERS`; keep all existing evidence entries.
  - Add short supersession banner to `docs/plans/joern-deep-pr-checks.md` pointing current coverage baseline/floors to this plan without deleting historical content or headings.
- No Bazel metadata changes required: `querydb` has no Bazel target, and root `guardrail-data` already globs modified guardrail JSON.

## Alternatives considered

1. **Cover only eight scanners (36/37 = 97.2).** Meets 95 but leaves one querydb debt unit; rejected in favor of a small targeted `DangerousFunctions` full-name fix and complete querydb coverage.
2. **Add placeholder/trivial tests with non-empty assertions.** Rejected; three exact cases per suite and JUnit floors enforce behavior.
3. **Leave filename-only scanner coverage metric.** Rejected; strengthen scanner-wiring/assertion/JUnit checks so hollow tests cannot reach 100.
4. **Remove CLI or zero-case debt artificially.** Rejected; both residual units are explicit accepted debt and surfaces remain above 95.
5. **Raise JaCoCo line/branch and mutation thresholds.** Out of scope for guardrail coverage score categories.

## Non-functional requirements

- No comments (line, block, ScalaDoc, or `shortcut:`) in new or edited Scala, JavaScript, tests, scripts, or workflow YAML; existing upstream comments untouched; fixture strings must not copy comments.
- Scala 3 braces syntax, scalafmt-compliant, `*` wildcard imports permitted as in existing tests, no `better.files`/`scala.sys.process`, no single-letter identifiers except i/j/k/_; ordered deterministic assertions.
- PHP suites require local `php` CLI (`php --version`); CI already installs PHP on Ubuntu/macOS and uses Windows PHP setup.
- JavaScript: descriptive camelCase names, no single-letter identifiers, reuse `lib.mjs`/existing evaluators, under SB401/SB402/SB501-SB503 limits, both SlopBuster scopes >=90, zero new baseline ledger/exemption entries, `npm run slop` <=WARN with score >=74.4 and no new warning/error findings.
- All nine suites have exact `testFiles` and `testExecuted` floors; all category floors at least 95.4 and protected by `MIN_CATEGORY_FLOOR` and base-ref ratchet.
- Only generated `guardrails/reports/` remains git-ignored; all plan/review/consolidated reports are committed.
- No private query pack content, no generated artifacts tracked, cross-platform paths/commands.

## Detailed Implementation Plan

1. Finalize this revision 5 plan and merge all stage/revision/PR findings into one `00_consolidated_review_report.md` table with dispositions; verify no open Blocker/Major.
2. Fix `java/DangerousFunctions.scala` call full-name predicate, apply minimal `java/CertificateChecks.scala` start-node and void-return predicate fixes, and add the nine test suites with exact three cases each; compile/run the nine suites with sbt, adjusting fixture syntax/expected evidence strings to match actual CPG while keeping exact assertions; if a scanner defect appears, use only the minimal documented predicate fix with positive/negative coverage.
3. Update `guardrails/inventory.json`, `guardrails/thresholds.json`, `check-coverage-score.mjs`, `check-inventory.mjs` (scanner wiring/assertion checks, `testExecuted` ratchet, minClosures 18), and all three Node test files; run Node tests.
4. Update `check-planning.mjs` with the coverage plan entry listing stage reports, `06_revision_review.md`, and consolidated report (excluding `07` until step 6), plus `policy.json`, `slopbuster.config.json`, `.github/CODEOWNERS`, and old-plan supersession note.
5. Run targeted verification: `querydb/testOnly` with the nine fully qualified class names, scalafmt/scalafix, Node tests excluding missing 07, static checks, coverage CLI, and querydb coverage with `--results` where available.
6. Have a fresh Goldfish PR-readiness reviewer write `07_pr_readiness_review.md`; resolve findings; append `07_pr_readiness_review.md` to the coverage `PLANS` reports array, then run full final verification.
7. Commit, push, open a PR to `Merovea/joern` master, confirm all required checks including deep lanes are green (rerun any unacquired macOS jobs), run `npm run merge:check -- <pr>` until it prints `merge gate: all required checks are green`, then normal merge.

## Verification Plan

| Check | Command | Expected |
| --- | --- | --- |
| Node regression suite | `npm run guardrails:test` | 166/166 pass; coverage-score, inventory, planning updates pass |
| Fast checks | `node guardrails/scripts/check-all.mjs --base-ref 456098411` | 14/14 pass; querydb 37/37; closures 18; thresholds ratchet valid |
| Coverage score | `npm run guardrails:coverage-score` | `min 95.4 (cliProbes) / floor 95.4, average 99.5, uncovered 2`; every category >=95.4; querydb 37/37 floor 100 |
| Querydb suites | `sbt "querydb/testOnly io.joern.scanners.c.MissingLengthCheckTests io.joern.scanners.java.CertificateChecksTests io.joern.scanners.java.CrossSiteScriptingTests io.joern.scanners.java.DangerousFunctionsTests io.joern.scanners.java.SQLInjectionTests io.joern.scanners.java.SpringExpressionLanguageInjectionTests io.joern.scanners.php.SQLInjectionTests io.joern.scanners.php.ShellExecTests io.joern.scanners.php.TwigTemplateInjectionTests"` | All nine fully qualified suites execute and pass; positive/negative exact assertions pass |
| Scala format/lint | `sbt --client --color=false --supershell=false --batch "querydb/scalafmtCheck ; querydb/Test/scalafmtCheck ; scalafix --diff-base 456098411 RestrictedImports SingleLetterIdentifiers UnorderedIteration"` | No formatting or lint violations |
| Coverage `--results` | `npm run guardrails:coverage` on CI Ubuntu / `node guardrails/scripts/check-inventory.mjs --results <root>` | New `testExecuted` suite floors execute with minTests 3 and maxSkipped 0; existing `MisconfigurationsTests` ceiling 2 remains valid |
| SlopBuster | `npm run slop`, `npm run slop:assurance`, `npm run slop:pipeline`, `npm run slop:doctor -- --require guardrails-fast` | Exit 0; score >=74.4; 0 new errors/warnings; baseline ledger unchanged; planning evidence includes new plan/consolidated |
| PR CI | GitHub pull request checks | All reported and required checks green, including deep lanes and three-OS fuzz/macOS tests |
| Merge gate | `npm run merge:check -- <pr>` | `merge gate: all required checks are green` |
| EGM | Fresh Goldfish stage reports + PR-readiness review in `docs/plans/joern-coverage-95-reviews/` | No open Blocker; all Majors fixed or accepted; consolidated table valid |

## EGM Review

Revision 1 was reviewed by seven fresh Goldfish reviewers in zoom-out, inventive-catalyst, comprehension, design-critic, structural, style, and implementation-readiness stages; all findings are dispositioned in `00_consolidated_review_report.md`. Revision 2 added exact test contracts, scaffold counts, and governance wiring. A fresh revision reviewer reviewed revision 2 (`06_revision_review.md`); its Blockers RR-01/RR-02 (evidence direction and Java SQLInjection fixture self-match) and Majors RR-03/RR-04 (void-return predicate membership and `--results` suite-floor enforcement) plus Nits are fixed in revision 3. Revision 4 records the implementation-discovered minimal `CertificateChecks` start-node and void-return predicate corrections and duplicate-evidence normalization covered by exact positive/negative tests. The fresh PR-readiness reviewer (`07_pr_readiness_review.md`) identified PR-01, an unconditional `maxSkipped === 0` results-mode check that conflicted with the existing `MisconfigurationsTests` ceiling 2; revision 5 makes result-mode validation require a non-negative integer ceiling enforced by JUnit evaluation, adds the repository-wide regression assertion, reconciles the XSS fixture description, and merges the consolidated review tables. No Blocker remains open.
