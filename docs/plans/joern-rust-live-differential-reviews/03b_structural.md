# Structural Review — Live Differential Harness

Plan revision 1 reviewed by a fresh read-only Goldfish subagent. Static review; no commands were run.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| ST-01 | Major | `matched` is defined as equal comparisons only, excluding known divergences, yet Verification Plan expects `157/157 matched` with ledgered known divergences; wording also reads unfinished. | Plan L162, L251 | State declaratively; expect `157/157` only with zero divergences and `<157-known>/157 matched, <known> known, 0 unexpected` otherwise. |
| ST-02 | Major | Config names ledger/report paths but no report path value appears; nested keys/order of `protocol`, `inputs`, `providers`, `files` not pinned despite exact-shape validation. | Plan L55, L88, L101-111 | Add literal config JSON or list every nested ordered key/value including report path under `guardrails/reports/`. |
| ST-03 | Major | Report schema pins only top-level order; fields/order inside `oracle`, `candidate`, `summary`, `surfaces`, `divergences[]`, `staleLedgerEntries[]` undefined or prose-only. | Plan L55, L162 | Pin exact ordered keys/types for every nested object/array element. |
| ST-04 | Major | New plan gets no inventory closure. Each existing plan has `<plan>.md -> check-planning.mjs`; plan adds only config closure for total 21. | Plan L59, L196; `guardrails/inventory.json` closures array | Add plan closure and change 21 to 22 in floors, constants, tests, coverage expectations and Verification Plan, or state exemption. |
| ST-05 | Major | Node case floors not exact. Current 183; with 12 new tests and one new planning test should be 196, planning file 9->10. Plan omits totals, new planning test name, and inventory fixture sum 120. | Plan L59, L198-199; `check-inventory.mjs` L179; `planning.test.mjs` L93 | State `minCases: 196`, live-differential 12, planning 10 with new test name, inventory fixture sum 120. |
| ST-06 | Major | Test 8 requires "output outside repo rejected" but no design or message defines output containment; which repo `--report` stays within unstated. | Plan L182, L91, L123-150 | Define rule and exact message or remove assertion. |
| ST-07 | Nit | Plan says export "existing" `parseStrictJson`, `isSafeRelativePath`, `normalizeText`; first two already exported, only `normalizeText` is not. Overview says `check-port-parity.mjs` unchanged though edited. | Plan L12, L193, L231; `check-port-parity.mjs` L23, L28, L126 | Say only add export to `normalizeText` and comparator behavior remains unchanged. |
| ST-08 | Nit | "All resolved" plan still has drafting question "Validate dataflow gap fixtures have empty flows?". | Plan L159 | Replace with "The snapshot validator enforces empty flows for non-dataflow fixtures." |
| ST-09 | Nit | Only first serialization scenario lists `behaviorScenario`; other rows omit field. | Plan L52 | Use table with id, behaviorScenario, representation, format, media. |
| ST-10 | Nit | Test 9 uses `timeoutMs` option; contract defines `operationTimeoutMs`/`probeTimeoutMs`, `runLiveDifferential` options unlisted. | Plan L183, L48, L91 | Name option and list accepted options. |
| ST-11 | Nit | Both `validateLiveDifferentialContract` and `checkLiveDifferentialContract` declared without differences/return shapes; check-all expects `{ violations }`. | Plan L58, L91, L194; `check-all.mjs` L65-66 | Give signatures/return shapes or keep one. |
| ST-12 | Nit | File lists incomplete/conditional: integration omits `check-ontology.mjs` floor edit; `tooling.test.mjs` edit left as "any ... if". | Plan L192-200 | Add `check-ontology.mjs` bullet and list tooling test edit definitively or drop it. |

## Not inspected

`thresholds.json`/`inventory.json` not read in full; only counts/floors/closures queried. `AGENTS-MODEL.md` not read. No tests, checks, gates or builds run; SlopBuster baseline 74.4 unverified. Semantic correctness (GraphSON shape, Scala CLI flags, flow script, normalization parity, provenance security) outside stage. README/check-tooling/tooling test not reviewed in detail. No private query-pack content was inspected.
