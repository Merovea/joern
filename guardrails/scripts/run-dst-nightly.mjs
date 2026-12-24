import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { cliMain, findJUnitReports, parseJUnitXml, readJson, ROOT, violationsToError, writeJson } from './lib.mjs';
import { runSbtCommands } from './sbt-test.mjs';

const RUNTIME_DIR = 'guardrails/reports/dst/runtime';
const SUMMARY_PATH = 'guardrails/reports/dst/summary.json';

function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

function sorted(values) {
  return [...values].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function sameList(left, right) {
  return Array.isArray(left) && JSON.stringify(left) === JSON.stringify(right);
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

function readMarker(root, scenario, violations) {
  const path = join(root, RUNTIME_DIR, `${scenario.id}.json`);
  if (!existsSync(path)) {
    violations.push(`missing dst runtime marker for ${scenario.id}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    violations.push(`invalid dst runtime marker JSON for ${scenario.id}`);
    return null;
  }
}

function validateMarker(scenario, marker, nightlySeeds, violations) {
  const start = violations.length;
  if (marker.version !== 1 || marker.lane !== 'dst' || marker.scenario !== scenario.id) violations.push(`dst marker metadata invalid for ${scenario.id}`);
  if (marker.mode !== 'nightly') violations.push(`dst marker ${scenario.id} not in nightly mode`);
  if (!sameList(marker.rules, sorted(scenario.rules ?? []))) violations.push(`dst marker ${scenario.id} rules mismatch`);
  if (!sameList(marker.faults, sorted(scenario.faults ?? []))) violations.push(`dst marker ${scenario.id} faults mismatch`);
  if (scenario.usesSeeds === true) {
    if (!sameList(marker.scenarioSeeds, sorted(nightlySeeds))) violations.push(`dst marker ${scenario.id} seeds mismatch`);
  } else if (!sameList(marker.scenarioSeeds, [])) {
    violations.push(`dst marker ${scenario.id} seeds must be empty when usesSeeds is false`);
  }
  return violations.length === start;
}

function validateSuite(scenario, suites, violations) {
  const suiteClass = scenario.providers.scala.suiteClass;
  const suite = suites.get(suiteClass);
  if (suite === undefined) {
    violations.push(`missing JUnit suite ${suiteClass}`);
    return false;
  }
  if (suite.failures > 0 || suite.errors > 0) violations.push(`dst suite ${suiteClass} failures=${suite.failures} errors=${suite.errors}`);
  if (!Number.isInteger(suite.skipped) || suite.skipped < 0) violations.push(`dst suite ${suiteClass} invalid skipped count`);
  if (suite.tests <= suite.skipped || suite.tests - suite.skipped <= 0) violations.push(`dst suite ${suiteClass} executed zero tests`);
  return suite.failures === 0 && suite.errors === 0 && Number.isInteger(suite.skipped) && suite.skipped >= 0 && suite.tests > suite.skipped;
}

function scenarioRow(scenario, marker, markerValid, suiteValid, missing) {
  const status = missing ? 'missing' : markerValid && suiteValid ? 'passed' : 'failed';
  if (status !== 'passed') return { id: scenario.id, status, seeds: [], rules: [], faults: [] };
  const seeds = scenario.usesSeeds === true ? sorted(marker.scenarioSeeds) : [];
  return { id: scenario.id, status, seeds, rules: sorted(marker.rules), faults: sorted(marker.faults) };
}

export function evaluateDstNightly(root, config, thresholds, options = {}) {
  const violations = [];
  const reports = options.reports ?? findJUnitReports(root);
  const suites = suiteResults(reports);
  const ruleIds = new Set((config.rules ?? []).map((rule) => rule.id));
  const faultIds = new Set((config.faults ?? []).map((fault) => fault.id));
  const coveredRules = new Set();
  const coveredFaults = new Set();
  const rows = [];
  const scenarios = [...(config.scenarios ?? [])].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  for (const scenario of scenarios) {
    const marker = readMarker(root, scenario, violations);
    const markerStart = violations.length;
    const nightlySeeds = config.nightlySeeds ?? [];
    if (marker !== null) validateMarker(scenario, marker, nightlySeeds, violations);
    const markerValid = marker !== null && violations.length === markerStart;
    const suiteValid = validateSuite(scenario, suites, violations);
    const row = scenarioRow(scenario, marker, markerValid, suiteValid, marker === null);
    if (row.status === 'passed') {
      for (const id of row.rules) if (ruleIds.has(id)) coveredRules.add(id);
      for (const id of row.faults) if (faultIds.has(id)) coveredFaults.add(id);
    }
    rows.push(row);
  }
  const total = ruleIds.size + faultIds.size;
  const covered = coveredRules.size + coveredFaults.size;
  const coverage = total === 0 ? 0 : truncateOne((covered / total) * 100);
  const floor = thresholds.dst?.minCoverage ?? 100;
  if (total === 0) violations.push('dst coverage denominator is empty');
  if (coverage < floor) violations.push(`dst coverage ${coverage.toFixed(1)} below floor ${floor}`);
  const report = {
    version: 1,
    lane: 'dst',
    mode: 'nightly',
    status: violations.length === 0 ? 'passed' : 'failed',
    coverage,
    floor,
    rules: { covered: coveredRules.size, expected: ruleIds.size },
    faults: { covered: coveredFaults.size, expected: faultIds.size },
    scenarios: rows,
    violations
  };
  return { violations, report };
}

function clearRuntimeAndReports(root) {
  rmSync(join(root, RUNTIME_DIR), { recursive: true, force: true });
  for (const report of findJUnitReports(root)) rmSync(join(root, report.rel), { force: true });
}

function dstCommands(config) {
  return [...(config.scenarios ?? [])]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((scenario) => `${scenario.providers.scala.module}/testOnly *${scenario.providers.scala.testClass}`);
}

export function runDstNightly(root = ROOT, options = {}) {
  const config = readJson(root, 'guardrails/dst/config.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const commands = dstCommands(config);
  const run = options.runSbt ?? runSbtCommands;
  clearRuntimeAndReports(root);
  const result = run(root, commands, {
    env: { ...process.env, GUARDRAILS_DST_NIGHTLY: '1' },
    timeoutMs: 1800000
  });
  const evaluated = evaluateDstNightly(root, config, thresholds);
  const violations = [...evaluated.violations];
  if (result.missing) violations.push('sbt command not found');
  else if (result.timedOut) violations.push('dst nightly sbt run timed out');
  else if (result.status !== 0) violations.push(`dst nightly sbt run exited ${result.status}`);
  const report = { ...evaluated.report, status: violations.length === 0 ? 'passed' : 'failed', violations };
  writeJson(root, SUMMARY_PATH, report);
  return { violations, report, commands };
}

cliMain(import.meta.url, () => {
  const result = runDstNightly(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('run-dst-nightly', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`dst nightly: ${result.report.scenarios.length} scenarios, coverage ${result.report.coverage.toFixed(1)} / floor ${result.report.floor}\n`);
  return 0;
});
