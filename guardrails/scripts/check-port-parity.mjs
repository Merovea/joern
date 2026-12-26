import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, fileExists, normalizeLf, readText, ROOT, runProcess, sha256Bytes, violationsToError } from './lib.mjs';
import { bundleArtifacts, checkPortOracle } from './check-port-oracle.mjs';

const TOTAL_ARTIFACTS = 43;
const MANIFEST_PATH = 'manifest.json';
const USAGE = 'usage: check-port-parity.mjs --candidate <dir> --candidate-repo <repo> | --export <dir>';
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const MANIFEST_FIELDS = ['artifacts', 'cleanTree', 'generatorCommand', 'implementationCommit', 'oracleCommit', 'producer', 'provider', 'version', 'conformance'];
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

export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function normalizeText(text) {
  return normalizeLf(text).replaceAll('\r', '\n').replace(/\n*$/, '\n');
}

function jsonError(state) {
  return new Error(`port parity invalid JSON ${state.rel}`);
}

function skipJsonWhitespace(state) {
  while (state.index < state.text.length && ' \t\n\r'.includes(state.text[state.index])) state.index += 1;
}

function parseJsonString(state) {
  if (state.text[state.index] !== '"') throw jsonError(state);
  state.index += 1;
  let output = '';
  while (state.index < state.text.length) {
    const char = state.text[state.index];
    state.index += 1;
    if (char === '"') return output;
    if (char !== '\\') {
      if (char.charCodeAt(0) < 0x20) throw jsonError(state);
      output += char;
      continue;
    }
    if (state.index >= state.text.length) throw jsonError(state);
    const escape = state.text[state.index];
    state.index += 1;
    if (escape === '"' || escape === '\\' || escape === '/') output += escape;
    else if (escape === 'b') output += '\b';
    else if (escape === 'f') output += '\f';
    else if (escape === 'n') output += '\n';
    else if (escape === 'r') output += '\r';
    else if (escape === 't') output += '\t';
    else if (escape === 'u') {
      const hex = state.text.slice(state.index, state.index + 4);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw jsonError(state);
      output += String.fromCharCode(Number.parseInt(hex, 16));
      state.index += 4;
    } else throw jsonError(state);
  }
  throw jsonError(state);
}

function parseJsonNumber(state) {
  const match = /^-?(?:0|[1-9][0-9]*)/.exec(state.text.slice(state.index));
  if (match === null) throw jsonError(state);
  state.index += match[0].length;
  if (state.index < state.text.length && /[0-9.eE+-]/.test(state.text[state.index])) throw jsonError(state);
  const value = Number(match[0]);
  if (!Number.isSafeInteger(value)) throw jsonError(state);
  return value;
}

function parseJsonValue(state) {
  skipJsonWhitespace(state);
  const char = state.text[state.index];
  if (char === '"') return parseJsonString(state);
  if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) return parseJsonNumber(state);
  if (state.text.startsWith('true', state.index)) { state.index += 4; return true; }
  if (state.text.startsWith('false', state.index)) { state.index += 5; return false; }
  if (state.text.startsWith('null', state.index)) { state.index += 4; return null; }
  if (char === '[') {
    state.index += 1;
    const items = [];
    skipJsonWhitespace(state);
    if (state.text[state.index] === ']') { state.index += 1; return items; }
    for (;;) {
      items.push(parseJsonValue(state));
      skipJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === ']') { state.index += 1; return items; }
      throw jsonError(state);
    }
  }
  if (char === '{') {
    state.index += 1;
    const result = {};
    skipJsonWhitespace(state);
    if (state.text[state.index] === '}') { state.index += 1; return result; }
    for (;;) {
      skipJsonWhitespace(state);
      const key = parseJsonString(state);
      if (Object.hasOwn(result, key)) throw jsonError(state);
      skipJsonWhitespace(state);
      if (state.text[state.index] !== ':') throw jsonError(state);
      state.index += 1;
      const value = parseJsonValue(state);
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      skipJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === '}') { state.index += 1; return result; }
      throw jsonError(state);
    }
  }
  throw jsonError(state);
}

export function parseStrictJson(text, rel = 'json') {
  const state = { text, rel, index: 0 };
  const value = parseJsonValue(state);
  skipJsonWhitespace(state);
  if (state.index !== text.length) throw jsonError(state);
  return value;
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

function renderOracleArtifact(root, entry) {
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

function walkBundleTree(root) {
  const files = [];
  const symlinks = [];
  const visit = (relDir) => {
    const absoluteDir = relDir === '' ? root : join(root, relDir);
    const entries = readdirSync(absoluteDir, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const absolute = join(root, ...rel.split('/'));
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) symlinks.push(rel);
      else if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) files.push(rel);
    }
  };
  visit('');
  return { files: files.sort(), symlinks: symlinks.sort() };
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
    ['probes', 'commands', 'workflows', 'formats', 'interchangeFormats', 'roundTrips'].every((key) => {
      const value = conformance.cli[key] ?? conformance.serialization[key];
      return Number.isInteger(value) && value >= 0;
    });
  if (!valid) violations.push('port parity conformance invalid');
  return valid;
}

function validateManifestShape(manifest, entries, violations) {
  if (!isPlainObject(manifest)) {
    violations.push('port parity invalid manifest');
    return false;
  }
  const baseKeysValid = BASE_MANIFEST_FIELDS.every((key) => Object.hasOwn(manifest, key)) &&
    Object.keys(manifest).every((key) => MANIFEST_FIELDS.includes(key));
  if (!baseKeysValid) {
    violations.push('port parity invalid manifest');
    return false;
  }
  if (!Object.hasOwn(manifest, 'conformance')) {
    violations.push('port parity conformance invalid');
    return false;
  }
  if (!validateConformanceShape(manifest.conformance, violations)) return false;
  if (!isPlainObject(manifest.producer)) {
    violations.push('port parity invalid manifest');
    return false;
  }
  if (typeof manifest.producer.path === 'string' && !isSafeRelativePath(manifest.producer.path)) {
    violations.push(`port parity unsafe candidate path ${manifest.producer.path}`);
    return false;
  }
  const producerValid = fieldKeysEqual(manifest.producer, ['path', 'sha256']) &&
    typeof manifest.producer.path === 'string' && manifest.producer.path !== '' &&
    typeof manifest.producer.sha256 === 'string' && HASH_PATTERN.test(manifest.producer.sha256);
  const commandValid = Array.isArray(manifest.generatorCommand) && manifest.generatorCommand.length > 0 &&
    manifest.generatorCommand.every((item) => typeof item === 'string' && item !== '');
  const topValid = manifest.version === 1 && manifest.provider === 'rust' &&
    typeof manifest.implementationCommit === 'string' && COMMIT_PATTERN.test(manifest.implementationCommit) &&
    typeof manifest.oracleCommit === 'string' && COMMIT_PATTERN.test(manifest.oracleCommit) &&
    manifest.cleanTree === true && producerValid && commandValid;
  if (!topValid) {
    violations.push('port parity invalid manifest');
    return false;
  }
  if (!isPlainObject(manifest.artifacts)) {
    violations.push('port parity manifest artifacts invalid');
    return false;
  }
  const expectedKeys = entries.map((entry) => entry.candidatePath).sort();
  const actualKeys = Object.keys(manifest.artifacts).sort();
  const hashesValid = expectedKeys.length === actualKeys.length &&
    expectedKeys.every((key, index) => actualKeys[index] === key && typeof manifest.artifacts[key] === 'string' && HASH_PATTERN.test(manifest.artifacts[key]));
  if (!hashesValid) {
    violations.push('port parity manifest artifacts invalid');
    return false;
  }
  return true;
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

function checkProvenance(root, candidateRepo, manifest, violations) {
  const candidateRepoRoot = resolve(candidateRepo);
  let candidateRepoReal;
  try {
    candidateRepoReal = realpathSync(candidateRepoRoot);
  } catch {
    violations.push('port parity candidate repo unavailable');
    return;
  }
  const repoHead = runProcess('git', ['rev-parse', 'HEAD'], { cwd: candidateRepoReal });
  if (repoHead.missing || repoHead.status !== 0) {
    violations.push('port parity candidate repo unavailable');
    return;
  }
  if (repoHead.stdout.trim() !== manifest.implementationCommit) violations.push('port parity implementation commit mismatch');
  const repoStatus = runProcess('git', ['status', '--porcelain'], { cwd: candidateRepoReal });
  if (repoStatus.missing || repoStatus.status !== 0) violations.push('port parity candidate repo unavailable');
  else if (repoStatus.stdout.trim() !== '') violations.push('port parity candidate tree dirty');
  const lexicalProducer = resolve(candidateRepoReal, ...manifest.producer.path.split('/'));
  let producerReal = null;
  try {
    producerReal = realpathSync(lexicalProducer);
  } catch {
    producerReal = null;
  }
  if (producerReal === null) {
    violations.push(`port parity producer missing ${manifest.producer.path}`);
  } else {
    const containment = relative(candidateRepoReal, producerReal);
    const containmentPosix = containment.split(sep).join('/');
    if (containment === '' || !isSafeRelativePath(containmentPosix) || resolve(candidateRepoReal, containment) !== producerReal) {
      violations.push(`port parity unsafe candidate path ${manifest.producer.path}`);
    } else if (!lstatSync(producerReal).isFile()) {
      violations.push(`port parity producer missing ${manifest.producer.path}`);
    } else if (sha256Bytes(readFileSync(producerReal)) !== manifest.producer.sha256) {
      violations.push('port parity producer hash mismatch');
    }
  }
  if (manifest.generatorCommand[0] !== manifest.producer.path) violations.push('port parity generator command mismatch');
  const oracleHead = runProcess('git', ['rev-parse', 'HEAD'], { cwd: root });
  if (oracleHead.missing || oracleHead.status !== 0) violations.push('port parity oracle repository unavailable');
  else if (oracleHead.stdout.trim() !== manifest.oracleCommit) violations.push('port parity oracle commit mismatch');
}

function compareArtifact(root, entry, candidateBytes, violations) {
  let oracle;
  try {
    oracle = renderOracleArtifact(root, entry);
  } catch (error) {
    violations.push(error instanceof Error ? error.message : String(error));
    return false;
  }
  const candidateText = candidateBytes.toString('utf8');
  if (entry.media === 'json') {
    let candidateValue;
    try {
      candidateValue = parseStrictJson(candidateText, entry.candidatePath);
    } catch {
      violations.push(`port parity invalid JSON ${entry.candidatePath}`);
      return false;
    }
    const equal = isDeepStrictEqual(candidateValue, oracle.value);
    if (!equal) violations.push(`port parity mismatch ${entry.candidatePath}`);
    return equal;
  }
  const equal = normalizeText(candidateText) === oracle.content;
  if (!equal) violations.push(`port parity mismatch ${entry.candidatePath}`);
  return equal;
}

export function comparePortBundles(root, candidateRoot, options = {}) {
  if (typeof options.candidateRepo !== 'string' || options.candidateRepo === '') {
    return { violations: ['port parity candidate repo required'], matched: 0, total: TOTAL_ARTIFACTS };
  }
  const oracle = checkPortOracle(root);
  if (oracle.violations.length > 0) return { violations: [...oracle.violations].sort(), matched: 0, total: TOTAL_ARTIFACTS };
  let entries;
  try {
    entries = bundleArtifacts(root);
  } catch (error) {
    return { violations: [error instanceof Error ? error.message : String(error)], matched: 0, total: TOTAL_ARTIFACTS };
  }
  if (entries.length !== TOTAL_ARTIFACTS) return { violations: ['port parity oracle artifact count mismatch'], matched: 0, total: TOTAL_ARTIFACTS };
  let candidateStat = null;
  try {
    candidateStat = lstatSync(candidateRoot);
  } catch {
    candidateStat = null;
  }
  if (candidateStat === null || !candidateStat.isDirectory()) {
    return { violations: ['port parity candidate directory missing'], matched: 0, total: TOTAL_ARTIFACTS };
  }
  const violations = [];
  const tree = walkBundleTree(candidateRoot);
  const expectedPaths = entries.map((entry) => entry.candidatePath);
  const expectedSet = new Set([...expectedPaths, MANIFEST_PATH]);
  const expectedLower = new Map([...expectedSet].map((path) => [path.toLowerCase(), path]));
  const actualFiles = new Set(tree.files);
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
  if (manifestParsed) {
    manifestValid = validateManifestShape(manifest, entries, violations);
  }
  if (!manifestValid) {
    return { violations: [...new Set(violations)].sort(), matched: 0, total: TOTAL_ARTIFACTS };
  }
  checkConformance(root, entries, manifest, violations);
  checkProvenance(root, options.candidateRepo, manifest, violations);
  let matched = 0;
  for (const entry of entries) {
    if (!actualFiles.has(entry.candidatePath)) continue;
    const candidateBytes = readFileSync(resolve(candidateRoot, ...entry.candidatePath.split('/')));
    const hashOk = sha256Bytes(candidateBytes) === manifest.artifacts[entry.candidatePath];
    if (!hashOk) violations.push(`port parity manifest hash mismatch ${entry.candidatePath}`);
    const equal = compareArtifact(root, entry, candidateBytes, violations);
    if (hashOk && equal) matched += 1;
  }
  return { violations: [...new Set(violations)].sort(), matched, total: TOTAL_ARTIFACTS };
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
