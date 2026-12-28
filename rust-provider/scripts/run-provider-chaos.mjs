import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import {
  ROOT,
  cliMain,
  parseStrictJson,
  runProcess,
  violationsToError
} from '../../guardrails/scripts/lib.mjs';

export const PROVIDER_CHAOS_CONFIG = {
  version: 1,
  handlers: [
    { id: 'missing-source', description: 'Export source root does not exist.' },
    { id: 'corrupt-contract', description: 'A required contract JSON document is malformed.' },
    { id: 'unsafe-output', description: 'Output path is inside the candidate repository or an artifact path escapes staging.' },
    { id: 'nonempty-destination', description: 'Output destination already contains an unrelated file.' },
    { id: 'publish-io-fault', description: 'Injected file-system operation fails while publishing staged artifacts.' }
  ],
  scenarios: [
    {
      id: 'rust-export-missing-source',
      dependency: 'filesystem',
      handler: 'missing-source',
      fault: 'source root does not exist',
      expected: 'export_candidate_bundle returns an error, destination is absent, and no staging directory remains',
      providers: { rust: { testName: 'chaos_missing_source', testPath: 'rust-provider/crates/joern-provider/tests/chaos.rs', suiteClass: 'rust-provider-chaos' } }
    },
    {
      id: 'rust-export-corrupt-contract',
      dependency: 'contract',
      handler: 'corrupt-contract',
      fault: 'guardrails/contracts/cpg-schema.json contains invalid JSON',
      expected: 'export_candidate_bundle returns an error, destination is preserved or absent, and no staging directory remains',
      providers: { rust: { testName: 'chaos_corrupt_contract', testPath: 'rust-provider/crates/joern-provider/tests/chaos.rs', suiteClass: 'rust-provider-chaos' } }
    },
    {
      id: 'rust-export-unsafe-output',
      dependency: 'filesystem',
      handler: 'unsafe-output',
      fault: 'output directory is placed inside the candidate repository',
      expected: 'export_candidate_bundle rejects the output with rust provider export output must be outside candidate repo and writes no path',
      providers: { rust: { testName: 'chaos_unsafe_output', testPath: 'rust-provider/crates/joern-provider/tests/chaos.rs', suiteClass: 'rust-provider-chaos' } }
    },
    {
      id: 'rust-export-nonempty-destination',
      dependency: 'filesystem',
      handler: 'nonempty-destination',
      fault: 'destination directory contains a sentinel file',
      expected: 'export_candidate_bundle rejects with rust provider export destination not empty, preserves the sentinel, and leaves no staging directory',
      providers: { rust: { testName: 'chaos_nonempty_destination', testPath: 'rust-provider/crates/joern-provider/tests/chaos.rs', suiteClass: 'rust-provider-chaos' } }
    },
    {
      id: 'rust-publish-io-fault',
      dependency: 'publish',
      handler: 'publish-io-fault',
      fault: 'FileOps test double fails at first write, late write, cleanup, or rename/publish',
      expected: 'write_bundle_entries returns an error, destination is preserved or absent for that injection point, staging is removed, and no partial artifact or manifest remains',
      providers: { rust: { testName: 'chaos_publish_io_fault', testPath: 'rust-provider/crates/joern-provider/tests/chaos.rs', suiteClass: 'rust-provider-chaos' } }
    }
  ],
  floors: { minScenarios: 5, minCoverage: 100, minSuiteTests: 5, maxSkipped: 0 }
};

const EXPECTED_KEYS = ['version', 'handlers', 'scenarios', 'floors'];

function deepEqual(leftValue, rightValue) {
  return JSON.stringify(leftValue) === JSON.stringify(rightValue);
}

export function validateProviderChaosConfig(config) {
  const violations = [];
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return ['provider chaos config invalid'];
  if (JSON.stringify(Object.keys(config)) !== JSON.stringify(EXPECTED_KEYS)) violations.push('provider chaos config invalid');
  if (!deepEqual(config, PROVIDER_CHAOS_CONFIG)) violations.push('provider chaos config invalid');
  return [...new Set(violations)].sort();
}

function truncateOne(value) {
  return Math.floor(value * 10) / 10;
}

const PROVIDER_CHAOS_SUMMARY = 'rust-provider/target/reports/chaos/summary.json';

function writeProviderSummary(root, summary) {
  const summaryPath = join(root, ...PROVIDER_CHAOS_SUMMARY.split('/'));
  mkdirSync(dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

function observedListNames(stdout) {
  const names = [];
  for (const match of stdout.matchAll(/^(.+): test$/gm)) names.push(match[1].trim());
  return names;
}

function observedTestLines(stdout) {
  const lines = [];
  for (const match of stdout.matchAll(/^test\s+(\S+)\s+\.\.\.\s+(ok|ignored|FAILED)$/gm)) {
    lines.push({ name: match[1], status: match[2] });
  }
  return lines;
}

function markerStatusFor(root, scenario, violations) {
  const markerPath = join(root, 'rust-provider/target/reports/chaos/runtime', `${scenario.id}.json`);
  if (!existsSync(markerPath)) {
    violations.push(`missing provider chaos runtime marker for ${scenario.id}`);
    return 'missing';
  }
  let marker;
  try {
    marker = parseStrictJson(readFileSync(markerPath, 'utf8'), `marker ${scenario.id}`, { errorLabel: 'provider chaos marker invalid JSON' });
  } catch {
    violations.push(`invalid provider chaos runtime marker JSON for ${scenario.id}`);
    return 'failed';
  }
  const keys = ['version', 'lane', 'scenario', 'dependency', 'handler', 'testName', 'suiteClass'];
  const rust = scenario.providers?.rust ?? {};
  const valid =
    marker !== null && typeof marker === 'object' && !Array.isArray(marker) &&
    JSON.stringify(Object.keys(marker)) === JSON.stringify(keys) &&
    marker.version === 1 && marker.lane === 'chaos' &&
    marker.scenario === scenario.id && marker.dependency === scenario.dependency &&
    marker.handler === scenario.handler && marker.testName === rust.testName &&
    marker.suiteClass === 'rust-provider-chaos';
  if (!valid) {
    violations.push(`provider chaos marker ${scenario.id} metadata mismatch`);
    return 'failed';
  }
  return 'passed';
}

function callFailureOf(result) {
  if (result?.missing) return 'missing';
  if (result?.timedOut) return 'timedOut';
  if (result?.status !== 0) return 'exited';
  return null;
}

function activeProviderConfig(root, violations) {
  const configPath = join(root, 'rust-provider/guardrails/chaos/scenarios.json');
  let config = null;
  try {
    config = parseStrictJson(readFileSync(configPath, 'utf8'), 'provider chaos config', { errorLabel: 'provider chaos config invalid JSON' });
    violations.push(...validateProviderChaosConfig(config));
  } catch {
    violations.push('provider chaos config invalid');
  }
  return config !== null && validateProviderChaosConfig(config).length === 0 ? config : PROVIDER_CHAOS_CONFIG;
}

function runListStep(root, expectedTests, options, runner, violations, outcome) {
  const listResult = runner(
    'cargo',
    ['test', '--release', '--manifest-path', 'rust-provider/Cargo.toml', '--locked', '--test', 'chaos', '--', '--list'],
    { cwd: root, timeoutMs: options.listTimeoutMs ?? 600000, env: options.env ?? process.env }
  );
  const listFailure = callFailureOf(listResult);
  if (listFailure === 'missing') violations.push('provider chaos cargo command not found');
  else if (listFailure === 'timedOut') violations.push('provider chaos list timed out');
  else if (listFailure === 'exited') violations.push(`provider chaos list exited ${listResult.status}`);
  else {
    const listed = observedListNames(listResult.stdout ?? '').sort();
    const expectedSet = new Set(expectedTests);
    const listedSet = new Set(listed);
    let listValid = listed.length === expectedTests.length && listed.every((name, index) => name === expectedTests[index]);
    for (const name of expectedTests) {
      if (!listedSet.has(name)) {
        violations.push(`provider chaos list missing ${name}`);
        listValid = false;
      }
    }
    for (const name of listed) {
      if (!expectedSet.has(name)) {
        violations.push(`provider chaos list unexpected ${name}`);
        listValid = false;
      }
    }
    if (!listValid) violations.push('provider chaos list tests mismatch');
    outcome.listOk = listValid;
  }
  return listFailure;
}

function evaluateTestLines(testFailure, testResult, expectedTests, violations, outcome) {
  const lines = observedTestLines(testResult?.stdout ?? '');
  outcome.tests = lines.length;
  outcome.skipped = lines.filter((line) => line.status === 'ignored').length;
  outcome.failures = lines.filter((line) => line.status === 'FAILED').length;
  const okNames = lines.filter((line) => line.status === 'ok').map((line) => line.name);
  const okSet = new Set(okNames);
  if (lines.length !== 5) violations.push('provider chaos test line count mismatch');
  for (const name of expectedTests) {
    if (!okSet.has(name)) {
      const found = lines.find((line) => line.name === name);
      if (found === undefined) violations.push(`provider chaos test missing ${name}`);
      else if (found.status === 'ignored') violations.push(`provider chaos test ignored ${name}`);
      else violations.push(`provider chaos test failed ${name}`);
    }
  }
  for (const line of lines) {
    if (!expectedTests.includes(line.name)) violations.push(`provider chaos test unexpected ${line.name}`);
  }
  for (const name of okNames) {
    if (okNames.filter((entry) => entry === name).length > 1) violations.push(`provider chaos test duplicate ${name}`);
  }
  outcome.testOk = testFailure === null && lines.length === 5 &&
    lines.every((line) => line.status === 'ok' && expectedTests.includes(line.name)) &&
    expectedTests.every((name) => okSet.has(name));
  if (outcome.testOk) outcome.suiteState = 'passed';
  else if (testFailure === null) violations.push('provider chaos test output mismatch');
}

function runTestStep(root, expectedTests, options, runner, violations, outcome) {
  const testResult = runner(
    'cargo',
    ['test', '--release', '--manifest-path', 'rust-provider/Cargo.toml', '--locked', '--test', 'chaos', '--', '--test-threads=1'],
    { cwd: root, timeoutMs: options.testTimeoutMs ?? 480000, env: options.env ?? process.env }
  );
  const testFailure = callFailureOf(testResult);
  if (testFailure === 'missing') violations.push('provider chaos cargo command not found');
  else if (testFailure === 'timedOut') {
    violations.push('provider chaos test timed out');
    outcome.suiteState = 'failed';
  } else if (testFailure === 'exited') {
    violations.push(`provider chaos test exited ${testResult.status}`);
    outcome.suiteState = 'failed';
  } else {
    outcome.suiteState = 'failed';
  }
  if (testFailure === null || testFailure === 'exited' || testFailure === 'timedOut') {
    evaluateTestLines(testFailure, testResult, expectedTests, violations, outcome);
  }
}

function providerScenarioRows(root, activeConfig, outcome, violations) {
  return activeConfig.scenarios
    .map((scenario) => {
      const markerState = markerStatusFor(root, scenario, violations);
      const suitePassed = outcome.suiteState === 'passed';
      let status = 'failed';
      if (markerState === 'missing') status = 'missing';
      else if (markerState === 'passed' && suitePassed) status = 'passed';
      return {
        id: scenario.id,
        dependency: scenario.dependency,
        handler: scenario.handler,
        testName: scenario.providers.rust.testName,
        suiteClass: scenario.providers.rust.suiteClass,
        status
      };
    })
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function providerSummary(activeConfig, outcome, listFailure, scenarioRows, violations) {
  const suiteStatus = outcome.suiteState === 'passed' ? 'passed' : (listFailure === 'missing' || outcome.listOk === false ? 'missing' : 'failed');
  if (suiteStatus !== 'passed') violations.push(`provider chaos suite ${suiteStatus}`);
  const expectedScenarios = 5;
  const totalScenarios = scenarioRows.length;
  const coveredScenarios = scenarioRows.filter((row) => row.status === 'passed').length;
  const coverage = totalScenarios === 0 ? 0 : truncateOne((coveredScenarios / expectedScenarios) * 100);
  const floor = activeConfig.floors.minCoverage;
  if (coverage < floor) violations.push(`provider chaos coverage ${coverage.toFixed(1)} below floor ${floor}`);
  const uniqueViolations = [...new Set(violations)].sort();
  return {
    version: 1,
    lane: 'chaos',
    status: uniqueViolations.length === 0 ? 'passed' : 'failed',
    coverage,
    floor,
    expectedScenarios,
    coveredScenarios,
    suites: [
      {
        suiteClass: 'rust-provider-chaos',
        tests: outcome.tests,
        skipped: outcome.skipped,
        failures: outcome.failures,
        errors: outcome.errors,
        minTests: activeConfig.floors.minSuiteTests,
        maxSkipped: activeConfig.floors.maxSkipped,
        status: suiteStatus
      }
    ],
    scenarios: scenarioRows,
    violations: uniqueViolations
  };
}

export function runProviderChaos(root = ROOT, options = {}) {
  const violations = [];
  rmSync(join(root, 'rust-provider/target/reports/chaos/runtime'), { recursive: true, force: true });
  const activeConfig = activeProviderConfig(root, violations);
  const expectedTests = activeConfig.scenarios.map((scenario) => scenario.providers.rust.testName).sort();
  const outcome = {
    suiteState: 'missing',
    tests: 0,
    skipped: 0,
    failures: 0,
    errors: 0,
    listOk: false,
    testOk: false
  };
  const runner = options.runProcess ?? runProcess;
  const listFailure = runListStep(root, expectedTests, options, runner, violations, outcome);
  if (outcome.listOk) runTestStep(root, expectedTests, options, runner, violations, outcome);
  const scenarioRows = providerScenarioRows(root, activeConfig, outcome, violations);
  const summary = providerSummary(activeConfig, outcome, listFailure, scenarioRows, violations);
  writeProviderSummary(root, summary);
  return { summary, violations: summary.violations };
}

cliMain(import.meta.url, () => {
  const result = runProviderChaos(ROOT);
  if (result.summary.violations.length > 0) {
    process.stderr.write(`${violationsToError('provider chaos', result.summary.violations).message}\n`);
    return 1;
  }
  process.stdout.write(
    `provider chaos: ${result.summary.coveredScenarios}/${result.summary.expectedScenarios} scenarios, coverage ${result.summary.coverage.toFixed(1)} / floor ${result.summary.floor}\n`
  );
  return 0;
});
