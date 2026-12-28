import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { checkTooling, evaluateRequiredDeepChecks } from '../check-tooling.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const required = [
  'build.sbt',
  'project/build.properties',
  'project/Projects.scala',
  'project/GuardrailCoveragePlugin.scala',
  '.scalafmt.conf',
  'package.json',
  'package-lock.json',
  'guardrails/scripts/coverage/jacoco.json',
  'guardrails/scripts/tlc.json',
  'guardrails/scripts/check-coverage-score.mjs',
  'guardrails/mutation/config.json',
  'guardrails/port-bar.json',
  'slopbuster.config.json',
  'guardrails/scripts/check-lean.mjs',
  'guardrails/scripts/run-lean.mjs',
  'guardrails/scripts/run-chaos.mjs',
  'guardrails/contracts/lean/invariants.json',
  'guardrails/contracts/lean/conformance.json',
  'guardrails/lean/lean-toolchain',
  'guardrails/lean/pin.json',
  'guardrails/lean/lakefile.lean',
  'guardrails/lean/JoernGuardrails.lean',
  'rust-provider/guardrails/chaos/scenarios.json',
  'rust-provider/scripts/run-provider-chaos.mjs',
  '.github/CODEOWNERS',
  '.github/workflows/guardrails.yml',
  '.github/workflows/guardrails-deep.yml',
  '.github/workflows/guardrails-nightly.yml',
  '.github/workflows/pr.yml'
];

test('checkTooling passes on the repository tooling', () => {
  assert.deepEqual(checkTooling(ROOT).violations, []);
});

test('evaluateRequiredDeepChecks reports all six required deep checks', () => {
  const result = evaluateRequiredDeepChecks(ROOT);
  assert.deepEqual(result, { covered: 6, total: 6, uncovered: [] });
});

test('checkTooling reports missing tooling files', () => {
  withTemp((directory) => {
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('missing required tooling file build.sbt'), true);
    assert.equal(result.violations.includes('missing slopbuster.config.json'), true);
  });
});

test('checkTooling rejects mismatched pins and workflow permissions', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    writeFileSync(join(directory, 'project/build.properties'), 'sbt.version=1.10.0\n', 'utf8');
    const workflowPath = join(directory, '.github/workflows/guardrails.yml');
    const workflow = readFileSync(workflowPath, 'utf8').replace('permissions:\n  contents: read', 'permissions:\n  contents: write');
    writeFileSync(workflowPath, workflow, 'utf8');
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    const deep = readFileSync(deepPath, 'utf8').replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n  issues: write');
    writeFileSync(deepPath, deep, 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.some((item) => item.includes('sbt.version is not pinned')), true);
    assert.equal(result.violations.some((item) => item.includes('must grant only contents: read')), true);
    assert.equal(result.violations.some((item) => item.includes('.github/workflows/guardrails-deep.yml must grant only contents: read')), true);
  });
});

test('checkTooling rejects unpinned actions and port-bar drift', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    const deep = readFileSync(deepPath, 'utf8').replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@main');
    writeFileSync(deepPath, deep, 'utf8');
    const barPath = join(directory, 'guardrails/port-bar.json');
    const bar = JSON.parse(readFileSync(barPath, 'utf8'));
    bar.neutralChecks.push('extra neutral');
    bar.requiredDeepLanes = bar.requiredDeepLanes.filter((name) => name !== 'guardrails model nightly');
    writeFileSync(barPath, JSON.stringify(bar, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.some((item) => item.includes('.github/workflows/guardrails-deep.yml action is not pinned')), true);
    assert.equal(result.violations.some((item) => item.includes('port-bar neutralChecks must equal guardrails.yml job display names')), true);
    assert.equal(result.violations.some((item) => item.includes('port-bar deepLanes must equal requiredDeepLanes plus nightlyOnlyLanes')), true);
  });
});

test('checkTooling rejects trigger, command, artifact, and package script drift', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    let deep = readFileSync(deepPath, 'utf8');
    deep = deep.replace('  pull_request:\n', '');
    deep = deep.replace("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", 'cancel-in-progress: false');
    deep = deep.replace('npm run guardrails:mutation -- --full', 'echo noop');
    writeFileSync(deepPath, deep, 'utf8');
    const nightlyPath = join(directory, '.github/workflows/guardrails-nightly.yml');
    const nightly = readFileSync(nightlyPath, 'utf8').replace('on:\n', 'on:\n  pull_request:\n');
    writeFileSync(nightlyPath, nightly, 'utf8');
    const pkgPath = join(directory, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    pkg.scripts['guardrails:check'] = 'echo noop';
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing pull_request trigger'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing PR-only cancel-in-progress expression'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-nightly.yml must not have pull_request trigger'), true);
    assert.equal(result.violations.some((item) => item.includes('workflow job mutation-full missing snippet: npm run guardrails:mutation -- --full')), true);
    assert.equal(result.violations.includes('package.json script guardrails:check must be node guardrails/scripts/check-all.mjs'), true);
  });
});

test('checkTooling rejects missing schedule, dispatch, cron, concurrency group, and artifact path drift', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    let deep = readFileSync(deepPath, 'utf8');
    deep = deep.replace('  schedule:\n    - cron: "17 3 * * *"\n', '');
    deep = deep.replace('  workflow_dispatch:\n', '');
    deep = deep.replace('  group: guardrails-deep-${{ github.ref }}\n', '');
    deep = deep.replace('path: guardrails/reports/mutation.json', 'path: guardrails/reports/wrong.json');
    writeFileSync(deepPath, deep, 'utf8');
    const nightlyPath = join(directory, '.github/workflows/guardrails-nightly.yml');
    let nightly = readFileSync(nightlyPath, 'utf8');
    nightly = nightly.replace('  workflow_dispatch:\n', '');
    nightly = nightly.replace('    - cron: "17 3 * * *"\n', '');
    writeFileSync(nightlyPath, nightly, 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing schedule trigger'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing workflow_dispatch trigger'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing concurrency group'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-deep.yml missing nightly cron'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-nightly.yml missing workflow_dispatch trigger'), true);
    assert.equal(result.violations.includes('.github/workflows/guardrails-nightly.yml missing nightly cron'), true);
    assert.equal(result.violations.includes('workflow job mutation-full missing snippet: path: guardrails/reports/mutation.json'), true);
  });
});

test('checkTooling rejects a required lane hidden in nightly-only lanes', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const barPath = join(directory, 'guardrails/port-bar.json');
    const bar = JSON.parse(readFileSync(barPath, 'utf8'));
    bar.nightlyOnlyLanes.push('guardrails model nightly');
    writeFileSync(barPath, JSON.stringify(bar, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('port-bar lane cannot be both required and nightly-only: guardrails model nightly'), true);
    assert.equal(result.violations.includes("port-bar nightlyOnlyLanes must be only guardrails assurance nightly"), true);
  });
});

test('checkTooling base-ref ratchet rejects lowered floors, removed checks, and frozen mutant changes', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const configPath = join(directory, 'slopbuster.config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.minScore = 10;
    config.requiredChecks = config.requiredChecks.filter((name) => name !== 'slop gate');
    config.assurance.mutation.evidence = config.assurance.mutation.evidence.filter((entry) => entry !== 'guardrails/scripts/sbt-test.mjs');
    config.pipeline.dst.evidence = config.pipeline.dst.evidence.filter((entry) => entry !== 'guardrails/dst/README.md');
    config.pipeline.model.check = config.pipeline.model.check.filter((entry) => entry !== '--static');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const barPath = join(directory, 'guardrails/port-bar.json');
    const bar = JSON.parse(readFileSync(barPath, 'utf8'));
    bar.neutralChecks = bar.neutralChecks.filter((name) => name !== 'guardrails mutation');
    writeFileSync(barPath, JSON.stringify(bar, null, 2) + '\n', 'utf8');
    const mutationPath = join(directory, 'guardrails/mutation/config.json');
    const mutation = JSON.parse(readFileSync(mutationPath, 'utf8'));
    mutation.mutants[0].providers.scala.testCommand.push('--noop');
    mutation.coverageFloor = 99;
    writeFileSync(mutationPath, JSON.stringify(mutation, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('slopbuster minScore lowered against base'), true);
    assert.equal(result.violations.includes('required check removed against base: slop gate'), true);
    assert.equal(result.violations.includes('assurance lane mutation evidence removed against base: guardrails/scripts/sbt-test.mjs'), true);
    assert.equal(result.violations.includes('pipeline capability dst evidence removed against base: guardrails/dst/README.md'), true);
    assert.equal(result.violations.includes('pipeline capability model check argv removed against base: --static'), true);
    assert.equal(result.violations.includes('port-bar neutralChecks changed against base'), true);
    assert.equal(result.violations.includes('mutation mutant overlays-append-suffix changed against base: providers'), true);
    assert.equal(result.violations.includes('mutation coverageFloor invalid against base'), true);
  });
});

test('checkTooling reports missing lean chaos scripts and contracts', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    for (const relative of [
      'guardrails/scripts/check-lean.mjs',
      'guardrails/scripts/run-lean.mjs',
      'guardrails/scripts/run-chaos.mjs',
      'guardrails/contracts/lean/conformance.json',
      'guardrails/lean/JoernGuardrails.lean',
      'rust-provider/guardrails/chaos/scenarios.json',
      'rust-provider/scripts/run-provider-chaos.mjs'
    ]) {
      rmSync(join(directory, ...relative.split('/')));
    }
    const result = checkTooling(directory);
    for (const relative of [
      'guardrails/scripts/check-lean.mjs',
      'guardrails/scripts/run-lean.mjs',
      'guardrails/scripts/run-chaos.mjs',
      'guardrails/contracts/lean/conformance.json',
      'guardrails/lean/JoernGuardrails.lean',
      'rust-provider/guardrails/chaos/scenarios.json',
      'rust-provider/scripts/run-provider-chaos.mjs'
    ]) {
      assert.equal(result.violations.includes(`missing required tooling file ${relative}`), true);
    }
  });
});

test('checkTooling requires evidence chaos and Lean steps artifacts and timeout', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const workflowPath = join(directory, '.github/workflows/guardrails.yml');
    let workflow = readFileSync(workflowPath, 'utf8');
    workflow = workflow.replace('timeout-minutes: 120', 'timeout-minutes: 60');
    workflow = workflow.replace('      - if: always()\n        run: node guardrails/scripts/run-chaos.mjs\n', '');
    workflow = workflow.replace('        run: node rust-provider/scripts/run-provider-chaos.mjs', '        run: echo provider-chaos');
    workflow = workflow.replace('        run: node guardrails/scripts/run-lean.mjs --scope monorepo --observe-rust-provider', '        run: echo lean');
    workflow = workflow.replace('          name: guardrails-chaos-report', '          name: wrong-chaos-report');
    workflow = workflow.replace('          name: provider-chaos-report', '          name: wrong-provider-chaos-report');
    workflow = workflow.replace('            guardrails/reports/chaos/junit/', '            guardrails/reports/chaos/wrong/');
    workflow = workflow.replace('          path: guardrails/reports/lean/summary.json', '          path: guardrails/reports/lean/wrong.json');
    writeFileSync(workflowPath, workflow, 'utf8');
    const result = checkTooling(directory);
    for (const snippet of [
      'timeout-minutes: 120',
      'run: node guardrails/scripts/run-chaos.mjs',
      'run: node rust-provider/scripts/run-provider-chaos.mjs',
      'run: node guardrails/scripts/run-lean.mjs --scope monorepo --observe-rust-provider',
      'name: guardrails-chaos-report',
      'guardrails/reports/chaos/junit/',
      'name: provider-chaos-report',
      'path: guardrails/reports/lean/summary.json'
    ]) {
      assert.equal(result.violations.includes(`workflow job guardrails-evidence missing snippet: ${snippet}`), true, snippet);
    }
  });
});

test('checkTooling rejects unconditional evidence steps and conditional run-evidence', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const workflowPath = join(directory, '.github/workflows/guardrails.yml');
    let workflow = readFileSync(workflowPath, 'utf8');
    workflow = workflow.replace(
      '      - if: always()\n        run: node guardrails/scripts/run-chaos.mjs',
      '      - run: node guardrails/scripts/run-chaos.mjs'
    );
    workflow = workflow.replace(
      '      - if: always()\n        run: node rust-provider/scripts/run-provider-chaos.mjs',
      '      - run: node rust-provider/scripts/run-provider-chaos.mjs'
    );
    workflow = workflow.replace(
      '      - run: node guardrails/scripts/run-evidence.mjs',
      '      - if: always()\n        run: node guardrails/scripts/run-evidence.mjs'
    );
    workflow = workflow.replace(
      '      - if: always()\n        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n        with:\n          name: guardrails-lean-report',
      '      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n        with:\n          name: guardrails-lean-report'
    );
    workflow = workflow.replace(
      '          name: guardrails-lean-report\n          path: guardrails/reports/lean/summary.json\n          if-no-files-found: error',
      '          name: guardrails-lean-report\n          path: guardrails/reports/lean/summary.json\n          if-no-files-found: ignore'
    );
    writeFileSync(workflowPath, workflow, 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('workflow job guardrails-evidence step missing always condition: run: node guardrails/scripts/run-chaos.mjs'), true);
    assert.equal(result.violations.includes('workflow job guardrails-evidence step missing always condition: run: node rust-provider/scripts/run-provider-chaos.mjs'), true);
    assert.equal(result.violations.includes('workflow job guardrails-evidence run-evidence must not be conditional'), true);
    assert.equal(result.violations.some((item) => item.includes('workflow job guardrails-evidence upload missing always condition')), true);
    assert.equal(result.violations.some((item) => item.includes('workflow job guardrails-evidence upload may be skipped')), true);
  });
});

test('checkTooling rejects an unavailable base ref', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const result = checkTooling(directory, { baseRef: 'missing-ref' });
    assert.equal(result.violations.includes('base ref missing-ref is not available'), true);
  });
});

test('checkTooling base-absent coverageFloor introduction passes', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const mutationPath = join(directory, 'guardrails/mutation/config.json');
    const original = readFileSync(mutationPath, 'utf8');
    const withoutCoverage = JSON.parse(original);
    delete withoutCoverage.coverageFloor;
    writeFileSync(mutationPath, JSON.stringify(withoutCoverage, null, 2) + '\n', 'utf8');
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    writeFileSync(mutationPath, original, 'utf8');
    const introduced = checkTooling(directory, { baseRef: 'HEAD' });
    assert.equal(introduced.violations.some((item) => item.includes('coverageFloor')), false);
  });
});

test('checkTooling rejects removal of coverageFloor when base already has it', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const mutationPath = join(directory, 'guardrails/mutation/config.json');
    const mutation = JSON.parse(readFileSync(mutationPath, 'utf8'));
    delete mutation.coverageFloor;
    writeFileSync(mutationPath, JSON.stringify(mutation, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('mutation coverageFloor invalid against base'), true);
  });
});
