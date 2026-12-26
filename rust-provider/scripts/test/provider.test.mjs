import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { ROOT, readJson, runProcess } from '../../../guardrails/scripts/lib.mjs';
import { checkProvider } from '../check-provider.mjs';
import { evaluateProviderPullRequest } from '../merge-gate.mjs';
import { providerRequiredChecks } from '../provider-lib.mjs';

function copyRelative(temp, relative) {
  cpSync(join(ROOT, relative), join(temp, relative), { recursive: true });
}

function withProviderTree(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'rust-provider-test-'));
  try {
    for (const relative of [
      'rust-provider/guardrails',
      'rust-provider/scripts',
      'rust-provider/crates',
      '.github/workflows/rust-provider.yml',
      '.github/workflows/rust-provider-deep.yml',
      'guardrails/contracts/port/config.json',
      'guardrails/scripts/check-port-parity.mjs',
      'guardrails/scripts/tlc.json'
    ]) {
      copyRelative(directory, relative);
    }
    callback(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function mutateJson(temp, relative, mutate) {
  const path = join(temp, ...relative.split('/'));
  const value = JSON.parse(readFileSync(path, 'utf8'));
  mutate(value);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

test('checkProvider passes repository provider config and workflows', () => {
  const result = checkProvider(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.summary.status, 'passed');
  assert.equal(result.summary.checks, 13);
  assert.equal(result.summary.lanes, 6);
});

test('checkProvider rejects partition mapping and lane floor drift', () => {
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/provider.json', (config) => {
      config.checks[0].displayName = 'wrong display name';
    });
    assert.equal(checkProvider(temp).violations.some((item) => item.includes('provider config check mapping invalid')), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/model/config.json', (config) => {
      config.floors.minTransitions = 8;
    });
    assert.equal(checkProvider(temp).violations.includes('provider model floor minTransitions invalid'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/mutation/config.json', (config) => {
      config.floor = 50;
    });
    assert.equal(checkProvider(temp).violations.includes('provider mutation config invalid'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/provider.json', (config) => {
      config.lanes.model.tlcCache = 'guardrails/.cache/tlc/wrong.jar';
    });
    assert.equal(checkProvider(temp).violations.includes('provider model tlcCache invalid'), true);
  });
});

test('checkProvider rejects fake skipped unpinned and artifact dropping workflows', () => {
  withProviderTree((temp) => {
    const workflowPath = join(temp, '.github/workflows/rust-provider.yml');
    let workflow = readFileSync(workflowPath, 'utf8');
    workflow = workflow.replace('node rust-provider/scripts/check-provider.mjs', 'echo fake');
    workflow = workflow.replace('      - run: node guardrails/scripts/check-port-oracle.mjs', '      - run: node guardrails/scripts/check-port-oracle.mjs\n        continue-on-error: true');
    workflow = workflow.replace('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout@main');
    workflow = workflow.replace('path: rust-provider/target/reports/fast/summary.json', 'path: rust-provider/target/reports/wrong.json');
    writeFileSync(workflowPath, workflow, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.some((item) => item.includes('has fake command echo fake')), true);
    assert.equal(violations.some((item) => item.includes('allows continue-on-error')), true);
    assert.equal(violations.some((item) => item.includes('action is not pinned')), true);
    assert.equal(violations.some((item) => item.includes('missing snippet path: rust-provider/target/reports/fast/summary.json')), true);
  });
});

test('checkProvider rejects invalid evidence mutation fuzz dst and model lane configs', () => {
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/evidence-lane.json', (config) => {
      config.suites[0].requiredTests[1] = 'missing_decoy_test';
    });
    assert.equal(checkProvider(temp).violations.includes('provider evidence required test missing missing_decoy_test'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/mutation/config.json', (config) => {
      config.requiredKilled = [config.requiredKilled[0]];
    });
    assert.equal(checkProvider(temp).violations.includes('provider mutation requiredKilled invalid'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/fuzz/config.json', (config) => {
      config.maxInputBytes = 9000;
    });
    assert.equal(checkProvider(temp).violations.includes('provider fuzz config invalid'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/dst/config.json', (config) => {
      config.floors.minCoverage = 90;
    });
    assert.equal(checkProvider(temp).violations.includes('provider dst floor minCoverage invalid'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/model/config.json', (config) => {
      config.floors.minCoverage = 99;
    });
    assert.equal(checkProvider(temp).violations.includes('provider model floor minCoverage invalid'), true);
  });
});

test('provider merge gate evaluates mapped checks through shared pull request logic', () => {
  const provider = readJson(ROOT, 'rust-provider/guardrails/provider.json');
  const checks = providerRequiredChecks(provider);
  assert.equal(checks.length, 13);
  const rollup = checks.map((name) => ({ __typename: 'StatusContext', name, state: 'SUCCESS' }));
  const passing = evaluateProviderPullRequest(provider, { state: 'OPEN', mergeable: 'MERGEABLE', statusCheckRollup: rollup });
  assert.equal(passing.ok, true);
  const missing = evaluateProviderPullRequest(provider, { state: 'OPEN', mergeable: 'MERGEABLE', statusCheckRollup: rollup.slice(1) });
  assert.equal(missing.ok, false);
  assert.equal(missing.violations.includes(`required check ${checks[0]} is missing`), true);
  const failedRollup = rollup.map((entry, index) => (index === 2 ? { ...entry, state: 'FAILURE' } : entry));
  const failing = evaluateProviderPullRequest(provider, { state: 'OPEN', mergeable: 'MERGEABLE', statusCheckRollup: failedRollup });
  assert.equal(failing.ok, false);
  assert.equal(failing.violations.includes(`check ${checks[2]} is FAILURE`), true);
  const directory = mkdtempSync(join(tmpdir(), 'rust-provider-merge-'));
  try {
    const fixture = join(directory, 'pr.json');
    writeFileSync(fixture, JSON.stringify({ state: 'OPEN', mergeable: 'MERGEABLE', statusCheckRollup: rollup }), 'utf8');
    const result = runProcess(process.execPath, ['rust-provider/scripts/merge-gate.mjs', '--fixture', fixture], { cwd: ROOT, timeoutMs: 60000 });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.includes('provider merge gate: all required provider checks are green'), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
