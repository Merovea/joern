import process from 'node:process';
import { cliMain, readJson, ROOT, violationsToError, writeJson } from './lib.mjs';
import { checkFuzz } from './check-fuzz.mjs';
import { checkContract } from './check-contract.mjs';
import { checkInventory } from './check-inventory.mjs';
import { evaluateOntology } from './check-ontology.mjs';
import { evaluateRequiredDeepChecks } from './check-tooling.mjs';
import { checkPortOracle } from './check-port-oracle.mjs';

const CATEGORY_ORDER = [
  'projects',
  'testFiles',
  'guardrailTests',
  'behaviorFrontends',
  'portOracle',
  'serializationFormats',
  'consoleContracts',
  'fuzzFrontends',
  'cliProbes',
  'querydbScanners',
  'closures',
  'ontology',
  'requiredDeepChecks'
];

export const MIN_CATEGORY_FLOOR = 95;

export const ABSOLUTE_FLOORS = {
  projects: 100,
  testFiles: 99.8,
  guardrailTests: 100,
  behaviorFrontends: 100,
  portOracle: 100,
  serializationFormats: 100,
  consoleContracts: 100,
  fuzzFrontends: 100,
  cliProbes: 95.4,
  querydbScanners: 100,
  closures: 100,
  ontology: 100,
  requiredDeepChecks: 100
};

export function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

export function validateAbsoluteFloors(floors, violations) {
  for (const id of CATEGORY_ORDER) {
    const floor = floors?.[id];
    if (!Number.isFinite(floor) || floor < MIN_CATEGORY_FLOOR) {
      violations.push(`absolute coverage floor ${id} below minimum ${MIN_CATEGORY_FLOOR}`);
    }
  }
}

export function validateFloors(thresholds, violations) {
  validateAbsoluteFloors(ABSOLUTE_FLOORS, violations);
  const configured = thresholds.coverageScore?.categories;
  if (configured === null || typeof configured !== 'object' || Array.isArray(configured)) {
    violations.push('thresholds.coverageScore.categories missing');
    return { ...ABSOLUTE_FLOORS };
  }
  const floors = {};
  for (const id of CATEGORY_ORDER) {
    const floor = configured[id];
    if (floor === undefined) {
      violations.push(`thresholds.coverageScore.categories.${id} missing`);
      floors[id] = ABSOLUTE_FLOORS[id];
    } else if (!Number.isFinite(floor) || floor < ABSOLUTE_FLOORS[id] || floor > 100) {
      violations.push(`thresholds.coverageScore.categories.${id} must be >= ${ABSOLUTE_FLOORS[id]} and <= 100`);
      floors[id] = ABSOLUTE_FLOORS[id];
    } else floors[id] = floor;
  }
  for (const key of Object.keys(configured)) if (!CATEGORY_ORDER.includes(key)) violations.push(`thresholds.coverageScore.categories unknown category ${key}`);
  return floors;
}

export function evaluateCategory(id, surface, floor, violations) {
  const covered = surface?.covered ?? 0;
  const total = surface?.total ?? 0;
  const raw = total === 0 ? 0 : (covered / total) * 100;
  const score = truncateOne(raw);
  if (total === 0) violations.push(`guardrail coverage ${id} has zero denominator`);
  if (raw < floor) violations.push(`guardrail coverage ${id} ${score.toFixed(1)} below floor ${floor.toFixed(1)}`);
  return {
    summary: { id, covered, total, score, floor, uncovered: [...(surface?.uncovered ?? [])].sort() },
    raw
  };
}

function collectSurfaces(root) {
  const inventory = checkInventory(root, {});
  const contract = checkContract(root);
  const fuzz = checkFuzz(root);
  const ontology = evaluateOntology(root);
  const portOracle = checkPortOracle(root);
  return {
    violations: portOracle.violations,
    surfaces: {
      projects: inventory.coverage.projects,
      testFiles: inventory.coverage.testFiles,
      guardrailTests: inventory.coverage.guardrailTests,
      behaviorFrontends: contract.behaviorCoverage,
      portOracle: portOracle.coverage,
      serializationFormats: contract.serializationCoverage,
      consoleContracts: contract.consoleCoverage,
      fuzzFrontends: fuzz.coverage,
      cliProbes: contract.cliCoverage,
      querydbScanners: inventory.coverage.querydbScanners,
      closures: inventory.coverage.closures,
      ontology: ontology.coverage,
      requiredDeepChecks: evaluateRequiredDeepChecks(root)
    }
  };
}

export function selectMinimum(categories, rawById) {
  let minIndex = 0;
  for (let index = 1; index < categories.length; index += 1) {
    if (rawById[categories[index].id] < rawById[categories[minIndex].id]) minIndex = index;
  }
  return categories[minIndex];
}

export function evaluateCoverageScore(root = ROOT) {
  const violations = [];
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const floors = validateFloors(thresholds, violations);
  const collected = collectSurfaces(root);
  violations.push(...collected.violations);
  const surfaces = collected.surfaces;
  const categories = [];
  const rawById = {};
  for (const id of CATEGORY_ORDER) {
    const result = evaluateCategory(id, surfaces[id], floors[id], violations);
    categories.push(result.summary);
    rawById[id] = result.raw;
  }
  const minimum = selectMinimum(categories, rawById);
  const average = truncateOne(categories.reduce((sum, entry) => sum + rawById[entry.id], 0) / categories.length);
  const debt = [...new Set(categories.flatMap((entry) => entry.uncovered))].sort();
  const uncoveredCount = categories.reduce((sum, entry) => sum + entry.uncovered.length, 0);
  const summary = {
    version: 1,
    status: violations.length === 0 ? 'passed' : 'failed',
    minScore: minimum.score,
    minCategory: minimum.id,
    minFloor: minimum.floor,
    average,
    uncoveredCount,
    categories,
    debt,
    violations
  };
  return { violations, summary };
}

export function writeCoverageSummary(root, summary) {
  writeJson(root, 'guardrails/reports/coverage-score/summary.json', summary);
}

function printSummary(summary) {
  process.stdout.write(`guardrail coverage: min ${summary.minScore.toFixed(1)} (${summary.minCategory}) / floor ${summary.minFloor.toFixed(1)}, average ${summary.average.toFixed(1)}, uncovered ${summary.uncoveredCount}\n`);
  for (const category of summary.categories) {
    process.stdout.write(`  ${category.id}: ${category.covered}/${category.total} ${category.score.toFixed(1)} / floor ${category.floor.toFixed(1)}\n`);
  }
}

cliMain(import.meta.url, () => {
  const result = evaluateCoverageScore(ROOT);
  writeCoverageSummary(ROOT, result.summary);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-coverage-score', result.violations).message}\n`);
    return 1;
  }
  printSummary(result.summary);
  return 0;
});
