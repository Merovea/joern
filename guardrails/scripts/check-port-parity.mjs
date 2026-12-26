import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, fileExists, isSafeRelativePath, normalizeLf, normalizeText, parseStrictJson, readText, ROOT, sha256Bytes, violationsToError } from './lib.mjs';
import { walkArtifactTree, validateManifestShape as validateSharedManifestShape, verifyArtifactProvenance } from './artifact-provenance.mjs';
import { validateBehaviorSnapshot } from './check-behavior.mjs';
import { bundleArtifacts, checkPortOracle } from './check-port-oracle.mjs';

export { isSafeRelativePath, normalizeText, parseStrictJson };

const TOTAL_ARTIFACTS = 134;
const MANIFEST_PATH = 'manifest.json';
const USAGE = 'usage: check-port-parity.mjs --candidate <dir> --candidate-repo <repo> | --export <dir>';
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const BASE_MANIFEST_FIELDS = ['artifacts', 'cleanTree', 'generatorCommand', 'implementationCommit', 'oracleCommit', 'producer', 'provider', 'version'];
const CONFORMANCE_KEYS = ['cli', 'serialization'];
const CLI_CONFORMANCE_KEYS = ['runnerSha256', 'contractSha256', 'probes', 'commands', 'workflows'];
const SERIALIZATION_CONFORMANCE_KEYS = ['runnerSha256', 'contractSha256', 'formats', 'interchangeFormats', 'roundTrips'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expectedKeys].sort());
}

function projectBehaviorConfig(value) {
  const fixtures = [...(value.fixtures ?? [])]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((fixture) => ({
      id: fixture.id,
      frontend: fixture.frontend,
      language: fixture.language,
      sourceFile: `behavior/fixtures/${fixture.id}/${basename(fixture.sourceFile)}`,
      snapshot: `behavior/snapshots/${fixture.id}.json`,
      dataflow: fixture.dataflow
    }));
  return {
    version: value.version,
    fixtures,
    excluded: value.excluded ?? [],
    dataflowGapFrontends: [...(value.dataflowGapFrontends ?? [])].sort()
  };
}

function projectFuzzConfig(value) {
  const targets = [...(value.targets ?? [])]
    .sort((left, right) => (left.frontend < right.frontend ? -1 : left.frontend > right.frontend ? 1 : 0))
    .map((target) => ({
      frontend: target.frontend,
      kind: target.kind,
      language: target.language,
      corpusKeys: target.corpusKeys,
      validKeys: target.validKeys,
      minCpgInputs: target.minCpgInputs
    }));
  return {
    version: value.version,
    seeds: value.seeds,
    casesPerSeed: value.casesPerSeed,
    nightlySeeds: value.nightlySeeds,
    nightlyCasesPerSeed: value.nightlyCasesPerSeed,
    maxInputBytes: value.maxInputBytes,
    corpus: 'fuzz/corpus.json',
    targets,
    excluded: value.excluded ?? []
  };
}

export function renderOracleArtifact(root, entry) {
  if (!fileExists(root, entry.oraclePath)) throw new Error(`missing oracle artifact ${entry.oraclePath}`);
  const text = readText(root, entry.oraclePath);
  if (entry.media === 'text') {
    return { kind: 'text', content: normalizeText(text) };
  }
  let parsed;
  try {
    parsed = parseStrictJson(text, entry.oraclePath);
  } catch {
    throw new Error(`port parity invalid oracle JSON ${entry.oraclePath}`);
  }
  let value = parsed;
  if (entry.transform === 'behavior-config') value = projectBehaviorConfig(parsed);
  else if (entry.transform === 'fuzz-config') value = projectFuzzConfig(parsed);
  return { kind: 'json', value, content: `${JSON.stringify(value, null, 2)}\n` };
}

function validateDestination(destination) {
  let stat = null;
  try {
    stat = lstatSync(destination);
  } catch {
    stat = null;
  }
  if (stat === null) return true;
  if (!stat.isDirectory()) return false;
  return readdirSync(destination).length === 0;
}

export function exportOracleBundle(root, destination) {
  if (!validateDestination(destination)) return { violations: ['port parity export destination not empty'], artifacts: [] };
  const oracle = checkPortOracle(root);
  if (oracle.violations.length > 0) return { violations: [...oracle.violations].sort(), artifacts: [] };
  const entries = bundleArtifacts(root);
  if (entries.length !== TOTAL_ARTIFACTS) return { violations: ['port parity oracle artifact count mismatch'], artifacts: [] };
  const rendered = [];
  try {
    for (const entry of entries) rendered.push({ entry, artifact: renderOracleArtifact(root, entry) });
  } catch (error) {
    return { violations: [error instanceof Error ? error.message : String(error)].sort(), artifacts: [] };
  }
  mkdirSync(destination, { recursive: true });
  for (const item of rendered) {
    const target = resolve(destination, ...item.entry.candidatePath.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, item.artifact.content, 'utf8');
  }
  return { violations: [], artifacts: entries.map((entry) => entry.candidatePath) };
}

function validateConformanceShape(conformance, violations) {
  const valid =
    fieldKeysEqual(conformance, CONFORMANCE_KEYS) &&
    fieldKeysEqual(conformance.cli, CLI_CONFORMANCE_KEYS) &&
    fieldKeysEqual(conformance.serialization, SERIALIZATION_CONFORMANCE_KEYS) &&
    HASH_PATTERN.test(conformance.cli.runnerSha256) &&
    HASH_PATTERN.test(conformance.cli.contractSha256) &&
    HASH_PATTERN.test(conformance.serialization.runnerSha256) &&
    HASH_PATTERN.test(conformance.serialization.contractSha256) &&
    ['probes', 'commands', 'workflows'].every((key) => Number.isInteger(conformance.cli[key]) && conformance.cli[key] >= 0) &&
    ['formats', 'interchangeFormats', 'roundTrips'].every((key) => Number.isInteger(conformance.serialization[key]) && conformance.serialization[key] >= 0);
  if (!valid) violations.push('port parity conformance invalid');
  return valid;
}

function validateManifestShape(manifest, entries, violations) {
  if (!isPlainObject(manifest)) {
    violations.push('port parity invalid manifest');
    return false;
  }
  const baseKeysValid = BASE_MANIFEST_FIELDS.every((key) => Object.hasOwn(manifest, key)) &&
    Object.keys(manifest).every((key) => BASE_MANIFEST_FIELDS.includes(key) || key === 'conformance');
  if (!baseKeysValid) {
    violations.push('port parity invalid manifest');
    return false;
  }
  if (!Object.hasOwn(manifest, 'conformance')) {
    violations.push('port parity conformance invalid');
    return false;
  }
  if (!validateConformanceShape(manifest.conformance, violations)) return false;
  return validateSharedManifestShape(manifest, {
    label: 'port parity',
    provider: 'rust',
    artifactPaths: entries.map((entry) => entry.candidatePath),
    extraFields: ['conformance']
  }, violations);
}

function renderedHash(root, entry) {
  const rendered = renderOracleArtifact(root, entry);
  return sha256Bytes(Buffer.from(rendered.content, 'utf8'));
}

function checkConformance(root, entries, manifest, violations) {
  const config = JSON.parse(readText(root, 'guardrails/contracts/port/config.json'));
  const byPath = new Map(entries.map((entry) => [entry.candidatePath, entry]));
  const expected = {
    cli: {
      runnerSha256: renderedHash(root, byPath.get('cli/check_cli_contract.py')),
      contractSha256: renderedHash(root, byPath.get('cli.json')),
      probes: config.conformance.cli.counts.probes,
      commands: config.conformance.cli.counts.commands,
      workflows: config.conformance.cli.counts.workflows
    },
    serialization: {
      runnerSha256: renderedHash(root, byPath.get('serialization/check-cli-serialization.mjs')),
      contractSha256: renderedHash(root, byPath.get('serialization/formats.json')),
      formats: config.conformance.serialization.counts.formats,
      interchangeFormats: config.conformance.serialization.counts.interchangeFormats,
      roundTrips: config.conformance.serialization.counts.roundTrips
    }
  };
  if (!isDeepStrictEqual(manifest.conformance, expected)) {
    violations.push('port parity conformance mismatch');
    return false;
  }
  return true;
}

function resolvePointer(value, pointer) {
  const segments = pointer.split('/').slice(1);
  let current = value;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return { found: false, value: undefined };
      const index = Number.parseInt(segment, 10);
      if (index >= current.length) return { found: false, value: undefined };
      current = current[index];
    } else if (isPlainObject(current)) {
      if (!Object.hasOwn(current, segment)) return { found: false, value: undefined };
      current = current[segment];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: current };
}

function setPointer(value, pointer, replacement) {
  const segments = pointer.split('/').slice(1);
  let current = value;
  for (let index = 0; index < segments.length - 1; index += 1) {
    current = Array.isArray(current) ? current[Number.parseInt(segments[index], 10)] : current[segments[index]];
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(current)) current[Number.parseInt(last, 10)] = replacement;
  else current[last] = replacement;
}

function behaviorDivergences(root) {
  const config = parseStrictJson(readText(root, 'guardrails/contracts/behavior/config.json'), 'guardrails/contracts/behavior/config.json');
  const grouped = new Map();
  for (const entry of config.divergences ?? []) {
    if (!grouped.has(entry.fixture)) grouped.set(entry.fixture, []);
    grouped.get(entry.fixture).push(entry);
  }
  return grouped;
}

function snapshotFixtureId(candidatePath) {
  if (!candidatePath.startsWith('behavior/snapshots/') || !candidatePath.endsWith('.json')) return null;
  const fixtureId = candidatePath.slice('behavior/snapshots/'.length, -'.json'.length);
  return fixtureId.includes('/') ? null : fixtureId;
}

function compareBehaviorSnapshot(root, entry, candidateValue, oracleValue, fixtureId, ledgerByFixture, violations) {
  const entries = ledgerByFixture.get(fixtureId) ?? [];
  if (isDeepStrictEqual(candidateValue, oracleValue)) {
    for (const divergence of entries) violations.push(`port parity divergence not observed ${divergence.id}`);
    return entries.length === 0 ? { equal: true, accepted: [] } : { equal: false, accepted: [] };
  }
  const snapshotViolations = validateBehaviorSnapshot(root, fixtureId, candidateValue);
  if (snapshotViolations.length > 0) {
    violations.push(`port parity invalid snapshot ${entry.candidatePath}`);
    return { equal: false, accepted: [] };
  }
  if (entries.length === 0) {
    violations.push(`port parity mismatch ${entry.candidatePath}`);
    return { equal: false, accepted: [] };
  }
  const substitutions = [];
  const accepted = [];
  let ledgerValid = true;
  for (const divergence of entries) {
    const oracleResolved = resolvePointer(oracleValue, divergence.pointer);
    const candidateResolved = resolvePointer(candidateValue, divergence.pointer);
    if (!oracleResolved.found || !candidateResolved.found || isDeepStrictEqual(candidateResolved.value, oracleResolved.value)) {
      violations.push(`port parity divergence not observed ${divergence.id}`);
      ledgerValid = false;
      continue;
    }
    if (!isDeepStrictEqual(candidateResolved.value, divergence.expected)) {
      violations.push(`port parity divergence expected mismatch ${divergence.id}`);
      ledgerValid = false;
      continue;
    }
    substitutions.push({ pointer: divergence.pointer, value: oracleResolved.value });
    accepted.push(divergence.id);
  }
  if (!ledgerValid) return { equal: false, accepted: [] };
  const adjusted = JSON.parse(JSON.stringify(candidateValue));
  for (const substitution of substitutions) setPointer(adjusted, substitution.pointer, substitution.value);
  if (!isDeepStrictEqual(adjusted, oracleValue)) {
    violations.push(`port parity mismatch ${entry.candidatePath}`);
    return { equal: false, accepted: [] };
  }
  return { equal: true, accepted: accepted.sort() };
}

function compareArtifact(root, entry, candidateBytes, violations, ledgerByFixture) {
  let oracle;
  try {
    oracle = renderOracleArtifact(root, entry);
  } catch (error) {
    violations.push(error instanceof Error ? error.message : String(error));
    return { equal: false, accepted: [] };
  }
  const candidateText = candidateBytes.toString('utf8');
  if (entry.media === 'json') {
    let candidateValue;
    try {
      candidateValue = parseStrictJson(candidateText, entry.candidatePath);
    } catch {
      violations.push(`port parity invalid JSON ${entry.candidatePath}`);
      return { equal: false, accepted: [] };
    }
    const fixtureId = snapshotFixtureId(entry.candidatePath);
    if (fixtureId !== null) {
      return compareBehaviorSnapshot(root, entry, candidateValue, oracle.value, fixtureId, ledgerByFixture, violations);
    }
    const equal = isDeepStrictEqual(candidateValue, oracle.value);
    if (!equal) violations.push(`port parity mismatch ${entry.candidatePath}`);
    return { equal, accepted: [] };
  }
  const equal = normalizeText(candidateText) === oracle.content;
  if (!equal) violations.push(`port parity mismatch ${entry.candidatePath}`);
  return { equal, accepted: [] };
}

export function comparePortBundles(root, candidateRoot, options = {}) {
  if (typeof options.candidateRepo !== 'string' || options.candidateRepo === '') {
    return { violations: ['port parity candidate repo required'], matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  }
  const oracle = checkPortOracle(root);
  if (oracle.violations.length > 0) return { violations: [...oracle.violations].sort(), matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  let entries;
  try {
    entries = bundleArtifacts(root);
  } catch (error) {
    return { violations: [error instanceof Error ? error.message : String(error)], matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  }
  if (entries.length !== TOTAL_ARTIFACTS) return { violations: ['port parity oracle artifact count mismatch'], matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  let candidateStat = null;
  try {
    candidateStat = lstatSync(candidateRoot);
  } catch {
    candidateStat = null;
  }
  if (candidateStat === null || !candidateStat.isDirectory()) {
    return { violations: ['port parity candidate directory missing'], matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  }
  const violations = [];
  const tree = walkArtifactTree(candidateRoot);
  const expectedPaths = entries.map((entry) => entry.candidatePath);
  const expectedSet = new Set([...expectedPaths, MANIFEST_PATH]);
  const expectedLower = new Map([...expectedSet].map((path) => [path.toLowerCase(), path]));
  const actualFiles = new Set(tree.files);
  for (const directory of tree.directories ?? []) {
    if (![...expectedPaths, MANIFEST_PATH].some((path) => path.startsWith(directory + '/'))) violations.push(`port parity unexpected directory ${directory}`);
  }
  for (const symlink of tree.symlinks) violations.push(`port parity unexpected symlink ${symlink}`);
  for (const rel of tree.files) {
    if (expectedSet.has(rel)) continue;
    const expectedCase = expectedLower.get(rel.toLowerCase());
    if (expectedCase !== undefined && expectedCase !== rel) violations.push(`port parity unexpected case-colliding ${rel}`);
    else violations.push(`port parity unexpected ${rel}`);
  }
  for (const expected of [...expectedPaths, MANIFEST_PATH].sort()) {
    if (!actualFiles.has(expected)) violations.push(`port parity missing ${expected}`);
  }
  let manifest = null;
  let manifestParsed = false;
  let manifestValid = false;
  if (actualFiles.has(MANIFEST_PATH)) {
    try {
      manifest = parseStrictJson(readFileSync(join(candidateRoot, MANIFEST_PATH), 'utf8'), MANIFEST_PATH);
      manifestParsed = true;
    } catch {
      violations.push('port parity invalid JSON manifest.json');
    }
  }
  if (manifestParsed) manifestValid = validateManifestShape(manifest, entries, violations);
  if (!manifestValid) {
    return { violations: [...new Set(violations)].sort(), matched: 0, total: TOTAL_ARTIFACTS, acceptedDivergences: [] };
  }
  const conformanceValid = checkConformance(root, entries, manifest, violations);
  verifyArtifactProvenance({ root, repo: options.candidateRepo, manifest, label: 'port parity', violations });
  const ledgerByFixture = behaviorDivergences(root);
  let matched = 0;
  const acceptedDivergences = [];
  for (const entry of entries) {
    if (!actualFiles.has(entry.candidatePath)) continue;
    const candidateBytes = readFileSync(resolve(candidateRoot, ...entry.candidatePath.split('/')));
    const hashOk = sha256Bytes(candidateBytes) === manifest.artifacts[entry.candidatePath];
    if (!hashOk) violations.push(`port parity manifest hash mismatch ${entry.candidatePath}`);
    const compared = compareArtifact(root, entry, candidateBytes, violations, ledgerByFixture);
    if (hashOk && compared.equal && conformanceValid) {
      matched += 1;
      acceptedDivergences.push(...compared.accepted);
    }
  }
  return {
    violations: [...new Set(violations)].sort(),
    matched,
    total: TOTAL_ARTIFACTS,
    acceptedDivergences: [...new Set(acceptedDivergences)].sort()
  };
}

function parseArguments(args) {
  if (args.length === 2 && args[0] === '--export' && args[1] !== '' && !args[1].startsWith('--')) return { mode: 'export', destination: args[1] };
  if (args.length === 4) {
    const candidateFlag = args.indexOf('--candidate');
    const repoFlag = args.indexOf('--candidate-repo');
    const validPositions = (candidateFlag === 0 && repoFlag === 2) || (candidateFlag === 2 && repoFlag === 0);
    const candidateValue = validPositions ? args[candidateFlag + 1] : '';
    const repoValue = validPositions ? args[repoFlag + 1] : '';
    if (validPositions && candidateValue !== '' && repoValue !== '' && !candidateValue.startsWith('--') && !repoValue.startsWith('--')) {
      return { mode: 'candidate', candidate: candidateValue, candidateRepo: repoValue };
    }
  }
  return null;
}

cliMain(import.meta.url, (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (parsed.mode === 'export') {
    const result = exportOracleBundle(ROOT, parsed.destination);
    if (result.violations.length > 0 || result.artifacts.length !== TOTAL_ARTIFACTS) {
      const violations = result.violations.length > 0 ? result.violations : ['port parity oracle artifact count mismatch'];
      process.stderr.write(`${violationsToError('check-port-parity', violations).message}\n`);
      return 1;
    }
    process.stdout.write(`port parity: exported ${result.artifacts.length} oracle artifacts\n`);
    return 0;
  }
  const result = comparePortBundles(ROOT, parsed.candidate, { candidateRepo: parsed.candidateRepo });
  if (result.violations.length > 0 || result.matched !== result.total) {
    const violations = result.violations.length > 0 ? result.violations : [`port parity matched ${result.matched}/${result.total}`];
    process.stderr.write(`${violationsToError('check-port-parity', violations).message}\n`);
    return 1;
  }
  process.stdout.write(`port parity: ${result.matched}/${result.total} oracle artifacts matched\n`);
  return 0;
});
