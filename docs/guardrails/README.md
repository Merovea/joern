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
- `npm run guardrails:coverage-score`
- `npm run guardrails:coverage -- --measure`
- `npm run guardrails:coverage`
- `npm run merge:check -- <pr>`
- `node guardrails/scripts/check-port-oracle.mjs`
- `node guardrails/scripts/check-port-parity.mjs --export <dir>`
- `node guardrails/scripts/check-port-parity.mjs --candidate <dir> --candidate-repo <repo>`
- `node rust-provider/scripts/check-provider.mjs`
- `node --test "rust-provider/scripts/test/*.test.mjs"`
- `node rust-provider/scripts/run-provider-evidence.mjs`
- `node rust-provider/scripts/run-mutation.mjs --smoke`
- `node rust-provider/scripts/run-mutation.mjs --full`
- `node rust-provider/scripts/run-model.mjs`
- `node rust-provider/scripts/merge-gate.mjs --fixture <file>`
- `cargo fmt --manifest-path rust-provider/Cargo.toml --all --check`
- `cargo clippy --manifest-path rust-provider/Cargo.toml --workspace --all-targets --locked -- -D warnings`
- `cargo test --manifest-path rust-provider/Cargo.toml --workspace --locked`

Required checks are `slop gate`, `guardrails fast`, `guardrails evidence`, `guardrails mutation`, the six required deep checks
`guardrails model nightly`, `guardrails mutation full`, `guardrails fuzz nightly (ubuntu-latest)`,
`guardrails fuzz nightly (windows-latest)`, `guardrails fuzz nightly (macos-latest)`, and `guardrails dst nightly`,
the upstream `lint-and-format` and `validate-citation` checks, and the matrix-suffixed `test (ubuntu-latest)`,
`test (windows-latest)`, and `test (macos-latest)` checks. `guardrails-deep.yml` runs those six deep checks on pull
requests, schedule, and dispatch. `guardrails assurance nightly` remains scheduled and dispatch-only in
`guardrails-nightly.yml` because it repeats checks already required by the PR lanes.

## Concurrency assumption

WorkspaceManager calls are atomic within one console session, so concurrent clients serialize workspace operations through the session mutex and the TLA+ model explores every interleaving of those atomic calls.

## Evidence map

- `guardrails/contracts/cpg-schema.json` owns the version 2 CPG vocabulary contract with generated
  `nodeProperties`, `propertyTypes`, `propertyDefaults` and `edgeProperties`, checked by
  `CpgSchemaContractTests`; behavior fixtures and version 2 snapshots with full canonical node/edge records and
  query projections live under `guardrails/contracts/behavior/`.
- `guardrails/contracts/port/config.json` declares the nine local port contract layers, their provider-neutral
  shared artifacts and the Rust provider check declaration; `guardrails/scripts/check-port-oracle.mjs` validates
  that declaration and delegates every layer to its authoritative validator, and
  `guardrails/scripts/check-port-parity.mjs` exports the deterministic 37-artifact oracle bundle and compares a
  candidate bundle with a provenance manifest. The `portOracle` coverage category measures local Scala contract
  layer validity only; it is not Rust candidate readiness and does not execute a candidate implementation.
- `guardrails/statecharts/workspace-project.json` owns the workspace project lifecycle and generates the TLA+ model.
- `guardrails/fuzz/config.json` and `corpus.json` own seeded hostile source and Jimple bytecode inputs.
- `guardrails/chaos/scenarios.json` owns workspace, loader, CPG, and loopback network fault handlers.
- `guardrails/dst/config.json` and `guardrails/dst/README.md` own deterministic scheduling and network fault scope.
- `guardrails/mutation/config.json` owns the smoke and full mutation manifests, score floor 80, and execution coverage floor 100.
- `guardrails/inventory.json` and `guardrails/thresholds.json` own projects, frontends, querydb scanners, CLI probes,
  closures, and test/coverage/fuzz/DST/model/guardrail-coverage floors.
- `guardrails/scripts/check-coverage-score.mjs` writes `guardrails/reports/coverage-score/summary.json`. Its headline
  is the weakest evidence-surface percentage with an informational average and explicit uncovered debt; `coverage`
  alone still refers to JaCoCo line and branch coverage. Current categories include `portOracle`, which must report
  all nine declared local contract layers valid. Deep-lane summaries are written under
  `guardrails/reports/model/summary.json`, `guardrails/reports/fuzz/summary.json`, and
  `guardrails/reports/dst/summary.json`; mutation writes `guardrails/reports/mutation.json`.
- `rust-provider/` is the in-repo Rust provider harness with `rust-provider/guardrails/provider.json`,
  `rust-provider/scripts/check-provider.mjs`, provider workflows, and real provider lanes. Provider workflow checks are
  prefixed `rust-provider: ` in this monorepo to avoid duplicate GitHub contexts and map to the canonical 13 names in
  `guardrails/contracts/port/config.json`; they are advisory here until standalone extraction, where
  `rust-provider/scripts/merge-gate.mjs` applies the shared merge-gate evaluation. The candidate runner emits 37
  artifacts plus a provenance manifest and is checked by `check-port-parity.mjs` in a clean checkout as a static
  projection/provenance self-consistency gate with a bounded oracle trust assumption, not behavioral parity. Its model
  lane checks a provider-owned `BundlePublish` TLA+/cfg with pinned TLC, while mutation/fuzz/DST exercise provider
  harness code and the staged writer; none claim Joern parser or frontend parity. Provider reports live under ignored
  `rust-provider/target/reports/`.
- `.github/CODEOWNERS` documents owned guardrail, workflow, package, and plan paths for trusted review. Branch
  protection verification checks required contexts; enforced code-owner approval is an accepted residual risk in this
  single-maintainer fork.
- `guardrails/evidence.json` owns the core JVM evidence suites run by `guardrails evidence`.
- `guardrails/policy.json` owns the tracked-path boundary and generated-artifact allowlist.

External query packs stay outside this repository and outside CI; the `.gitignore` and SlopBuster ignore
synchronization for `guardrails/private/`, `guardrails/private-rules/` and `guardrails/query-packs/` is an
accidental-commit guard, not a security boundary. Raw private rule content, rule names, source, fixtures, paths,
expected outputs, logs and unsanitized digests never enter tracked files, `guardrails/reports/`, public CI artifacts,
PRs or issues; only sanitized aggregate counts or digests kept outside the repository are allowed. No private
validation lane is implemented in this repository.

## Rust port roadmap

The static port oracle contract and parity bundle cover shared schema, CLI, behavior, fuzz, port manifest/config (`port/config.json`), provider-bar, ontology, workspace statechart (`statecharts/workspace-project.json`) and TLA+/cfg artifacts only. The in-repo `rust-provider/` workspace adds the real provider harness, candidate exporter/provenance manifest, three-OS fuzz jobs, provider model/mutation/DST lanes, and parity comparator wiring; standalone provider repository extraction and prefix-free required checks remain roadmap work. Remaining Rust-readiness work stays outside this PR: a separate provider repository enforced in branch protection, live differential execution, multi-file/real oracle corpus, dataflow and resolved-call/semantics/overlay parity for all frontends, language-neutral querydb/traversal fixtures, CLI behavior and serialization round-trips, console/REPL/script/plugin/workspace/frontend-server/config/API contracts, differential fuzz/DST/property/mutation lanes, performance budgets, and residual debt removal. See `docs/plans/joern-rust-port-contracts.md` and `docs/plans/joern-rust-provider.md` for the exact remaining lists.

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
