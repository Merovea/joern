# Guardrail ontology

Each domain concept is listed once in `guardrails/ontology.json` with a unit, an owner path, a mechanism, and an
invariant. The ontology check fails when a concept is missing from this file, a path does not exist, or the concept
count drops below the floor in `guardrails/thresholds.json`.

| Concept | Unit | Invariant |
| --- | --- | --- |
| `test-floors` | suites and cases per project and test file | Counts stay at or above recorded floors. |
| `coverage` | line and branch percentage | Overall and per-project coverage stays at or above recorded floors. |
| `schema-contract` | CPG node, edge, property, language, and operator names | Committed schema vocabulary, property metadata, defaults, and edge properties equal the generated schema. |
| `behavior-snapshot` | normalized CPG node/edge records, query results, and dataflow flow pairs | Every source frontend and Jimple version 2 snapshot matches committed output. |
| `cli-contract` | staged CLI probes, commands and workflows | Every staged launcher returns recorded exit codes and stdout/stderr/first-token assertions; command, workflow, placeholder and output assertions match the version 2 matrix. |
| `statechart` | workspace project lifecycle paths | Every transition path and rejected operation matches WorkspaceManager. |
| `fuzz` | seeded valid, hostile, and generated inputs | Valid inputs yield queryable CPGs, hostile input escapes no fatal error, and floors hold. |
| `mutation` | killed over killed plus survived mutants | Score stays at or above floor 80 and invalid runs fail the lane. |
| `dst` | deterministic scheduling seeds | Normalized flows stay invariant across seeds and clock jumps with no lost tasks. |
| `model` | TLA+ states, transitions, and invariants | Generated TLA+ and cfg match source JSON and TLC finds no invariant violation. |
| `chaos` | dependency removal scenarios | Workspace, loader, CPG, and network faults degrade as asserted. |
| `inventory` | closures, querydb scanners, and CLI binaries | Every feature artifact has a check and nothing claimed silently disappears. |
| `slop-score` | whole-tree SlopBuster score | Score stays at or above `minScore` with no new baseline findings. |
| `merge-gate` | reported GitHub checks | Every reported and required check is green before merge. |
| `private-boundary` | tracked paths and generated artifacts | External query packs and generated binaries never enter tracked guardrail paths. |
| `planning` | EGM headings, reports, and dispositions | Required sections and reports exist and open findings satisfy disposition rules. |
| `assurance-lanes` | six deep-risk lane names | Every lane answers with existing evidence or a written waiver. |
| `guardrail-coverage-score` | evidence surface percentages and debt count | All evidence surface category floors are met and uncovered debt never grows. |
| `port-oracle` | eleven local contract layers and provider-neutral bundle artifacts | Every local contract layer delegates to its authoritative validator and the parity bundle contains only provider-neutral shared artifacts with conformance receipts; this is not Rust candidate readiness. |
| `serialization-contract` | nine serialization formats, seven interchange roundtrips and wire observations | Format descriptors, scopes, wire invariants, roundtrip mappings, graph snapshot digest, counts and observations match committed contracts without Scala provider metadata. |
| `console-contract` | eight console and API behavior contracts | API, config, frontend server, plugin, REPL, script, server config and workspace expectations match committed contracts and local Scala markers. |

External query packs are outside this repository and never tracked; the ontology names the boundary without naming
any private rule content. The canonical private-content rule keeps raw rule content, names, source, fixtures, paths,
expected outputs, logs and unsanitized digests out of tracked files, report directories, public CI artifacts, PRs and
issues; only sanitized aggregate counts or digests kept outside the repository are allowed, and ignore files are an
accidental-commit guard rather than a security boundary.
