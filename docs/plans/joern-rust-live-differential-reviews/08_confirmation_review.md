# Confirmation Review — Live Differential Harness

Fresh read-only Goldfish confirmation review of plan revision 3. No Blocker was found; two Majors and five Nits remain and are fixed in plan revision 4.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| CONF-01 | Major | RR-05 remains open: salt defined both as `(seed % 4) + 1` LF and `seed % 4` LF, so seed 0 is either salted or unsalted. | Plan L54 (Glossary), L134 (Subcommands) vs L138 (Challenge seed) | Use `seed % 4` in all three places; seed 0 unsalted, default 1 one LF. |
| CONF-02 | Major | RR-01 only partly resolved: provider contract still requires exactly five overlays while validation allows extra ones, so Scala post-processing overlays would violate provider contract. | Plan L65, L134 vs L88, L147; `JoernParse.scala` L156-176 | Require the five as ordered prefix in parse contract everywhere. |
| CONF-03 | Nit | Journey 6 and Alternative 5 require both providers to satisfy `cli.json`; detailed rules treat candidate differences as ledgerable divergences. | Plan L65, L277 vs L137, L154; `cli.json` | Limit contract validation to oracle; candidate shape/differences ledgerable. |
| CONF-04 | Nit | Oracle tree modification after run is said to abort "before/without comparisons" though detected after collection. | Plan L154, L156 | Specify computed comparisons/diffs are retained and status failed on post-run tree violation. |
| CONF-05 | Nit | Verification Plan keeps vague "where variant matches" comparison. | Plan L321 vs L266 | Refer to line-independent projection (`queryResults`, `dataflowFlows`, `nodeCounts`, `edgeCounts`). |
| CONF-06 | Nit | Helper names/signatures disagree: `decodeGraphson`, `validateQueryResult`, `firstToken`/`firstTokenFromResult`, `writeDiff`/`writeDiffs`. | Plan L226 vs L299-302 | Make implementation steps match API section names/signatures. |
| CONF-07 | Nit | Status and implementation step 1 still describe revision 2 awaiting review. | Plan L3, L295 | Update status to revision 4 with confirmation review status. |

Follow-up verification: revision 4 uses `seed % 4` consistently, makes the ordered overlay prefix the provider contract, limits `cli.json` contract validation to the oracle, retains computed results on post-run oracle tree failure, points verification to the line-independent anchor projection, aligns helper names with the API section, and updates status/implementation wording. No open Blocker or Major remains.

## Not inspected

Truncated plan lines at 2000 characters (ends of L154, L167, L328) were not visible in the reviewer's read output, including part of ledger rules and diff flatten schema; GraphML/Neo4j CSV rules were not checked against flatgraph/real output; `check-planning.mjs` was not read in the final fast run to verify the 57 total; earlier stage reports not read individually; no commands/tests/staged smoke run; no files modified.
