# PR Readiness Review — Live Differential Harness

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| PR-01 | Major | `applyLedger` marks every entry without a computed divergence as stale, including subjects never compared because a parse, query, probe or export failed. A partial run can then report a valid accepted divergence as stale and prompt a maintainer to prune it. The plan says missing subjects are left out of stale-ledger evaluation. | `guardrails/scripts/live-differential-lib.mjs:127-184`; plan line 154 ("only computed comparison keys are evaluated") | Skip stale evaluation for expected subjects omitted from this run. Still flag keys that can never be a subject, since the same plan line also says a key absent from the computed divergences is stale. Add a test that combines a ledger entry with a provider failure on that subject. |
| PR-02 | Nit | A blank line separates the new `live-differential` row from the ontology table, so it renders as plain text instead of a table row. | `docs/guardrails/ONTOLOGY.md:27-29` | Move the row directly under `port-oracle` and put the blank line after it. |
| PR-03 | Nit | The plan's test 8 lists "launcher missing", but no test asserts a missing CLI launcher violation from the harness. The harness spawn-failure path is also not exercised: test 9 calls `runBoundedProcess` directly for that case. | Plan lines 239-240; `guardrails/scripts/test/live-differential.test.mjs:336-463` | Add assertions for a missing candidate launcher and a provider spawn failure through `runLiveDifferential`. |
| PR-04 | Nit | `PORT_BAR.md` says the subcommand flags and outputs are defined in `config.json`, but that file defines neither. It also says "the workflow uploads" reports, although this change adds no such workflow. | `docs/guardrails/PORT_BAR.md:35`; `guardrails/contracts/live-differential/config.json` (plan lines 77-130); plan line 31 | Cite only the plan for flags and outputs. Say that a future Rust provider workflow should upload the reports. |
| PR-05 | Nit | The diffs directory is never cleared. Diffs from earlier runs stay beside a newer report and would be included when the report directory is uploaded. | `guardrails/scripts/live-differential-lib.mjs:274-295`; `guardrails/scripts/check-live-differential.mjs:112-125`; plan line 269 | Remove the configured diffs directory at the start of each live run. |

There are no open Blockers. One Major (PR-01) remains open.

**Gates still pending** (per the implementer's evidence file; I did not rerun anything):
- `check-all` passed 15 of 16. The `planning` check fails until `07_pr_readiness_review.md` exists.
- The full `guardrails:test` run and the SlopBuster gates have not been completed.
- These findings still need to be added to the consolidated report.
- The reduced staged smoke run ended failed on the `joern-parse` probe. After the fix, only that probe was rechecked directly.

## Not inspected

- No builds, tests, guardrail scripts, mutation or network commands were run.
- Private query-pack paths and content.
- The Scala and contract sources listed at item 19 of the review prompt, apart from what the plan and harness show about them.
- `cpg-schema.json`, the port and behavior contracts, `check-inventory.mjs` beyond its diff, and unchanged `thresholds.json` content.
- The individual stage, revision and confirmation reports, and the separate EGM standard and `AGENTS-MODEL.md` files.
- Real staged distribution output and behavior on Linux or macOS.

## Follow-up verification

- **PR-01: resolved.** `applyLedger` (`guardrails/scripts/live-differential-lib.mjs:179-187`) skips stale marking for expected but uncompared subjects, while equal or impossible keys remain stale. `check-live-differential.mjs:113-128` supplies the expected keys. In `test/live-differential.test.mjs:419-460`, a ledgered serialization subject fails at the provider and `staleLedgerEntries` is asserted empty.
- **PR-02: resolved.** The `live-differential` row now directly follows `port-oracle` in the table (`docs/guardrails/ONTOLOGY.md:27-28`).
- **PR-03: resolved.** `test/live-differential.test.mjs:365-366` asserts the missing candidate launcher, and lines 409-410 assert provider spawn failure. Both use `runLiveDifferential` through helpers at `test/live-differential-fixtures.mjs:453-466`.
- **PR-04: resolved.** `docs/guardrails/PORT_BAR.md:35` cites only the plan for flags and outputs, and says a future Rust provider workflow should upload reports.
- **PR-05: resolved.** `guardrails/scripts/check-live-differential.mjs:206-210` clears the configured diffs directory before a live run. `test/live-differential.test.mjs:238-247` asserts that a stale diff is removed.

No open Blocker or Major remains among PR-01 through PR-05.

### Not inspected

I ran no tests, builds, guardrail scripts, mutation or network commands, so these verdicts rest on reading the code and tests, and I did not inspect private query-pack paths or content.

## Final verification after follow-up

- `npm run guardrails:test` passed 196/196 cases across 20 files (live differential 12/12).
- `node guardrails/scripts/check-live-differential.mjs --contract` printed `live differential: contract valid`.
- `node guardrails/scripts/check-all.mjs --base-ref 68ded5c92cc50bf762f772a47b99280d3ae225c5` reported `guardrails check: 16 static checks passed`.
- `node guardrails/scripts/check-planning.mjs` reported `planning: 57 review reports, headings and dispositions valid`; ontology 20 concepts, policy and inventory valid.
- `npm run guardrails:coverage-score` headline: `guardrail coverage: min 95.4 (cliProbes) / floor 95.4, average 99.5, uncovered 2`.
- `npm run slop` score 74.4 equal recorded baseline 74.4, 0 unaccepted errors/warnings, `guardrails-fast` adapter pass; `npm run slop:assurance` 6 lanes answered; `npm run slop:pipeline` 12/12 required capabilities proven; `npm run slop:doctor -- --require guardrails-fast` required adapter ready.
- Staged Scala smoke limitations and verified/unverified frontends are recorded in the plan EGM Review and PR notes; no fake Rust provider exists.
