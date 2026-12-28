import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import process from 'node:process';
import {
  ROOT,
  cliMain,
  findJUnitReports,
  parseJUnitXml,
  parseStrictJson,
  toPosix,
  violationsToError
} from './lib.mjs';
import { runSbtCommands } from './sbt-test.mjs';

const CHAOS_TIMEOUT_MS = 900000;
const CHAOS_ABSOLUTE_FLOORS = { minHandlers: 14, minScenarios: 14, minRuntimeScenarios: 14, minCoverage: 100 };

export function chaosCommands(config) {
  const unique = new Map();
  for (const scenario of config.scenarios ?? []) {
    const scala = scenario.providers?.scala;
    if (scala === undefined) continue;
    const key = `${scala.module}\u0000${scala.suiteClass}`;
    if (!unique.has(key)) unique.set(key, { module: scala.module, testOnly: scala.suiteClass });
  }
  return [...unique.values()].sort((left, right) => {
    if (left.module !== right.module) return left.module < right.module ? -1 : 1;
    return left.testOnly < right.testOnly ? -1 : left.testOnly > right.testOnly ? 1 : 0;
  });
}

function truncateOne(value) {
  return Math.floor(value * 10) / 10;
}

function writeSummary(root, summary) {
  const directory = join(root, 'guardrails/reports/chaos');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

function clearDirectory(directory) {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
}

function targetSuiteNames(config) {
  return new Set((config.scenarios ?? []).map((scenario) => scenario.providers?.scala?.suiteClass).filter((name) => typeof name === 'string'));
}

function targetReportFiles(root, suites) {
  const reports = findJUnitReports(root);
  return reports.filter((report) => parseJUnitXml(report.xml).some((suite) => suites.has(suite.name)));
}

function markerViolationFor(root, scenario, violations) {
  const markerRelative = `guardrails/reports/chaos/runtime/${scenario.id}.json`;
  const markerPath = join(root, markerRelative);
  if (!existsSync(markerPath)) {
    violations.push(`missing chaos runtime marker for ${scenario.id}`);
    return 'missing';
  }
  let marker;
  try {
    marker = parseStrictJson(readFileSync(markerPath, 'utf8'), markerRelative, { errorLabel: 'chaos runtime marker invalid JSON' });
  } catch {
    violations.push(`invalid chaos runtime marker JSON for ${scenario.id}`);
    return 'failed';
  }
  const expectedKeys = ['version', 'lane', 'scenario', 'dependency', 'handler', 'testClass', 'testName'];
  const scala = scenario.providers?.scala ?? {};
  const valid =
    marker !== null && typeof marker === 'object' && !Array.isArray(marker) &&
    JSON.stringify(Object.keys(marker)) === JSON.stringify(expectedKeys) &&
    marker.version === 1 && marker.lane === 'chaos' &&
    marker.scenario === scenario.id && marker.dependency === scenario.dependency &&
    marker.handler === scenario.handler && marker.testClass === scala.testClass &&
    marker.testName === scala.testName;
  if (!valid) {
    violations.push(`chaos marker ${scenario.id} metadata mismatch`);
    return 'failed';
  }
  return 'passed';
}

function collectSuiteResults(reports, suites) {
  const suiteByName = new Map();
  for (const report of reports) {
    for (const suite of parseJUnitXml(report.xml)) {
      if (!suites.has(suite.name)) continue;
      const previous = suiteByName.get(suite.name) ?? { tests: 0, skipped: 0, failures: 0, errors: 0 };
      previous.tests += suite.tests;
      previous.skipped += suite.skipped;
      previous.failures += suite.failures;
      previous.errors += suite.errors;
      suiteByName.set(suite.name, previous);
    }
  }
  return suiteByName;
}

function suiteRowFor(suiteClass, actual, floorEntry, violations) {
  const requiredMinTests = suiteClass.endsWith('FaultInjectionTests') ? 2 : 1;
  const floorValid = floorEntry !== null && typeof floorEntry === 'object' && !Array.isArray(floorEntry) &&
    Number.isInteger(floorEntry.minTests) && floorEntry.minTests >= requiredMinTests &&
    floorEntry.maxSkipped === 0;
  if (!floorValid) violations.push(`chaos suite floor missing ${suiteClass}`);
  const minTests = floorValid ? floorEntry.minTests : 0;
  const maxSkipped = floorValid ? floorEntry.maxSkipped : 0;
  if (actual === undefined) {
    violations.push(`missing JUnit suite ${suiteClass}`);
    return { suiteClass, tests: 0, skipped: 0, failures: 0, errors: 0, minTests, maxSkipped, status: 'missing' };
  }
  let suitePassed = floorValid;
  if (actual.failures > 0 || actual.errors > 0) {
    violations.push(`chaos suite ${suiteClass} failures=${actual.failures} errors=${actual.errors}`);
    suitePassed = false;
  }
  if (actual.tests < minTests) {
    violations.push(`chaos suite ${suiteClass} executed ${actual.tests} tests below floor ${minTests}`);
    suitePassed = false;
  }
  if (actual.skipped > maxSkipped) {
    violations.push(`chaos suite ${suiteClass} skipped ${actual.skipped} above floor ${maxSkipped}`);
    suitePassed = false;
  }
  return {
    suiteClass,
    tests: actual.tests,
    skipped: actual.skipped,
    failures: actual.failures,
    errors: actual.errors,
    minTests,
    maxSkipped,
    status: suitePassed ? 'passed' : 'failed'
  };
}

function evaluateSuiteRows(root, suites, thresholds, violations) {
  const suiteByName = collectSuiteResults(findJUnitReports(root), suites);
  const suiteFloors = thresholds?.testExecuted?.suites;
  const validFloors = suiteFloors !== null && typeof suiteFloors === 'object' && !Array.isArray(suiteFloors) ? suiteFloors : {};
  return [...suites]
    .sort()
    .map((suiteClass) => suiteRowFor(suiteClass, suiteByName.get(suiteClass), validFloors[suiteClass], violations));
}

function evaluateScenarioRows(root, config, suiteStatus, violations) {
  return (config.scenarios ?? [])
    .map((scenario) => {
      const suiteClass = scenario.providers?.scala?.suiteClass;
      const markerStatus = markerViolationFor(root, scenario, violations);
      const suiteState = suiteStatus.get(suiteClass) ?? 'missing';
      let status = 'failed';
      if (markerStatus === 'missing') status = 'missing';
      else if (markerStatus === 'passed' && suiteState === 'passed') status = 'passed';
      return { id: scenario.id, dependency: scenario.dependency, handler: scenario.handler, suiteClass, status };
    })
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function copyTargetReports(root, suites, junitCopyDir) {
  const copiedJunit = [];
  for (const report of targetReportFiles(root, suites)) {
    const target = join(junitCopyDir, basename(report.rel));
    writeFileSync(target, report.xml, 'utf8');
    copiedJunit.push(toPosix(relative(root, target)));
  }
  return copiedJunit.sort();
}

function runUncachedSuites(root, commands, options, violations) {
  const runner = options.runSbtCommands ?? runSbtCommands;
  const runCommands = commands.map((command) => `${command.module}/testOnly ${command.testOnly}`);
  const result = runner(root, runCommands, {
    uncached: true,
    timeoutMs: options.timeoutMs ?? CHAOS_TIMEOUT_MS,
    env: options.env
  });
  if (result.missing) violations.push('sbt command not found');
  else if (result.timedOut) violations.push('chaos runtime sbt run timed out');
  else if (result.status !== 0) violations.push(`chaos runtime sbt run exited ${result.status}`);
  return result;
}

function chaosThresholdFloor(thresholds, key, violations) {
  const value = thresholds?.chaos?.[key];
  if (!Number.isInteger(value) || value < CHAOS_ABSOLUTE_FLOORS[key]) {
    violations.push(`thresholds.chaos.${key} invalid`);
    return null;
  }
  return value;
}

export function evaluateChaos(root, config, thresholds, options = {}) {
  const violations = [];
  const minHandlers = chaosThresholdFloor(thresholds, 'minHandlers', violations);
  const minScenarios = chaosThresholdFloor(thresholds, 'minScenarios', violations);
  const minRuntimeScenarios = chaosThresholdFloor(thresholds, 'minRuntimeScenarios', violations);
  const configuredCoverageFloor = chaosThresholdFloor(thresholds, 'minCoverage', violations);
  const floor = configuredCoverageFloor ?? 100;
  const handlerCount = Array.isArray(config.handlers) ? config.handlers.length : 0;
  const scenarioCount = Array.isArray(config.scenarios) ? config.scenarios.length : 0;
  if (minHandlers !== null && handlerCount < minHandlers) violations.push(`chaos handlers ${handlerCount} below floor ${minHandlers}`);
  if (minScenarios !== null && scenarioCount < minScenarios) violations.push(`chaos scenarios ${scenarioCount} below floor ${minScenarios}`);
  const suites = targetSuiteNames(config);
  const runtimeDir = join(root, 'guardrails/reports/chaos/runtime');
  rmSync(runtimeDir, { recursive: true, force: true });
  const junitCopyDir = join(root, 'guardrails/reports/chaos/junit');
  clearDirectory(junitCopyDir);
  for (const report of targetReportFiles(root, suites)) rmSync(join(root, report.rel), { force: true });
  runUncachedSuites(root, chaosCommands(config), options, violations);
  const suiteRows = evaluateSuiteRows(root, suites, thresholds, violations);
  const suiteStatus = new Map(suiteRows.map((row) => [row.suiteClass, row.status]));
  const scenarioRows = evaluateScenarioRows(root, config, suiteStatus, violations);
  const copiedJunit = copyTargetReports(root, suites, junitCopyDir);
  const totalScenarios = scenarioRows.length;
  const coveredScenarios = scenarioRows.filter((row) => row.status === 'passed').length;
  const coverage = totalScenarios === 0 ? 0 : truncateOne((coveredScenarios / totalScenarios) * 100);
  if (minRuntimeScenarios !== null && coveredScenarios < minRuntimeScenarios) {
    violations.push(`chaos runtime scenarios ${coveredScenarios} below floor ${minRuntimeScenarios}`);
  }
  if (coverage < floor) violations.push(`chaos coverage ${coverage.toFixed(1)} below floor ${floor}`);
  const uniqueViolations = [...new Set(violations)].sort();
  const summary = {
    version: 1,
    lane: 'chaos',
    status: uniqueViolations.length === 0 ? 'passed' : 'failed',
    coverage,
    floor,
    expectedScenarios: scenarioCount,
    coveredScenarios,
    suites: suiteRows,
    scenarios: scenarioRows,
    junit: copiedJunit,
    violations: uniqueViolations
  };
  writeSummary(root, summary);
  return { summary, violations: uniqueViolations };
}

function readChaosConfigFile(root, relativePath, label, violations, options = {}) {
  try {
    return parseStrictJson(readFileSync(join(root, relativePath), 'utf8'), relativePath, {
      allowFloats: options.allowFloats === true,
      errorLabel: `chaos ${label} invalid JSON`
    });
  } catch {
    violations.push(`chaos ${label} invalid`);
    return null;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validChaosConfig(config) {
  if (!isPlainObject(config) || config.version !== 1 || !Array.isArray(config.handlers) || !Array.isArray(config.scenarios)) return false;
  const handlerIds = new Set();
  for (const handler of config.handlers) {
    if (!isPlainObject(handler) || typeof handler.id !== 'string' || handler.id === '' ||
      typeof handler.description !== 'string' || handler.description === '' || handlerIds.has(handler.id)) return false;
    handlerIds.add(handler.id);
  }
  const scenarioIds = new Set();
  for (const scenario of config.scenarios) {
    if (!isPlainObject(scenario) || typeof scenario.id !== 'string' || scenario.id === '' || scenarioIds.has(scenario.id)) return false;
    scenarioIds.add(scenario.id);
    if (typeof scenario.dependency !== 'string' || scenario.dependency === '' ||
      typeof scenario.handler !== 'string' || !handlerIds.has(scenario.handler)) return false;
    const scala = isPlainObject(scenario.providers) && isPlainObject(scenario.providers.scala) ? scenario.providers.scala : null;
    if (scala === null) return false;
    if (['module', 'suiteClass', 'testClass', 'testName'].some((field) => typeof scala[field] !== 'string' || scala[field] === '')) return false;
  }
  return true;
}

function validChaosThresholds(thresholds) {
  if (!isPlainObject(thresholds) || !isPlainObject(thresholds.chaos)) return false;
  const requiredChaosKeys = Object.keys(CHAOS_ABSOLUTE_FLOORS);
  if (requiredChaosKeys.some((key) => !Number.isInteger(thresholds.chaos[key]) || thresholds.chaos[key] < CHAOS_ABSOLUTE_FLOORS[key])) return false;
  if (!isPlainObject(thresholds.testExecuted) || !isPlainObject(thresholds.testExecuted.suites)) return false;
  return Object.values(thresholds.testExecuted.suites).every((entry) =>
    isPlainObject(entry) && Number.isInteger(entry.minTests) && entry.minTests >= 0 &&
    Number.isInteger(entry.maxSkipped) && entry.maxSkipped >= 0);
}

function failedChaosRun(root, config, thresholds, violations) {
  const uniqueViolations = [...new Set(violations)].sort();
  const configuredFloor = thresholds?.chaos?.minCoverage;
  const summary = {
    version: 1,
    lane: 'chaos',
    status: 'failed',
    coverage: 0,
    floor: Number.isInteger(configuredFloor) ? configuredFloor : 100,
    expectedScenarios: Array.isArray(config?.scenarios) ? config.scenarios.length : 0,
    coveredScenarios: 0,
    suites: [],
    scenarios: [],
    junit: [],
    violations: uniqueViolations
  };
  writeSummary(root, summary);
  return { summary, violations: uniqueViolations };
}

export function runChaos(root = ROOT, options = {}) {
  const violations = [];
  const config = readChaosConfigFile(root, 'guardrails/chaos/scenarios.json', 'config', violations);
  const thresholds = readChaosConfigFile(root, 'guardrails/thresholds.json', 'thresholds', violations, { allowFloats: true });
  const configValid = config !== null && validChaosConfig(config);
  if (config !== null && !configValid) violations.push('chaos config invalid');
  const thresholdsValid = thresholds !== null && validChaosThresholds(thresholds);
  if (thresholds !== null && !thresholdsValid) violations.push('chaos thresholds invalid');
  if (!configValid || !thresholdsValid) return failedChaosRun(root, config, thresholds, violations);
  try {
    return evaluateChaos(root, config, thresholds, options);
  } catch {
    violations.push('chaos runtime evaluation failed');
    return failedChaosRun(root, config, thresholds, violations);
  }
}

cliMain(import.meta.url, () => {
  const result = runChaos(ROOT);
  if (result.summary.violations.length > 0) {
    process.stderr.write(`${violationsToError('chaos runtime', result.summary.violations).message}\n`);
    return 1;
  }
  process.stdout.write(
    `chaos: ${result.summary.coveredScenarios}/${result.summary.expectedScenarios} scenarios, coverage ${result.summary.coverage.toFixed(1)} / floor ${result.summary.floor}\n`
  );
  return 0;
});
