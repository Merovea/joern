# Pull request

## Summary

Describe the change and link related issues.

## Verification

- [ ] EGM plan headings, stage reports, and consolidated dispositions pass `check-planning.mjs`
- [ ] `npm run guardrails:test` passes, including violating fixtures
- [ ] `npm run guardrails:check` passes, including the base-ref ratchet
- [ ] `npm run slop`, `npm run slop:assurance`, and `npm run slop:pipeline` pass
- [ ] `npm run slop:doctor -- --require guardrails-fast` reports ready
- [ ] Targeted Scala suites and affected frontend behavior and fuzz suites pass
- [ ] `npm run guardrails:mutation -- --smoke` passes with score at or above floor
- [ ] `npm run guardrails:coverage-score` passes with every evidence surface at or above its floor
- [ ] Required deep checks (`model nightly`, `mutation full`, `fuzz nightly` on three OSes, `dst nightly`) pass on the PR
- [ ] Every reported and required check is green
- [ ] `npm run merge:check -- <pr>` prints `merge gate: all required checks are green`

## Risks and skipped checks

List any skipped toolchain, platform, or deep lane and the remaining risk.
