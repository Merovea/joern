import { basename } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, fileExists, isSafeRelativePath, readJson, ROOT, violationsToError, walkFiles } from './lib.mjs';
import { validateBehaviorContract, validateCliContract, validateSchemaContract } from './check-contract.mjs';
import { querydbCoverage } from './check-inventory.mjs';
import { checkFuzz } from './check-fuzz.mjs';
import { checkDst } from './check-dst.mjs';
import { checkChaos } from './check-chaos.mjs';
import { checkMutation } from './check-mutation.mjs';
import { checkModelStatic } from './check-model.mjs';
import { validateQuerydbOracle } from './check-querydb-oracle.mjs';
import { querydbExpansion } from './querydb-oracle-bundle.mjs';

export const REQUIRED_PORT_LAYERS = ['schema', 'behavior', 'cli', 'querydb', 'fuzz', 'mutation', 'dst', 'chaos', 'model'];

export const PORT_ABSOLUTE_FLOORS = {
  schema: { minArtifacts: 1 },
  behavior: { minFixtures: 13, minDataflowFixtures: 2 },
  cli: { minEntries: 21 },
  querydb: { minScanners: 37, minTests: 41, minFixtures: 50, minExpectedQueries: 58, minNonEmptyQueries: 56, minTraversalCases: 8 },
  fuzz: { minTargets: 13, minSeeds: 3, minCasesPerSeed: 4 },
  mutation: { minMutants: 12, minScore: 80, minCoverage: 100 },
  dst: { minScenarios: 2, minSeeds: 4, minNightlySeeds: 8 },
  chaos: { minHandlers: 14, minScenarios: 14 },
  model: { minFiles: 3 }
};

const EXPECTED_BUNDLE_ARTIFACT_COUNT = 126;

const EXPECTED_LAYER_DEFINITIONS = {
  schema: { validator: 'schema', files: ['guardrails/contracts/cpg-schema.json'], floorKeys: ['minArtifacts'] },
  behavior: { validator: 'behavior', files: ['guardrails/contracts/behavior/config.json'], floorKeys: ['minFixtures', 'minDataflowFixtures'] },
  cli: { validator: 'cli', files: ['guardrails/contracts/behavior/cli.json'], floorKeys: ['minEntries'] },
  querydb: { validator: 'querydb', files: ['guardrails/inventory.json', 'guardrails/thresholds.json'], floorKeys: ['minScanners', 'minTests', 'minFixtures', 'minExpectedQueries', 'minNonEmptyQueries', 'minTraversalCases'] },
  fuzz: { validator: 'fuzz', files: ['guardrails/fuzz/config.json', 'guardrails/fuzz/corpus.json'], floorKeys: ['minTargets', 'minSeeds', 'minCasesPerSeed'] },
  mutation: { validator: 'mutation', files: ['guardrails/mutation/config.json'], floorKeys: ['minMutants', 'minScore', 'minCoverage'] },
  dst: { validator: 'dst', files: ['guardrails/dst/config.json'], floorKeys: ['minScenarios', 'minSeeds', 'minNightlySeeds'] },
  chaos: { validator: 'chaos', files: ['guardrails/chaos/scenarios.json'], floorKeys: ['minHandlers', 'minScenarios'] },
  model: {
    validator: 'model',
    files: ['guardrails/model/WorkspaceLifecycle.cfg', 'guardrails/model/WorkspaceLifecycle.tla', 'guardrails/statecharts/workspace-project.json'],
    floorKeys: ['minFiles']
  }
};

const EXPECTED_BUNDLE_ARTIFACTS = [
  { id: 'schema', oracle: 'guardrails/contracts/cpg-schema.json', candidate: 'cpg-schema.json', media: 'json', transform: 'identity' },
  { id: 'cli', oracle: 'guardrails/contracts/behavior/cli.json', candidate: 'cli.json', media: 'json', transform: 'identity' },
  { id: 'behavior-config', oracle: 'guardrails/contracts/behavior/config.json', candidate: 'behavior/config.json', media: 'json', transform: 'behavior-config' },
  { id: 'behavior-fixtures', oracleKind: 'behavior-fixtures', candidatePattern: 'behavior/fixtures/<id>/<basename>', media: 'text' },
  { id: 'behavior-snapshots', oracleKind: 'behavior-snapshots', candidatePattern: 'behavior/snapshots/<id>.json', media: 'json' },
  { id: 'fuzz-corpus', oracle: 'guardrails/fuzz/corpus.json', candidate: 'fuzz/corpus.json', media: 'json', transform: 'identity' },
  { id: 'fuzz-config', oracle: 'guardrails/fuzz/config.json', candidate: 'fuzz/config.json', media: 'json', transform: 'fuzz-config' },
  { id: 'port-config', oracle: 'guardrails/contracts/port/config.json', candidate: 'port/config.json', media: 'json', transform: 'identity' },
  { id: 'port-bar', oracle: 'guardrails/port-bar.json', candidate: 'port-bar.json', media: 'json', transform: 'identity' },
  { id: 'ontology', oracle: 'guardrails/ontology.json', candidate: 'ontology.json', media: 'json', transform: 'identity' },
  { id: 'statechart', oracle: 'guardrails/statecharts/workspace-project.json', candidate: 'statecharts/workspace-project.json', media: 'json', transform: 'identity' },
  { id: 'model-tla', oracle: 'guardrails/model/WorkspaceLifecycle.tla', candidate: 'model/WorkspaceLifecycle.tla', media: 'text', transform: 'identity' },
  { id: 'model-cfg', oracle: 'guardrails/model/WorkspaceLifecycle.cfg', candidate: 'model/WorkspaceLifecycle.cfg', media: 'text', transform: 'identity' },
  { id: 'querydb-config', oracle: 'guardrails/contracts/querydb/config.json', candidate: 'querydb/config.json', media: 'json', transform: 'identity' },
  { id: 'querydb-traversal', oracle: 'guardrails/contracts/querydb/traversal.json', candidate: 'querydb/traversal.json', media: 'json', transform: 'identity' },
  { id: 'querydb-fixtures', oracleKind: 'querydb-fixtures', candidatePattern: 'querydb/fixtures/<id>/<basename>', media: 'text' },
  { id: 'querydb-expected', oracleKind: 'querydb-expected', candidatePattern: 'querydb/expected/<id>.json', media: 'json' }
];

const EXPECTED_BEHAVIOR_FIXTURE_BASENAMES = {
  abap2cpg: 'abap2cpg.clas.abap',
  c2cpg: 'c2cpg.c',
  csharpsrc2cpg: 'csharpsrc2cpg.cs',
  gosrc2cpg: 'gosrc2cpg.go',
  javasrc2cpg: 'javasrc2cpg.java',
  jimple2cpg: 'jimple2cpg.java',
  jssrc2cpg: 'jssrc2cpg.js',
  kotlin2cpg: 'kotlin2cpg.kt',
  php2cpg: 'php2cpg.php',
  pysrc2cpg: 'pysrc2cpg.py',
  rubysrc2cpg: 'rubysrc2cpg.rb',
  rust2cpg: 'rust2cpg.rs',
  swiftsrc2cpg: 'swiftsrc2cpg.swift'
};

const EXPECTED_BUNDLE_CANDIDATE_PATHS = [
  'behavior/config.json', 'behavior/fixtures/abap2cpg/abap2cpg.clas.abap', 'behavior/fixtures/c2cpg/c2cpg.c', 'behavior/fixtures/csharpsrc2cpg/csharpsrc2cpg.cs', 'behavior/fixtures/gosrc2cpg/gosrc2cpg.go', 'behavior/fixtures/javasrc2cpg/javasrc2cpg.java',
  'behavior/fixtures/jimple2cpg/jimple2cpg.java', 'behavior/fixtures/jssrc2cpg/jssrc2cpg.js', 'behavior/fixtures/kotlin2cpg/kotlin2cpg.kt', 'behavior/fixtures/php2cpg/php2cpg.php', 'behavior/fixtures/pysrc2cpg/pysrc2cpg.py', 'behavior/fixtures/rubysrc2cpg/rubysrc2cpg.rb',
  'behavior/fixtures/rust2cpg/rust2cpg.rs', 'behavior/fixtures/swiftsrc2cpg/swiftsrc2cpg.swift', 'behavior/snapshots/abap2cpg.json', 'behavior/snapshots/c2cpg.json', 'behavior/snapshots/csharpsrc2cpg.json', 'behavior/snapshots/gosrc2cpg.json',
  'behavior/snapshots/javasrc2cpg.json', 'behavior/snapshots/jimple2cpg.json', 'behavior/snapshots/jssrc2cpg.json', 'behavior/snapshots/kotlin2cpg.json', 'behavior/snapshots/php2cpg.json', 'behavior/snapshots/pysrc2cpg.json',
  'behavior/snapshots/rubysrc2cpg.json', 'behavior/snapshots/rust2cpg.json', 'behavior/snapshots/swiftsrc2cpg.json', 'cli.json', 'cpg-schema.json', 'fuzz/config.json',
  'fuzz/corpus.json', 'model/WorkspaceLifecycle.cfg', 'model/WorkspaceLifecycle.tla', 'ontology.json', 'port-bar.json', 'port/config.json',
  'querydb/config.json', 'querydb/expected/android/ArbitraryFileWrites.json', 'querydb/expected/android/ExternalStorage.json', 'querydb/expected/android/Intents.json', 'querydb/expected/android/JavaScriptInterface.json', 'querydb/expected/android/Misconfigurations.json',
  'querydb/expected/android/RootDetection.json', 'querydb/expected/android/UnprotectedAppParts.json', 'querydb/expected/android/UnsafeReflection.json', 'querydb/expected/c/CopyLoops.json', 'querydb/expected/c/CredentialDrop.json', 'querydb/expected/c/DangerousFunctions.json',
  'querydb/expected/c/FileOpRace.json', 'querydb/expected/c/HeapBasedOverflow.json', 'querydb/expected/c/IntegerTruncations.json', 'querydb/expected/c/Metrics.json', 'querydb/expected/c/MissingLengthCheck.json', 'querydb/expected/c/NullTermination.json',
  'querydb/expected/c/RetvalChecks.json', 'querydb/expected/c/SignedLeftShift.json', 'querydb/expected/c/SocketApi.json', 'querydb/expected/c/UseAfterFree.json', 'querydb/expected/ghidra/DangerousFunctions.json', 'querydb/expected/ghidra/UserInputIntoDangerousFunctions.json',
  'querydb/expected/java/CertificateChecks.json', 'querydb/expected/java/CrossSiteScripting.json', 'querydb/expected/java/CryptographyMisuse.json', 'querydb/expected/java/DangerousFunctions.json', 'querydb/expected/java/SQLInjection.json', 'querydb/expected/java/SpringExpressionLanguageInjection.json',
  'querydb/expected/kotlin/NetworkCommunication.json', 'querydb/expected/kotlin/NetworkProtocols.json', 'querydb/expected/kotlin/PathTraversals.json', 'querydb/expected/php/MagicHash.json', 'querydb/expected/php/PhpJoern.json', 'querydb/expected/php/SQLInjection.json',
  'querydb/expected/php/ShellExec.json', 'querydb/expected/php/TwigTemplateInjection.json', 'querydb/fixtures/android/ArbitraryFileWrites/AndroidManifest.xml', 'querydb/fixtures/android/ArbitraryFileWrites/MainActivity.java', 'querydb/fixtures/android/ArbitraryFileWrites/WriteFileBroadcastReceiver.java', 'querydb/fixtures/android/ExternalStorage/AndroidManifest.xml',
  'querydb/fixtures/android/ExternalStorage/DexClassLoaderActivity.java', 'querydb/fixtures/android/Intents/AndroidManifest.xml', 'querydb/fixtures/android/Intents/DeepLinkActivity.java', 'querydb/fixtures/android/JavaScriptInterface/AndroidManifest.xml', 'querydb/fixtures/android/JavaScriptInterface/JavaScriptBridge.java', 'querydb/fixtures/android/JavaScriptInterface/MainActivity.java',
  'querydb/fixtures/android/Misconfigurations/AndroidManifest.xml', 'querydb/fixtures/android/Misconfigurations/SomeActivity.kt', 'querydb/fixtures/android/Misconfigurations/build.gradle', 'querydb/fixtures/android/RootDetection/RootDetectionActivity.kt', 'querydb/fixtures/android/UnprotectedAppParts/UnprotectedAppParts.kt', 'querydb/fixtures/android/UnsafeReflection/SomeActivity.kt',
  'querydb/fixtures/android/UnsafeReflection/build.gradle', 'querydb/fixtures/c/CopyLoops/Fixture.c', 'querydb/fixtures/c/CredentialDrop/Fixture.c', 'querydb/fixtures/c/DangerousFunctions/Fixture.c', 'querydb/fixtures/c/FileOpRace/Fixture.c', 'querydb/fixtures/c/HeapBasedOverflow/Fixture.c',
  'querydb/fixtures/c/IntegerTruncations/Fixture.c', 'querydb/fixtures/c/Metrics/Fixture.c', 'querydb/fixtures/c/MissingLengthCheck/Fixture.c', 'querydb/fixtures/c/NullTermination/Fixture.c', 'querydb/fixtures/c/RetvalChecks/Fixture.c', 'querydb/fixtures/c/SignedLeftShift/Fixture.c',
  'querydb/fixtures/c/SocketApi/Fixture.c', 'querydb/fixtures/c/UseAfterFree/Fixture.c', 'querydb/fixtures/ghidra/DangerousFunctions/Fixture.c', 'querydb/fixtures/ghidra/UserInputIntoDangerousFunctions/Fixture.c', 'querydb/fixtures/java/CertificateChecks/Fixture.java', 'querydb/fixtures/java/CrossSiteScripting/HttpServletRequest.java',
  'querydb/fixtures/java/CrossSiteScripting/HttpServletResponse.java', 'querydb/fixtures/java/CrossSiteScripting/Servlet.java', 'querydb/fixtures/java/CryptographyMisuse/Fixture.java', 'querydb/fixtures/java/DangerousFunctions/Fixture.java', 'querydb/fixtures/java/SQLInjection/Controller.java', 'querydb/fixtures/java/SQLInjection/ModelAndView.java',
  'querydb/fixtures/java/SpringExpressionLanguageInjection/Fixture.java', 'querydb/fixtures/kotlin/NetworkCommunication/Fixture.kt', 'querydb/fixtures/kotlin/NetworkProtocols/Fixture.kt', 'querydb/fixtures/kotlin/PathTraversals/Fixture.kt', 'querydb/fixtures/php/MagicHash/Fixture.php', 'querydb/fixtures/php/PhpJoern/Fixture.php',
  'querydb/fixtures/php/SQLInjection/Fixture.php', 'querydb/fixtures/php/ShellExec/Fixture.php', 'querydb/fixtures/php/TwigTemplateInjection/Fixture.php', 'querydb/fixtures/traversal/Fixture.c', 'querydb/traversal.json', 'statecharts/workspace-project.json'
];

const LAYER_VALIDATORS = {
  schema: (root) => validateSchemaContract(root),
  behavior: (root) => validateBehaviorContract(root).violations,
  cli: (root) => validateCliContract(root).violations,
  querydb: (root) => {
    const allFiles = walkFiles(root);
    const oracle = validateQuerydbOracle(root);
    const coverage = querydbCoverage(root, allFiles, readJson(root, 'guardrails/inventory.json'), readJson(root, 'guardrails/thresholds.json'));
    return [...oracle.violations, ...coverage.violations];
  },
  fuzz: (root) => checkFuzz(root).violations,
  mutation: (root) => checkMutation(root).violations,
  dst: (root) => checkDst(root).violations,
  chaos: (root) => checkChaos(root).violations,
  model: (root) => checkModelStatic(root).violations
};

const LAYER_ACTUAL_COUNTS = {
  schema: (root, layer) => ({ minArtifacts: layer.files.filter((file) => fileExists(root, file)).length }),
  behavior: (root) => {
    const fixtures = readJson(root, 'guardrails/contracts/behavior/config.json').fixtures ?? [];
    return { minFixtures: fixtures.length, minDataflowFixtures: fixtures.filter((fixture) => fixture.dataflow === true).length };
  },
  cli: (root) => ({ minEntries: (readJson(root, 'guardrails/contracts/behavior/cli.json').entries ?? []).length }),
  querydb: (root) => {
    const allFiles = walkFiles(root);
    const coverage = querydbCoverage(root, allFiles, readJson(root, 'guardrails/inventory.json'), readJson(root, 'guardrails/thresholds.json'));
    const oracle = validateQuerydbOracle(root);
    const testCount = allFiles.filter((rel) => rel.startsWith('querydb/src/test/scala/io/joern/scanners/') && rel.endsWith('.scala')).length;
    return {
      minScanners: coverage.total,
      minTests: testCount,
      minFixtures: oracle.fixtureCount,
      minExpectedQueries: oracle.queryCount,
      minNonEmptyQueries: oracle.nonEmptyQueryCount,
      minTraversalCases: oracle.traversalCaseCount
    };
  },
  fuzz: (root) => {
    const config = readJson(root, 'guardrails/fuzz/config.json');
    return { minTargets: (config.targets ?? []).length, minSeeds: (config.seeds ?? []).length, minCasesPerSeed: config.casesPerSeed };
  },
  mutation: (root) => {
    const config = readJson(root, 'guardrails/mutation/config.json');
    return { minMutants: (config.mutants ?? []).length, minScore: config.floor, minCoverage: config.coverageFloor };
  },
  dst: (root) => {
    const config = readJson(root, 'guardrails/dst/config.json');
    return { minScenarios: (config.scenarios ?? []).length, minSeeds: (config.seeds ?? []).length, minNightlySeeds: (config.nightlySeeds ?? []).length };
  },
  chaos: (root) => {
    const config = readJson(root, 'guardrails/chaos/scenarios.json');
    return { minHandlers: (config.handlers ?? []).length, minScenarios: (config.scenarios ?? []).length };
  },
  model: (root, layer) => ({ minFiles: layer.files.filter((file) => fileExists(root, file)).length })
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSortedUniqueStrings(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'string' && item !== '') &&
    value.every((item, index) => index === 0 || value[index - 1] < item)
  );
}

function sortedStrings(value) {
  return [...value].sort();
}

function validateLayer(config, violations) {
  if (!Array.isArray(config.layers)) {
    violations.push('port config layers must contain exactly 9 layers in order');
    return;
  }
  const seen = new Set();
  let structuralError = false;
  for (const layer of config.layers) {
    if (!isPlainObject(layer) || typeof layer.id !== 'string') {
      violations.push(`port config invalid layer ${JSON.stringify(layer?.id ?? null)}`);
      structuralError = true;
      continue;
    }
    const id = layer.id;
    if (seen.has(id)) {
      violations.push(`port config duplicate layer ${id}`);
      structuralError = true;
      continue;
    }
    seen.add(id);
    if (!REQUIRED_PORT_LAYERS.includes(id)) {
      violations.push(`port config unknown layer ${id}`);
      structuralError = true;
      continue;
    }
    if (!fieldKeysEqual(layer, ['floors', 'id', 'validator', 'files'])) {
      violations.push(`port config invalid layer ${id}`);
      structuralError = true;
      continue;
    }
    const expected = EXPECTED_LAYER_DEFINITIONS[id];
    let layerError = false;
    if (layer.validator !== expected.validator) {
      violations.push(`port config layer ${id} validator mismatch`);
      layerError = true;
    }
    if (!isDeepStrictEqual(layer.files, expected.files)) {
      violations.push(`port config layer ${id} files mismatch`);
      layerError = true;
    }
    if (!isPlainObject(layer.floors) || !isDeepStrictEqual(Object.keys(layer.floors).sort(), sortedStrings(expected.floorKeys))) {
      violations.push(`port config layer ${id} floors mismatch`);
      layerError = true;
    } else {
      for (const key of expected.floorKeys) {
        const value = layer.floors[key];
        if (!Number.isInteger(value)) {
          violations.push(`port config layer ${id} floors mismatch`);
          layerError = true;
        } else if (value < PORT_ABSOLUTE_FLOORS[id][key]) {
          violations.push(`port config layer ${id} floor ${key} below absolute minimum ${PORT_ABSOLUTE_FLOORS[id][key]}`);
          layerError = true;
        }
      }
    }
    if (layerError) structuralError = true;
  }
  for (const id of REQUIRED_PORT_LAYERS) {
    if (!seen.has(id)) {
      violations.push(`port config missing layer ${id}`);
      structuralError = true;
    }
  }
  if (!structuralError && !isDeepStrictEqual(config.layers.map((layer) => layer.id), REQUIRED_PORT_LAYERS)) {
    violations.push('port config layers must contain exactly 9 layers in order');
  }
}

function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), sortedStrings(expectedKeys));
}

function validateBundle(config, root, violations) {
  const bundle = config.bundle;
  if (!isPlainObject(bundle)) {
    violations.push('port config bundle invalid');
    return;
  }
  if (!fieldKeysEqual(bundle, ['artifacts', 'candidateManifest', 'snapshotExclusions', 'version']) || bundle.version !== 1) {
    violations.push('port config bundle invalid');
  }
  if (!isPlainObject(bundle.snapshotExclusions) || !isDeepStrictEqual(bundle.snapshotExclusions, { META_DATA: ['HASH', 'ROOT'] })) {
    violations.push('port config snapshotExclusions invalid');
  }
  if (!isDeepStrictEqual(bundle.candidateManifest, { path: 'manifest.json', provider: 'rust', version: 1 })) {
    violations.push('port config bundle invalid');
  }
  const artifacts = bundle.artifacts;
  if (!Array.isArray(artifacts) || artifacts.length !== EXPECTED_BUNDLE_ARTIFACTS.length) {
    violations.push('port config bundle invalid');
    return;
  }
  let artifactError = false;
  for (let index = 0; index < EXPECTED_BUNDLE_ARTIFACTS.length; index += 1) {
    const actual = artifacts[index];
    const expected = EXPECTED_BUNDLE_ARTIFACTS[index];
    if (!isPlainObject(actual) || actual.id !== expected.id) {
      violations.push('port config bundle invalid');
      artifactError = true;
      continue;
    }
    let entryUnsafe = false;
    for (const field of ['oracle', 'candidate', 'candidatePattern']) {
      if (typeof actual[field] === 'string' && !isSafeRelativePath(actual[field])) {
        violations.push(`port config bundle unsafe path ${actual[field]}`);
        artifactError = true;
        entryUnsafe = true;
      }
    }
    if (entryUnsafe) continue;
    if (!isDeepStrictEqual(actual, expected)) {
      violations.push(`port config bundle artifact ${actual.id} mismatch`);
      artifactError = true;
    }
  }
  if (artifactError) return;
  validateBundleExpansion(root, artifacts, violations);
}

function validateBundleExpansion(root, artifacts, violations) {
  let fixtures = [];
  try {
    fixtures = readJson(root, 'guardrails/contracts/behavior/config.json').fixtures ?? [];
  } catch {
    violations.push('port config bundle invalid');
    return;
  }
  let artifactError = false;
  let expandedMismatch = fixtures.length !== Object.keys(EXPECTED_BEHAVIOR_FIXTURE_BASENAMES).length;
  const fixtureIds = new Set();
  const fixturePaths = [];
  for (const fixture of fixtures) {
    const id = fixture.id;
    const sourceFile = fixture.sourceFile;
    const snapshot = fixture.snapshot;
    if (typeof id !== 'string' || !isSafeRelativePath(id) || id.includes('/') || typeof sourceFile !== 'string' || !isSafeRelativePath(sourceFile) || typeof snapshot !== 'string' || !isSafeRelativePath(snapshot)) {
      violations.push(`port config bundle unsafe path ${typeof sourceFile === 'string' ? sourceFile : String(id)}`);
      artifactError = true;
      continue;
    }
    const expectedBasename = EXPECTED_BEHAVIOR_FIXTURE_BASENAMES[id];
    if (expectedBasename === undefined || fixtureIds.has(id)) expandedMismatch = true;
    fixtureIds.add(id);
    if (sourceFile !== `guardrails/contracts/behavior/fixtures/${expectedBasename}` || snapshot !== `guardrails/contracts/behavior/snapshots/${id}.json`) expandedMismatch = true;
    fixturePaths.push(`behavior/fixtures/${id}/${basename(sourceFile)}`, `behavior/snapshots/${id}.json`);
  }
  let querydbEntries = null;
  try {
    querydbEntries = querydbExpansion(root);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    violations.push(message.startsWith('port config bundle ') ? message : 'port config bundle expanded artifacts mismatch');
    artifactError = true;
  }
  const querydbPaths = querydbEntries === null ? [] : querydbEntries.map((entry) => entry.candidatePath);
  const candidatePaths = [...artifacts.flatMap((artifact) => (typeof artifact.candidate === 'string' ? [artifact.candidate] : [])), ...fixturePaths, ...querydbPaths].sort();
  const seen = new Map();
  const seenLower = new Map();
  for (const candidatePath of candidatePaths) {
    if (seen.has(candidatePath)) violations.push(`port config bundle duplicate candidate path ${candidatePath}`);
    else if (seenLower.has(candidatePath.toLowerCase())) violations.push(`port config bundle case-colliding candidate path ${candidatePath}`);
    seen.set(candidatePath, true);
    if (!seenLower.has(candidatePath.toLowerCase())) seenLower.set(candidatePath.toLowerCase(), candidatePath);
  }
  if (candidatePaths.length !== EXPECTED_BUNDLE_ARTIFACT_COUNT || !isDeepStrictEqual(candidatePaths, EXPECTED_BUNDLE_CANDIDATE_PATHS)) expandedMismatch = true;
  if (!artifactError && expandedMismatch) violations.push('port config bundle expanded artifacts mismatch');
}

function validateRustProvider(config, root, violations) {
  const provider = config.rustProvider;
  if (!isPlainObject(provider) || !fieldKeysEqual(provider, ['neutralChecks', 'producerChecks', 'requiredDeepChecks'])) {
    violations.push('port config rustProvider invalid');
    return;
  }
  const portBar = readJson(root, 'guardrails/port-bar.json');
  const neutral = sortedStrings(portBar.neutralChecks ?? []);
  const requiredDeep = sortedStrings(portBar.requiredDeepLanes ?? []);
  const rustChecks = portBar.providers?.rust?.exampleRequiredChecks ?? [];
  const producer = sortedStrings(rustChecks.filter((name) => !neutral.includes(name) && !requiredDeep.includes(name)));
  for (const [key, expected] of [['neutralChecks', neutral], ['requiredDeepChecks', requiredDeep], ['producerChecks', producer]]) {
    const value = provider[key];
    if (!isSortedUniqueStrings(value) || !isDeepStrictEqual(value, expected)) {
      violations.push(`port config rustProvider ${key} mismatch`);
    }
  }
}

function validateTopLevelConfig(root, config, violations) {
  if (config.version !== 1) violations.push('port config version must be 1');
  validateLayer(config, violations);
  validateBundle(config, root, violations);
  validateRustProvider(config, root, violations);
}

export function bundleArtifacts(root = ROOT) {
  const config = readJson(root, 'guardrails/contracts/port/config.json');
  const behavior = readJson(root, 'guardrails/contracts/behavior/config.json');
  const bundle = config.bundle;
  if (!isPlainObject(bundle) || !Array.isArray(bundle.artifacts) || bundle.artifacts.length !== EXPECTED_BUNDLE_ARTIFACTS.length) {
    throw new Error('port config bundle invalid');
  }
  for (let index = 0; index < bundle.artifacts.length; index += 1) {
    const artifact = bundle.artifacts[index];
    const expected = EXPECTED_BUNDLE_ARTIFACTS[index];
    if (!isPlainObject(artifact) || artifact.id !== expected.id) throw new Error('port config bundle invalid');
    for (const field of ['oracle', 'candidate', 'candidatePattern']) {
      if (typeof artifact[field] === 'string' && !isSafeRelativePath(artifact[field])) {
        throw new Error(`port config bundle unsafe path ${artifact[field]}`);
      }
    }
    if (!isDeepStrictEqual(artifact, expected)) throw new Error(`port config bundle artifact ${artifact.id} mismatch`);
  }
  const rawFixtures = behavior.fixtures ?? [];
  if (!Array.isArray(rawFixtures) || rawFixtures.length !== Object.keys(EXPECTED_BEHAVIOR_FIXTURE_BASENAMES).length) {
    throw new Error('port config bundle expanded artifacts mismatch');
  }
  for (const fixture of rawFixtures) {
    const id = fixture.id;
    const sourceFile = fixture.sourceFile;
    const snapshot = fixture.snapshot;
    if (typeof id !== 'string' || !isSafeRelativePath(id) || id.includes('/') || typeof sourceFile !== 'string' || !isSafeRelativePath(sourceFile) || typeof snapshot !== 'string' || !isSafeRelativePath(snapshot)) {
      throw new Error(`port config bundle unsafe path ${typeof sourceFile === 'string' ? sourceFile : String(id)}`);
    }
    const expectedBasename = EXPECTED_BEHAVIOR_FIXTURE_BASENAMES[id];
    if (expectedBasename === undefined || sourceFile !== `guardrails/contracts/behavior/fixtures/${expectedBasename}` || snapshot !== `guardrails/contracts/behavior/snapshots/${id}.json`) {
      throw new Error('port config bundle expanded artifacts mismatch');
    }
  }
  const fixtures = [...rawFixtures].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const querydbEntries = querydbExpansion(root);
  const entries = [];
  for (const artifact of bundle.artifacts) {
    if (artifact.oracleKind === 'behavior-fixtures') {
      for (const fixture of fixtures) {
        entries.push({
          id: artifact.id,
          media: artifact.media,
          transform: 'identity',
          oraclePath: fixture.sourceFile,
          candidatePath: `behavior/fixtures/${fixture.id}/${basename(fixture.sourceFile)}`
        });
      }
    } else if (artifact.oracleKind === 'behavior-snapshots') {
      for (const fixture of fixtures) {
        entries.push({
          id: artifact.id,
          media: artifact.media,
          transform: 'identity',
          oraclePath: fixture.snapshot,
          candidatePath: `behavior/snapshots/${fixture.id}.json`
        });
      }
    } else if (artifact.oracleKind === 'querydb-fixtures' || artifact.oracleKind === 'querydb-expected') {
      continue;
    } else {
      entries.push({
        id: artifact.id,
        media: artifact.media,
        transform: artifact.transform,
        oraclePath: artifact.oracle,
        candidatePath: artifact.candidate
      });
    }
  }
  entries.push(...querydbEntries);
  const sortedEntries = entries.sort((left, right) => (left.candidatePath < right.candidatePath ? -1 : left.candidatePath > right.candidatePath ? 1 : 0));
  const candidatePaths = sortedEntries.map((entry) => entry.candidatePath);
  if (candidatePaths.length !== EXPECTED_BUNDLE_ARTIFACT_COUNT || !isDeepStrictEqual(candidatePaths, EXPECTED_BUNDLE_CANDIDATE_PATHS)) {
    throw new Error('port config bundle expanded artifacts mismatch');
  }
  return sortedEntries;
}

function layerViolationsFor(root, layer) {
  const violations = [];
  for (const file of layer.files) {
    if (!fileExists(root, file)) {
      violations.push(`port config layer ${layer.id} artifact missing ${file}`);
    }
  }
  if (violations.length > 0) return violations;
  try {
    violations.push(...LAYER_VALIDATORS[layer.id](root));
  } catch (error) {
    violations.push(`port config layer ${layer.id} validator error: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const actual = LAYER_ACTUAL_COUNTS[layer.id](root, layer);
    for (const key of Object.keys(PORT_ABSOLUTE_FLOORS[layer.id])) {
      const floor = layer.floors[key];
      if (actual[key] < floor) violations.push(`port config layer ${layer.id} floor ${key} not met: got ${actual[key]}`);
    }
  } catch (error) {
    violations.push(`port config layer ${layer.id} validator error: ${error instanceof Error ? error.message : String(error)}`);
  }
  return violations;
}

export function checkPortOracle(root = ROOT) {
  let config;
  try {
    config = readJson(root, 'guardrails/contracts/port/config.json');
  } catch (error) {
    return {
      violations: [error instanceof Error ? error.message : String(error)],
      coverage: { covered: 0, total: 9, uncovered: sortedStrings(REQUIRED_PORT_LAYERS) },
      layers: REQUIRED_PORT_LAYERS.map((id) => ({ id, covered: false }))
    };
  }
  const topLevelViolations = [];
  try {
    validateTopLevelConfig(root, config, topLevelViolations);
  } catch (error) {
    topLevelViolations.push(`port config invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (topLevelViolations.length > 0) {
    return {
      violations: [...new Set(topLevelViolations)].sort(),
      coverage: { covered: 0, total: 9, uncovered: sortedStrings(REQUIRED_PORT_LAYERS) },
      layers: REQUIRED_PORT_LAYERS.map((id) => ({ id, covered: false }))
    };
  }
  const violations = [];
  const uncovered = [];
  const layers = [];
  for (const layer of config.layers) {
    const layerViolations = layerViolationsFor(root, layer);
    violations.push(...layerViolations);
    const covered = layerViolations.length === 0;
    layers.push({ id: layer.id, covered });
    if (!covered) uncovered.push(layer.id);
  }
  return {
    violations: [...new Set(violations)].sort(),
    coverage: { covered: layers.filter((layer) => layer.covered).length, total: 9, uncovered: uncovered.sort() },
    layers
  };
}

cliMain(import.meta.url, () => {
  const result = checkPortOracle(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-port-oracle', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('port oracle: 9 contract layers valid\n');
  return 0;
});
