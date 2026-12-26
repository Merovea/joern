import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { canonicalJson, readJson, sha256Bytes, toPosix, ROOT } from './lib.mjs';
import { isSafeRelativePath, parseStrictJson } from './check-port-parity.mjs';
import { QUERY_KEYS } from './check-contract.mjs';
import { isPlainObject, sanitizeText } from './live-differential-normalize.mjs';

export { decodeGraphson, buildGraphObservation, normalizeQueryFiles, validateQueryResult, validateLiveSnapshot } from './live-differential-normalize.mjs';
export { normalizeCliStream, normalizeCliResult, firstToken, sanitizeText } from './live-differential-normalize.mjs';
export { normalizeGraphml, normalizeNeo4jCsv } from './live-differential-serialize.mjs';
export { validateLedger, validateConfigValues, validateLiveDifferentialContract } from './live-differential-config.mjs';

const SURFACES = ['cpg', 'queryResults', 'dataflowFlows', 'cli', 'serialization'];
const EXPECTED_COMPARISONS = 221;
const EXPECTED_SURFACE_COMPARISONS = { cpg: 13, queryResults: 130, dataflowFlows: 13, cli: 63, serialization: 2 };
const NON_SOURCE_BASENAMES = new Set(['Cargo.toml', 'build.gradle', 'build.gradle.kts', 'AndroidManifest.xml', 'project.json']);
const DIFF_LIMIT = 50;

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function sha256Text(value) {
  return sha256Bytes(Buffer.from(value, 'utf8'));
}

export function loadLiveConfig(root = ROOT) {
  const config = readJson(root, 'guardrails/contracts/live-differential/config.json');
  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('live differential config invalid');
  return config;
}

function validateIgnoredPaths(manifest, fixtureId) {
  if (!isPlainObject(manifest) || !Array.isArray(manifest.files)) throw new Error(`live differential fixture ${fixtureId} manifest invalid`);
  const ignoredPaths = manifest.options?.ignoredPaths === undefined ? [] : manifest.options?.ignoredPaths;
  const valid = Array.isArray(ignoredPaths) && ignoredPaths.every((prefix) =>
    typeof prefix === 'string' && prefix.endsWith('/') && isSafeRelativePath(prefix.slice(0, -1)))
    && ignoredPaths.every((prefix, index) => index === 0 || ignoredPaths[index - 1] < prefix);
  if (!valid) throw new Error(`live differential fixture ${fixtureId} ignored paths invalid`);
  return ignoredPaths;
}

export function buildFixtures(root = ROOT, config = loadLiveConfig(root)) {
  const behavior = readJson(root, config.inputs.behavior);
  return [...(behavior.fixtures ?? [])].map((fixture) => {
    const manifest = readJson(root, fixture.sourceFile);
    const ignoredPaths = validateIgnoredPaths(manifest, fixture.id);
    const override = config.inputOverrides?.[fixture.id] ?? {};
    const seenPaths = new Set();
    const seenLower = new Map();
    const stagedFiles = [];
    for (const file of manifest.files) {
      if (!isPlainObject(file) || typeof file.path !== 'string' || typeof file.content !== 'string') {
        throw new Error(`live differential fixture ${fixture.id} manifest invalid`);
      }
      if (!isSafeRelativePath(file.path)) throw new Error(`live differential fixture ${fixture.id} unsafe path ${sanitizeText(file.path)}`);
      if (seenPaths.has(file.path)) throw new Error(`live differential fixture ${fixture.id} duplicate path ${file.path}`);
      const lower = file.path.toLowerCase();
      if (seenLower.has(lower) && seenLower.get(lower) !== file.path) {
        throw new Error(`live differential fixture ${fixture.id} case-colliding path ${file.path}`);
      }
      seenPaths.add(file.path);
      seenLower.set(lower, file.path);
      if (!ignoredPaths.some((prefix) => file.path.startsWith(prefix))) stagedFiles.push({ path: file.path, content: file.content });
    }
    stagedFiles.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    const seenBasenames = new Set();
    for (const file of stagedFiles) {
      const base = basename(file.path);
      if (seenBasenames.has(base)) throw new Error(`live differential fixture ${fixture.id} ambiguous basename ${base}`);
      seenBasenames.add(base);
    }
    if (stagedFiles.length === 0) throw new Error(`live differential fixture ${fixture.id} missing files`);
    const primaryPath = stagedFiles.find((file) => !NON_SOURCE_BASENAMES.has(basename(file.path)))?.path ?? stagedFiles[0].path;
    if (override.path !== undefined && !isSafeRelativePath(override.path)) throw new Error(`live differential fixture ${fixture.id} unsafe path ${sanitizeText(override.path)}`);
    const path = override.path ?? primaryPath;
    const rawSource = readFileSync(resolve(root, fixture.sourceFile), 'utf8');
    return {
      id: fixture.id,
      frontend: fixture.frontend,
      language: fixture.language,
      dataflow: fixture.dataflow,
      preparation: override.preparation ?? 'none',
      path,
      files: stagedFiles,
      ignoredPaths,
      sourceFile: fixture.sourceFile,
      source: rawSource
    };
  }).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

export function prepareFixtureInput(fixture, override, destination, challengeSeed) {
  const preparation = override?.preparation ?? fixture.preparation;
  const salt = '\n'.repeat(Number(challengeSeed) % 4);
  if (!fixture || !Array.isArray(fixture.files)) throw new Error('live differential fixture invalid');
  const ignoredPaths = Array.isArray(fixture.ignoredPaths) ? fixture.ignoredPaths : [];
  const seenPaths = new Set();
  const seenLower = new Map();
  for (const file of fixture.files) {
    if (!isPlainObject(file) || typeof file.path !== 'string' || typeof file.content !== 'string') throw new Error('live differential fixture invalid');
    if (!isSafeRelativePath(file.path)) throw new Error(`unsafe fixture path ${sanitizeText(file.path)}`);
    if (ignoredPaths.some((prefix) => typeof prefix === 'string' && file.path.startsWith(prefix))) {
      throw new Error(`live differential fixture ignored path ${file.path}`);
    }
    if (seenPaths.has(file.path)) throw new Error(`live differential fixture duplicate path ${file.path}`);
    const lower = file.path.toLowerCase();
    if (seenLower.has(lower) && seenLower.get(lower) !== file.path) throw new Error(`live differential fixture case-colliding path ${file.path}`);
    seenPaths.add(file.path);
    seenLower.set(lower, file.path);
    const target = resolve(destination, ...file.path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    const content = NON_SOURCE_BASENAMES.has(basename(file.path)) ? file.content : `${salt}${file.content}`;
    writeFileSync(target, content, 'utf8');
  }
  return { inputDir: destination, preparation, language: fixture.language };
}

export function resolveCliLauncher(binDir, binary) {
  const stageRoot = basename(binDir) === 'bin' ? dirname(binDir) : binDir;
  const directories = [binDir, stageRoot, join(stageRoot, 'frontends', binary, 'bin')];
  const names = process.platform === 'win32'
    ? [`${binary}.bat`, `${binary}.cmd`, `${binary}.exe`, binary]
    : [binary, `${binary}.sh`, `${binary}.bat`];
  for (const directory of directories) {
    for (const name of names) {
      const candidate = join(directory, name);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function compareObservations(fixtures, config, observations) {
  const comparisons = [];
  const addComparison = (surface, scenario, subject, oracleValue, candidateValue) => {
    const oracleDigest = sha256Text(canonicalJson(oracleValue));
    const candidateDigest = sha256Text(canonicalJson(candidateValue));
    comparisons.push({ surface, scenario, subject, oracleValue, candidateValue, oracleDigest, candidateDigest });
  };
  for (const fixture of fixtures) {
    const oracle = observations.oracle.behavior[fixture.id];
    const candidate = observations.candidate.behavior[fixture.id];
    if (oracle === undefined || candidate === undefined) continue;
    addComparison('cpg', fixture.id, 'graph',
      { snapshotGraph: oracle.snapshotGraph, topology: oracle.topology },
      { snapshotGraph: candidate.snapshotGraph, topology: candidate.topology });
    for (const key of QUERY_KEYS) addComparison('queryResults', fixture.id, key, oracle.queries[key], candidate.queries[key]);
    addComparison('dataflowFlows', fixture.id, 'flows', oracle.flows, candidate.flows);
  }
  const cliKeys = [...observations.oracle.cli.keys()].filter((binary) => observations.candidate.cli.has(binary)).sort();
  for (const binary of cliKeys) {
    const oracle = observations.oracle.cli.get(binary);
    const candidate = observations.candidate.cli.get(binary);
    for (const subject of ['exitCode', 'stdout', 'stderr']) addComparison('cli', binary, subject, oracle[subject], candidate[subject]);
  }
  const serializationIds = [...observations.oracle.serialization.keys()].filter((id) => observations.candidate.serialization.has(id)).sort();
  for (const id of serializationIds) {
    addComparison('serialization', id, 'files', observations.oracle.serialization.get(id), observations.candidate.serialization.get(id));
  }
  const surfaces = SURFACES.map((id) => ({ id, comparisons: comparisons.filter((entry) => entry.surface === id).length }));
  return { comparisons, surfaces };
}

export function divergenceFingerprint(surface, scenario, subject, oracleDigest, candidateDigest) {
  return sha256Text(canonicalJson({ surface, scenario, subject, oracleDigest, candidateDigest }));
}

export function applyLedger(comparisons, ledger, options = {}) {
  const entriesByKey = new Map((ledger.entries ?? []).map((entry) => [`${entry.surface}|${entry.scenario}|${entry.subject}`, entry]));
  const comparisonKeys = new Set(comparisons.map((comparison) => `${comparison.surface}|${comparison.scenario}|${comparison.subject}`));
  const divergenceKeys = new Set(comparisons
    .filter((comparison) => comparison.oracleDigest !== comparison.candidateDigest)
    .map((comparison) => `${comparison.surface}|${comparison.scenario}|${comparison.subject}`));
  const expectedKeys = options.expectedKeys;
  const matched = comparisons.filter((comparison) => comparison.oracleDigest === comparison.candidateDigest).length;
  const divergences = [];
  const violations = [];
  for (const comparison of comparisons) {
    if (comparison.oracleDigest === comparison.candidateDigest) continue;
    const fingerprint = divergenceFingerprint(comparison.surface, comparison.scenario, comparison.subject, comparison.oracleDigest, comparison.candidateDigest);
    const key = `${comparison.surface}|${comparison.scenario}|${comparison.subject}`;
    const entry = entriesByKey.get(key);
    if (entry === undefined) {
      violations.push(`live differential divergence ${comparison.surface} ${comparison.scenario} ${comparison.subject}`);
      divergences.push({
        surface: comparison.surface,
        scenario: comparison.scenario,
        subject: comparison.subject,
        fingerprint,
        oracleDigest: comparison.oracleDigest,
        candidateDigest: comparison.candidateDigest,
        status: 'unexpected',
        ledgerId: null
      });
      continue;
    }
    if (entry.fingerprint === fingerprint) {
      divergences.push({
        surface: comparison.surface,
        scenario: comparison.scenario,
        subject: comparison.subject,
        fingerprint,
        oracleDigest: comparison.oracleDigest,
        candidateDigest: comparison.candidateDigest,
        status: 'known',
        ledgerId: entry.id
      });
    } else {
      violations.push(`live differential ledger fingerprint mismatch ${entry.id}`);
      divergences.push({
        surface: comparison.surface,
        scenario: comparison.scenario,
        subject: comparison.subject,
        fingerprint,
        oracleDigest: comparison.oracleDigest,
        candidateDigest: comparison.candidateDigest,
        status: 'unexpected',
        ledgerId: null
      });
    }
  }
  const staleLedgerEntries = [];
  for (const entry of ledger.entries ?? []) {
    const key = `${entry.surface}|${entry.scenario}|${entry.subject}`;
    if (divergenceKeys.has(key)) continue;
    const omitted = expectedKeys !== undefined && expectedKeys.has(key) && !comparisonKeys.has(key);
    if (!omitted) {
      staleLedgerEntries.push(entry.id);
      violations.push(`live differential stale ledger entry ${entry.id}`);
    }
  }
  divergences.sort((left, right) => {
    const leftKey = `${left.surface}\u0000${left.scenario}\u0000${left.subject}`;
    const rightKey = `${right.surface}\u0000${right.scenario}\u0000${right.subject}`;
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  return { matched, divergences, staleLedgerEntries: staleLedgerEntries.sort(), violations: sortedUnique(violations) };
}

function flattenValue(value, path, output) {
  if (value === null || typeof value !== 'object') {
    output.push({ path, value: canonicalJson(value) });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) flattenValue(item, `${path}[]`, output);
    return;
  }
  for (const key of Object.keys(value).sort()) flattenValue(value[key], `${path}[${canonicalJson(key)}]`, output);
}

function countEntries(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = canonicalJson(entry);
    const existing = map.get(key) ?? { entry, count: 0 };
    existing.count += 1;
    map.set(key, existing);
  }
  return map;
}

function multisetDelta(oracleMap, candidateMap) {
  const added = [];
  const removed = [];
  const keys = [...new Set([...oracleMap.keys(), ...candidateMap.keys()])].sort();
  for (const key of keys) {
    const oracleCount = oracleMap.get(key)?.count ?? 0;
    const candidateCount = candidateMap.get(key)?.count ?? 0;
    const entry = oracleMap.get(key)?.entry ?? candidateMap.get(key)?.entry;
    for (let i = oracleCount; i < candidateCount; i += 1) added.push(entry);
    for (let i = candidateCount; i < oracleCount; i += 1) removed.push(entry);
  }
  return { added, removed };
}

export function computeDiff(oracleValue, candidateValue) {
  const oracleEntries = [];
  const candidateEntries = [];
  flattenValue(oracleValue, '$', oracleEntries);
  flattenValue(candidateValue, '$', candidateEntries);
  const { added: addedEntries, removed: removedEntries } = multisetDelta(countEntries(oracleEntries), countEntries(candidateEntries));
  const addedByPath = new Map();
  const removedByPath = new Map();
  for (const entry of addedEntries) {
    if (!addedByPath.has(entry.path)) addedByPath.set(entry.path, []);
    addedByPath.get(entry.path).push(entry);
  }
  for (const entry of removedEntries) {
    if (!removedByPath.has(entry.path)) removedByPath.set(entry.path, []);
    removedByPath.get(entry.path).push(entry);
  }
  const addedStrings = [];
  const removedStrings = [];
  const changedObjects = [];
  const paths = [...new Set([...addedByPath.keys(), ...removedByPath.keys()])].sort();
  for (const path of paths) {
    const addedList = addedByPath.get(path) ?? [];
    const removedList = removedByPath.get(path) ?? [];
    if (addedList.length === 1 && removedList.length === 1) {
      changedObjects.push({ path, oracle: removedList[0].value, candidate: addedList[0].value });
    } else {
      for (const entry of removedList) removedStrings.push(`${entry.path}=${entry.value}`);
      for (const entry of addedList) addedStrings.push(`${entry.path}=${entry.value}`);
    }
  }
  const added = addedStrings.map(sanitizeText).sort();
  const removed = removedStrings.map(sanitizeText).sort();
  const changed = changedObjects
    .map((entry) => ({ path: sanitizeText(entry.path), oracle: sanitizeText(entry.oracle), candidate: sanitizeText(entry.candidate) }))
    .sort((left, right) => (canonicalJson(left) < canonicalJson(right) ? -1 : canonicalJson(left) > canonicalJson(right) ? 1 : 0));
  return {
    totals: { added: added.length, removed: removed.length, changed: changed.length },
    truncated: { added: added.length > DIFF_LIMIT, removed: removed.length > DIFF_LIMIT, changed: changed.length > DIFF_LIMIT },
    added: added.slice(0, DIFF_LIMIT),
    removed: removed.slice(0, DIFF_LIMIT),
    changed: changed.slice(0, DIFF_LIMIT)
  };
}

export function writeDiff(root, config, divergence, values) {
  const slug = `${divergence.surface}-${divergence.scenario}-${divergence.subject}`.replace(/[^A-Za-z0-9._-]/g, '_');
  const relativePath = `${config.files.diffs}/${slug}.json`;
  const diff = computeDiff(values.oracleValue, values.candidateValue);
  const payload = {
    version: 1,
    surface: divergence.surface,
    scenario: divergence.scenario,
    subject: divergence.subject,
    oracleDigest: divergence.oracleDigest,
    candidateDigest: divergence.candidateDigest,
    fingerprint: divergence.fingerprint,
    totals: diff.totals,
    truncated: diff.truncated,
    added: diff.added,
    removed: diff.removed,
    changed: diff.changed
  };
  const target = resolve(root, ...relativePath.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return toPosix(relativePath);
}

export function buildReport(state) {
  const { challengeSeed, configSha256, ledgerSha256, oracle, candidate, comparisons, ledgerResult, violations } = state;
  const matched = ledgerResult.matched ?? comparisons.filter((entry) => entry.oracleDigest === entry.candidateDigest).length;
  const known = ledgerResult.divergences.filter((entry) => entry.status === 'known').length;
  const unexpected = ledgerResult.divergences.filter((entry) => entry.status === 'unexpected').length;
  const reportSurfaces = SURFACES.map((id) => {
    const surfaceComparisons = comparisons.filter((entry) => entry.surface === id);
    const surfaceDivergences = ledgerResult.divergences.filter((entry) => entry.surface === id).length;
    return {
      id,
      comparisons: surfaceComparisons.length,
      matched: surfaceComparisons.filter((entry) => entry.oracleDigest === entry.candidateDigest).length,
      divergences: surfaceDivergences
    };
  });
  const reportDivergences = ledgerResult.divergences.map((entry) => ({
    surface: entry.surface,
    scenario: entry.scenario,
    subject: entry.subject,
    fingerprint: entry.fingerprint,
    oracleDigest: entry.oracleDigest,
    candidateDigest: entry.candidateDigest,
    status: entry.status,
    ledgerId: entry.ledgerId,
    diffPath: entry.diffPath ?? null
  }));
  const sortedViolations = sortedUnique(violations);
  const staleLedgerEntries = [...ledgerResult.staleLedgerEntries].sort();
  const complete = reportSurfaces.every((surface) => surface.comparisons === EXPECTED_SURFACE_COMPARISONS[surface.id]);
  const passed = sortedViolations.length === 0 && comparisons.length === EXPECTED_COMPARISONS && complete &&
    unexpected === 0 && staleLedgerEntries.length === 0;
  return {
    version: 1,
    status: passed ? 'passed' : 'failed',
    protocolVersion: 1,
    challengeSeed,
    configSha256,
    ledgerSha256,
    oracle,
    candidate,
    summary: {
      expected: EXPECTED_COMPARISONS,
      comparisons: comparisons.length,
      matched,
      known,
      unexpected,
      staleLedgerEntries: staleLedgerEntries.length,
      scenarios: { behavior: 13, cli: 21, serialization: 2 }
    },
    surfaces: reportSurfaces,
    divergences: reportDivergences,
    staleLedgerEntries,
    violations: sortedViolations
  };
}

export function writeReport(root, config, report, reportPath = config.files.report) {
  if (!isSafeRelativePath(reportPath) || !reportPath.startsWith('guardrails/reports/live-differential/') || !reportPath.endsWith('.json')) {
    return [`live differential report path unsafe ${String(reportPath)}`];
  }
  try {
    const target = resolve(root, ...reportPath.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return [];
  } catch {
    return [`live differential report write failed ${reportPath}`];
  }
}
