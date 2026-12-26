import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { cliMain, findJUnitReports, parseJUnitXml, readJson, ROOT, violationsToError, writeJson } from './lib.mjs';
import { runSbtCommands } from './sbt-test.mjs';

const RUNTIME_DIR = 'guardrails/reports/fuzz/runtime';
const SUMMARY_PATH = 'guardrails/reports/fuzz/summary.json';

export function fuzzCommands(root = ROOT) {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  return config.targets.map((target) => `${target.frontend}/testOnly *${target.providers.scala.testClass}`);
}

function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

function suiteResults(reports) {
  const suites = new Map();
  for (const report of reports) {
    for (const suite of parseJUnitXml(report.xml)) {
      const current = suites.get(suite.name) ?? { tests: 0, skipped: 0, failures: 0, errors: 0 };
      current.tests += suite.tests;
      current.skipped += suite.skipped;
      current.failures += suite.failures;
      current.errors += suite.errors;
      suites.set(suite.name, current);
    }
  }
  return suites;
}

function defaultRow(frontend, status) {
  return {
    frontend,
    status,
    validInputs: 0,
    hostileInputs: 0,
    generatedInputs: 0,
    baselineInputs: 0,
    totalInputs: 0,
    nightly: false,
    seedCount: 0,
    casesPerSeed: 0
  };
}

function markerPath(root, frontend) {
  return join(root, RUNTIME_DIR, `${frontend}.json`);
}

function readMarker(root, frontend, violations) {
  const path = markerPath(root, frontend);
  if (!existsSync(path)) {
    violations.push(`missing fuzz runtime marker for ${frontend}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    violations.push(`invalid fuzz runtime marker JSON for ${frontend}`);
    return null;
  }
}

function validateMarker(target, marker, thresholds, violations) {
  const start = violations.length;
  const frontend = target.frontend;
  if (marker.version !== 1 || marker.lane !== 'fuzz') violations.push(`invalid fuzz marker metadata for ${frontend}`);
  if (marker.frontend !== frontend || marker.kind !== target.kind) violations.push(`fuzz marker identity mismatch for ${frontend}`);
  if (marker.nightly !== true) violations.push(`fuzz marker ${frontend} not in nightly mode`);
  if (!Number.isInteger(marker.seedCount) || marker.seedCount < thresholds.minNightlySeeds) violations.push(`fuzz marker ${frontend} seedCount below floor ${thresholds.minNightlySeeds}`);
  if (!Number.isInteger(marker.casesPerSeed) || marker.casesPerSeed < thresholds.minNightlyCasesPerSeed) violations.push(`fuzz marker ${frontend} casesPerSeed below floor ${thresholds.minNightlyCasesPerSeed}`);
  if (!Number.isInteger(marker.validInputs) || marker.validInputs < 1) violations.push(`fuzz marker ${frontend} has no valid inputs`);
  if (!Number.isInteger(marker.hostileInputs) || marker.hostileInputs < 1) violations.push(`fuzz marker ${frontend} has no hostile inputs`);
  for (const key of ['generatedInputs', 'baselineInputs', 'totalInputs']) {
    if (!Number.isInteger(marker[key]) || marker[key] < 0) violations.push(`fuzz marker ${frontend} ${key} invalid`);
  }
  if (Number.isInteger(marker.generatedInputs) && marker.seedCount !== undefined && marker.casesPerSeed !== undefined && marker.generatedInputs !== marker.seedCount * marker.casesPerSeed) {
    violations.push(`fuzz marker ${frontend} generatedInputs mismatch`);
  }
  const expectedTotal = (marker.validInputs ?? 0) + (marker.hostileInputs ?? 0) + (marker.generatedInputs ?? 0) + (marker.baselineInputs ?? 0);
  if (marker.totalInputs !== expectedTotal) violations.push(`fuzz marker ${frontend} totalInputs mismatch`);
  if (!Number.isInteger(marker.totalInputs) || marker.totalInputs < thresholds.minNightlyInputsPerTarget) violations.push(`fuzz marker ${frontend} totalInputs below floor ${thresholds.minNightlyInputsPerTarget}`);
  return violations.length === start;
}

function validateSuite(target, suiteMap, violations) {
  const suiteClass = target.providers.scala.suiteClass;
  const suite = suiteMap.get(suiteClass);
  if (suite === undefined) {
    violations.push(`missing JUnit suite ${suiteClass}`);
    return false;
  }
  if (suite.failures > 0 || suite.errors > 0) violations.push(`fuzz suite ${suiteClass} failures=${suite.failures} errors=${suite.errors}`);
  if (!Number.isInteger(suite.skipped) || suite.skipped < 0) violations.push(`fuzz suite ${suiteClass} invalid skipped count`);
  if (suite.tests <= suite.skipped || suite.tests - suite.skipped <= 0) violations.push(`fuzz suite ${suiteClass} executed zero tests`);
  return suite.failures === 0 && suite.errors === 0 && Number.isInteger(suite.skipped) && suite.skipped >= 0 && suite.tests > suite.skipped;
}

function rowForTarget(target, marker, valid) {
  if (marker === null) return defaultRow(target.frontend, 'missing');
  if (!valid) return defaultRow(target.frontend, 'failed');
  return {
    frontend: target.frontend,
    status: 'passed',
    validInputs: marker.validInputs,
    hostileInputs: marker.hostileInputs,
    generatedInputs: marker.generatedInputs,
    baselineInputs: marker.baselineInputs,
    totalInputs: marker.totalInputs,
    nightly: true,
    seedCount: marker.seedCount,
    casesPerSeed: marker.casesPerSeed
  };
}

export function evaluateFuzzNightly(root, config, inventory, thresholds, options = {}) {
  const violations = [];
  const reports = options.reports ?? findJUnitReports(root);
  const suites = suiteResults(reports);
  const rows = [];
  for (const target of [...(config.targets ?? [])].sort((left, right) => (left.frontend < right.frontend ? -1 : left.frontend > right.frontend ? 1 : 0))) {
    const marker = readMarker(root, target.frontend, violations);
    const markerStart = violations.length;
    if (marker !== null) {
      validateMarker(target, marker, thresholds.fuzz, violations);
      if (marker.seedCount !== config.nightlySeeds?.length) violations.push(`fuzz marker ${target.frontend} seedCount differs from nightlySeeds`);
      if (marker.casesPerSeed !== config.nightlyCasesPerSeed) violations.push(`fuzz marker ${target.frontend} casesPerSeed differs from nightlyCasesPerSeed`);
    }
    const markerValid = marker !== null && violations.length === markerStart;
    const suiteValid = validateSuite(target, suites, violations);
    rows.push(rowForTarget(target, marker, markerValid && suiteValid));
  }
  const eligible = (inventory.frontends ?? []).filter((entry) => ['source', 'bytecode'].includes(entry.category)).map((entry) => entry.id).sort();
  const eligibleSet = new Set(eligible);
  const covered = new Set(rows.filter((row) => row.status === 'passed' && eligibleSet.has(row.frontend)).map((row) => row.frontend));
  const coverage = eligible.length === 0 ? 0 : truncateOne((covered.size / eligible.length) * 100);
  const floor = thresholds.fuzz?.minCoverage ?? 100;
  if (coverage < floor) violations.push(`fuzz coverage ${coverage.toFixed(1)} below floor ${floor}`);
  const report = {
    version: 1,
    lane: 'fuzz',
    mode: 'nightly',
    status: violations.length === 0 ? 'passed' : 'failed',
    coverage,
    floor,
    eligibleFrontends: eligible.length,
    coveredFrontends: covered.size,
    targets: rows,
    violations
  };
  return { violations, report };
}

function clearRuntimeAndReports(root) {
  rmSync(join(root, RUNTIME_DIR), { recursive: true, force: true });
  for (const report of findJUnitReports(root)) rmSync(join(root, report.rel), { force: true });
}

export function runFuzzNightly(root = ROOT, options = {}) {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const commands = fuzzCommands(root);
  const run = options.runSbt ?? runSbtCommands;
  clearRuntimeAndReports(root);
  const result = run(root, commands, {
    env: { ...process.env, GUARDRAILS_FUZZ_NIGHTLY: '1' },
    timeoutMs: 7200000
  });
  const evaluated = evaluateFuzzNightly(root, config, inventory, thresholds);
  const violations = [...evaluated.violations];
  if (result.missing) violations.push('sbt command not found');
  else if (result.timedOut) violations.push('fuzz nightly sbt run timed out');
  else if (result.status !== 0) {
    violations.push(`fuzz nightly sbt run exited ${result.status}`);
    if (result.stdout) process.stderr.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  const report = { ...evaluated.report, status: violations.length === 0 ? 'passed' : 'failed', violations };
  writeJson(root, SUMMARY_PATH, report);
  return { violations, report, commands };
}

cliMain(import.meta.url, () => {
  const result = runFuzzNightly(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('run-fuzz-nightly', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`fuzz nightly: ${result.report.coveredFrontends}/${result.report.eligibleFrontends} frontends, coverage ${result.report.coverage.toFixed(1)} / floor ${result.report.floor}\n`);
  return 0;
});
