# Consolidated Goldfish Review Report

Target: `docs/plans/joern-guardrails.md`
Final plan revision: 6
Reviewers: fresh Goldfish stage reports under `docs/plans/joern-guardrails-reviews/`

Disposition rule: Blocker only `fix`; Major only `fix` or `accept`; Nit any of `fix`, `accept`,
`contest`, `defer`. Every finding cited below is fixed in plan revision 6 unless the disposition
is `accept`.

| ID | Severity | Finding | Citation | Disposition |
| --- | --- | --- | --- | --- |
| F01 | Blocker | Required mutation check had no CI job; required check names did not match matrix-suffixed GitHub names; merge gate raced pending checks | `01_zoom_out_report.md` 1,2; `03a_design_critic.md` 1,2; `04_intermediate_zoom_out_report.md` disposition audit | fix |
| F02 | Blocker | Private rule boundary relied on git-ignored drop directory and overclaimed leak-proofing | `01_zoom_out_report.md` 3; `03a_design_critic.md` 14 | fix |
| F03 | Blocker | Coverage/model required PR checks conflicted with two-tier guidance and lacked toolchains | `01_zoom_out_report.md` 4,5; `03a_design_critic.md` 3; `03b_structural.md` 3,4; `04` 1 | fix |
| F04 | Blocker | Guardrails evidence job could not run behavior suites needing Go/Swift/Rust/PHP | `04_intermediate_zoom_out_report.md` 1; `05a_implementation_readiness.md` 4 | fix |
| F05 | Blocker | Model pipeline check contradicted static-vs-TLC contract | `04_intermediate_zoom_out_report.md` 2; `05a_implementation_readiness.md` 2 | fix |
| F06 | Blocker | Required EGM report filenames did not match repository reports/consolidated table owner | `05a_implementation_readiness.md` 3; `04` 10; `05c_style.md` 9 | fix |
| F07 | Blocker | `scripts/guardrails` collided with existing tracked `scripts` symlink | `05a_implementation_readiness.md` 1 | fix |
| F08 | Major | Floors and baselines lacked ratchet/base-ref wiring and base-absent semantics | `03a_design_critic.md` 4; `03b_structural.md` 17; `04` 3; `05a` 11; `05c` 5 | fix |
| F09 | Major | SlopBuster assurance/pipeline not required on PR; score scan excluded product tree | `01_inventive_catalyst_report.md` 3; `03a_design_critic.md` 5; `03b_structural.md` 9 | fix |
| F10 | Major | Mutation lane self-referential, floor/classification gameable; smoke set too narrow | `01_inventive_catalyst_report.md` 2; `03a_design_critic.md` 7; `04` 4; `05a` 12; `05b` 4 | fix |
| F11 | Major | DST clock/scheduler seam vacuous or undefined; other pools out of scope; nightly seeds unconsumed | `01_zoom_out_report.md` 9; `03a_design_critic.md` 6; `03b_structural.md` 14; `04` 5,6; `05b` 4; `05c` 6 | fix |
| F12 | Major | Fuzz oracle accepted failure paths vacuously; Jimple bytecode encoding/baseline undefined | `03a_design_critic.md` 8; `04` 7; `05a` 8; `05b` 5 | fix |
| F13 | Major | Test floors static/global could miss skipped case; counting rule ambiguous | `01_zoom_out_report.md` 10; `03a_design_critic.md` 9; `04` 12; `05a` 9 | fix |
| F14 | Major | Targeted Scala evidence could pass with zero tests executed | `03a_design_critic.md` 10; `04` 16; `05a` 5 | fix |
| F15 | Major | Type/behavior contract only vocabulary; query results and CLI contract missing | `01_zoom_out_report.md` 13; `03a` 7; `04` 7; `05a` 6,7; `05c` 1 | fix |
| F16 | Major | Behavior snapshot query/dataflow flags and regeneration undefined | `05a_implementation_readiness.md` 7; `05c_style.md` 8 | fix |
| F17 | Major | TLA model invariant/cfg coverage and operator naming inconsistent | `03a_design_critic.md` 11; `04` 11; `05c_style.md` 7 | fix |
| F18 | Major | Statechart rejected events conflicted with WorkspaceManager return/semantics; delete/open faults misstated | `04` 9; `05a` 9; `05b` 2,3; `05c` 3 | fix |
| F19 | Major | Chaos faults mostly preconditions; network fault outcomes/cache cleanup mismatched ArtifactFetcher | `01_inventive_catalyst_report.md` 6; `03a_design_critic.md` 12; `05b` 6 | fix |
| F20 | Major | Rust port could not reuse required check names/provider data | `01_inventive_catalyst_report.md` 7; `03b_structural.md` 8; `04` 8; `05c` 11 | fix |
| F21 | Major | Inventory project/frontend/CLI counts and facts mismatched repository | `01_zoom_out_report.md` 11; `03a` 15; `03b` 15; `04` 13,16; `05a` 10; `05b` 9; `05c` 16 | fix |
| F22 | Major | Coverage group/class path mapping, shadowed javaOptions, worker race, toolchain description wrong | `03b_structural.md` 6,7; `04` 14; `05a` 16; `05b` 1,7; `05c` 13,14 | fix |
| F23 | Major | JUnit report path duplicated built-in sbt listener and wrong centralized path | `05a_implementation_readiness.md` 5; `05b` 1 | fix |
| F24 | Major | Base report writers/artifact paths/sequencing not defined; CLI drift checker missing owner | `05a_implementation_readiness.md` 6,15; `05c` 1,19 | fix |
| F25 | Major | `slop:doctor` not required with `--require` in workflow | `04` 11; `05a` 14; `05c` 4 | fix |
| F26 | Major | Tooling proof/test floors/ontology count/closure count could shrink silently | `03a_design_critic.md` 16,17; `04` 12 | fix |
| F27 | Major | Bazel BUILD/MODULE updates omitted though repo rule requires them | `05a_implementation_readiness.md` 13 | fix |
| F28 | Major | Data formats lacked typed schemas for providers, coverage reasons, CLI uncovered, ci.json, mutation report, fuzz corpus/bytecode, artifact expected outcomes | `02_comprehension_report.md` 3,4; `05a` 10,18; `05c` 12,13 | fix |
| F29 | Major | Plan/style naming drift: lanes vs capabilities vs check names vs adapter ids; undefined terms; duplicate ownership | `03c_style.md` 1,5,8,11,15,17,18; `05c` 1,2,10 | fix |
| F30 | Major | `scripts/governance` ownership and implementation step sequencing/placeholders | `02_comprehension_report.md` 9,12,15; `03b_structural.md` 12,13 | fix |
| F31 | Major | `Command output/exit classification for mutation compile vs test failure undefined` | `04_intermediate_zoom_out_report.md` 4; `05a_implementation_readiness.md` 12 | fix |
| F32 | Nit | Report/plan acronyms, open questions, private pack naming, doc claims, ignore reasons | `03c_style.md` 16,17,18; `05a_implementation_readiness.md` 17,18 | fix |
| F33 | Nit | Model TLC required on PR despite bounded runtime; nightly TLC job added | `04_intermediate_zoom_out_report.md` 15; `03c_style.md` 15 | fix |
| F34 | Nit | Coverage report path names and `.gitignore` entries contradicted | `04_intermediate_zoom_out_report.md` 14; `05c_style.md` 15 | fix |
| F35 | Nit | Existing local SlopBuster checkout version differs from npm pin; validation targets npm tarball | `05a_implementation_readiness.md` 17 | fix |
| F36 | Nit | Concurrency statement duplicated without check; README agreement now checked | `05c_style.md` 17 | fix |
| F37 | Nit | Implementation-readiness codepath access details (`PropertyNames.All()`, package layout) | `05b_codebase_details.md` 8 | fix |
| F38 | Nit | Verification commands/argument syntax inconsistent | `05c_style.md` 11,12 | fix |
| F39 | Major | `knownUntested` and `cliKnownUncovered` ratchet direction inverted | `06_structural_style_review.md` R01 | fix |
| F40 | Major | Invalid base refs failed open in ratchet checks | `06_structural_style_review.md` R02 | fix |
| F41 | Major | Port-bar base lookup used the wrong base-ref variable | `06_structural_style_review.md` R03 | fix |
| F42 | Major | Deep workflow omitted from security checks and permissions validation incomplete | `06_structural_style_review.md` R04 | fix |
| F43 | Major | Neutral checks and deep lanes not checked against workflow names | `06_structural_style_review.md` R05 | fix |
| F44 | Major | `--results <root>` ignored supplied root | `06_structural_style_review.md` R06 | fix |
| F45 | Major | Behavior exclusions could bypass any frontend | `06_structural_style_review.md` R07 | fix |
| F46 | Major | Mutation runner restored files as UTF-8 strings instead of raw bytes | `06_structural_style_review.md` R08 | fix |
| F47 | Major | Coverage group validation failed open | `06_structural_style_review.md` R09 | fix |
| F48 | Major | Bazel x2cpg test target lacked guardrails subpackage dependency | `06_structural_style_review.md` R10 | fix |
| F49 | Nit | Single-letter comparator identifiers in guardrail scripts | `06_structural_style_review.md` R11 | fix |
| F50 | Nit | Dataflow snapshot validation did not enforce sorted flow shape | `06_structural_style_review.md` R12 | fix |
| F51 | Nit | Coverage traversal nondeterministic and `--check` scope undocumented | `06_structural_style_review.md` R13 | fix |
| F52 | Nit | Fuzz key buckets and metadata validation incomplete | `06_structural_style_review.md` R14 | fix |
| F53 | Nit | Mutation command resolution executed a different path than checked | `06_structural_style_review.md` R15 | fix |
| F54 | Nit | New guardrail jobs used shallow fetch depth | `06_structural_style_review.md` R16 | fix |
| F55 | Nit | Corrupt artifact cache behavior undocumented | `06_structural_style_review.md` R17 | fix |
| F56 | Nit | Evidence check private and restore/precheck paths lacked violating tests | `06_structural_style_review.md` R18 | fix |
| F57 | Nit | Pin version checks inconsistent | `06_structural_style_review.md` R19 | fix |
| F58 | Blocker | DST clock-jump fault was not exercised and README misdescribed graph and tie-break | `07_pr_readiness_review.md` P01 | fix |
| F59 | Major | CLI contract token check substring-based and launcher lookup included repository root | `07_pr_readiness_review.md` P02 | fix |
| F60 | Major | SlopBuster excluded public `.sc` product scripts | `07_pr_readiness_review.md` P03 | fix |
| F61 | Major | Base-ref ratchet missed removed assurance evidence and pipeline evidence/check arguments | `07_pr_readiness_review.md` P04 | fix |
| F62 | Major | Inventory ratchet missed removed closures, frontends, concepts and undercounted floors | `07_pr_readiness_review.md` P05 | fix |
| F63 | Major | Fault-injection suite could pass with zero scenarios and missed closed-state assertion | `07_pr_readiness_review.md` P06 | fix |
| F64 | Major | Coverage mapped unknown outputs to unevaluated `other` group | `07_pr_readiness_review.md` P07 | fix |
| F65 | Major | Bazel semanticcpg test runfiles lacked `build.sbt` | `07_pr_readiness_review.md` P08 | fix |
| F66 | Nit | Fuzz base64 size bypass and bytecode entry validation incomplete | `07_pr_readiness_review.md` P09 | fix |
| F67 | Nit | Plan counted eight untested querydb scanners while inventory has nine | `07_pr_readiness_review.md` P10 | fix |
| F68 | Nit | Deep-lane matrix check names mismatched port-bar lane names | `07_pr_readiness_review.md` P11 | fix |

No Blocker or Major has disposition `defer` or `contest`. All blockers are closed by plan revision 6 and the fresh implementation review fixes recorded in `06_structural_style_review.md` and `07_pr_readiness_review.md`.
