import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { ROOT, readJson, runProcess, sha256Bytes } from '../../../guardrails/scripts/lib.mjs';
import { bundleArtifacts } from '../../../guardrails/scripts/check-port-oracle.mjs';
import { exportOracleBundle, renderOracleArtifact } from '../../../guardrails/scripts/check-port-parity.mjs';
import { validateCandidateManifest } from '../run-provider-evidence.mjs';
import { checkProvider } from '../check-provider.mjs';
import { evaluateProviderPullRequest } from '../merge-gate.mjs';
import { providerRequiredChecks } from '../provider-lib.mjs';
import { PROVIDER_CHAOS_CONFIG, runProviderChaos } from '../run-provider-chaos.mjs';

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
      config.suites[0].requiredTests = [...config.suites[0].requiredTests, 'missing_decoy_test'].sort();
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


function candidateConformance(config, entries) {
  const byPath = new Map(entries.map((entry) => [entry.candidatePath, entry]));
  const renderedHash = (relative) => sha256Bytes(Buffer.from(renderOracleArtifact(ROOT, byPath.get(relative)).content, 'utf8'));
  return {
    cli: {
      runnerSha256: renderedHash('cli/check_cli_contract.py'),
      contractSha256: renderedHash('cli.json'),
      probes: config.conformance.cli.counts.probes,
      commands: config.conformance.cli.counts.commands,
      workflows: config.conformance.cli.counts.workflows
    },
    serialization: {
      runnerSha256: renderedHash('serialization/check-cli-serialization.mjs'),
      contractSha256: renderedHash('serialization/formats.json'),
      formats: config.conformance.serialization.counts.formats,
      interchangeFormats: config.conformance.serialization.counts.interchangeFormats,
      roundTrips: config.conformance.serialization.counts.roundTrips
    }
  };
}

test('checkProvider rejects missing workflow path filters for bundle inputs and validators', () => {
  withProviderTree((temp) => {
    const neutralPath = join(temp, '.github/workflows/rust-provider.yml');
    const deepPath = join(temp, '.github/workflows/rust-provider-deep.yml');
    const neutral = readFileSync(neutralPath, 'utf8').replace('      - "guardrails/**"\n', '');
    const deep = readFileSync(deepPath, 'utf8').replace('      - "docs/guardrails/**"\n', '');
    writeFileSync(neutralPath, neutral, 'utf8');
    writeFileSync(deepPath, deep, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider.yml missing path filter guardrails/**'), true);
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider-deep.yml missing path filter docs/guardrails/**'), true);
  });
});

test('checkProvider validates chaos config tests runner and evidence lane closure', () => {
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/chaos/scenarios.json', (config) => {
      config.scenarios[0].handler = 'unknown-handler';
    });
    assert.equal(checkProvider(temp).violations.includes('provider chaos config invalid'), true);
  });
  withProviderTree((temp) => {
    rmSync(join(temp, 'rust-provider/crates/joern-provider/tests/chaos.rs'));
    assert.equal(checkProvider(temp).violations.includes('provider chaos tests missing'), true);
  });
  withProviderTree((temp) => {
    const testsPath = join(temp, 'rust-provider/crates/joern-provider/tests/chaos.rs');
    const source = readFileSync(testsPath, 'utf8').replace('fn chaos_missing_source', 'fn renamed_source');
    writeFileSync(testsPath, source, 'utf8');
    assert.equal(checkProvider(temp).violations.includes('provider chaos test missing chaos_missing_source'), true);
  });
  withProviderTree((temp) => {
    const runnerPath = join(temp, 'rust-provider/scripts/run-provider-chaos.mjs');
    const source = readFileSync(runnerPath, 'utf8').replaceAll('--test-threads=1', '--test-threads=4');
    writeFileSync(runnerPath, source, 'utf8');
    assert.equal(checkProvider(temp).violations.includes('provider chaos runner missing snippet --test-threads=1'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/evidence-lane.json', (config) => {
      const suite = config.suites.find((entry) => entry.id === 'provider-contract');
      suite.requiredTests = suite.requiredTests.filter((name) => name !== 'lean_observations_match_shared_contract');
    });
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider evidence required test count invalid'), true);
    assert.equal(violations.includes('provider evidence required test missing lean_observations_match_shared_contract'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/evidence-lane.json', (config) => {
      const suite = config.suites.find((entry) => entry.id === 'provider-contract');
      suite.requiredTests = suite.requiredTests.map((name) => (name === 'lean_observations_match_shared_contract' ? 'aaa_missing_test' : name)).sort();
    });
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider evidence required test missing lean_observations_match_shared_contract'), true);
    assert.equal(violations.includes('provider evidence required test missing aaa_missing_test'), true);
  });
  withProviderTree((temp) => {
    mutateJson(temp, 'rust-provider/guardrails/evidence-lane.json', (config) => {
      const suite = config.suites.find((entry) => entry.id === 'provider-contract');
      suite.requiredTests = suite.requiredTests
        .map((name) => (name === 'renders_identity_transform' ? 'rejects_unsafe_paths_and_contract_drift_legacy' : name))
        .sort();
    });
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider evidence required tests mismatch'), true);
    assert.equal(violations.includes('provider evidence required test missing renders_identity_transform'), true);
    assert.equal(violations.includes('provider evidence required test unexpected rejects_unsafe_paths_and_contract_drift_legacy'), true);
  });
});

function writeChaosMarkers(root, options = {}) {
  const runtimeDir = join(root, 'rust-provider/target/reports/chaos/runtime');
  mkdirSync(runtimeDir, { recursive: true });
  for (const scenario of PROVIDER_CHAOS_CONFIG.scenarios) {
    if (scenario.id === options.omitScenario) continue;
    const marker = {
      version: 1,
      lane: 'chaos',
      scenario: scenario.id,
      dependency: scenario.dependency,
      handler: scenario.handler,
      testName: scenario.providers.rust.testName,
      suiteClass: 'rust-provider-chaos'
    };
    const text = scenario.id === options.corruptScenario ? '{broken' : `${JSON.stringify(marker, null, 2)}\n`;
    writeFileSync(join(runtimeDir, `${scenario.id}.json`), text, 'utf8');
  }
}

function fakeChaosRunner(root, options = {}) {
  const names = PROVIDER_CHAOS_CONFIG.scenarios.map((scenario) => scenario.providers.rust.testName);
  const listLines = options.listLines ?? names.slice().sort().map((name) => `${name}: test`).join('\n');
  const testLines = options.testLines ?? names.map((name) => `test ${name} ... ok`).join('\n');
  return (command, args, processOptions) => {
    const isList = args.includes('--list');
    if (options.observed !== undefined) {
      if (isList) options.observed.list = processOptions;
      else options.observed.test = processOptions;
    }
    if (isList) {
      if (options.listFailure === 'missing') return { status: null, missing: true, stdout: '', stderr: '' };
      if (options.listFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
      if (options.listFailure === 'exited') return { status: 1, stdout: '', stderr: '' };
      return { status: 0, stdout: `${listLines}\n`, stderr: '' };
    }
    if (options.writeMarkers !== false) writeChaosMarkers(root, options);
    if (options.testFailure === 'missing') return { status: null, missing: true, stdout: '', stderr: '' };
    if (options.testFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
    return { status: options.testStatus ?? 0, stdout: `${testLines}\n`, stderr: '' };
  };
}

test('provider chaos runner fails closed for malformed config markers lines timeouts and missing cargo', () => {
  withProviderTree((temp) => {
    const configPath = join(temp, 'rust-provider/guardrails/chaos/scenarios.json');
    const originalConfig = readFileSync(configPath, 'utf8');
    const observed = {};
    const passing = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { observed }) });
    assert.equal(passing.summary.status, 'passed');
    assert.equal(passing.summary.coverage, 100);
    assert.equal(observed.list.timeoutMs, 600000);
    assert.equal(observed.test.timeoutMs, 480000);
    writeFileSync(configPath, '{broken', 'utf8');
    const malformed = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp) });
    assert.equal(malformed.summary.status, 'failed');
    assert.equal(malformed.violations.includes('provider chaos config invalid'), true);
    writeFileSync(configPath, originalConfig, 'utf8');
    const missingMarkers = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { writeMarkers: false }) });
    assert.equal(missingMarkers.summary.status, 'failed');
    assert.equal(missingMarkers.violations.includes('missing provider chaos runtime marker for rust-export-missing-source'), true);
    const corruptMarker = runProviderChaos(temp, {
      runProcess: fakeChaosRunner(temp, { corruptScenario: 'rust-export-unsafe-output' })
    });
    assert.equal(corruptMarker.summary.status, 'failed');
    assert.equal(corruptMarker.violations.includes('invalid provider chaos runtime marker JSON for rust-export-unsafe-output'), true);
    const names = PROVIDER_CHAOS_CONFIG.scenarios.map((scenario) => scenario.providers.rust.testName);
    const failedLines = names.map((name) => `test ${name} ... ${name === 'chaos_missing_source' ? 'FAILED' : 'ok'}`).join('\n');
    const failedTest = runProviderChaos(temp, {
      runProcess: fakeChaosRunner(temp, { testLines: failedLines, testStatus: 1 })
    });
    assert.equal(failedTest.summary.status, 'failed');
    assert.equal(failedTest.violations.includes('provider chaos test failed chaos_missing_source'), true);
    const ignoredLines = names.map((name) => `test ${name} ... ${name === 'chaos_missing_source' ? 'ignored' : 'ok'}`).join('\n');
    const ignored = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { testLines: ignoredLines }) });
    assert.equal(ignored.summary.status, 'failed');
    assert.equal(ignored.violations.includes('provider chaos test ignored chaos_missing_source'), true);
    const missingLines = names.slice(1).map((name) => `test ${name} ... ok`).join('\n');
    const missingLine = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { testLines: missingLines }) });
    assert.equal(missingLine.summary.status, 'failed');
    assert.equal(missingLine.violations.includes('provider chaos test line count mismatch'), true);
    assert.equal(missingLine.violations.includes('provider chaos test missing chaos_missing_source'), true);
    const extraLines = `${names.map((name) => `test ${name} ... ok`).join('\n')}\ntest chaos_extra ... ok`;
    const extraLine = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { testLines: extraLines }) });
    assert.equal(extraLine.summary.status, 'failed');
    assert.equal(extraLine.violations.includes('provider chaos test line count mismatch'), true);
    assert.equal(extraLine.violations.includes('provider chaos test unexpected chaos_extra'), true);
    const missingListCargo = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { listFailure: 'missing' }) });
    assert.equal(missingListCargo.summary.status, 'failed');
    assert.equal(missingListCargo.violations.includes('provider chaos cargo command not found'), true);
    const missingTestCargo = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { testFailure: 'missing' }) });
    assert.equal(missingTestCargo.summary.status, 'failed');
    assert.equal(missingTestCargo.violations.includes('provider chaos cargo command not found'), true);
    const listTimeout = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { listFailure: 'timedOut' }) });
    assert.equal(listTimeout.summary.status, 'failed');
    assert.equal(listTimeout.violations.includes('provider chaos list timed out'), true);
    const testTimeout = runProviderChaos(temp, { runProcess: fakeChaosRunner(temp, { testFailure: 'timedOut' }) });
    assert.equal(testTimeout.summary.status, 'failed');
    assert.equal(testTimeout.violations.includes('provider chaos test timed out'), true);
    assert.equal(JSON.parse(readFileSync(join(temp, 'rust-provider/target/reports/chaos/summary.json'), 'utf8')).status, 'failed');
  });
});

test('checkProvider validates provider workflow path filter order and lean evidence wiring', () => {
  withProviderTree((temp) => {
    const neutralPath = join(temp, '.github/workflows/rust-provider.yml');
    const deepPath = join(temp, '.github/workflows/rust-provider-deep.yml');
    const extraFilter = '      - "extra/path.txt"\n';
    const neutral = readFileSync(neutralPath, 'utf8').replace('      - "slopbuster.baseline.json"\n', `      - "slopbuster.baseline.json"\n${extraFilter}`);
    const deep = readFileSync(deepPath, 'utf8').replace('      - "slopbuster.baseline.json"\n', `      - "slopbuster.baseline.json"\n${extraFilter}`);
    writeFileSync(neutralPath, neutral, 'utf8');
    writeFileSync(deepPath, deep, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider.yml path filters mismatch'), true);
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider-deep.yml path filters mismatch'), true);
  });
  withProviderTree((temp) => {
    const neutralPath = join(temp, '.github/workflows/rust-provider.yml');
    let workflow = readFileSync(neutralPath, 'utf8');
    workflow = workflow.replace('      - "guardrails/**"\n', '');
    writeFileSync(neutralPath, workflow, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider.yml missing path filter guardrails/**'), true);
    assert.equal(violations.includes('provider workflow .github/workflows/rust-provider.yml path filters mismatch'), true);
  });
  withProviderTree((temp) => {
    const neutralPath = join(temp, '.github/workflows/rust-provider.yml');
    let workflow = readFileSync(neutralPath, 'utf8');
    workflow = workflow.replace(
      'run: node guardrails/scripts/run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json',
      'run: echo skipped-lean'
    );
    workflow = workflow.replace('timeout-minutes: 120', 'timeout-minutes: 60');
    writeFileSync(neutralPath, workflow, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.some((item) => item.includes('missing snippet node guardrails/scripts/run-lean.mjs')), true);
    assert.equal(violations.some((item) => item.includes('evidence step order invalid')), true);
    assert.equal(violations.includes('provider workflow evidence timeout must be 120'), true);
  });
  withProviderTree((temp) => {
    const neutralPath = join(temp, '.github/workflows/rust-provider.yml');
    let workflow = readFileSync(neutralPath, 'utf8');
    workflow = workflow.replace(
      '      - if: always()\n        run: node rust-provider/scripts/run-provider-chaos.mjs',
      '      - run: node rust-provider/scripts/run-provider-chaos.mjs'
    );
    workflow = workflow.replace(
      '      - run: node rust-provider/scripts/run-provider-evidence.mjs',
      '      - if: always()\n        run: node rust-provider/scripts/run-provider-evidence.mjs'
    );
    workflow = workflow.replace(
      '      - if: always()\n        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n        with:\n          name: rust-provider-lean-report',
      '      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n        with:\n          name: rust-provider-lean-report'
    );
    writeFileSync(neutralPath, workflow, 'utf8');
    const violations = checkProvider(temp).violations;
    assert.equal(violations.includes('provider workflow evidence step missing always condition: run: node rust-provider/scripts/run-provider-chaos.mjs'), true);
    assert.equal(violations.includes('provider workflow evidence run-evidence must not be conditional'), true);
    assert.equal(violations.some((item) => item.includes('provider workflow evidence upload missing always condition')), true);
  });
});

test('provider evidence manifest validation rejects missing extra partial artifacts and conformance drift', () => {
  const config = readJson(ROOT, 'guardrails/contracts/port/config.json');
  const entries = bundleArtifacts(ROOT);
  assert.equal(entries.length, 134);
  const directory = mkdtempSync(join(tmpdir(), 'rust-provider-evidence-'));
  const candidate = join(directory, 'candidate');
  try {
    const exported = exportOracleBundle(ROOT, candidate);
    assert.deepEqual(exported.violations, []);
    const artifacts = Object.fromEntries(entries.map((entry) => [entry.candidatePath, sha256Bytes(readFileSync(join(candidate, ...entry.candidatePath.split('/'))))]));
    const manifest = { artifacts, conformance: candidateConformance(config, entries) };
    const manifestPath = join(candidate, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');
    const baseline = [];
    assert.notEqual(validateCandidateManifest(candidate, entries, config, baseline), null);
    assert.deepEqual(baseline, []);
    const removedPath = entries[0].candidatePath;
    const removedFile = join(candidate, ...removedPath.split('/'));
    const removedBytes = readFileSync(removedFile);
    rmSync(removedFile);
    const missingFileViolations = [];
    validateCandidateManifest(candidate, entries, config, missingFileViolations);
    assert.equal(missingFileViolations.includes(`candidate artifact missing ${removedPath}`), true);
    writeFileSync(removedFile, removedBytes);
    const extraFile = join(candidate, 'unexpected.txt');
    writeFileSync(extraFile, 'extra', 'utf8');
    const extraFileViolations = [];
    validateCandidateManifest(candidate, entries, config, extraFileViolations);
    assert.equal(extraFileViolations.includes('candidate artifact unexpected unexpected.txt'), true);
    rmSync(extraFile);
    const partial = { ...manifest, artifacts: { ...artifacts } };
    delete partial.artifacts[removedPath];
    writeFileSync(manifestPath, JSON.stringify(partial), 'utf8');
    const partialViolations = [];
    validateCandidateManifest(candidate, entries, config, partialViolations);
    assert.equal(partialViolations.includes('candidate manifest artifact count 133 expected 134'), true);
    assert.equal(partialViolations.includes(`candidate manifest artifact missing ${removedPath}`), true);
    const extraManifest = { ...manifest, artifacts: { ...artifacts, 'unexpected.json': '0'.repeat(64) } };
    writeFileSync(manifestPath, JSON.stringify(extraManifest), 'utf8');
    const extraManifestViolations = [];
    validateCandidateManifest(candidate, entries, config, extraManifestViolations);
    assert.equal(extraManifestViolations.includes('candidate manifest artifact count 135 expected 134'), true);
    assert.equal(extraManifestViolations.includes('candidate manifest artifact unexpected unexpected.json'), true);
    const drift = { ...manifest, conformance: { ...manifest.conformance, cli: { ...manifest.conformance.cli, runnerSha256: '0'.repeat(64) } } };
    writeFileSync(manifestPath, JSON.stringify(drift), 'utf8');
    const driftViolations = [];
    validateCandidateManifest(candidate, entries, config, driftViolations);
    assert.equal(driftViolations.includes('candidate manifest conformance mismatch'), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
