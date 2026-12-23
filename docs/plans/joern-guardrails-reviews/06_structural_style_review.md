# Fresh Goldfish structural and style review

Scope: current guardrails implementation tree before PR readiness review.

Reviewer: fresh read-only Goldfish structural/style reviewer with no drafting conversation.

Checks run: `node --check` on all guardrail `.mjs` files, `npm run guardrails:test` (80 tests at review time), and `node guardrails/scripts/check-all.mjs` (13 static checks).

| ID | Severity | Finding | Citation | Disposition | Fix evidence |
| --- | --- | --- | --- | --- | --- |
| R01 | Major | `knownUntested` and `cliKnownUncovered` ratchet direction was inverted | `guardrails/scripts/check-inventory.mjs:125,178-179,194-211` | fix | Ratchet now rejects added debt and permits pruning; tests in `inventory.test.mjs` cover both directions |
| R02 | Major | Invalid or unavailable base ref failed open in ratchet checks | `guardrails/scripts/lib.mjs:235-238`; `check-inventory.mjs:164-166`; `check-tooling.mjs:130-153` | fix | `gitRefExists` validation fails missing base refs; `gitFileAt` distinguishes absent path from git failure; tests added |
| R03 | Major | Port-bar base lookup used the wrong base-ref variable | `guardrails/scripts/check-tooling.mjs:129-152` | fix | Base comparison uses the resolved `baseRef`; base-ref test covers port-bar drift |
| R04 | Major | `guardrails-deep.yml` omitted from workflow security checks and permissions regex was incomplete | `guardrails/scripts/check-tooling.mjs:102-115` | fix | Both guardrails workflows are checked for secrets, action SHA pins, and contents-read-only permissions; tests added |
| R05 | Major | `neutralChecks` and `deepLanes` were not checked against workflow display names | `guardrails/scripts/check-tooling.mjs:93-100,102-127,146-148` | fix | Workflow display names are parsed and compared; matrix-suffixed deep lane names are serialized in `port-bar.json` |
| R06 | Major | `--results <root>` ignored the supplied root | `guardrails/scripts/check-inventory.mjs:95-100,229-233` | fix | `findJUnitReports` scans the resolved results root |
| R07 | Major | Behavior exclusions could bypass any frontend | `guardrails/scripts/check-contract.mjs:52-59` | fix | Only `ghidra2cpg` may be excluded and every exclusion requires a reason; bypass test added |
| R08 | Major | Mutation runner restored files as UTF-8 strings instead of raw bytes | `guardrails/scripts/mutation.mjs:66,93-99` | fix | Backup, mutation, restore, and equality checks use raw `Buffer` bytes; non-UTF-8 restore test added |
| R09 | Major | Coverage group floors failed open when groups were missing or unreasoned | `guardrails/scripts/coverage.mjs:85-110`; `check-inventory.mjs:152-161` | fix | Static check requires all inventory project groups plus `other`, validates zero-floor reasons, and tests cover missing groups and reasons |
| R10 | Major | Bazel x2cpg test target could not compile guardrail helper imports | `joern-cli/frontends/x2cpg/BUILD:52-70`; `x2cpg` guardrails BUILD | fix | Added the guardrails subpackage dependency to the x2cpg test target |
| R11 | Nit | Single-letter comparator identifiers in guardrail scripts | `guardrails/scripts/lib.mjs:54` | fix | Renamed to left/right |
| R12 | Nit | Dataflow snapshot validation did not enforce sorted flow shape | `guardrails/scripts/check-contract.mjs:91-94` | fix | Validates sorted unique non-empty flow arrays of length at least two; malformed-flow test added |
| R13 | Nit | Coverage directory traversal order was nondeterministic and `--check` scope was undocumented | `guardrails/scripts/coverage.mjs:149-160,208-211,267` | fix | Directory reads are sorted; README documents `--check` as overall-only and `--run` as per-project plus JUnit |
| R14 | Nit | Fuzz key checks accepted either corpus bucket and metadata was not validated | `guardrails/scripts/check-fuzz.mjs:33-36` | fix | Hostile keys require hostile entries, valid keys require valid entries; fixture class, extension, and handler metadata validated; tests added |
| R15 | Nit | Mutation command resolution checked one path but executed another | `guardrails/scripts/mutation.mjs:45-49` | fix | Resolved command path is passed to `runProcess` |
| R16 | Nit | New guardrail jobs used `fetch-depth: 1` instead of `fetch-depth: 0` | `.github/workflows/guardrails.yml:59,84`; `.github/workflows/guardrails-deep.yml:49,80,124,148` | fix | All new guardrail workflow checkouts use `fetch-depth: 0` |
| R17 | Nit | Corrupt pre-existing artifact cache behavior was undocumented | `guardrails/dst/README.md:18-20`; `docs/guardrails/README.md` | fix | Documented SHA-256 reuse detection, re-download, and rejection before replacement |
| R18 | Nit | Evidence check was private and runner restore/precheck paths lacked violating tests | `guardrails/scripts/check-all.mjs:16-33`; evidence, mutation, and coverage tests | fix | Exported `checkEvidence`, added violating manifest tests and mutation restore/precheck tests |
| R19 | Nit | Pin versions were duplicated inconsistently in tooling checks | `guardrails/scripts/check-tooling.mjs:20-21,85-92`; pin JSON files | fix | Jacoco and TLC checks use the declared version constants consistently |

No Blocker was found in this review. All Major and Nit findings have disposition `fix`.
