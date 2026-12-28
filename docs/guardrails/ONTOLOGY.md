# Guardrail ontology

Each domain concept is listed once in `guardrails/ontology.json` with a unit, an owner path, a mechanism, and an
invariant. The ontology check fails when a concept is missing from this file, a path does not exist, or the concept
count drops below the floor in `guardrails/thresholds.json`.

| Concept | Unit | Invariant |
| --- | --- | --- |
| `test-floors` | suites and cases per project and test file | Suite and case counts stay at or above recorded project and file floors. |
| `coverage` | line and branch percentage | Overall line and branch floors and per-project line floors are met. |
| `schema-contract` | CPG vocabulary, property, default, edge property, and reflected edge endpoint metadata | Committed node, edge, property, language, and operator lists plus property metadata, defaults, edge properties and reflection-derived edge endpoint pairs/cardinalities equal the generated schema. |
| `behavior-snapshot` | normalized CPG node/edge records, observables, error inputs, and dataflow flow pairs | Every configured source frontend and Jimple version 3 project snapshot matches committed observables, error inputs, and flow/reachableBy output; the divergence ledger is validated and ratcheted. |
| `cli-contract` | staged CLI probes, commands and workflows | Every staged launcher returns recorded exit codes and stdout/stderr/first-token assertions; command, workflow, placeholder and output assertions match the version 2 matrix. |
| `statechart` | workspace project states and transitions | Every simple path and rejected operation matches WorkspaceManager invariants and results. |
| `fuzz` | seeded hostile and valid inputs | Valid inputs produce queryable CPGs, hostile failures stay NonFatal, and target floors hold. |
| `mutation` | killed over killed plus survived mutants | Every mutant baseline precheck passes and the score stays at or above floor 80. |
| `dst` | deterministic simulation seeds | Normalized flows stay equal across seeds, orderings, and clock jumps with no lost tasks. |
| `model` | TLA+ states and invariants | TLA+ and cfg equal generated text and TLC finds no violation. |
| `chaos` | dependency fault scenarios and runtime markers | Workspace, loader, CPG, and network scenarios run their handlers, write fresh runtime markers, and satisfy suite and coverage floors. |
| `inventory` | closures, scanners, and binaries | Every artifact closure has an existing check and every scanner or binary is covered or recorded. |
| `slop-score` | whole-tree SlopBuster score | The score stays at or above minScore and no baseline ledger count grows. |
| `merge-gate` | reported GitHub checks | Every reported and required check is latest green before merge. |
| `private-boundary` | tracked paths and generated artifacts | External query pack paths, disallowed script locations, and generated binaries are never tracked. |
| `planning` | EGM headings, reports, and dispositions | Required headings and stage reports exist and open findings use valid dispositions. |
| `assurance-lanes` | six deep-risk lane names | Every assurance lane is classified with evidence or a written waiver. |
| `guardrail-coverage-score` | evidence surface percentages and debt count | All evidence surface category floors are met and uncovered debt never grows. |
| `port-oracle` | twelve local contract layers and provider-neutral bundle artifacts | Every local contract layer delegates to its authoritative validator and the parity bundle contains only provider-neutral shared artifacts with conformance receipts; this is not Rust candidate readiness. |
| `lean-invariants` | formal schema, snapshot and serialization invariants with observations and conformance corpus | Three shared invariants and four named theorems are kernel-checked, finite manifests from both producers and the conformance corpus pass the compiled checker, and proof statements, sources and corpus cases are base-ratcheted. |
| `rust-provider-harness` | provider checks, candidate bundle provenance and provider deep lanes | Provider workflow checks map to the canonical provider partition, candidate export binds clean provenance, and provider harness model/mutation/fuzz/DST lanes execute real harness work without claiming Joern parser or behavioral parity. |
| `querydb-oracle` | language-neutral querydb fixtures, expected evidence, traversal semantics and differential results | Every public querydb bundle has provider-neutral fixtures, canonical expected evidence, pinned traversal semantics and an offline results comparator; 35 bundles are frontend-native and 2 Ghidra bundles are query-level over source fixtures; this is not live candidate execution. |
| `live-differential` | same-input provider observations and divergence ledger | Both providers receive identical manifest-expanded inputs with salt and ignored-path filtering, observations are normalized by the harness across 10 query keys and 5 surfaces, and every divergence requires an exact entry in the separate live ledger. |
| `differential-lanes` | differential lane artifacts, corpora, and budgets | Provider lane artifacts cover the same valid, hostile, fuzz, DST, property, mutation, and model contracts within budget ceilings. |
| `residual-debt` | open debt ledger entries and burn-down counter | Every observed debt item is listed with an owner and resolution, resolved debt is pruned, and max open debt never grows. |
| `serialization-contract` | nine serialization formats, seven interchange roundtrips and wire observations | Format descriptors, scopes, wire invariants, roundtrip mappings, embedded graph digest, counts and observations match committed contracts without Scala provider metadata or external behavior snapshots. |
| `console-contract` | eight console and API behavior contracts | API, config, frontend server, plugin, REPL, script, server config and workspace expectations match committed contracts and local Scala markers. |

External query packs are outside this repository and never tracked; the ontology names the boundary without naming
any private rule content. The canonical private-content rule keeps raw rule content, names, source, fixtures, paths,
expected outputs, logs and unsanitized digests out of tracked files, report directories, public CI artifacts, PRs and
issues; only sanitized aggregate counts or digests kept outside the repository are allowed, and ignore files are an
accidental-commit guard rather than a security boundary.
