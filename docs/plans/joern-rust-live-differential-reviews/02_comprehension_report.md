# Comprehension Review — Live Differential Harness

Plan revision 1 reviewed by a fresh read-only Goldfish subagent.

## What this proposes

A harness sends identical requests to two executables, the Scala Joern adapter and a future Rust provider, and each writes a JSON response. It compares 157 items across CPG, query results, dataflow flows, CLI output and serialization exports. Differences fail the run unless a committed ledger entry matches both the item key and fingerprint; stale entries fail. It writes a deterministic report, adds a static contract check to guardrails, and ships no Rust code.

## How the existing system works, per this document

`check-port-parity.mjs` compares 37 static provenance-checked artifacts and executes neither implementation. Behavior snapshots are validated by Scala tests via `BehaviorSnapshotSupport`, and CLI `--help` first tokens are probed separately. Guardrails track governed files, inventory closures, ontology concepts and minimum floors, so new files require matching updates.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| CP-01 | Blocker | Serialization equality is undefined: only LF/newline text or canonical JSON is applied; node IDs, record order, file names and temp paths are unaddressed, so 157 matches and temp-path-independent fingerprints cannot be derived. | Plan L51-52, L78, L159, L169 | Define equivalence per format including IDs, order, paths/names, or state exact reproduction and prove Scala stability. |
| CP-02 | Major | Config exact-shape validator has no nested keys for `protocol`, `inputs`, `inputOverrides`, `serializationScenarios`, `providers`, `files`; default report path is absent. | Plan L55, L88, L100-112 | Include the literal complete `config.json`. |
| CP-03 | Major | Candidate binding is unclear. Port `candidateManifest` has `path`, `provider`, `version` only; whether candidate repo contains/reads `manifest.json` and what provenance compares are unstated. | Plan L30, L56, L204; port config L222-226 | Give field-by-field mapping, manifest requirement, provenance comparisons and violation messages. |
| CP-04 | Major | `--candidate-command` path base is ambiguous (`<path>` versus repo-relative provider); provider cwd/env unstated; output containment appears only in test 8 while integration passes `--report <ci-artifact>`. | Plan L56, L78, L182, L204, L251 | Pin path resolution, cwd, environment, report/output locations and containment rules. |
| CP-05 | Major | Timeout scope unclear: request has per-operation/per-probe limits but harness uses `operationTimeoutMs` for the whole provider process; "operation" undefined. | Plan L48, L88, L157, L183 | Define each limit, enforcer and separate whole-provider deadline if intended. |
| CP-06 | Major | `matched` is contradictory: step 7 counts only equal values, while live example expects `157/157 matched` with known ledgered divergences. | Plan L162, L251 | State `matched + known + unexpected = 157` and fix the example. |
| CP-07 | Major | Report nested shapes for `summary`, `surfaces`, `divergences`, `staleLedgerEntries`, `oracle`, `candidate` are undefined, and early provider/provenance failure report content is unspecified. | Plan L55, L81, L162 | Pin passed, diverged and early-failure report examples. |
| CP-08 | Major | Rust author cannot tell which normalization is provider-owned versus harness-owned; query derivation and forbidden patterns are delegated without paths. | Plan L50, L157-159, L215-216 | Add provider-obligation section separating provider and harness steps with source links. |
| CP-09 | Major | GraphSON mentions `g:Float`/`g:Double` but rejects non-integer floats; `parseStrictJson` rejects any decimal/exponent including `1.0`. Parser for raw GraphSON unstated. | Plan L51, L166; `check-port-parity.mjs` L72-80 | Name parser per input and state float-token policy. |
| CP-10 | Major | CLI path redaction has no token grammar (spaces, quotes, UNC, URLs, `/`-prefixed text); different normalization/digests result. | Plan L51, L180, L184 | Pin exact regexes with positive/negative vectors. |
| CP-11 | Major | Live prerequisites missing: staging commands, JDK/javac, external frontend tools, supported platforms, Windows `.bat` invocation rules. | Plan L57, L78, L93, L169, L224 | Add setup commands, tools and per-platform launcher rules. |
| CP-12 | Major | Floor updates cannot be derived; "raised accordingly" lacks case totals and "adds rejection test (normal 10 tests)" is unintelligible despite affecting totals beyond 12 new tests. | Plan L59, L197-199 | Tabulate each file/key/old/new value, including planning test delta. |
| CP-13 | Nit | Draft questions remain in algorithm: "empty flows?" and "plus known?"; "if dataflow fixture yields flows" reads optional despite step 4 requiring nonempty. | Plan L50, L159, L162 | Replace with definitive rules. |
| CP-14 | Nit | Unclear whether fingerprint mismatch also emits generic divergence violation for same key. | Plan L54, L161 | State exact violation set. |
| CP-15 | Nit | Eight query names never listed; `Cargo.toml` content shown without exact line breaks. | Plan L48, L88 | List query names and literal file. |
| CP-16 | Nit | Default oracle command is argv array but override is path; which element is checked unclear. | Plan L56 | Define validation for both forms. |
| CP-17 | Nit | Project terms undefined/unlinked: closure, ontology concept, floor, ratchet, lane, canary, DST, EGM, Goldfish, SlopBuster SB401-SB503, BehaviorSnapshotSupport, JoernExport, ONTOLOGY.md. | Plan L14, L20, L31, L197, L222, L230 | Add short glossary entries or links. |

## Not inspected

Not inspected: `check-contract.mjs`, `lib.mjs`, `check-port-oracle.mjs`, `check-all.mjs`, `check-planning.mjs`, `check-inventory.mjs`, `check-ontology.mjs`, `joern-rust-port-contracts.md`, CPG schema, snapshots, thresholds, inventory, ontology, policy, existing tests, Scala sources, contributor docs. No builds/tests/commands were run; no private query-pack content was accessed.
