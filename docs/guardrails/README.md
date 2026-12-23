# Joern guardrails

The guardrail layer measures the classic Joern tree and makes its evidence fail closed before a separate Rust port
can be compared against it. Local checks run with Node 22 and pinned SlopBuster; deep checks add pinned JaCoCo and
TLC jars fetched with SHA-256 verification.

## Commands

- `npm ci`
- `npm run guardrails:test`
- `npm run guardrails:check`
- `npm run slop`
- `npm run slop:assurance`
- `npm run slop:pipeline`
- `npm run slop:doctor -- --require guardrails-fast`
- `npm run guardrails:mutation -- --smoke`
- `npm run guardrails:model -- --static`
- `npm run guardrails:coverage -- --measure`
- `npm run guardrails:coverage`
- `npm run merge:check -- <pr>`

Required checks are `slop gate`, `guardrails fast`, `guardrails evidence`, `guardrails mutation`, the upstream
`lint-and-format` and `validate-citation` checks, and the matrix-suffixed `test (ubuntu-latest)`,
`test (windows-latest)`, and `test (macos-latest)` checks. Deep lanes run from `guardrails-deep.yml` nightly and by
dispatch: `guardrails assurance nightly`, `guardrails mutation full`,
`guardrails fuzz nightly (ubuntu-latest)`, `guardrails fuzz nightly (windows-latest)`,
`guardrails fuzz nightly (macos-latest)`, `guardrails dst nightly`, and `guardrails model nightly`.

## Concurrency assumption

WorkspaceManager calls are atomic within one console session, so concurrent clients serialize workspace operations through the session mutex and the TLA+ model explores every interleaving of those atomic calls.

## Evidence map

- `guardrails/contracts/cpg-schema.json` owns the CPG vocabulary contract, checked by
  `CpgSchemaContractTests`; behavior fixtures and snapshots live under `guardrails/contracts/behavior/`.
- `guardrails/statecharts/workspace-project.json` owns the workspace project lifecycle and generates the TLA+ model.
- `guardrails/fuzz/config.json` and `corpus.json` own seeded hostile source and Jimple bytecode inputs.
- `guardrails/chaos/scenarios.json` owns workspace, loader, CPG, and loopback network fault handlers.
- `guardrails/dst/config.json` and `guardrails/dst/README.md` own deterministic scheduling and network fault scope.
- `guardrails/mutation/config.json` owns the smoke and full mutation manifests and the floor of 80.
- `guardrails/inventory.json` and `guardrails/thresholds.json` own projects, frontends, querydb scanners, CLI probes,
  closures, and test/coverage/fuzz/DST floors.
- `guardrails/evidence.json` owns the core JVM evidence suites run by `guardrails evidence`.
- `guardrails/policy.json` owns the tracked-path boundary and generated-artifact allowlist.

External query packs stay outside this repository and outside CI; the policy check is an accidental-commit guard, not
a security boundary.

## Coverage scope

Ubuntu `run-tests` runs `node guardrails/scripts/coverage.mjs --run` with JaCoCo injected only into forked test JVMs.
Class directories are discovered under `target/out/jvm/scala-*/<output-name>/classes`; output names map to project ids
(`joern-cli` to `joerncli`, `linter-rules` to `linterRules`, remaining names to `other`). Per-project and overall
line/branch floors live in `guardrails/thresholds.json`. `integrationTests`, `linterRulesInput`, and classless
projects carry `minLine: 0` with a written reason and are covered by dedicated jobs or static floors instead.

Per-suite executed test and skipped-count floors come from sbt's built-in JUnit XML reports read by
`check-inventory.mjs --results <root>`. The base-ref ratchet compares governed files with `git show` and fails when a
floor, score, required check, capability, or evidence entry is lowered or removed, or baseline debt grows.

`coverage.mjs --check <coverage.xml>` evaluates only the overall line and branch floors from an existing report;
`coverage.mjs --run` additionally enforces every per-project coverage group and the JUnit result floors.

Artifact cache reuse verifies the SHA-256 hash of an existing file before using it: a corrupt cached file is
re-downloaded, and a mismatched download is rejected before the cached target is replaced.

Ignored SlopBuster trees are large test fixture resources, the vendored Eclipse CDT tree, generated caches and
reports, and the smoke-test repository checkout; each is excluded so the score reflects maintained product code.
The public `.sc` query scripts under `joern-cli/src/main/resources/scripts` are maintained product code and are
scanned by the gate.
