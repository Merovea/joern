# Joern Guardrails Plan

> Superseded decisions: deep-lane PR triggers, required-check lists, and coverage-floor semantics are superseded by `docs/plans/joern-deep-pr-checks.md` (revision 3). This historical plan and its review reports remain for provenance; the new plan owns current deep-lane and coverage-score governance.

Status: revision 6 for Elephant-Goldfish final re-review (addresses zoom-out, comprehension, inventive-catalyst, design critic, structural, style, intermediate zoom-out, implementation readiness, and codebase-details findings)
Date: 2026-12-23
Repository: Merovea/joern, forked from joernio/joern at `3d82f3c`
Owner: Merovea

## Overview

This change adds the guardrail layer that classic Joern needs before a Rust port can be judged
against it. It measures Joern's existing test suite, records what every Joern feature is supposed
to be checked by, and makes a pull request fail when a check, a floor, a schema contract, a
state-machine path, a fuzz target, a simulation seed, or a fault scenario stops being true.

The guardrails use provider-neutral capability names, assurance lane names, manifests, and check
names. This repository implements the Scala provider; a Rust port in a separate repository emits
the same neutral guardrail check names with its own provider checks. The bar a port must meet is
written in `docs/guardrails/PORT_BAR.md` and `guardrails/port-bar.json`. The private query packs
in PentestSAAS (`joern-query-packs`) are never copied, submoduled, hashed, or referenced by
content in this repository; local use stays outside the repository and outside CI. The policy
check reduces accidental-commit risk; it is not described as a security boundary.

## Problem

Joern already has 847 ScalaTest suite files and a multi-OS CI workflow. What it lacks is the part
that stops a green test run from being misread:

- No recorded test floor per module, frontend, test file, or executed test suite, so deleting or
  skipping a suite or case is silent.
- No line or branch coverage score with a floor that a change may not drop.
- No committed CPG schema contract and no language-neutral behavioral snapshots for CPG output,
  query results, dataflow paths, and CLI summaries.
- No statechart model for the workspace project lifecycle and no path-driven test.
- No hostile-input corpus or seeded fuzz suite over source frontends and Jimple bytecode.
- No mutation score over Joern tests, deterministic simulation harness, bounded model check,
  fault-injection ledger, or concept inventory.
- No project policy for the private query-pack boundary or generated binaries under the guardrail
  tree.
- No merge gate that checks the names GitHub actually reported.

## Goals

1. Make all twelve SlopBuster capabilities present with evidence and a check command that fails
   when evidence is removed or wrong.
2. Make all six SlopBuster assurance lanes answer with evidence: mutation, fuzz, model, dst, chaos,
   and inventory. `slop:assurance` and `slop:pipeline` run in required `slop gate` on every PR.
3. Record a SlopBuster score with a floor and baseline over the whole product tree. Existing
   upstream findings are accepted debt in the baseline ledger; new findings in any file, including
   an edited upstream file, fail.
4. Record Floors (see Glossary) for: test suites/cases per sbt project; test cases per
   `*Tests.scala`; executed tests and skipped counts per suite from JUnit XML; Node guardrail
   tests; ontology concepts; closure entries; querydb scanners/tests; CLI evidence; coverage;
   fuzz targets/inputs; DST seeds; and mutation score.
5. Measure JaCoCo line/branch coverage for the root aggregate JVM test run on Linux and enforce
   overall line/branch floors plus per-project line floors.
6. Publish a committed CPG schema contract and behavior snapshots containing normalized CPG
   summaries (`queryResults`) and dataflow flow pairs (`dataflowFlows`), plus a CLI contract
   checked against the staged distribution; drift fails a test.
7. Model the workspace project lifecycle as one JSON state machine, walk every transition path in
   Node, and drive the same paths and result assertions against real `WorkspaceManager`.
8. Fuzz the twelve source frontends and feed malformed bytecode to Jimple with deterministic
   seeded hostile inputs; Ghidra is excluded with a reason because its fixtures need native test
   binaries.
9. Add a deterministic dataflow-engine simulation with an injected `TaskExecutionScheduler` and
   virtual clock scoped to `Engine.backwards`, and a TLA+ model of the workspace lifecycle
   generated from statechart JSON and checked by TLC nightly.
10. Add fault-injection tests removing workspace, CPG, loader, and network dependencies one at a
    time, including faults during an operation.
11. Preserve upstream CI checks, add required fork checks, and provide one local merge-gate command
    that fails unless every reported check is green and prints
    `merge gate: all required checks are green`.
12. Keep private PentestSAAS query packs out of the public tree.

## Non-goals

- No Rust port code or Rust repository plan.
- No change to Joern's query language, CPG schema, frontend semantics, or CLI output.
- No rewrite of upstream Scala formatting, lint rules, or tests outside the small seams named below.
- No vendoring of SlopBuster, its skills, TLC, or JaCoCo binaries into the repository.
- No whole-tree mutation. The mutation manifest has a six-mutant smoke set (two JavaScript
  guardrail mutants and four Scala Joern mutants) and a ten-mutant full set; full runs nightly.
- No public CI that downloads or executes private PentestSAAS rules.

## Constraints and decisions

- `AGENTS.md` in the fork requires `-Werror`, braces syntax, deterministic CPG output, and tests for
  every change. The no-comments rule applies to every new or edited code file, script, test, and
  workflow file: no line, block, or doc comments; existing upstream comments are not rewritten.
- Existing `.github/workflows/pr.yml` jobs and display names stay intact except one Linux-only
  coverage and JUnit-result gate inside existing `run-tests`; `master.yml` and release workflows
  are untouched. New checks live in `.github/workflows/guardrails.yml` and
  `.github/workflows/guardrails-deep.yml`.
- SlopBuster pins as dev dependency `slopbuster@0.2.0` in root `package.json`. CLI commands and
  config keys are those of 0.2.0: `check`, `score`, `baseline`, `rules`, `explain`, `doctor`,
  `brief`, `upstream`, `merge-gate`, `assurance`, `pipeline`, `help`, `version`; config keys
  `version`, `minScore`, `tolerance`, `sources`, `tests`, `docs`, `ignore`, `dialects`, `scopes`,
  `rules`, `gates`, `adapters`, `invariants`, `requiredChecks`, `assurance`, `pipeline`.
- New guardrail scripts use Node standard library only except pinned SlopBuster CLI. No custom JS
  framework is added.
- JaCoCo is fetched at `0.8.16` from Maven Central with SHA-256 verification, cached under
  `guardrails/.cache/jacoco`; TLC at `1.7.4` from its GitHub release with SHA-256 verification,
  cached under `guardrails/.cache/tlc`. Pins live in `guardrails/scripts/coverage/jacoco.json`
  and `guardrails/scripts/tlc.json`.
- SlopBuster scans the whole product tree. `.scala` and `.sc` are `c-like`; `**/*Tests.scala` is in
  `tests`; generated, vendored, and large fixture trees are ignored with reasons. Existing upstream
  findings go into `slopbuster.baseline.json` as accepted debt after all guardrail files exist and
  are clean of findings; files added or edited by this change must add none. An edited upstream
  file with a new finding fails the ratchet.
- Production-code changes are limited to:
  - `Engine` scheduling seam and clock. `Engine` accepts optional
    `scheduler: TaskExecutionScheduler = new ExecutorTaskScheduler(Executors.newWorkStealingPool())`
    and `clockMillis: () => Long = () => System.currentTimeMillis()`.
    `TaskExecutionScheduler` is:
    `trait TaskExecutionScheduler { def submit(task: TaskSolver): Unit; def take(): Try[TaskSummary]; def shutdown(): Unit }`.
    `ExecutorTaskScheduler` wraps `ExecutorCompletionService[TaskSummary]` and delegates shutdown to
    its `ExecutorService`. `Engine.backwards` calls `scheduler.submit` and `scheduler.take`; timing
    log lines use `clockMillis()`. Existing `new Engine(context)` callers stay source compatible.
    The DST test injects a scheduler sharing its virtual clock: `submit` records the task with
    `release = clockMillis() + seeded offset`, `take` advances the clock by a seeded step and runs
    the queued task with the smallest release (ties broken by seed), so clock jumps change schedule
    order while the expected flow output is invariant. Other executor pools outside `Engine`, and
    `HeldTaskCompletion`'s common-pool path, are documented as outside this scenario; the test
    graph is built to produce no held tasks, and the DST assertion compares normalized sorted
    flows because `deduplicateFinal` uses unordered `groupBy`.
  - `project/GuardrailCoveragePlugin.scala`, an sbt AutoPlugin with `trigger = allRequirements` that
    only adds `JAVA_TOOL_OPTIONS=-javaagent:<agent>=destfile=<exec>,append=true,dumponexit=true` to
    `Test / envVars` when env vars `JOERN_JACOCO_AGENT` and `JOERN_JACOCO_EXEC` are set. JUnit XML
    uses sbt 2.1.2's built-in `JUnitXmlReportPlugin`; we do not duplicate its listener. Only
    forked test JVMs are instrumented, not sbt itself, and project-level `Test / javaOptions`
    overrides do not shadow it. The source-tree path `scripts` is an existing tracked symlink and
    is never touched; all new scripts live under `guardrails/scripts/`.
- `WorkspaceManager` operations are serialized by the console session; statechart JSON records the
  concurrency assumption in `concurrency.statement`, and `check-statechart.mjs` verifies
  `docs/guardrails/README.md` contains that statement verbatim. The generated TLA+ model places
  two clients around a workspace mutex using that assumption.
- All tests that read repository files find the root by walking up until
  `guardrails/inventory.json` exists, or use `JOERN_REPO_ROOT`. They never stop at a module's
  `build.sbt`.
- Statechart JSON is the single source of states, events, transitions, rejected entries, invariants,
  and concurrency assumption. `model-template.mjs` generates both TLA+ and `.cfg`;
  `check-model.mjs --static` verifies both files equal generated text without Java;
  `check-model.mjs` also runs TLC with Java.
- Behavior fixtures, snapshots, statechart, ontology, port-bar, and lane IDs are reusable by a Rust
  port. Scala test-shape floors and JaCoCo numbers are Scala provider evidence and are not claimed
  to transfer proof to the port. Validation targets the installed `slopbuster@0.2.0` npm tarball;
  the local `C:\Users\Someone\source\repos\SlopBuster` checkout is only reference documentation.
- No file is generated or modified without a check; all JSON data files wrap arrays in an object
  with `version: 1`.

## Open questions

None.

## Glossary

- **Capability**: one of twelve SlopBuster pipeline items: planning, policy, tooling, contract,
  ontology, statechart, fuzz, mutation, dst, model, chaos, inventory.
- **Assurance lane**: one of six SlopBuster deep-risk items: mutation, fuzz, model, dst, chaos,
  inventory.
- **EGM**: Elephant-Goldfish Model design-review protocol.
- **DST**: Deterministic Simulation Testing under an injected clock and scheduler.
- **Check name**: exact GitHub-reported name of a CI job: job `name:` when present, else job id;
  matrix jobs append ` (<matrix value>)`. `CI job id` is the YAML job key.
- **Provider**: toolchain behind a check (`scala` here, `rust` in port). Data entries carry neutral
  fields plus `providers.<name>`; checks fail if their required provider entry is absent.
- **Guardrail fast** / **Guardrail evidence**: shared Node check set (`guardrails fast`) and JVM
  evidence suite (`guardrails evidence`) defined in `guardrails/port-bar.json`.
- **Query database scanner**: object under `querydb/src/main/scala/io/joern/scanners/<language>/`
  excluding `Crew.scala`, `QueryTags.scala`, `QueryLangExtensions.scala`.
- **Floor**: numeric minimum with one owner: `guardrails/thresholds.json` for test, executed-test,
  ontology, closure, querydb, CLI, coverage, fuzz, and DST floors;
  `guardrails/mutation/config.json` for the mutation floor (hard minimum 80); `slopbuster.config.json`
  for `minScore` with `slopbuster.baseline.json`.
- **Ratchet**: when `GUARDRAILS_BASE_REF` is set (PR base SHA or push before SHA; new workflow
  checkouts use `fetch-depth: 0`), `guardrails/scripts/check-all.mjs --base-ref <sha>` (or env
  `GUARDRAILS_BASE_REF`) compares governed files with `git show <base>:<path>`. If a file exists
  in base, any lowered/removed floor, score, required check, required capability, assurance evidence
  entry, closure, test-file entry, or any grown baseline ledger count/entry fails. If a governed
  file is absent in base (first guardrail PR), that file's comparison is skipped; this is explicit
  base-absent semantics. Workflows set the env expression
  `github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before`
  on `guardrails-fast`; local runs may pass `--base-ref`. Raising floors and adding tests/evidence
  pass.
- **Mutation score**: `killed / (killed + survived)`. `guardrails/scripts/sbt-test.mjs` compiles
  first, then runs testOnly: exit 0 baseline/test pass, exit 1 test failure, exit 3 compile/runner
  error. JavaScript test commands use `node --test`: exit 0 pass, exit 1 test failure, any other
  result is a runner error. The runner proves every mutant's test command exits 0 on unmutated
  code; then exit 0 is survived, exit 1 is killed, exit 3/other/timeout/missing is an invalid gate
  that fails the lane, not a kill or survive.
- **Virtual clock**: `clockMillis: () => Long` shared by `Engine` timing logs and the test
  scheduler. The test advances/jumps it; scheduling release ordering uses it; no Engine product
  branch depends on clock values.
- **Source frontend**: twelve language frontends `abap2cpg`, `c2cpg`, `csharpsrc2cpg`, `gosrc2cpg`,
  `javasrc2cpg`, `jssrc2cpg`, `kotlin2cpg`, `php2cpg`, `pysrc2cpg`, `rubysrc2cpg`, `rust2cpg`,
  `swiftsrc2cpg`; `jimple2cpg` is bytecode, `ghidra2cpg` is binary, `x2cpg` is framework.

## Critical user journeys

### Contributor opens a pull request

```mermaid
sequenceDiagram
  participant Dev as Contributor
  participant GH as GitHub Actions
  participant Slop as slop gate
  participant Fast as guardrails fast
  participant Ev as guardrails evidence
  participant Mut as guardrails mutation
  participant Up as pr.yml run-tests (ubuntu)

  Dev->>GH: push branch / open PR
  par Existing upstream checks
    GH->>Up: sbt testFull with JaCoCo, JUnit, coverage/results floors, behavior+fuzz tests
    GH->>GH: other pr.yml jobs (lint, run-tests x3 OS, integration, test-scripts, test aggregator)
  and New guardrail checks
    GH->>Slop: npm ci; slop check, assurance, pipeline (model static equality included)
    GH->>Fast: node tests, static checks, doctor --require guardrails-fast, base-ref ratchet
    GH->>Ev: core targeted sbt contract/statechart/chaos/DST/ArtifactFetcher tests + JUnit checks
    GH->>Mut: six-mutant smoke (4 Scala + 2 JS) with baseline-green prechecks
  end
  Dev->>GH: npm run merge:check -- <pr>
  GH-->>Dev: statusCheckRollup
  Dev-->>Dev: merge gate: all required checks are green
```

### A feature disappears or drifts

```mermaid
flowchart LR
  A[Delete a suite, test, scanner, or artifact] --> B{Which gate notices}
  B -->|test file/case removed or floor lowered| I[check-inventory static + ratchet]
  B -->|suite test skipped or executed count drops| T[check-inventory --results per-suite JUnit floor]
  B -->|schema/snapshot/fixture/CLI entry deleted| C[check-contract + behavior/CLI tests]
  B -->|machine transition/rejected row removed| S[check-statechart path walk + Scala statechart test]
  B -->|corpus or fuzz target removed| F[check-fuzz + GuardrailHostileSourceFuzzTests]
  B -->|mutation floor/evidence lowered| M[check-mutation + ratchet + mutation runner]
  B -->|TLA+/cfg differs or invariant breaks| TLC[check-model --static + model-nightly TLC]
  B -->|fault scenario removed| H[check-chaos manifest + Scala handlers]
  B -->|score drops| P[slopbuster floor/baseline + ratchet]
```

### Rust port author reuses the guardrails

```mermaid
flowchart TD
  R[Rust repo] --> C[Copy PORT_BAR.md + guardrails/port-bar.json neutral check names, schema contract, behavior snapshots, statechart, ontology, inventory shapes]
  C --> L[Implement same four neutral PR check names with Rust provider commands]
  L --> D[Map provider checks to its own lint/test jobs; keep same deep lane names]
  D --> G[Same merge-gate algorithm with its requiredChecks list]
```

## Technical plan

### Architecture and ownership

```mermaid
flowchart TB
  subgraph Doc["Public documentation"]
    PLAN[docs/plans/joern-guardrails.md + reviews]
    BAR[docs/guardrails/PORT_BAR.md + README + ONTOLOGY]
  end

  subgraph Data["Provider-neutral guardrail data (public)"]
    INV[guardrails/inventory.json]
    THR[guardrails/thresholds.json]
    ONT[guardrails/ontology.json]
    POL[guardrails/policy.json]
    PORT[guardrails/port-bar.json]
    EVID[guardrails/evidence.json]
    CON[guardrails/contracts/cpg-schema.json + behavior/]
    SCH[guardrails/statecharts/workspace-project.json]
    FUZ[guardrails/fuzz/config.json + corpus.json]
    CHA[guardrails/chaos/scenarios.json]
    DST[guardrails/dst/config.json + README.md]
    MUT[guardrails/mutation/config.json]
    MOD[guardrails/model/WorkspaceLifecycle.tla + .cfg]
  end

  subgraph Scripts["guardrails/scripts/*.mjs + .py (Node stdlib)"]
    CHK[check-all + per-check scripts]
    GEN[model-template.mjs + statechart walker]
    COV[coverage.mjs + test-result check]
    MERGE[merge-gate.mjs]
    MUTRUN[mutation.mjs + sbt-test.mjs]
    PINS[coverage/jacoco.json + tlc.json]
    CLI[check_cli_contract.py]
  end

  subgraph Joern["Classic Joern evidence (Scala provider)"]
    JVM1[CpgSchemaContractTests]
    JVM1B[GuardrailBehaviorContractTests per frontend]
    JVM2[WorkspaceProjectStatechartTests]
    JVM3[FaultInjectionTests]
    JVM4[DataflowEngineSimulationTests]
    JVM5[GuardrailHostileSourceFuzzTests + GuardrailHostileBytecodeFuzzTests]
    JVM6[ArtifactFetcherFaultTests]
    JVM7[sbt built-in JUnitXmlReportPlugin XML]
    UP[Upstream 847 suites + testDistro.py]
  end

  subgraph CI[".github/workflows"]
    G1[guardrails.yml: slop-gate, guardrails-fast, guardrails-evidence, guardrails-mutation]
    G2[guardrails-deep.yml: assurance-nightly, mutation-full, fuzz-nightly, dst-nightly, model-nightly]
    G3[pr.yml run-tests ubuntu: coverage + JUnit result gate; test-scripts: CLI contract]
  end

  Doc --> Scripts
  Data --> CHK
  Data --> MERGE
  Scripts --> CI
  CHK --> Data
  JVM1 --> CON
  JVM1B --> CON
  JVM2 --> SCH
  JVM3 --> CHA
  JVM4 --> DST
  JVM5 --> FUZ
  JVM6 --> CHA
  JVM6 --> DST
  JVM7 --> COV
  UP --> INV
  COV --> THR
  MUTRUN --> MUT
  GEN --> MOD
  CLI --> CON
  CI --> Scripts
```

Ownership: `guardrails/` holds provider-neutral facts/fixtures with provider fields nested under
`providers.<name>`; it never contains private query packs. `guardrails/scripts/` holds checks and
runners; each exports a pure check function and has a Node unit test with a violating fixture.
Scala suites prove behavior for the Scala provider. Workflows own required checks and nightly
tiers as listed below.

### CI job / check name / adapter mapping

| Workflow | Job id | Display `name:` / GitHub check name | Adapter id / notes |
| --- | --- | --- | --- |
| `guardrails.yml` | `slop-gate` | `slop gate` | `slop` native gate + fast adapter? adapter `guardrails-fast` used here and in fast; runs `slop`, `slop:assurance`, `slop:pipeline` |
| `guardrails.yml` | `guardrails-fast` | `guardrails fast` | adapter `guardrails-fast` = `node guardrails/scripts/check-all.mjs` |
| `guardrails.yml` | `guardrails-evidence` | `guardrails evidence` | adapter `guardrails-evidence` = `node guardrails/scripts/run-evidence.mjs` |
| `guardrails.yml` | `guardrails-mutation` | `guardrails mutation` | mutation runner smoke |
| `guardrails-deep.yml` | `assurance-nightly` | `guardrails assurance nightly` | slop assurance/pipeline, fast checks, evidence |
| `guardrails-deep.yml` | `mutation-full` | `guardrails mutation full` | full ten-mutant mutation |
| `guardrails-deep.yml` | `fuzz-nightly` | `guardrails fuzz nightly` | nightly fuzz seeds toolchains |
| `guardrails-deep.yml` | `dst-nightly` | `guardrails dst nightly` | `GUARDRAILS_DST_NIGHTLY=1` DST test |
| `guardrails-deep.yml` | `model-nightly` | `guardrails model nightly` | full TLC model check |
| `pr.yml` | existing | `lint-and-format`, `validate-citation`, `run-tests (<os>)`, `integration-tests (<os>)`, `test-scripts (<os>)`, `test (<os>)` | unchanged names; Ubuntu `run-tests` adds coverage/result gate; test-scripts runs CLI contract stage |

The provider command/check column below lists shared Node checks and Scala provider commands
separately where they differ.

### Capability and assurance matrix

| Kind | Item | Neutral artifacts | Commands / checks | CI check name | Fails when |
| --- | --- | --- | --- | --- | --- |
| capability | planning | plan, EGM reports, PR template | shared `node guardrails/scripts/check-planning.mjs` | `guardrails fast` | required section, named stage report, or disposition invalid; open Blocker or Major not fixed/accepted |
| capability | policy | `guardrails/policy.json`, policy check, fixture test | shared `check-policy.mjs` | `guardrails fast` | tracked private path, `.sc`, generated binary, or governance file missing |
| capability | tooling | `build.sbt`, `project/*.scala`, package manifests, `.scalafmt.conf` | shared `check-tooling.mjs`; `slop:doctor -- --require guardrails-fast`; upstream `lint-and-format` | `guardrails fast`, `lint-and-format` | config/pin/action/emitter missing; adapter not ready |
| capability | contract | schema contract, behavior config/fixtures/snapshots, `cli.json` | shared `check-contract.mjs`; Scala `CpgSchemaContractTests`, `GuardrailBehaviorContractTests`; Python `check_cli_contract.py` via `testDistro.py` | `guardrails fast`, `guardrails evidence` (schema), `run-tests (*)` (behavior), `test-scripts (*)` (CLI) | JSON/snapshot/fixture/CLI probe missing/unsorted, cpgVersion mismatch, schema/behavior/CLI drift |
| capability | ontology | `guardrails/ontology.json`, `docs/guardrails/ONTOLOGY.md` | shared `check-ontology.mjs` | `guardrails fast` | concept count below floor, missing owner/unit/mechanism, mechanism path missing |
| capability | statechart | `guardrails/statecharts/workspace-project.json` | shared `check-statechart.mjs`; Scala `WorkspaceProjectStatechartTests`; TLA static | `guardrails fast`, `guardrails evidence` | invalid machine, unreachable state, uncovered transition, rejected row mismatch, README concurrency mismatch, model static drift |
| capability | fuzz | fuzz config/corpus | shared `check-fuzz.mjs`; Scala `GuardrailHostileSourceFuzzTests`, `GuardrailHostileBytecodeFuzzTests` | `guardrails fast`, `run-tests (*)`, `guardrails fuzz nightly` | corpus/target/test missing, target/input floor, uncaught throw, non-queryable CPG, jimple baseline empty |
| capability | mutation | `guardrails/mutation/config.json`, `mutation.mjs`, `sbt-test.mjs` | shared `check-mutation.mjs`; `npm run guardrails:mutation` | `guardrails mutation` smoke, `guardrails mutation full` nightly | score below floor, manifest/test missing, baseline precheck/compile/runner error |
| capability | dst | `guardrails/dst/config.json`, `guardrails/dst/README.md` | shared `check-dst.mjs`; Scala `DataflowEngineSimulationTests`, `ArtifactFetcherFaultTests` | `guardrails fast`, `guardrails evidence`, `guardrails dst nightly` | scenario/seed/rule/fault missing, static scheduler seam missing, result drift |
| capability | model | `guardrails/model/WorkspaceLifecycle.tla`, `.cfg` | shared `check-model.mjs --static`; full `check-model.mjs` TLC | `guardrails fast` (static), `guardrails model nightly` (TLC) | TLA+/cfg differs from generator, TLC error, invariant violation |
| capability | chaos | `guardrails/chaos/scenarios.json` | shared `check-chaos.mjs`; Scala `FaultInjectionTests`, `ArtifactFetcherFaultTests` | `guardrails fast`, `guardrails evidence` | handler missing, test path/name missing, assertion mismatch |
| capability | inventory | `guardrails/inventory.json`, `guardrails/thresholds.json` | shared `check-inventory.mjs`, `check-inventory.mjs --results` | `guardrails fast`, `run-tests (ubuntu-latest)` | project/frontend/scanner/CLI/test file/closure missing, floor met failure, executed/skipped suite floor failure |
| assurance | mutation | mutation manifest/runner/tests Scala mutants | mutation runner + ratchet | `guardrails mutation`, `guardrails mutation full` | smoke/full score below floor or invalid mutant run |
| assurance | fuzz | fuzz config/corpus, Scala fuzz tests | check-fuzz + `run-tests` + nightly | `guardrails fast`, `run-tests (*)`, `guardrails fuzz nightly` | target/corpus missing or fuzz invariant fails |
| assurance | model | TLA+/cfg/generator/TLC | static + full model check | `guardrails fast` (static), `guardrails model nightly` | model drift or TLC failure |
| assurance | dst | DST config/README, Scala simulation/network fault tests | check-dst + evidence + nightly | `guardrails fast`, `guardrails evidence`, `guardrails dst nightly` | seed/result drift, nightly mode fails |
| assurance | chaos | chaos scenarios + Scala fault tests | check-chaos + evidence | `guardrails fast`, `guardrails evidence` | scenario/handler missing or assertion fails |
| assurance | inventory | inventory/thresholds/checks/tests + JUnit | check-inventory static/results + ratchet | `guardrails fast`, `run-tests (ubuntu-latest)` | ledger/floor/executed-test drift |
| gate | SlopBuster score | `slopbuster.config.json`, `slopbuster.baseline.json` | `npm run slop`, `slop:assurance`, `slop:pipeline` | `slop gate` | new finding, baseline/score drop, assurance/pipeline problem |
| gate | coverage | per-project and overall JaCoCo XML | `node guardrails/scripts/coverage.mjs --run` | `run-tests (ubuntu-latest)` | overall line/branch or project line floor below threshold |
| gate | merge | `slopbuster.config.json` `requiredChecks` + `guardrails/port-bar.json` | `npm run merge:check -- <pr>` | local command only | any reported check not green or required name absent |

### SlopBuster contract

SlopBuster is installed by `npm ci` from `package.json` at exact version `slopbuster@0.2.0` (MIT).
Root npm scripts:

| npm script | Command |
| --- | --- |
| `slop` | `slopbuster check --no-color` |
| `slop:markdown` | `slopbuster check --format=markdown --no-color` |
| `slop:brief` | `slopbuster brief --no-color` |
| `slop:pipeline` | `slopbuster pipeline --no-color` |
| `slop:assurance` | `slopbuster assurance --no-color` |
| `slop:doctor` | `slopbuster doctor --no-color` |
| `guardrails:test` | `node --test guardrails/scripts/test` |
| `guardrails:check` | `node guardrails/scripts/check-all.mjs` |
| `guardrails:statechart` | `node guardrails/scripts/check-statechart.mjs` |
| `guardrails:mutation` | `node guardrails/scripts/mutation.mjs` |
| `guardrails:model` | `node guardrails/scripts/check-model.mjs` |
| `guardrails:coverage` | `node guardrails/scripts/coverage.mjs --run` |
| `merge:check` | `node guardrails/scripts/merge-gate.mjs` |

`slopbuster.config.json`: `version: 1`, `minScore` = measured full-tree score on final branch
rounded down to nearest 10, `tolerance`, `sources` (default + declared dialects), `tests`
(`**/*Tests.scala` + Node guardrail tests), `docs`, `ignore`, `dialects` (`.scala: c-like`,
`.sc: c-like`), `scopes` (`guardrails/scripts` and `guardrails` at 90), `rules` options, `gates`,
`adapters` (`guardrails-fast`, deep `guardrails-evidence`), `invariants`, `requiredChecks`,
`assurance` (six lanes evidence), `pipeline` (all twelve required with evidence and check argv;
model check argv is `["node","guardrails/scripts/check-model.mjs","--static"]`). Baseline generated
after all guardrail files exist and are clean; ledger records upstream findings; exemptions carry
written reasons.

`guardrails/port-bar.json` owns neutral names: `neutralChecks` = `slop gate`, `guardrails fast`,
`guardrails evidence`, `guardrails mutation`; `deepLanes` = `guardrails assurance nightly`,
`guardrails mutation full`, `guardrails fuzz nightly (ubuntu-latest)`,
`guardrails fuzz nightly (windows-latest)`, `guardrails fuzz nightly (macos-latest)`,
`guardrails dst nightly`, `guardrails model nightly`; `providers.scala.requiredChecks` = the neutral checks plus
`lint-and-format`, `validate-citation`, `test (ubuntu-latest)`, `test (windows-latest)`,
`test (macos-latest)`. `slopbuster.config.json` `requiredChecks` equals
`providers.scala.requiredChecks`; `check-tooling.mjs` checks both files and parses workflows
(`guardrails.yml`, `pr.yml` including matrix `os`) to verify every required name is emitted. Rust
port copies `neutralChecks` and `deepLanes`, replaces provider checks with its own lint/test jobs,
and runs the same merge-gate algorithm. Exact names are confirmed with `gh pr checks` on first PR.

### Data formats

Every JSON object carries `"version": 1`; checked-in arrays are wrapped in an object with version.
Every numeric floor has one owner as defined in Glossary. Provider selectors live under
`providers.<provider>`; checks fail if required provider entry is absent.

- `guardrails/inventory.json`: structural ledger only:
  - `projects`: all 24 sbt projects declared in `project/Projects.scala`, each
    `{id, kind: "sbt|fixture", providers: {scala: {path, testGlob}}}`; `linterRulesInput` is
    `kind: fixture` with its fixture glob and no test-case floor; `root` from `build.sbt` is an
    aggregate only and not a separate project entry.
  - `frontends`: 15 frontend projects `{id, category: "source|bytecode|binary|framework",
    language, fuzzTarget, behaviorSnapshot, providers: {scala: {path, fixtureClass}}}`; x2cpg and
    ghidra2cpg have null fuzzTarget; ghidra2cpg appears in fuzz `excluded`.
  - `querydb`: `{scannerGlobs, knownUntested: [{scanner, reason}]}` containing the nine currently
    untested scanners with written reasons.
  - `cli`: array `{binary, evidenceGlobs, evidenceToken}` for user CLI launchers (`joern`,
    `joern-parse`, `joern-export`, `joern-flow`, `joern-slice`, `joern-vectors`, `joern-scan`,
    `joern-cpg2scpg`, `c2cpg`, per-language frontend CLI launchers, root launchers) and a
    top-level `cliKnownUncovered` array `{binary, reason}`; uncovered binaries have a written
    reason and do not count toward the CLI floor.
  - `closures`: array `{artifact, check}` pairing every named feature artifact with a check.
- `guardrails/thresholds.json`: numeric floors except mutation and SlopBuster:
  - `testProjects: {<project id>: {minSuites, minCases}}` for every `kind: sbt` project.
  - `testFiles: {<*Tests.scala path>: {minCases}}` for every test file; shared counter recognizes
    `in { ... }`, `in Fixture(...)`, `in new Fixture`, `in withHelper(...)`, `test(...)`, and
    linter `runAllTests()`.
  - `testExecuted`: `{suites: {<suite class name>: {minTests, maxSkipped}}}` for every ScalaTest
    suite reported by JUnit XML; `check-inventory.mjs --results <root>` fails on missing suite,
    tests below minTests, skipped above maxSkipped, or any failure/error.
  - `guardrailTests: {minCases}` for `guardrails/scripts/test/*.test.mjs`.
  - `ontology: {minConcepts}`; `inventory: {minClosures}`.
  - `querydb: {minScanners, minTests}`; `cli: {minBinaries, minEvidenceFilesPerBinary}`.
  - `coverage: {line, branch, groups: {<project id>: {minLine, reason?}}}`; `reason` required when
    `minLine` is 0; `coverage.mjs` enforces it. Groups include all 24 projects; `integrationTests`,
    `linterRulesInput`, and any project with no class dir are recorded `minLine: 0` with reason.
  - `fuzz: {minTargets, minInputsPerTarget, minCpgInputsPerTarget}`; `dst: {minSeeds}`.
- `guardrails/ontology.json`: `concepts` array `{id, unit, values?, owner, mechanism: {type:
  "test|script|contract|invariant", path, check}, invariant}`; `unit` non-empty; `values` sorted
  when enum; `owner`, `mechanism.path`, and `mechanism.check` are repo file paths whose existence
  is checked.
- `guardrails/policy.json`: `privatePathPrefixes` (`guardrails/private/`,
  `guardrails/private-rules/`, `guardrails/query-packs/`), `privateExtensions` (`[".sc"]`),
  `governanceFiles`, `forbiddenArtifacts`, `allowedScGlobs`.
- `guardrails/port-bar.json`: `{version, neutralChecks, deepLanes, providers: {scala:
  {requiredChecks}, rust: {exampleRequiredChecks}}}`.
- `guardrails/evidence.json`: `version`, `suites` array `{id, module, testOnly, class,
  providers: {scala: {testOnly}}}` for core evidence suites: `CpgSchemaContractTests` in
  `semanticcpg`, `WorkspaceProjectStatechartTests` and `FaultInjectionTests` in `console`,
  `ArtifactFetcherFaultTests` in `x2cpg`, `DataflowEngineSimulationTests` in
  `dataflowengineoss`.
- `guardrails/contracts/cpg-schema.json`: `version`, `cpgVersion`, sorted arrays `nodeTypes`,
  `edgeTypes`, `properties`, `languages`, `operators`.
- `guardrails/contracts/behavior/`:
  - `config.json`: `version`, `fixtures` array `{id, frontend, language, sourceFile, snapshot,
    dataflow: boolean, providers: {scala: {testClass, testName, testPath}}}` (default dataflow
    false), `excluded` with reasons (ghidra2cpg). Every source frontend and jimple2cpg has one.
  - `fixtures/<id>.<ext>`, `snapshots/<id>.json`: `version`, `id`, `frontend`, `language`, sorted
    `nodeCounts`/`edgeCounts`, `queryResults: {methods, calls, identifiers, files}` (sorted),
    `dataflowFlows` always present (sorted flow pairs; empty when dataflow false).
  - `cli.json`: `version`, sorted entries `{binary, args, exitCode, firstToken}` for user CLIs;
    checked by `guardrails/scripts/check_cli_contract.py` called as a new stage in
    `testDistro.py` against `joern-cli/target/universal/stage/bin` (and root launchers where used)
    in the `test-scripts` job.
- `guardrails/statecharts/workspace-project.json`: `version`, `id`, `initial` (`absent`), `states`
  array `{id, terminal, invariant}` with invariants `absent-no-project`, `closed-no-cpg`,
  `open-active-cpg`; `events` array `{id, description}`; `transitions` array `{event, from, to,
  action, result: "some|none"}` action `create|open|close|delete`; `rejected` array `{event, from,
  expected: "noop"}`; `concurrency` `{clients: 2, serialization: "workspace-session-mutex",
  statement}`. Machine rows: create any->closed some; open closed/open->open/open some; close
  open/closed->closed/closed some; delete absent->absent none; delete open/closed->absent some;
  rejected open/absent noop, close/absent noop.
- `guardrails/fuzz/config.json`: `version`, `seeds`, `casesPerSeed`, `nightlySeeds`,
  `nightlyCasesPerSeed`, `maxInputBytes`, `corpus`, `targets` `{frontend, kind:
  "source|bytecode", corpusKeys, validKeys, minCpgInputs, providers: {scala: {testClass, testPath,
  fixtureClass, extension, handler}}}`, `excluded` (ghidra2cpg). `corpus.json` `{version: 1,
  valid: {key: [str]}, hostile: {key: [str]}}`; for source targets entries are UTF-8 strings; for
  the bytecode target entries carry a `base64:` prefix decoded to raw bytes (wrong magic/truncated
  class or corrupt zip) and `providers.scala.validBaseline` lists the existing resources
  `unpacking/helloworld/Foo.class` and `unpacking/HelloWorld.jar` for the non-empty baseline CPG.
  Source fixtures wrap invocation in `Try`: valid inputs must return queryable CPG; hostile inputs
  may return CPG or a reported frontend failure (`NonFatal` from the fixture's `.get`), but fatal
  `Error`s fail and at least `minCpgInputs` inputs per target must return queryable CPG. Jimple
  test class is `GuardrailHostileBytecodeFuzzTests`; malformed inputs must return `Try` failure or
  CPG without escaping throw, valid baseline must produce non-empty CPG.
- `guardrails/chaos/scenarios.json`: `version`, `handlers` `{id, description}`, `scenarios`
  `{id, dependency: "workspace|cpg|network|loader", handler, providers: {scala: {testClass,
  testPath, testName}}, fault, expected}` covering each dependency kind. Both Scala suites load the
  file, own handler maps keyed by handler id, filter scenarios by their provider testClass, execute
  every matching scenario handler, and assert expected. `check-chaos.mjs` resolves testPath exists,
  contains testClass and testName, and handler exists.
- `guardrails/dst/config.json`: `version`, `seeds`, `nightlySeeds`, `rules` `{id, description}`,
  `faults` `{id, description}`, `scenarios` `{id, rules, faults, providers: {scala: {testClass,
  testPath, testName}}}`: `dataflow-engine-scheduler` (DataflowEngineSimulationTests, scheduler +
  virtual clock, faults clock-jump/reverse-order) and `artifact-network`
  (ArtifactFetcherFaultTests, loopback server owns network responses). Test reads `seeds`
  normally and `nightlySeeds` when `GUARDRAILS_DST_NIGHTLY=1`. README records scope and excluded
  executor pools.
- `guardrails/mutation/config.json`: `version`, `floor` (integer 0..100, hard minimum 80; fail
  below 80), `mutants` `{id, tier: "smoke|full", language, file, find, replace, reason,
  providers: {default?: {testCommand: [argv]}, scala?: {testCommand: [argv]}}}`. Commands are
  argv arrays: JavaScript mutants use `providers.default.testCommand`; Scala mutants use
  `providers.scala.testCommand` via `guardrails/scripts/sbt-test.mjs`. Runner flags: `--smoke`
  (default) selects tier smoke; `--full` selects all mutants. Runner requires each `find` literal
  to occur exactly once, backs up file bytes, restores in `finally` and on SIGINT, verifies
  restoration, runs each command on unmutated code first, and writes
  `guardrails/reports/mutation.json` `{version, tier, floor, score, mutants: [{id, status:
  "killed|survived|invalid", detail}]}`. Smoke six: four Scala (two in
  `semanticcpg/src/main/scala/io/shiftleft/semanticcpg/Overlays.scala` + `SarifExtension.scala`
  tested by `OverlaysTests`/`SarifTests`; two in `dataflowengineoss/.../Engine.scala` tested by
  `DataflowEngineSimulationTests`) + two JavaScript guardrail mutants tested by targeted Node tests.
  Full adds four Scala mutants in `console/.../WorkspaceManager.scala` and `Project.scala` tested
  by `WorkspaceProjectStatechartTests`/`FaultInjectionTests`, plus one `semanticcpg` and one
  `dataflowengineoss` mutant tested by their suites.
- `guardrails/model/WorkspaceLifecycle.tla` + `.cfg`: generated from statechart JSON. Exact TLA
  invariant operators: JSON `absent-no-project` -> `AbsentNoProject`, `closed-no-cpg` ->
  `ClosedNoCpg`, `open-active-cpg` -> `OpenActiveCpg`, plus distinct consistency operators
  `NoActiveWithoutProject` (active => state /= absent) and `ClosedImpliesInactive` (state =
  closed => active = FALSE). `.cfg` lists `SPECIFICATION Spec`, `INVARIANT TypeOK` and all five
  invariant names; `check-model.mjs --static` compares both files byte-for-byte after LF
  normalization; full mode runs TLC.

### Scala test seams and new suites

1. Existing sbt 2.1.2's built-in `JUnitXmlReportPlugin` writes JUnit XML under its centralized
   target tree (`target/out/jvm/scala-3.9.0/<project-name>/test-reports/TEST-*.xml`); no
   duplicate ScalaTest `-u` listener is added. `project/GuardrailCoveragePlugin.scala`
   (`trigger = allRequirements`) only injects `Test / envVars` for the forked test JVM when
   JaCoCo env vars are set. `guardrails/scripts/run-evidence.mjs` reads
   `guardrails/evidence.json`, runs the named `sbt --server --batch --no-colors "<module>/testOnly
   <testOnly>"` commands, locates `**/test-reports/TEST-*.xml` by suite class name, asserts each
   expected class has `tests > 0`, `failures == 0`, `errors == 0`, copies the XML and log to
   `guardrails/reports/evidence/`, and fails if any suite is missing or zero. Behavior and fuzz
   suites run in upstream `run-tests` across OSes; evidence job only runs core modules needing no
   external language toolchains.
2. `semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala`
   (existing package layout) reads `NodeTypes.ALL`, `EdgeTypes.ALL`, `Operators.ALL`,
   `Languages.ALL`, and `PropertyNames.All()` (Java sets converted with `.asScala.toList.sorted`),
   compares JSON to `guardrails/contracts/cpg-schema.json`; `UPDATE_CONTRACT=1` local maintainer only.
3. `joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/BehaviorSnapshotSupport.scala`
   computes `nodeCounts`, `edgeCounts`, sorted `queryResults` (`methods`, `calls`, `identifiers`,
   `files`), and `dataflowFlows` when config `dataflow` is true, compares to snapshot; each
   frontend has `GuardrailBehaviorContractTests.scala` with config provider `testPath`/`testClass`.
   `UPDATE_SNAPSHOTS=1` is a local maintainer path only (never set in CI). Static
   `check-contract.mjs` ensures every configured fixture/test/snapshot exists and source
   frontends+jimple are covered; behavior drift fails the Scala test in `run-tests`.
4. `console/.../WorkspaceProjectStatechartTests.scala` reads JSON from marker root, walks all simple
   paths from initial (no repeated state, max states.length-1 transitions) plus every transition
   suffix from shortest path to source; drives `WorkspaceManager` in fresh temp workspace per path
   with stub loader `_ => Some(Cpg.empty)`; asserts transition result `some` -> `Some`, `none` ->
   `None`, applies state invariants, then applies rejected entries from a fresh state and asserts
   `None`/no-op state unchanged. The `delete` action closes an open project with `closeProject`
   before calling `deleteProject` (matching Console.delete's close-before-delete and avoiding an
   open-CPG leak); delete of absent is result `none`, delete of existing `some`. Also asserts README
   concurrency statement equals JSON.
5. `console/.../FaultInjectionTests.scala` loads `chaos/scenarios.json`, runs handlers for its test
   class: missing input; loader returns None; loader throws during open (assert RuntimeException,
   project closed/inactive, no cpg); cpg.bin removed before open; loader calls
   `manager.deleteProject(name)` during open (workspace absent, openProject None); corrupt CPG;
   delete absent. Test name literals match manifest `testName` and are resolved statically by
   `check-chaos.mjs` as literal substrings plus the test class declaration.
6. `joern-cli/frontends/x2cpg/.../GuardrailFuzzSupport.scala` resolves marker root, reads fuzz
   config/corpus, deterministic mutations per seed; source target `GuardrailHostileSourceFuzzTests`
   files run inputs through fixture inside `Try`: valid inputs require queryable CPG; hostile
   inputs accept CPG or fixture `.get` NonFatal failure, fatal Error fails, success count must
   reach target `minCpgInputs`, every successful CPG answers `cpg.method.name.l`/`cpg.file.name.l`;
   jimple2cpg exact class `GuardrailHostileBytecodeFuzzTests` decodes `base64:` corpus bytes and
   reads baseline resources, feeds raw `.class`/zip bytes through `Jimple2Cpg.createCpg`, accepts
   `Try` failure/CPG for malformed inputs and requires valid baseline resources to yield non-empty
   CPG; tests read `nightlySeeds`/`nightlyCasesPerSeed` when `GUARDRAILS_FUZZ_NIGHTLY=1`. Ghidra
   excluded with reason.
7. `dataflowengineoss/.../DataflowEngineSimulationTests.scala` reads `dst/config.json` seeds (or
   nightly when `GUARDRAILS_DST_NIGHTLY=1`), builds a `MockCpg.withCustom` graph with a source
   identifier, sink call and REACHING_DEF edge sufficient for `EdgeValidator.isValidEdge`, no held
   tasks, calls `Engine.backwards` with injected deterministic `TaskExecutionScheduler` sharing
   virtual clock (release timestamps and `take` advance/jump clock), varies sink/source order per
   seed, compares normalized sorted flows, asserts no lost tasks, all Cpg closed.
8. `x2cpg/.../ArtifactFetcherFaultTests.scala` loads network scenarios from chaos manifest, starts
   loopback HttpServer, tests 404/429/500/503, wrong hash, dropped connection, refused port against
   a fresh temp cache; asserts exact `ArtifactFetcher` contract: 404 and hash mismatch return None,
   retryable 429/500/503 throw `RetryableDownloadException` (IOException), dropped/refused throw
   `IOException`/`ExecutionException` wrapping IOException; corrupt pre-existing cache behavior is
   documented and fresh-cache test asserts no corrupt target was written. Also referenced as dst
   `artifact-network` scenario.
9. Upstream `run-tests` runs all behavior/fuzz suites on Linux/macOS/Windows with toolchains;
   upstream `test-scripts` runs `check_cli_contract.py` via new `testDistro.py` stage; evidence
   suites run in `guardrails evidence` without external tools.

### Statechart, TLA+ and model check modes

- Validation: initial exists; transition event/from/to/action/result valid; action in
  create/open/close/delete; result in some/none; every state reachable; every state has one of the
  three fixed invariants; every event appears in transition or rejected; rejected rows only for
  events with no transition from that state and result expected noop; every transition covered by
  generated paths; README contains `concurrency.statement`.
- Simple paths: visit no state twice, at most states.length-1 transitions; walker adds shortest
  path to source + each transition suffix, covering self-loops/back-edges. Drivers start absent and
  assert transition result and invariant after each action; rejected applied from fresh state `from`
  and must be None (Scala)/null (Node) with state unchanged.
- Invariants fixed predicates: `absent-no-project` (projects==0), `closed-no-cpg` (project exists,
  cpg empty), `open-active-cpg` (project exists, cpg defined and active).
- TLA generation: constants from JSON states/events/transitions/rejected; two serialized clients
  around mutex; invariant operators names exact as in Data formats; `.cfg` generated and compared
  too. `check-model.mjs --static` (Node-only, used by `check-all`, `slop:pipeline`, `slop gate`)
  validates JSON, regenerates TLA+ and .cfg, compares LF-normalized files; full `check-model.mjs`
  fetches pinned TLC via `guardrails/scripts/tlc.json`, runs TLC with Java, requires exit 0 and no
  violation, logs to `guardrails/reports/model/tlc.log`; full runs in nightly `guardrails model
  nightly`, not PR.

### Coverage and test-result contract

Linux `pr.yml` `run-tests` keeps existing toolchain steps (Go/Swift/Rust on all OSes, PHP on
macOS, unzip on Windows; runner image provides PHP on Ubuntu) and adds Node 22 plus one test command
replacement on Ubuntu:

1. `coverage.mjs --run` verifies `guardrails/scripts/coverage/jacoco.json` (0.8.16 Maven Central URLs
   for agent runtime and cli nodeps jars + SHA-256), downloads/caches under `guardrails/.cache/jacoco`.
2. Sets env `JOERN_JACOCO_AGENT`, `JOERN_JACOCO_EXEC` and `CI=1` (forcing one forked test worker so
   local runs do not race appending the exec file) for the sbt process and runs
   `sbt --server --batch --no-colors testFull`; `GuardrailCoveragePlugin` adds agent
   `JAVA_TOOL_OPTIONS` only to forked test JVMs via `Test / envVars`, avoiding shadowing and sbt
   overhead.
3. Writes `guardrails/reports/coverage/coverage.xml` overall and
   `guardrails/reports/coverage/projects/<project id>.xml` per project; run `--measure` prints
   measured percentages without failing floors; `--run` enforces; `--check <xml>` evaluates existing
   report. Class directories are discovered from `target/out/jvm/scala-*/<output-name>/classes`
   (excluding `test-classes`, `joern-build`, dependency jars), classfiles only (no generated source
   dirs); output names are mapped to project ids: identity for semanticcpg/console/dataflowengineoss/
   querydb/macros/frontends, `joern-cli` -> `joerncli`, `linter-rules` -> `linterRules`, any
   remaining output -> `other` (recorded with reason).
4. Runs `check-inventory.mjs --results <root>` itself over sbt's built-in JUnit XML
   (`**/test-reports/TEST-*.xml`); per-suite floors in `thresholds.testExecuted.suites` catch
   skipping/deleting a case inside a suite. Workflow does not run the result check a second time.
5. Enforces overall line/branch floors and per-project line floor (`minLine` + required reason when
   0). All 24 projects have a `coverage.groups` entry: `integrationTests`, `linterRulesInput`, and
   classless projects use `minLine: 0` with explicit reason; `integrationTests` remains covered by
   its existing `integration-tests` job and static test floors, `linterRulesInput` by its fixture
   glob floor.
6. Floors derived after measured run: measured percentage rounded down to one decimal minus 2.0
   points, never below zero; stored in thresholds. Base-ref ratchet refuses lowering. `.gitignore`
   ignores `guardrails/reports/`, `guardrails/.cache/`, `node_modules/`, `.slopbuster/`.

### SlopBuster configuration and job wiring

- Full-tree scan with dialects/ignores above; baseline ledger records upstream findings; exemptions
  reason required.
- `guardrails-fast` adapter: `detect: ["bin:node"]`, command `node`, args
  `["guardrails/scripts/check-all.mjs"]`, parse exit, fast tier, blocking. `guardrails-evidence`
  adapter: `detect: ["bin:sbt"]`, command `node`, args `["guardrails/scripts/run-evidence.mjs"]`,
  parse exit, `tier: "deep"`, blocking. Native `slop` gate runs rules.
- `slop-gate` job (Node 22, npm ci, contents: read, fetch-depth 0) runs `npm run slop`,
  `npm run slop:assurance`, `npm run slop:pipeline`, and writes
  `guardrails/reports/slopbuster.md` via `mkdir -p guardrails/reports && npm run slop:markdown >
  guardrails/reports/slopbuster.md || true` (uploaded). All pipeline checks are fast Node static;
  model check argv uses `--static`.
- `guardrails-fast` job (Node 22, npm ci, fetch-depth 0, env `GUARDRAILS_BASE_REF` =
  `github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before`)
  runs `npm run guardrails:test`, `npm run guardrails:check -- --base-ref "$GUARDRAILS_BASE_REF"`,
  `npm run slop:doctor -- --require guardrails-fast`. `check-all.mjs --base-ref` (or env) compares
  thresholds, slop baseline, slop config requiredChecks/pipeline/assurance, mutation config,
  port-bar against base if present; lowering, removal, ledger growth, or new exemptions fail;
  absent base file skips that file.
- `guardrails-evidence` job (Node 22, JDK 21, sbt cache, npm ci) runs
  `node guardrails/scripts/run-evidence.mjs` using `guardrails/evidence.json`; no external
  language toolchains needed because behavior/fuzz suites are excluded from this manifest and run
  in `run-tests`/`fuzz-nightly`. Script copies XML/logs into `guardrails/reports/evidence/` for upload.
- `guardrails-mutation` job (Node 22, JDK 21, sbt cache, npm ci) runs
  `npm run guardrails:mutation -- --smoke`; runner writes and workflow uploads
  `guardrails/reports/mutation.json` always.
- `.github/workflows/guardrails-deep.yml` scheduled/dispatch jobs with timeouts and artifacts:
  `assurance-nightly` (Node 22, JDK 21, sbt, npm ci: `slop:assurance`, `slop:pipeline`,
  `guardrails:check -- --base-ref ""`, `run-evidence.mjs`), `mutation-full` (Node 22, JDK 21, sbt,
  npm ci: `guardrails:mutation -- --full`), `fuzz-nightly` (sbt+JDK21, Node 22 for provider spec
  parsing, Go/Swift/Rust on all OSes and PHP explicitly installed on Ubuntu via apt-get php-cli and
  macOS via brew; env `GUARDRAILS_FUZZ_NIGHTLY=1`; runs each target from `fuzz/config.json` via its
  provider `testOnly`/testPath), `dst-nightly` (Node 22, JDK 21, sbt; env
  `GUARDRAILS_DST_NIGHTLY=1`; runs `sbt "dataflowengineoss/testOnly *DataflowEngineSimulationTests"`),
  `model-nightly` (Node 22, JDK 21, npm ci; `npm run guardrails:model` full TLC); all upload
  `guardrails/reports/` (model writes `guardrails/reports/model/tlc.log`).
- `.github/workflows/pr.yml` `run-tests` keeps jobs/names and existing toolchain steps (Go/Swift/
  Rust on all OSes, PHP only macOS, unzip Windows; Ubuntu/Windows runner images provide PHP); ubuntu
  leg adds setup-node Node 22 and replaces `sbt "testFull"` with
  `node guardrails/scripts/coverage.mjs --run`; Windows/macOS keep `sbt "testFull"`. `test-scripts`
  job runs `testDistro.py` which runs CLI contract stage via `check_cli_contract.py` against
  `joern-cli/target/universal/stage/bin` (and root launchers as needed).

### Merge gate and private boundary

- `guardrails/scripts/merge-gate.mjs` local command: reads `requiredChecks` from
  `slopbuster.config.json` (verified equal to port-bar provider list), calls
  `gh pr view <pr> --json number,title,state,url,mergeable,statusCheckRollup`, retries up to 3
  times with 2s pause while `mergeable == UNKNOWN` or rollup empty, fails unless state OPEN,
  mergeable MERGEABLE, every reported check latest state SUCCESS/NEUTRAL, and every required name
  present/green, then prints `merge gate: all required checks are green`. Fixture tests cover all
  cases including missing/closed/conflict/unknown/pending/failed/green. Run
  `npm run merge:check -- <pr>` before merge; configure branch protection on `master` with same
  required checks after first green run.
- No secrets/PAT in PR workflows; guardrail workflows grant contents: read; no `secrets.`
  references. Merge gate runs locally with maintainer `gh` auth.
- Private rules: no private pack copied; local use outside checkout, never CI; no `.gitignore` drop
  dir. `check-policy` runs `git ls-files -z` (fails closed if git unavailable; `trackedFiles`
  injectable for tests), rejects tracked `privatePathPrefixes`, `.sc` under `guardrails/`, `.sc`
  outside `allowedScGlobs`, forbidden generated artifacts under `guardrails/`. This paragraph is
  the single owner of the policy detail; Trust boundaries links to it. Public ontology mentions
  external query pack boundary without naming private rules; `PORT_BAR.md` omits private packs.

## Alternatives considered

1. **sbt-scoverage plugin.** No published sbt 2 plugin artifact found; resolution failure breaks
   all three OS builds. External JaCoCo + AutoPlugin env injection keeps build unchanged.
2. **Vendor SlopBuster source (MIT).** Adds maintenance/license notice for npm-published code.
   Pinned devDependency smaller; config/baseline stay here.
3. **One catch-all guardrail sbt module.** Changes build graph/aggregation/CI time for evidence
   fitting existing modules. Small suites in existing modules follow upstream layout.
4. **Fuzz through staged CLI distribution.** Needs toolchains and staged distribution per run;
   fixtures compile same parsers in-process and run on all OSes in `run-tests`; nightly raises seeds.
5. **StrykerJS for mutation.** Extra Node dependency/test-runner integration for Scala; declarative
   runner + baseline prechecks + sbt exit wrapper works for both JS and Scala mutants.
6. **Private rules as submodule.** Public URL + fork PR token unsafe; keep private rules outside.
7. **Scan only new files with SlopBuster.** Excluding product tree makes floor vacuous; full scan
   with baseline ledger records existing debt without editing upstream.
8. **Duplicate coverage job on PR.** Repeats 30-60 min suite; integrate into Linux `run-tests`.
9. **ExecutorService-only scheduler seam plus separate virtual clock.** Custom ExecutorService
   cannot deterministically control completion order and clock would only affect logs. Injecting
   `TaskExecutionScheduler` that owns submit/take plus shared virtual clock lets the test schedule
   tasks in seed/clock order and observe every summary; explicit scope excludes other pools.

## Non-functional requirements

- Determinism: fuzz seeds, DST scheduler seeds, inventory counting, contract JSON, behavior
  snapshots, generated TLA+/.cfg, and mutation order are deterministic across Linux/macOS/Windows;
  lists sorted before emission.
- Portability: Node scripts use `node:path`/`node:fs`, platform-aware executable resolution
  (`sbt`/`sbt.bat`, `java.exe`), `/` paths in data. New Scala tests pass scalafmt, scalafix,
  `-Werror` on three OSes.
- Offline: new guardrail runtime checks need no network except npm SlopBuster install in CI and
  pinned JaCoCo/TLC jars verified by SHA-256. New guardrail tests never call internet; the
  existing upstream `ArtifactFetcherTests` tagged `NetworkTest` does call Maven Central and is not
  changed.
- Security: no fork PR secrets; read-only tokens; no private content committed; no credentials;
  no code comments added.
- Performance: `guardrails fast` Node-only within minutes; evidence job targeted core suites
  (console compile pulls JVM-only c2cpg/jssrc/swift classes, no external tool runs); mutation
  smoke 6 mutants sized within one CI job; model TLC bounded (<1 min measured during
  implementation) and nightly; full suite/coverage on existing Linux test leg; deep jobs bounded
  timeouts.
- Licensing: SlopBuster consumed as MIT dependency via npm; JaCoCo/TLA+ downloaded not
  redistributed; no third-party test code copied.
- Upstream safety: existing `pr.yml` jobs keep names/tools; new Scala tests compile/pass under
  `testFull` and formatting checks.

## Detailed Implementation Plan

1. Create `docs/plans/joern-guardrails.md`, stage reports under
   `docs/plans/joern-guardrails-reviews/` using exact existing/current names:
   `01_zoom_out_report.md`, `01_inventive_catalyst_report.md`, `02_comprehension_report.md`,
   `03a_design_critic.md`, `03b_structural.md`, `03c_style.md`, `03_critic_report.md` (stage 7
   combined summary), `04_intermediate_zoom_out_report.md`, `05a_implementation_readiness.md`,
   `05b_codebase_details.md`, `05c_style.md`, `05_implementation_readiness_report.md` (combined
   stage 9 summary), and `00_consolidated_review_report.md` (only consolidated findings table).
   Also create `docs/guardrails/README.md`, `docs/guardrails/ONTOLOGY.md`,
   `docs/guardrails/PORT_BAR.md`, `.github/pull_request_template.md`. Consolidated table columns
   `ID | Severity | Finding | Citation | Disposition`; dispositions `fix|accept|contest|defer`,
   with Blocker only `fix`, Major only `fix|accept`, Nit any. `check-planning.mjs` requires plan
   headings in Verification Plan, all named report files non-empty, and table rules.
2. Add root `package.json`, `package-lock.json` pinning `slopbuster@0.2.0`, all scripts in table.
   Add `.gitignore` entries `node_modules/`, `.slopbuster/`, `guardrails/.cache/`,
   `guardrails/reports/`.
3. Add `guardrails/scripts/lib.mjs` (shared reading, counting, process, root marker, glob,
   assertion, base-ref helpers) and scripts/tests:
   `check-planning.mjs`, `check-policy.mjs`, `check-tooling.mjs`, `check-contract.mjs`,
   `check-ontology.mjs`, `check-statechart.mjs`, `check-fuzz.mjs`, `check-mutation.mjs`,
   `check-dst.mjs`, `check-model.mjs` (`--static`/full), `check-chaos.mjs`,
   `check-inventory.mjs` (static/`--results <root>`/`--base-ref`), `check-all.mjs`,
   `merge-gate.mjs`, `mutation.mjs`, `sbt-test.mjs`, `coverage.mjs`, `model-template.mjs`,
   `run-evidence.mjs`, `coverage/jacoco.json`, `tlc.json`, `check_cli_contract.py`, and Node tests
   in `guardrails/scripts/test/*.test.mjs` including `coverage.test.mjs`, `model.test.mjs`,
   `mutation.test.mjs`, `evidence.test.mjs`, `merge-gate.test.mjs`, `statechart.test.mjs`,
   `lib.test.mjs`, plus per-check violating-fixture tests. `check-all.mjs` static checks:
   planning, policy, tooling, contract-static, ontology, statechart walk, model-static, fuzz
   manifest/corpus, dst manifest, chaos manifest, inventory/static floors, mutation manifest,
   base-ref ratchet; never sbt/TLC/coverage/mutant execution.
4. Add data: `guardrails/inventory.json`, `thresholds.json`, `ontology.json`, `policy.json`,
   `port-bar.json`, `evidence.json`, `statecharts/workspace-project.json`,
   `fuzz/config.json`+`corpus.json`, `chaos/scenarios.json`, `dst/config.json`+`README.md`,
   `mutation/config.json`, `model/WorkspaceLifecycle.tla`+`.cfg`, `contracts/cpg-schema.json`,
   `contracts/behavior/` config/fixtures/snapshots/`cli.json`, `guardrails/scripts/coverage/jacoco.json`,
   `guardrails/scripts/tlc.json`.
5. Add Scala evidence and update Bazel metadata for changed modules:
   - `project/GuardrailCoveragePlugin.scala` (conditional JaCoCo `Test / envVars` only; no JUnit listener).
   - `semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala`; generate cpg-schema JSON.
   - `x2cpg/.../BehaviorSnapshotSupport.scala`, per-frontend `GuardrailBehaviorContractTests.scala`;
     generate snapshots for all source frontends + jimple (use local php/swift/rust-src toolchains
     where available; CI toolchains otherwise); add `guardrails/contracts/behavior/cli.json` and
     `guardrails/scripts/check_cli_contract.py`.
   - `console/.../WorkspaceProjectStatechartTests.scala`, `FaultInjectionTests.scala`.
   - `x2cpg/.../GuardrailFuzzSupport.scala`, per-target source fuzz tests,
     jimple `GuardrailHostileBytecodeFuzzTests`, `ArtifactFetcherFaultTests.scala`.
   - `dataflowengineoss/.../DataflowEngineSimulationTests.scala`; add `TaskExecutionScheduler`
     seam/clock defaults to `Engine.scala`.
   - Update existing Bazel `BUILD` targets/deps/data and `MODULE.bazel` for modules with BUILD files
     that gain Scala/Java test sources or read new `guardrails/*.json` data (`semanticcpg`,
     `dataflowengineoss`, `x2cpg`, affected frontends) per AGENTS.md; keep Bazel consistent with
     sbt.
6. Record `slopbuster.config.json`; generate `slopbuster.baseline.json` via SlopBuster baseline
   after all guardrail files exist and are clean; fix every finding in new/edited files; written
   reasons for exemptions.
7. Add `.github/workflows/guardrails.yml` and `guardrails-deep.yml` with pinned action SHAs,
   minimal permissions, concurrency, artifacts; edit `pr.yml` run-tests Ubuntu step and add
   `testDistro.py` CLI contract stage. `check-tooling` verifies required checks/matrix names,
   action pins, triggers, permissions, secrets absence.
8. Run local Node suite: `npm ci`, `npm run slop`, `slop:assurance`, `slop:pipeline`,
   `slop:markdown`, `guardrails:test`, `guardrails:check`, `check-model --static`,
   `slop:doctor -- --require guardrails-fast`, and mutation runner smoke unit path. All local Node
   tests pass including violating fixtures; no placeholders/missing reports committed.
9. Run local Scala verification:
   `sbt "semanticcpg/testOnly *CpgSchemaContractTests *OverlaysTests *SarifTests"`,
   `sbt "console/testOnly *WorkspaceProjectStatechartTests *FaultInjectionTests"`,
   `sbt "dataflowengineoss/testOnly *DataflowEngineSimulationTests"`,
   `sbt "x2cpg/testOnly *ArtifactFetcherFaultTests"`, behavior and fuzz target suites (install
   php/swift locally or use CI toolchains), scalafmt touched files, fix warnings. Verify
   `sbt-test.mjs` baseline-green/kill/compile-error exit codes with a real mutant.
10. Measure via Linux `run-tests` path / `coverage.mjs --measure`: write coverage floors
    (measured-2.0 rule), executed-suite floors from JUnit XML, and mutation floor (config floor is
    80; run smoke and full mutation, verify both scores >= 80 and all prechecks pass; if below 80
    fix tests or mutants before PR, never lower floor); confirm each floor/check fails against
    temporary violating fixture then restore; CLI contract stage passes against staged
    distribution; regenerate baseline only if required.
11. Push branch to `Merovea/joern`, open aggregate PR, enable Actions, wait for all guardrail and
    upstream checks green, verify exact check names with `gh pr checks`, configure branch
    protection on `master` with required checks, run `npm run merge:check -- <pr>` until exact
    success phrase.

## Verification Plan

Required plan headings for `check-planning.mjs`: `Overview`, `Problem`, `Goals`, `Non-goals`,
`Open questions`, `Glossary`, `Critical user journeys`, `Technical plan`, `Alternatives
considered`, `Non-functional requirements`, `Detailed Implementation Plan`, `Verification Plan`,
`EGM Review`. Required reports are those named in step 1; only `00_consolidated_review_report.md`
holds the findings table.

| Check | Command | Expected |
| --- | --- | --- |
| Planning | `node guardrails/scripts/check-planning.mjs` | headings, exact report names, valid dispositions |
| Node unit tests | `npm run guardrails:test` | all pass; violating fixtures fail |
| Fast checks | `npm run guardrails:check` | exit 0; deleting any evidence fails a check; model static equality included |
| Base-ref ratchet | `node guardrails/scripts/check-all.mjs --base-ref <sha>` | lowered floor/score/requirement or grown ledger fails; base-absent skips absent file |
| SlopBuster | `npm run slop`, `slop:pipeline`, `slop:assurance` | score above floor, no new findings, 12 proven, 6 lanes evidence |
| Doctor | `npm run slop:doctor -- --require guardrails-fast` | fast adapter ready, exit 0 |
| Mutation smoke | `npm run guardrails:mutation -- --smoke` | 6 mutants (2 JS + 4 Scala), prechecks pass, score >= floor 80 |
| Mutation full | `npm run guardrails:mutation -- --full` | 10 mutants, score >= 80 |
| Model static | `node guardrails/scripts/check-model.mjs --static` | TLA+ and cfg equal generated text from JSON |
| Model TLC | `npm run guardrails:model` | TLC exit 0, no invariant violation; nightly job |
| Schema contract | `sbt "semanticcpg/testOnly *CpgSchemaContractTests"` | matches committed JSON; drift fails |
| Behavior contracts | `sbt "<frontend>/testOnly *GuardrailBehaviorContractTests"` per frontend | snapshot queryResults/dataflowFlows match |
| CLI contract | `python -u testDistro.py` (new stage) or `python guardrails/scripts/check_cli_contract.py --bin-dir joern-cli/target/universal/stage/bin` | every cli.json probe exit/first token matches |
| Statechart | `sbt "console/testOnly *WorkspaceProjectStatechartTests"` + `check-statechart.mjs` | paths/rejected/result/README concurrency match |
| Chaos | `sbt "console/testOnly *FaultInjectionTests"` and `sbt "x2cpg/testOnly *ArtifactFetcherFaultTests"` | all manifest handlers assert degradation |
| DST | `sbt "dataflowengineoss/testOnly *DataflowEngineSimulationTests"` (also with `GUARDRAILS_DST_NIGHTLY=1`) | same flows across seeds/clock jumps, no lost tasks |
| Fuzz | `sbt "<target>/testOnly *GuardrailHostile*FuzzTests"` (also with `GUARDRAILS_FUZZ_NIGHTLY=1`) | no escaping NonFatal; CPGs queryable; jimple baseline non-empty |
| Evidence execution | `node guardrails/scripts/run-evidence.mjs` | expected classes from evidence.json have JUnit tests>0, zero failure/error |
| JUnit result check | `node guardrails/scripts/check-inventory.mjs --results <root>` | per-suite minTests met, maxSkipped respected, zero failures/errors |
| Coverage | `node guardrails/scripts/coverage.mjs --measure` then `--run` | measured floors recorded; overall line/branch + project line floors met |
| Merge gate fixture | `npm run guardrails:test` merge-gate tests | closed/conflict/unknown/pending/failed/missing fail; green prints exact phrase |
| PR CI | GitHub Actions on PR | all guardrail and upstream checks green |
| Merge gate on PR | `npm run merge:check -- <pr>` | prints `merge gate: all required checks are green` |

## EGM Review

Fresh Goldfish reviewers evaluate before implementation and before PR. Required stages: zoom-out
(with inventive catalyst), comprehension test, design critic, structural, style, intermediate
zoom-out, implementation readiness; consolidated with severity, checkable citation, disposition.
Reports live at exact paths named in step 1. Blocker stays open until disposition `fix`; Major is
fixed or explicitly accepted (`fix` or `accept`); plan is not approved while any Blocker is open.
Post-implementation fresh Goldfish reviews are recorded in `06_structural_style_review.md` and
`07_pr_readiness_review.md`, and their dispositions are consolidated as F39-F68 in
`00_consolidated_review_report.md`; no implementation-review Blocker or Major remains open.
