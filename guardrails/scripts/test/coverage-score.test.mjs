import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { coverageScoreEntry, runFastChecks } from '../check-all.mjs';
import {
  ABSOLUTE_FLOORS,
  MIN_CATEGORY_FLOOR,
  evaluateCategory,
  evaluateCoverageScore,
  selectMinimum,
  truncateOne,
  validateAbsoluteFloors,
  validateFloors,
  writeCoverageSummary
} from '../check-coverage-score.mjs';
import { withTemp } from './helpers.mjs';

test('guardrail coverage score passes with measured repository floors', () => {
  const result = evaluateCoverageScore(ROOT);
  assert.deepEqual(result.violations, []);
  const summary = result.summary;
  assert.equal(summary.status, 'passed');
  assert.equal(summary.minScore, 95.4);
  assert.equal(summary.minCategory, 'cliProbes');
  assert.equal(summary.minFloor, 95.4);
  assert.equal(summary.average, 99.6);
  assert.equal(summary.uncoveredCount, 2);
  assert.equal(summary.debt.length, 2);
  assert.deepEqual(summary.debt, [...new Set(summary.debt)].sort());
  const byId = Object.fromEntries(summary.categories.map((entry) => [entry.id, entry]));
  const expected = {
    projects: [24, 24],
    testFiles: [891, 892],
    guardrailTests: [25, 25],
    behaviorFrontends: [13, 13],
    portOracle: [12, 12],
    serializationFormats: [8, 8],
    consoleContracts: [8, 8],
    fuzzFrontends: [13, 13],
    cliProbes: [21, 22],
    querydbScanners: [37, 37],
    closures: [39, 39],
    ontology: [27, 27],
    requiredDeepChecks: [6, 6]
  };
  for (const [id, [covered, total]] of Object.entries(expected)) {
    assert.equal(byId[id].covered, covered);
    assert.equal(byId[id].total, total);
  }
});

test('truncation and exact category comparisons match the floor rule', () => {
  assert.equal(truncateOne((21 / 22) * 100), 95.4);
  assert.equal(truncateOne((886 / 887) * 100), 99.8);
  const violations = [];
  const passing = evaluateCategory('cliProbes', { covered: 21, total: 22, uncovered: ['b', 'a'] }, 95.4, violations);
  assert.deepEqual(violations, []);
  assert.deepEqual(passing.summary.uncovered, ['a', 'b']);
  const failing = [];
  evaluateCategory('querydbScanners', { covered: 36, total: 37, uncovered: [] }, 100, failing);
  assert.equal(failing.some((item) => item.includes('below floor 100.0')), true);
});

test('validateFloors rejects missing, lowered and extra category floors', () => {
  const violations = [];
  const floors = validateFloors({ coverageScore: { categories: { projects: 99, querydbScanners: 70, extra: 100 } } }, violations);
  assert.equal(violations.some((item) => item.includes('projects must be >= 100')), true);
  assert.equal(violations.some((item) => item.includes('querydbScanners must be >= 100')), true);
  assert.equal(violations.some((item) => item.includes('unknown category extra')), true);
  assert.equal(violations.some((item) => item.includes('testFiles') && item.includes('missing')), true);
  assert.equal(floors.projects, 100);
});

test('selectMinimum uses canonical first-category tie breaking', () => {
  const categories = [{ id: 'projects' }, { id: 'testFiles' }];
  assert.equal(selectMinimum(categories, { projects: 50, testFiles: 50 }).id, 'projects');
  assert.equal(selectMinimum(categories, { projects: 50, testFiles: 40 }).id, 'testFiles');
});

test('zero denominator and missing categories fail closed', () => {
  const violations = [];
  const result = evaluateCategory('behaviorFrontends', { covered: 0, total: 0, uncovered: [] }, 100, violations);
  assert.equal(result.summary.score, 0);
  assert.equal(violations.some((item) => item.includes('zero denominator')), true);
  const missing = [];
  validateFloors({ coverageScore: {} }, missing);
  assert.equal(missing.includes('thresholds.coverageScore.categories missing'), true);
});

test('covered additions do not prevent a later uncovered addition from failing', () => {
  const first = [];
  evaluateCategory('querydbScanners', { covered: 38, total: 38, uncovered: [] }, 100, first);
  assert.deepEqual(first, []);
  const second = [];
  evaluateCategory('querydbScanners', { covered: 38, total: 39, uncovered: ['new-scanner'] }, 100, second);
  assert.equal(second.some((item) => item.includes('below floor 100.0')), true);
});

test('writeCoverageSummary writes deterministic JSON at the report path', () => {
  withTemp((directory) => {
    const summary = { version: 1, status: 'failed', violations: ['sample violation'] };
    writeCoverageSummary(directory, summary);
    const path = join(directory, 'guardrails/reports/coverage-score/summary.json');
    assert.equal(existsSync(path), true);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), summary);
    assert.equal(readFileSync(path, 'utf8').endsWith('\n'), true);
  });
});

test('coverageScoreEntry writes the failure summary before returning violations', () => {
  withTemp((directory) => {
    const result = coverageScoreEntry(directory, () => ({ violations: ['forced failure'], summary: { version: 1, status: 'failed', violations: ['forced failure'] } }));
    assert.deepEqual(result.violations, ['forced failure']);
    const path = join(directory, 'guardrails/reports/coverage-score/summary.json');
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), result.summary);
  });
});

test('standalone coverage-score CLI prints headline and canonical category lines', () => {
  const result = runProcess(process.execPath, ['guardrails/scripts/check-coverage-score.mjs'], { cwd: ROOT, timeoutMs: 120000 });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes('guardrail coverage: min 95.4 (cliProbes) / floor 95.4, average 99.6, uncovered 2'), true);
  assert.equal(result.stdout.includes('  querydbScanners: 37/37 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  testFiles: 891/892 99.8 / floor 99.8'), true);
  assert.equal(result.stdout.includes('  cliProbes: 21/22 95.4 / floor 95.4'), true);
  assert.equal(result.stdout.includes('  portOracle: 12/12 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  serializationFormats: 8/8 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  consoleContracts: 8/8 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  guardrailTests: 25/25 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  closures: 39/39 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  ontology: 27/27 100.0 / floor 100.0'), true);
  assert.equal(result.stdout.includes('  projects: 24/24 100.0 / floor 100.0'), true);
});

test('category floor invariant requires every absolute and configured floor at least 95', () => {
  assert.equal(MIN_CATEGORY_FLOOR, 95);
  assert.equal(Object.keys(ABSOLUTE_FLOORS).length, 13);
  for (const floor of Object.values(ABSOLUTE_FLOORS)) assert.equal(floor >= 95, true);
  const thresholds = JSON.parse(readFileSync(join(ROOT, 'guardrails/thresholds.json'), 'utf8'));
  const configured = thresholds.coverageScore.categories;
  for (const floor of Object.values(configured)) assert.equal(floor >= 95, true);
  const absoluteViolations = [];
  validateAbsoluteFloors({ ...ABSOLUTE_FLOORS, cliProbes: 94.9 }, absoluteViolations);
  assert.equal(absoluteViolations.includes('absolute coverage floor cliProbes below minimum 95'), true);
  const floorViolations = [];
  validateFloors({ coverageScore: { categories: { ...configured, cliProbes: 94.9 } } }, floorViolations);
  assert.equal(floorViolations.some((item) => item.includes('thresholds.coverageScore.categories.cliProbes must be >= 95.4')), true);
  const evaluated = evaluateCoverageScore(ROOT);
  assert.deepEqual(evaluated.violations, []);
  for (const category of evaluated.summary.categories) assert.equal(category.score >= 95.4, true);
});

test('runFastChecks evaluates coverage-score and writes the summary artifact', () => {
  const results = runFastChecks(ROOT);
  assert.equal(results.length, 20);
  assert.equal(results.some((entry) => entry.name === 'lean'), true);
  const coverage = results.find((entry) => entry.name === 'coverage-score');
  assert.deepEqual(coverage.violations, []);
  assert.equal(coverage.summary.status, 'passed');
  const path = join(ROOT, 'guardrails/reports/coverage-score/summary.json');
  assert.equal(existsSync(path), true);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), coverage.summary);
});
