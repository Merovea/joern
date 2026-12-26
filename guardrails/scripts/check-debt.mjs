import process from 'node:process';
import { cliMain, countTestsInFile, fileExists, gitFileAt, gitRefExists, readJson, ROOT, violationsToError, writeJson } from './lib.mjs';

const USAGE = 'usage: check-debt.mjs [--base-ref <ref>]';

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function entryMetadataValid(entry) {
  return typeof entry.owner === 'string' && entry.owner.length >= 8 && typeof entry.resolution === 'string' && entry.resolution.length >= 8;
}

function observedCli(inventory) {
  return (inventory.cliKnownUncovered ?? []).map((entry) => ({
    id: `cli-known-uncovered:${entry.binary}`,
    kind: 'cli-known-uncovered',
    target: entry.binary,
    owner: entry.owner,
    resolution: entry.resolution,
    missingSource: false
  }));
}

function observedQuerydb(inventory) {
  return (inventory.querydb?.knownUntested ?? []).map((entry) => ({
    id: `querydb-known-untested:${entry.scanner}`,
    kind: 'querydb-known-untested',
    target: entry.scanner,
    owner: entry.owner,
    resolution: entry.resolution,
    missingSource: false
  }));
}

function observedZeroCase(root, thresholds) {
  const entries = [];
  for (const rel of Object.keys(thresholds.testFiles ?? {}).sort(ascending)) {
    const floor = thresholds.testFiles[rel];
    if (floor?.minCases !== 0) continue;
    const exists = fileExists(root, rel);
    if (exists && countTestsInFile(root, rel) !== 0) continue;
    entries.push({
      id: `zero-case-test-file:${rel}`,
      kind: 'zero-case-test-file',
      target: rel,
      owner: floor.owner,
      resolution: floor.resolution,
      missingSource: !exists
    });
  }
  return entries;
}

export function observedDebt(root = ROOT) {
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  return [...observedCli(inventory), ...observedQuerydb(inventory), ...observedZeroCase(root, thresholds)].sort((left, right) => ascending(left.id, right.id));
}

function checkBaseRatchet(root, baseRef, thresholds, violations) {
  if (baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`debt base ref ${baseRef} is not available`);
    return;
  }
  const baseText = gitFileAt(root, baseRef, 'guardrails/thresholds.json');
  if (baseText === null) return;
  let previous;
  try {
    previous = JSON.parse(baseText);
  } catch {
    return;
  }
  const baseLimit = previous?.debt?.maxOpenDebt;
  if (!Number.isInteger(baseLimit)) return;
  const currentLimit = thresholds?.debt?.maxOpenDebt;
  if (!Object.hasOwn(thresholds?.debt ?? {}, 'maxOpenDebt')) {
    violations.push('debt maxOpenDebt removed against base');
    return;
  }
  if (Number.isInteger(currentLimit) && currentLimit > baseLimit) {
    violations.push(`debt maxOpenDebt raised against base from ${baseLimit} to ${currentLimit}`);
  }
}

export function checkDebt(root = ROOT, options = {}) {
  const violations = [];
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const observed = observedDebt(root);
  const configured = thresholds?.debt?.maxOpenDebt;
  const validConfigured = Number.isInteger(configured) && configured >= 0;
  if (!validConfigured) violations.push('debt thresholds.debt.maxOpenDebt must be non-negative integer');
  for (const entry of observed) {
    if (!entryMetadataValid(entry)) violations.push(`debt entry ${entry.id} metadata invalid`);
    if (entry.missingSource) violations.push(`debt source test file missing ${entry.target}`);
  }
  if (validConfigured && observed.length !== configured) {
    violations.push(`debt open entries ${observed.length} differ from thresholds.debt.maxOpenDebt ${configured}`);
  }
  checkBaseRatchet(root, options.baseRef ?? '', thresholds, violations);
  return {
    violations: [...new Set(violations)].sort(),
    open: observed.length,
    maxOpenDebt: validConfigured ? configured : null,
    entries: observed.map((entry) => entry.id)
  };
}

function parseArguments(args) {
  if (args.length === 0) return { baseRef: '' };
  if (args.length === 2 && args[0] === '--base-ref' && args[1] !== '' && !args[1].startsWith('--')) return { baseRef: args[1] };
  return null;
}

function writeSummary(root, result, violations) {
  writeJson(root, 'guardrails/reports/debt/summary.json', {
    version: 1,
    status: violations.length === 0 ? 'passed' : 'failed',
    open: result.open,
    maxOpenDebt: result.maxOpenDebt,
    entries: result.entries,
    violations
  });
}

cliMain(import.meta.url, (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const baseRef = parsed.baseRef === '' ? (process.env.GUARDRAILS_BASE_REF ?? '') : parsed.baseRef;
  const result = checkDebt(ROOT, { baseRef });
  writeSummary(ROOT, result, result.violations);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-debt', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`debt: ${result.open} open entries, max ${result.maxOpenDebt}\n`);
  return 0;
});
