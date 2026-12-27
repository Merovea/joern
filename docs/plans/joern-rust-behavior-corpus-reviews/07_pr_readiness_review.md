# PR Readiness Review - Behavior Corpus and Semantics Oracle

Scope: PR-readiness review for behavior-corpus against plan revision 2. No open Blockers or Majors. All dispositioned issues from the consolidated review are correctly addressed; S05/RR-01 accepted as non-regression.

| ID | Severity | Finding | Citation | Suggested fix |
| --- | --- | --- | --- | --- |
| PRR-01 | Nit | The behavior-fixture manifests are treated as opaque text (`media: "text"`), meaning no JSON schema/formatting validation is enforced at bundle/port-parity time. This is consistent with the documented plan and code, but future contributors could expect JSON parsing/validation parity from exported artifacts. | `guardrails/scripts/check-port-oracle.mjs:49`; `docs/plans/joern-rust-behavior-corpus.md` Shared guardrail wiring | Clarify in `docs/guardrails/PORT_BAR.md` that behavior-fixture project manifests are byte-compared as opaque text and parity does not JSON-validate them. |
