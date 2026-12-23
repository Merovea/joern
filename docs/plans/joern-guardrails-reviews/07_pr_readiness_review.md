# Fresh Goldfish PR readiness review

Scope: guardrails branch implementation tree before opening the aggregate pull request.

Reviewer: fresh read-only Goldfish PR-readiness reviewer with no drafting conversation.

Checks run by reviewer: `node --check` on all guardrail `.mjs` files and `node guardrails/scripts/check-all.mjs` (13/13 static checks). Reviewer did not run JVM, Bazel, mutation, TLC, coverage, SlopBuster, or GitHub Actions checks.

| ID | Severity | Finding | Citation | Disposition | Fix evidence |
| --- | --- | --- | --- | --- | --- |
| P01 | Blocker | DST clock-jump fault was not actually exercised and the scenario README described the wrong graph and tie-break | `dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala:35-50,61-81,133-147`; `guardrails/dst/README.md:3-10` | fix | Scheduler readiness now depends on the shared clock; jump versus no-jump execution order is asserted while normalized flows stay invariant; README corrected |
| P02 | Major | CLI contract token check was substring-based and resolved launchers from the repository root | `guardrails/scripts/check_cli_contract.py:10-22,72-75`; `guardrails/contracts/behavior/cli.json:4-25` | fix | Resolution is restricted to the staged distribution; the first output token is compared exactly; three fixture tests added |
| P03 | Major | SlopBuster excluded maintained public `.sc` product scripts | `slopbuster.config.json:43-60`; `docs/guardrails/README.md:67-69`; plan lines 47-49,104-106 | fix | Removed the resources ignore, regenerated baseline with the scanned scripts recorded, and documented that `.sc` scripts are in scope |
| P04 | Major | Base-ref ratchet did not detect removed assurance evidence or pipeline evidence/check arguments | `guardrails/scripts/check-tooling.mjs:194-207` | fix | Ratchet compares assurance evidence arrays and pipeline evidence/check arguments; base-ref violating test added |
| P05 | Major | Inventory ratchet did not protect closures, frontends, or ontology concepts and three floors were below current counts | `guardrails/scripts/check-inventory.mjs:155-163,184-205`; `guardrails/thresholds.json`; `guardrails/inventory.json` | fix | Ratchet rejects removed frontends, closures, and concepts; floors raised to current counts; test added |
| P06 | Major | Fault-injection suite could pass with zero matching chaos scenarios and did not assert closed state after loader failure | `console/src/test/scala/io/joern/console/FaultInjectionTests.scala:47-56,109-119` | fix | Suite asserts seven matching scenarios, asserts the thrown-loader project stays closed and inactive, and tests empty filtering |
| P07 | Major | Coverage mapped unknown class outputs to `other` without evaluating or recording them | `guardrails/scripts/coverage.mjs:85-110,155-165,199-208`; `guardrails/thresholds.json` coverage groups | fix | `other` is a recorded coverage group with a required written reason and summary entry; unmapped-output and missing-reason tests added |
| P08 | Major | Bazel `semanticcpg` tests lacked `build.sbt` in their runfiles | `semanticcpg/BUILD:19-27`; `BUILD:5-15`; `CpgSchemaContractTests.scala:27-32` | fix | `build.sbt` added to the `guardrail-data` filegroup consumed by the semanticcpg test target |
| P09 | Nit | Fuzz corpus validation skipped size checks for base64 entries and did not require base64 for every bytecode entry | `guardrails/scripts/check-fuzz.mjs:18-21,53-60` | fix | Decoded byte length is checked for every entry and every bytecode target key entry must be base64; violating test added |
| P10 | Nit | Plan said eight untested querydb scanners while inventory records nine | `docs/plans/joern-guardrails.md:435-436`; `guardrails/inventory.json` knownUntested | fix | Plan text updated to nine |
| P11 | Nit | Deep-lane matrix check-name mismatch between `fuzz-nightly` matrix and unsuffixed lane name | `.github/workflows/guardrails-deep.yml:67-75`; `guardrails/port-bar.json:9-15`; plan glossary lines 162-163 | fix | `deepLanes` and docs serialize the three matrix-suffixed check names; tooling check compares expanded workflow check names |

No Major finding was accepted or deferred. The sole Blocker is fixed.

CI follow-up on the first PR run: the staged CLI contract now expects exit code 0 for all `--help` and `--version`
probes and runs executable Unix launchers through their shebang, and behavior snapshot filename normalization maps
both `/` and `\\` root names to `/` so Go snapshots match on Windows and Linux. These fixes have regression coverage in
`guardrails/scripts/test/cli-contract.test.mjs` and the existing behavior contract suite.

Bazel verification follow-up: `//semanticcpg:tests` (including `CpgSchemaContractTests` reading `build.sbt` from
`//:guardrail-data`), `//dataflowengineoss:tests`, and the c2cpg/javasrc2cpg guardrail tests passed under Bazel; the
`c2cpg` `//:guardrail-data` data dependency was moved from the production library to the test target so guardrail
fixtures do not leak into the distribution.
