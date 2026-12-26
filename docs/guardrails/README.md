# Joern guardrails

The guardrail layer measures the classic Joern tree and makes its evidence fail closed before a separate Rust port
can be compared against it. Local checks run with Node 22 and pinned SlopBuster; deep checks add pinned JaCoCo and
TLC jars fetched with SHA-256 verification.

## Baseline counts

- 19 fast static checks in pinned order; 24 Node guardrail test files and 260 cases with exact per-file floors; 13 coverage categories with headline `min 95.4 (cliProbes) / floor 95.4, average 99.6, uncovered 2`; coverage categories include 24/24 projects, 891/892 test files, 24/24 guardrail tests, 13/13 behavior frontends, 11/11 portOracle, 8/8 serialization formats, 8/8 console contracts, 13/13 fuzz frontends, 21/22 CLI probes, 37/37 querydb scanners, 35/35 closures, 26/26 ontology concepts and 6/6 required deep checks.
- 11 local port contract layers with 28 floor keys, 25 bundle artifact definitions expanding to 134 candidate paths and required conformance receipts; 13 behavior project manifests and version 3 snapshots with all dataflow enabled and empty dataflow gaps/divergences; CLI version 2 with 21 baseline probes, 25 command probes, 3 staged workflows; querydb 37 scanners, 50 fixtures, 58 queries (56 non-empty), 8 traversal cases and 38 result files; serialization 9 formats (8 interchange), 7 roundtrips with embedded graph; console 8 contracts; live differential 5 surfaces and 221 comparisons with a separate ledger; differential 5 lanes, 4 properties, model 33/9 and budgets; residual debt counter 2.
- 35 inventory closures, 26 ontology concepts, 102 policy governance files, 11 planning entries with the 9 staged integration reports committed here (118 tracked reports until the orchestrator adds fresh integration PR-readiness and confirmation reviews to reach 120). SlopBuster baseline ledger and exemptions stay unchanged; all scopes stay at or above 90 and the provider harness reports 13 checks and 6 lanes valid.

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
- `node guardrails/scripts/check-querydb-oracle.mjs`
- `node guardrails/scripts/check-querydb-oracle.mjs --candidate-results <dir>`
- `node guardrails/scripts/check-cli-serialization.mjs`
- `node guardrails/scripts/check-cli-serialization.mjs --candidate <dir>`
- `node guardrails/scripts/check-live-differential.mjs --contract`
- `node guardrails/scripts/check-differential-lanes.mjs`
- `node guardrails/scripts/check-debt.mjs`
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

- `guardrails/contracts/cpg-schema.json` owns the version 3 CPG vocabulary contract with generated
  `nodeProperties`, `propertyTypes`, `propertyDefaults`, `edgeProperties` and reflection-derived
  `edgeEndpoints`, checked by `CpgSchemaContractTests`; behavior config version 2 project manifests, multi-file
  fixture data and version 3 snapshots with canonical node/edge records, 10 query projections, 9 observables,
  dataflow flows, error inputs and the fail-closed divergence ledger live under `guardrails/contracts/behavior/`
  for all 13 source and bytecode frontends with dataflow gap closed.
- `guardrails/contracts/behavior/cli.json` owns the CLI version 2 contract with 21 baseline probes, 25 command probes, 3 staged workflows, shipped fixture and Python runner; CLI production exit fixes keep missing/unsupported inputs fail-closed. `guardrails/contracts/serialization/` owns 9 formats
  (8 interchange), 7 roundtrips and the canonical graph embedded in `roundtrips.json` from the shipped
  `cli/fixtures/flow/flow.c` fixture; `guardrails/contracts/console/contracts.json` owns 8 console/API contracts.
- `guardrails/contracts/querydb/` owns the language-neutral querydb oracle with 37 scanners, 50 fixtures,
  58 queries (56 non-empty), 8 traversal cases and 37 expected evidence files; the 45 Scala oracle cases and the
  38-result offline comparator validate candidate results without executing a Rust querydb engine.
- `guardrails/contracts/live-differential/` owns the live differential config, 221 comparisons across 5 surfaces
  (`cpg`, `queryResults`, `dataflowFlows`, `cli`, `serialization`), project-manifest staging with salt and ignored
  paths, 10 query keys and a separate live divergence ledger distinct from behavior parity's ledger.
- `guardrails/contracts/differential/` owns 5 provider lane definitions, 4 property ids, 33/9 model reference and
  budgets plus golden fuzz vectors; `check-differential-lanes.mjs` validates static lane contracts and provenance
  bound artifacts; provider differential lane artifact emission remains a documented future integration point.
- `guardrails/thresholds.json` owns residual debt counter `debt.maxOpenDebt:2`; `check-debt.mjs` reports
  `debt: 2 open entries, max 2` using inventory CLI uncovered metadata and test-file debt metadata.
- `guardrails/contracts/port/config.json` declares the 11 local port contract layers, their provider-neutral
  shared artifacts (25 definitions expanding to 134 candidate paths), conformance receipts and the Rust provider
  check declaration; `guardrails/scripts/check-port-oracle.mjs` validates that declaration and delegates every
  layer to its authoritative validator, and `guardrails/scripts/check-port-parity.mjs` exports the deterministic
  134-artifact oracle bundle and compares a candidate bundle with a provenance manifest and conformance receipts.
  The `portOracle` coverage category measures local Scala contract layer validity only; it is not Rust candidate
  readiness and does not execute a candidate implementation.
- `guardrails/statecharts/workspace-project.json` owns the workspace project lifecycle and generates the TLA+ model.
- `guardrails/fuzz/config.json` and `corpus.json` own seeded hostile source and Jimple bytecode inputs.
- `guardrails/chaos/scenarios.json` owns workspace, loader, CPG, and loopback network fault handlers.
- `guardrails/dst/config.json` and `guardrails/dst/README.md` own deterministic scheduling and network fault scope.
- `guardrails/mutation/config.json` owns the smoke and full mutation manifests, score floor 80, and execution coverage floor 100.
- `guardrails/inventory.json` and `guardrails/thresholds.json` own projects, frontends, querydb scanners, CLI probes,
  closures, and test/coverage/fuzz/DST/model/guardrail-coverage floors.
- `guardrails/scripts/check-coverage-score.mjs` writes `guardrails/reports/coverage-score/summary.json`. Its headline
  is the weakest evidence-surface percentage with an informational average and explicit uncovered debt; `coverage`
  alone still refers to JaCoCo line and branch coverage. The 13 categories include `portOracle` (11/11),
  `serializationFormats` (8/8), `consoleContracts` (8/8), `guardrailTests` (24/24), `closures` (35/35),
  `ontology` (26/26) and `testFiles` (891/892) with headline `min 95.4 (cliProbes) / floor 95.4, average 99.6,
  uncovered 2`. Deep-lane summaries are written under `guardrails/reports/model/summary.json`,
  `guardrails/reports/fuzz/summary.json`, and `guardrails/reports/dst/summary.json`; mutation writes
  `guardrails/reports/mutation.json`.
- `rust-provider/` is the in-repo Rust provider harness with `rust-provider/guardrails/provider.json`,
  `rust-provider/scripts/check-provider.mjs`, provider workflows, and real provider lanes. Provider workflow checks are
  prefixed `rust-provider: ` in this monorepo to avoid duplicate GitHub contexts and map to the canonical 13 names in
  `guardrails/contracts/port/config.json`; they are advisory here until standalone extraction, where
  `rust-provider/scripts/merge-gate.mjs` applies the shared merge-gate evaluation. The candidate runner emits 134
  artifacts plus a provenance manifest with conformance receipts and is checked by `check-port-parity.mjs` in a
  clean checkout as a static projection/provenance self-consistency gate with a bounded oracle trust assumption, not
  behavioral parity. Its model lane checks a provider-owned `BundlePublish` TLA+/cfg with pinned TLC, while
  mutation/fuzz/DST exercise provider harness code and the staged writer; none claim Joern parser or frontend parity.
  Provider reports live under ignored `rust-provider/target/reports/`.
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

The static port oracle contract and parity bundle cover schema version 3, CLI version 2, behavior config version 2 with 13 dataflow project snapshots and divergence ledger, fuzz, querydb config/traversal/fixtures/expected files, serialization formats/roundtrips with embedded graph, console contracts/API fixtures, CLI fixtures/runner, differential config/fuzz vectors, port manifest/config, provider-bar, ontology, workspace statechart and TLA+/cfg artifacts. The in-repo `rust-provider/` workspace adds the real provider harness, generalized candidate exporter/provenance manifest with conformance receipts, three-OS fuzz jobs, provider model/mutation/DST lanes, and parity comparator wiring; standalone provider repository extraction and prefix-free required checks remain roadmap work. Live differential and differential lane artifact emission by a provider remain documented integration points for a real port; the current harness validates contracts and orchestrates oracle execution but intentionally emits no fake provider observations or lane artifacts. Remaining Rust-readiness work stays outside this PR: a separate provider repository enforced in branch protection, live Rust candidate execution, real parser/frontend/dataflow/resolved-call/semantics/overlay parity for all frontends, behavioral execution of CLI/serialization/console/querydb runtimes, real provider differential lane artifact emission, performance budgets, and residual debt removal. See `docs/plans/joern-rust-guardrails-integration.md` and the stream plans under `docs/plans/` for the exact remaining lists.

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
