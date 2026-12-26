# Style Review — Live Differential Harness

Plan revision 1 reviewed by a fresh read-only Goldfish subagent. Static review only.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| STY-01 | Major | CALIBRATE: protocol does not show a Rust implementation ran; a clean-repo provider can return any conforming response, including Scala-derived results; `provider.id`/`implementation` self-reported. "Binding candidate execution" claims more than verified. | L10, L30, L56, L73 | State harness executes supplied provider command and compares responses; a passed report does not prove Rust authorship or self-computation. |
| STY-02 | Major | CALIBRATE: "records implementation commit"/"bound into report" imply executed file belongs to commit; clean tree/containment/hash allow ignored files and dependencies unhashed. | L30, L56, L73 | Require provider file tracked at HEAD or state commit and hash cover only entry file. |
| STY-03 | Major | CALIBRATE: `--oracle-command` can replace Scala adapter while report shows scala id; stub oracle looks like Scala Joern. | L55, L56, L91 | Define override test-only and mark report overridden, or record oracle file hash; self-reported id is not proof. |
| STY-04 | Major | CALIBRATE, RELOCATE: no planned test/verification runs adapter against real staged distribution; test 12 fake launchers. Limitation appears late; "Real execution wiring ... not a mock" defensive (DROP). | L10, L29, L57, L186, L250 | State unmistakably in Overview/docs that adapter is tested only against synthetic staged CLIs unless adding real staged smoke; add real staged smoke step. |
| STY-05 | Major | CALIBRATE: "same rules as BehaviorSnapshotSupport" asserts equivalence despite added multi-value sorting and sample-only tests; "canonical vectors" undefined. | L50, L167, L185, L216 | Say intended to reproduce with listed differences; name parity test or state unverified; define/remove canonical vectors. |
| STY-06 | Major | Unresolved drafting text: "Validate dataflow gap fixtures have empty flows?" and "matched count includes equal keys plus known? Define". | L159, L162 | Replace with definitive sentences. |
| STY-07 | Major | Test 8 contains bracketed self-dialogue; outcomes for differing provider hash/output outside repo/oracle-candidate id mismatch not testable. | L182 | Delete bracket; state mutations and expected violations; define what "output" means and providerSha256 assertion. |
| STY-08 | Major | Expected `157/157 matched` for ledgered known divergences contradicts `matched` equal-only definition. | L162, L251 | Use `157/157 matched, 0 known, 0 unexpected` without divergences and `<157-K>/157 matched, K known, 0 unexpected` with K ledgered. |
| STY-09 | Major | Normalization ownership ambiguous: L51 harness normalizes CLI/serialization; L216 provider owns CPG normalization; whether harness re-normalizes or only validates CPG snapshots unclear. | L50, L51, L212, L216 | State per surface who normalizes and what harness rechecks; list normalization future Rust provider must implement. |
| STY-10 | Major | Open questions holds normative protocol/schema/provenance specification, which other sections cite; fresh reader will not look there. | L43-60, L88, L92 | Keep heading but state none open and move normative spec into Technical plan with cross-references. |
| STY-11 | Nit | CALIBRATE: "separate execution gate" suggests enforcement; no check/workflow runs live mode. | L12, L58, L205, L215 | Say separate manually invoked comparison, not required/CI check. |
| STY-12 | Nit | RELOCATE: journey 2 and future invocation read currently runnable though no candidate provider exists. | L78-79, L204 | Prefix journey with "Once a Rust provider exists". |
| STY-13 | Nit | CALIBRATE: "keep all outputs deterministic" does not state condition; digests depend on repeatable provider output. | L10, L32 | Say identical provider observations produce byte-identical reports. |
| STY-14 | Nit | Base for candidate command path ambiguous ("repo-relative" vs invocation from Joern repo). | L56, L204, L251 | State resolution against candidate repo/current directory and give one example. |
| STY-15 | Nit | "Candidate id/manifest/provider to equal candidateManifest" does not map fields; object has path/provider/version, no id. | L56 | List each config field and matching port config field. |
| STY-16 | Nit | `timeoutMs` test option not among `runLiveDifferential` options or CLI flags. | L91, L183 | Declare as programmatic option or set via config. |
| STY-17 | Nit | Comment rule parenthetical "(unless plan/doc prose)" unclear for documentation code blocks; generic "follow repository rules" adds nothing. | L221 | Say no code comments in new/edited JS, JSON, configs, workflows or documentation code blocks; delete generic clause. |
| STY-18 | Nit | Hedged wiring text "(normal 10 tests)", "any tooling.test.mjs expected files if...", "updates exact fixtures minimally". | L198-199 | Name exact test changes or delete conditionals. |
| STY-19 | Nit | Governance terms (closure, ontology concept, floors, ratchet, canary) missing from Glossary; L31/L59 pack many counts into sentences. | L14, L31, L59, L62-73 | Add definitions and tabulate constant/old/new values. |
| STY-20 | Nit | "Small incremental implementation" is test strategy, not user journey. | L82 | Move to Tests or delete. |
| STY-21 | Nit | CALIBRATE: "All ... tests pass on Linux/macOS/Windows" reads established; commands do not name check running Node tests on all three. | L225, L252 | Say must pass and name verifying check per OS, or limit claim to run platforms. |

## Not inspected

`AGENTS-MODEL.md`, `joern-rust-port-contracts.md`, behavior config/cli JSON, guardrail scripts/tests/workflows and Scala sources not read. Claims about current behavior/counts/helpers not verified. No private query-pack paths/content. No builds/tests/commands run; no files modified.
