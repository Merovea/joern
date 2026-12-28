# Pull request

## Summary

Describe the change and link related issues.

## Verification

- [ ] EGM plan headings, stage reports, and consolidated dispositions pass `check-planning.mjs`
- [ ] `npm run guardrails:test` passes, including violating fixtures
- [ ] `npm run guardrails:check -- --base-ref <base>` passes, including the base-ref ratchet
- [ ] `npm run slop`, `npm run slop:assurance`, and `npm run slop:pipeline` pass, and `npm run slop:doctor -- --require guardrails-fast` reports ready
- [ ] Targeted Scala suites and affected frontend behavior and fuzz suites pass
- [ ] Executed chaos runtime passes: `npm run guardrails:chaos` reports `chaos: 14/14 scenarios, coverage 100.0 / floor 100`, and `node rust-provider/scripts/run-provider-chaos.mjs` passes 5/5 provider scenarios
- [ ] Lean lane passes: `npm run guardrails:lean` and `node guardrails/scripts/run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json` verify 3 invariants, 4 theorems with allowed axioms only, 31 monorepo / 15 provider observations, and the conformance corpus
- [ ] Provider runtime validation passes: `node rust-provider/scripts/check-provider.mjs`, `node --test "rust-provider/scripts/test/*.test.mjs"`, provider evidence required tests (16), and `cargo test --manifest-path rust-provider/Cargo.toml --workspace --locked`
- [ ] `npm run guardrails:mutation -- --smoke` passes with score at or above floor
- [ ] `npm run guardrails:coverage-score` passes with every evidence surface at or above its floor (12/12 portOracle, 25/25 guardrail tests, 39/39 closures, 27/27 ontology concepts)
- [ ] Required deep checks (`model nightly`, `mutation full`, `fuzz nightly` on three OSes, `dst nightly`) pass on the PR
- [ ] Root and provider evidence jobs keep 120-minute timeouts, independent `if: always()` evidence/chaos/provider-chaos/Lean steps, exact error-on-missing uploads, and unchanged required check contexts (15 Scala / 13 Rust) and provider checks/lanes (13 / 6)
- [ ] Every reported and required check is green
- [ ] `npm run merge:check -- <pr>` prints `merge gate: all required checks are green`

## Risks and skipped checks

List any skipped toolchain, platform, or deep lane and the remaining risk.
