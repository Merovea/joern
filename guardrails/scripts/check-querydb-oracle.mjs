import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, parseStrictJson, readText, ROOT, violationsToError } from './lib.mjs';
import { ALLOWED_EMPTY_QUERY_NAMES, REQUIRED_QUERYDB_EXPECTED_PATHS, REQUIRED_QUERYDB_FIXTURE_PATHS, REQUIRED_QUERYDB_QUERIES, REQUIRED_QUERYDB_SCANNERS, REQUIRED_TRAVERSAL_OPERATIONS } from './querydb-oracle-contracts.mjs';
import { QUERYDB_DIR, TRAVERSAL_PATH, validateQuerydbOracle } from './querydb-oracle-validation.mjs';

export { ALLOWED_EMPTY_QUERY_NAMES, REQUIRED_QUERYDB_EXPECTED_PATHS, REQUIRED_QUERYDB_FIXTURE_PATHS, REQUIRED_QUERYDB_QUERIES, REQUIRED_QUERYDB_SCANNERS, REQUIRED_TRAVERSAL_OPERATIONS };
export { validateQuerydbOracle };

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expectedKeys].sort());
}

function walkResultTree(root) {
  const files = [];
  const symlinks = [];
  const visit = (relDir) => {
    const absoluteDir = relDir === '' ? root : join(root, ...relDir.split('/'));
    const entries = readdirSync(absoluteDir, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const absolute = join(root, ...rel.split('/'));
      if (lstatSync(absolute).isSymbolicLink()) symlinks.push(rel);
      else if (lstatSync(absolute).isDirectory()) visit(rel);
      else if (lstatSync(absolute).isFile()) files.push(rel);
    }
  };
  if (lstatSync(root).isDirectory()) visit('');
  return { files: files.sort(), symlinks: symlinks.sort() };
}

function validateCandidateScanner(result, expected, id, violations) {
  const start = violations.length;
  if (!isPlainObject(result) || !fieldKeysEqual(result, ['fixtures', 'language', 'queries', 'scanner', 'version']) || result.version !== 1 || !Array.isArray(result.queries)) {
    violations.push(`querydb results invalid result ${id}`);
    return false;
  }
  if (result.scanner !== expected.scanner) violations.push(`querydb results scanner mismatch ${id}`);
  if (result.language !== expected.language) violations.push(`querydb results language mismatch ${id}`);
  if (!isDeepStrictEqual(result.fixtures, expected.fixtures)) violations.push(`querydb results fixtures mismatch ${id}`);
  const queryNames = result.queries.map((entry) => entry?.name);
  const expectedNames = expected.queries.map((entry) => entry.name);
  if (!isDeepStrictEqual(queryNames, expectedNames) || result.queries.some((entry) => !isPlainObject(entry) || !fieldKeysEqual(entry, ['evidence', 'name']) || !Array.isArray(entry.evidence))) {
    violations.push(`querydb results queries mismatch ${id}`);
    return false;
  }
  for (let index = 0; index < expected.queries.length; index += 1) {
    const expectedEntry = expected.queries[index];
    const actualEntry = result.queries[index];
    if (!isDeepStrictEqual(actualEntry.evidence, expectedEntry.evidence)) {
      violations.push(`querydb results mismatch ${id}/${expectedEntry.name}`);
    }
  }
  return violations.length === start;
}

function expectedScannerResult(root, id) {
  const rel = `${QUERYDB_DIR}/expected/${id}.json`;
  return parseStrictJson(readText(root, rel), rel, 'querydb oracle');
}

function validateTraversalResult(candidate, expected, violations) {
  if (!isPlainObject(candidate) || !fieldKeysEqual(candidate, ['cases', 'version']) || candidate.version !== 1 || !Array.isArray(candidate.cases)) {
    violations.push('querydb results invalid traversal result');
    return false;
  }
  const ids = candidate.cases.map((entry) => entry?.id);
  const expectedIds = expected.cases.map((entry) => entry.id);
  if (!isDeepStrictEqual(ids, expectedIds) || candidate.cases.some((entry) => !isPlainObject(entry) || !fieldKeysEqual(entry, ['id', 'results']) || !Array.isArray(entry.results))) {
    violations.push('querydb results traversal cases mismatch');
    return false;
  }
  let valid = true;
  for (let index = 0; index < expected.cases.length; index += 1) {
    const expectedCase = expected.cases[index];
    const actualCase = candidate.cases[index];
    if (!isDeepStrictEqual(actualCase.results, expectedCase.expected)) {
      violations.push(`querydb results traversal mismatch ${expectedCase.id}`);
      valid = false;
    }
  }
  return valid;
}

export function compareQuerydbResults(root = ROOT, resultsRoot = '') {
  const total = 38;
  const oracle = validateQuerydbOracle(root);
  if (oracle.violations.length > 0) {
    return { violations: [...oracle.violations].sort(), matched: 0, total };
  }
  let stat = null;
  try {
    stat = lstatSync(resultsRoot);
  } catch {
    stat = null;
  }
  if (stat === null || !stat.isDirectory()) {
    return { violations: ['querydb results directory missing'], matched: 0, total };
  }
  const violations = [];
  const expectedTree = [...REQUIRED_QUERYDB_SCANNERS.map((id) => `${id}.json`), 'traversal.json'];
  const expectedSet = new Set(expectedTree);
  const expectedLower = new Map(expectedTree.map((path) => [path.toLowerCase(), path]));
  const tree = walkResultTree(resultsRoot);
  const actualFiles = new Set(tree.files);
  for (const symlink of tree.symlinks) violations.push(`querydb results unexpected symlink ${symlink}`);
  for (const rel of tree.files) {
    if (expectedSet.has(rel)) continue;
    const expectedCase = expectedLower.get(rel.toLowerCase());
    if (expectedCase !== undefined && expectedCase !== rel) violations.push(`querydb results unexpected case-colliding ${rel}`);
    else violations.push(`querydb results unexpected ${rel}`);
  }
  for (const expected of [...expectedTree].sort()) {
    if (!actualFiles.has(expected)) violations.push(`querydb results missing ${expected}`);
  }
  let matched = 0;
  for (const id of REQUIRED_QUERYDB_SCANNERS) {
    const rel = `${id}.json`;
    if (!actualFiles.has(rel)) continue;
    let candidate = null;
    try {
      candidate = parseStrictJson(readFileSync(join(resultsRoot, ...rel.split('/')), 'utf8'), rel, 'querydb results');
    } catch {
      violations.push(`querydb results invalid JSON ${rel}`);
      continue;
    }
    const expected = expectedScannerResult(root, id);
    if (validateCandidateScanner(candidate, expected, id, violations)) matched += 1;
  }
  if (actualFiles.has('traversal.json')) {
    let candidate = null;
    try {
      candidate = parseStrictJson(readFileSync(join(resultsRoot, 'traversal.json'), 'utf8'), 'traversal.json', 'querydb results');
    } catch {
      violations.push('querydb results invalid JSON traversal.json');
    }
    if (candidate !== null) {
      const expectedTraversal = parseStrictJson(readText(root, TRAVERSAL_PATH), TRAVERSAL_PATH, 'querydb oracle');
      if (validateTraversalResult(candidate, expectedTraversal, violations)) matched += 1;
    }
  }
  return { violations: [...new Set(violations)].sort(), matched, total };
}

function parseArguments(args) {
  if (args.length === 0) return { mode: 'oracle' };
  if (args.length === 2 && args[0] === '--candidate-results' && args[1] !== '' && !args[1].startsWith('--')) return { mode: 'candidate', resultsRoot: args[1] };
  return null;
}

cliMain(import.meta.url, (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) {
    process.stderr.write('usage: check-querydb-oracle.mjs [--candidate-results <dir>]\n');
    return 2;
  }
  if (parsed.mode === 'candidate') {
    const result = compareQuerydbResults(ROOT, parsed.resultsRoot);
    if (result.violations.length > 0) {
      process.stderr.write(`${violationsToError('check-querydb-oracle', result.violations).message}\n`);
      return 1;
    }
    if (result.matched !== result.total) return 1;
    process.stdout.write(`querydb results: ${result.matched}/${result.total} result files matched\n`);
    return 0;
  }
  const result = validateQuerydbOracle(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-querydb-oracle', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`querydb oracle: ${REQUIRED_QUERYDB_SCANNERS.length} scanners, ${result.fixtureCount} fixtures, ${result.queryCount} queries, ${result.traversalCaseCount} traversal cases valid\n`);
  return 0;
});
