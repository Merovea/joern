# PR-Readiness Review - Rust Lean Invariants and Chaos Port Gate

Fresh read-only Goldfish PR-readiness reviewers (no drafting history) inspected branch `rust-lean-chaos` at commit `22639de7c7a6c2d20f8f889851c52353a45587e8` against base `d2fe5f467` and plan revision 6.

## Contract/Governance Review

| ID | Severity | Finding | Citation | Disposition |
| --- | --- | --- | --- | --- |
| PR-01 | Major | `run-lean.mjs` never reads `thresholds.lean` or enforces conformance/observation floors/required families; an empty or one-case `conformance.json` passes with zero violations. | `guardrails/scripts/run-lean.mjs:236-297`; `guardrails/scripts/lean-observations.mjs:53-55,374-380`; `guardrails/scripts/lean-checker.mjs:177-209` | fix |
| PR-02 | Major | The Lean forbidden-token lexer treats dotted identifiers as one token, so `Lean.ofReduceBool`, `Lean.trustCompiler`, and `Lean.sorryAx` bypass static rejection. | `guardrails/scripts/check-lean.mjs:147-154`; `guardrails/scripts/lean-schema.mjs:161-174` | fix |
| PR-03 | Major | Required provider chaos runner negative tests are absent from `provider.test.mjs`. | `rust-provider/scripts/test/provider.test.mjs:194-294`; `rust-provider/scripts/run-provider-chaos.mjs:293-314` | fix |
| PR-04 | Major | `check-provider.mjs` only checks required-test count/sorted/presence, allowing replacement of a required evidence test with another existing test. | `rust-provider/scripts/check-provider.mjs:368-393`; `rust-provider/guardrails/evidence-lane.json:8-24` | fix |
| PR-05 | Nit | Lean report validation is weaker than the exact pinned report schema (invariant rows, allowed codes, sorted conformance rows). | `guardrails/scripts/lean-checker.mjs:17-24,73-106,241-255`; `guardrails/scripts/run-lean.mjs:121-148` | fix |
| PR-06 | Nit | `lake build` generates `guardrails/lean/lake-manifest.json`, which is not ignored/cleaned and breaks the absence assertion after local lean runs. | `guardrails/scripts/check-lean.mjs:172-175`; `.gitignore:132`; `slopbuster.config.json:69`; `guardrails/scripts/test/lean.test.mjs:885` | fix |
| PR-07 | Nit | `run-chaos.mjs` reads config/thresholds outside error handling, allowing a stale passed summary to survive malformed config. | `guardrails/scripts/run-chaos.mjs:217-221,180-215` | fix |
| PR-08 | Nit | Lean `GraphWellFormed` diverges from Node serialization validation for endpoint metadata guards and empty labels. | `guardrails/lean/JoernGuardrails/Serialization.lean:322-335,492-493`; `guardrails/scripts/check-cli-serialization.mjs:304-310,352-358` | fix |
| PR-09 | Nit | Missing/invalid current Lean invariants with `--base-ref` produce a misleading base-ratchet error due to `undefined` input. | `guardrails/scripts/check-lean.mjs:251,442-471` | fix |
| PR-10 | Nit | Plan status/EGM prose still says revision 6 confirmation is pending after confirmation was appended. | `docs/plans/joern-rust-lean-chaos.md:3,418`; `docs/plans/joern-rust-lean-chaos-reviews/06_revision_review.md:226-262` | fix |
| PR-11 | Nit | `check-lean.mjs` does not reject new cases misclassifying shared/node-only clauses or known lean-only mutations. | `guardrails/scripts/check-lean.mjs:342-357`; `guardrails/scripts/lean-schema.mjs:149-160` | fix |
| PR-12 | Nit | Rust `ordered_json.rs` accepts leading-zero integers and rejects `-0`, disagreeing with Node/Lean strict JSON parsing. | `rust-provider/crates/joern-provider/src/ordered_json.rs:243-275`; `guardrails/scripts/json-support.mjs:63-79` | fix |
| PR-13 | Nit | `DEFAULT_TIMEOUTS.extraction` is unused; extraction timeout is not enforced. | `guardrails/scripts/lean-toolchain.mjs:7-20,92-160,307` | fix |
| PR-14 | Nit | `check-lean.mjs` does not verify theorem namespace declarations or root module imports (`Examples`/`CheckTheorems`). | `guardrails/scripts/check-lean.mjs:203-213`; `guardrails/lean/JoernGuardrails.lean:1-7` | fix |

Contract/governance reviewer verified: `git diff --check` clean; 20/20 static checks; 288 Node tests; 129 staged planning reports; 12 layers/30 floor keys; 25 bundle definitions/134 paths; 74 conformance cases/18 families; 119 consolidated rows; Lean cached toolchain proof/checker/conformance/canonicalize checks; no weakened floors/checks/private ignores/branch protection. Not run: full Rust/Scala/CI and clean Lean rebuild. Verdict before fixes: 0 Blockers, 4 Majors, 10 Nits.

## Runtime/CI/Cross-Platform Review

| ID | Severity | Finding | Citation | Disposition |
| --- | --- | --- | --- | --- |
| PRR-01 | Blocker | In-process ZIP extraction discards POSIX executable permissions (`0644` on `bin/lean`, `bin/lake`), so fresh Linux/macOS evidence jobs fail with `EACCES`. | `guardrails/scripts/lean-toolchain.mjs:125-126,157-158,324-327` | fix |
| PRR-02 | Blocker | `lean.test.mjs` fixture hardcodes `joern-guardrails-lean.exe`; Linux/macOS expects no `.exe`, causing required Ubuntu `guardrails fast` test failure. | `guardrails/scripts/test/lean.test.mjs:86-90,833-845`; `guardrails/scripts/lean-toolchain.mjs:218-220`; `guardrails/scripts/run-lean.mjs:275` | fix |
| PRR-03 | Major | Lean strict JSON accepts trailing commas and rejects lone-surrogate escapes that Node accepts; conformance corpus omits both, so parser agreement is incomplete. | `guardrails/lean/JoernGuardrails/Basic.lean:458-473,477-501,353-365`; `guardrails/scripts/json-support.mjs:90-120,48-52` | fix |
| PRR-04 | Major | `run-lean.mjs` and `run-chaos.mjs` do not enforce configured thresholds (Lean conformance/observation minima, chaos handler/scenario/runtime floors/suite floors). | `guardrails/scripts/run-lean.mjs:236-297`; `guardrails/scripts/run-chaos.mjs:185-230`; `guardrails/thresholds.json` | fix |
| PRR-05 | Major | Lean `GraphWellFormed` endpoint metadata guard diverges from Node; conformance corpus lacks edge-order and endpoint-pair rejection mutations. | `guardrails/lean/JoernGuardrails/Serialization.lean:322-339`; `guardrails/scripts/check-cli-serialization.mjs:341-359` | fix |
| PRR-06 | Major | Required provider chaos runner has no negative behavior tests for malformed config/missing markers/failed or ignored tests/missing cargo/timeouts. | `rust-provider/scripts/run-provider-chaos.mjs:72-133,154-291`; `rust-provider/scripts/test/provider.test.mjs:194-250` | fix |
| PRR-07 | Nit | Partial toolchain extraction can become an accepted cache hit because extraction writes directly into final root. | `guardrails/scripts/lean-toolchain.mjs:278,305-311,92-160` | fix |
| PRR-08 | Nit | Static Lean forbidden-token scanner bypassed by dotted qualified names. | `guardrails/scripts/check-lean.mjs:147-154`; `guardrails/scripts/lean-schema.mjs:161-174` | fix |
| PRR-09 | Nit | `DEFAULT_TIMEOUTS.extraction` unused; sync extraction unbounded. | `guardrails/scripts/lean-toolchain.mjs:7-20,92-160,305-311` | fix |
| PRR-10 | Nit | Provider evidence required tests not pinned to exact names/base-ratcheted. | `rust-provider/scripts/check-provider.mjs:368-393`; `rust-provider/scripts/provider-lanes.mjs:74-90` | fix |

Runtime/CI reviewer verified: `check-lean`, `check-chaos`, `check-provider`, `check-planning`, 288 Windows Node tests, 11 provider Node tests, compiled Lean checker on 74 cases, Node agreement on 64 shared cases; probed trailing-comma/surrogate divergences. Not run locally: full base-ref checks, SlopBuster, clean Lean rebuild, full Rust/Scala suites, Linux/macOS CI. Verdict before fixes: **2 Blockers, 4 Majors, 4 Nits.**

## Combined Verdict

Open before fixes: **2 Blockers (PRR-01, PRR-02), 8 Majors (PR-01..PR-04, PRR-03..PRR-06), 14 Nits.** Not PR-ready until all Blockers/Majors are fixed, the staged planning wiring adds 07 (130 reports), fresh fixes and confirmation review add 08 (131 reports), and required checks pass.
