import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, fileExists, normalizeLf, readText, ROOT, sha256Bytes, violationsToError } from './lib.mjs';
import { bundleArtifacts, checkPortOracle } from './check-port-oracle.mjs';
import {
  isSafeRelativePath,
  parseStrictJson,
  validateManifestShape,
  verifyArtifactProvenance,
  walkArtifactTree
} from './artifact-provenance.mjs';

export { isSafeRelativePath, parseStrictJson };

const TOTAL_ARTIFACTS = 37;
const MANIFEST_PATH = 'manifest.json';
const USAGE = 'usage: check-port-parity.mjs --candidate <dir> --candidate-repo <repo> | --export <dir>';

function normalizeText(text) {
  return normalizeLf(text).replaceAll('\r', '\n').replace(/\n*$/, '\n');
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
  const tree = walkArtifactTree(candidateRoot);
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
    manifestValid = validateManifestShape(
      manifest,
      { label: 'port parity', provider: 'rust', artifactPaths: entries.map((entry) => entry.candidatePath) },
      violations
    );
  }
  if (!manifestValid) {
    return { violations: [...new Set(violations)].sort(), matched: 0, total: TOTAL_ARTIFACTS };
  }
  verifyArtifactProvenance({ root, repo: options.candidateRepo, manifest, label: 'port parity', violations });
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
