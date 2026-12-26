import { resolve } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { canonicalJson, cliMain, fileExists, readJson, readText, ROOT, sha256Bytes, violationsToError } from './lib.mjs';

const SERIALIZATION_FORMATS = [
  { id: 'cpg-binary', kind: 'storage', media: 'binary', extension: 'bin', representations: ['storage'], roundTrip: true, scope: 'provider-local', wire: { mode: 'flatgraph-storage' } },
  { id: 'dot', kind: 'export', media: 'text/dot', extension: 'dot', representations: ['all', 'ast', 'cfg', 'cdg', 'cpg', 'cpg14', 'ddg', 'pdg'], roundTrip: false, scope: 'interchange-oneway', wire: { flatgraphFile: 'export.dot', header: 'digraph', methodFiles: ['ast', 'cfg', 'cdg', 'cpg', 'ddg', 'pdg'] } },
  { id: 'graphml', kind: 'export', media: 'application/xml', extension: 'xml', representations: ['all', 'cpg'], roundTrip: true, scope: 'interchange-roundtrip', wire: { file: 'export.xml', root: '<graphml' } },
  { id: 'graphson', kind: 'export', media: 'application/json', extension: 'json', representations: ['all', 'cpg'], roundTrip: true, scope: 'interchange-roundtrip', wire: { edgeType: 'g:Edge', file: 'export.json', vertexType: 'g:Vertex' } },
  { id: 'neo4jcsv', kind: 'export', media: 'text/csv', extension: 'csv', representations: ['all', 'cpg'], roundTrip: true, scope: 'interchange-roundtrip', wire: { dataSuffix: '_data.csv', edgePrefix: 'edges_', headerSuffix: '_header.csv', minCsvFiles: 2, nodePrefix: 'nodes_' } },
  { id: 'sarif', kind: 'json', media: 'application/sarif+json', extension: 'sarif', representations: ['finding'], roundTrip: true, scope: 'interchange-roundtrip', wire: { resultCount: 1, ruleCount: 1, runCount: 1, schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json', version: '2.1.0' } },
  { id: 'slice-dataflow-json', kind: 'json', media: 'application/json', extension: 'json', representations: ['data-flow'], roundTrip: true, scope: 'interchange-roundtrip', wire: { keys: ['$type', 'edges', 'nodes'] } },
  { id: 'slice-usage-json', kind: 'json', media: 'application/json', extension: 'json', representations: ['usages'], roundTrip: true, scope: 'interchange-roundtrip', wire: { keys: ['$type', 'objectSlices', 'userDefinedTypes'] } },
  { id: 'vectors-json', kind: 'json', media: 'application/json', extension: 'json', representations: ['out', 'stdout'], roundTrip: true, scope: 'interchange-roundtrip', wire: { arrayKeys: ['edges', 'objects', 'vectors'], featureKey: 'dimToFeature', keys: ['edges', 'objects', 'vectors'] } }
];

export const SERIALIZATION_FORMAT_IDS = SERIALIZATION_FORMATS.map((item) => item.id);
const INTERCHANGE_FORMAT_IDS = SERIALIZATION_FORMATS.filter((item) => item.scope.startsWith('interchange-')).map((item) => item.id);

const EXPECTED_FORMAT_ROUNDTRIPS = [
  { id: 'graphml', format: 'graphml', mode: 'export-import' },
  { id: 'graphson', format: 'graphson', mode: 'export-import' },
  { id: 'neo4jcsv', format: 'neo4jcsv', mode: 'export-import' },
  { id: 'sarif', format: 'sarif', mode: 'write-parse' },
  { id: 'slice-dataflow-json', format: 'slice-dataflow-json', mode: 'decode' },
  { id: 'slice-usage-json', format: 'slice-usage-json', mode: 'decode' },
  { id: 'vectors-json', format: 'vectors-json', mode: 'write-parse' }
];
export const ROUNDTRIP_IDS = EXPECTED_FORMAT_ROUNDTRIPS.map((item) => item.id);
const EXPECTED_FIXTURE = { id: 'serialization-oracle', sourceBehaviorFixture: 'c2cpg' };
const EXPECTED_GRAPH_SNAPSHOT = 'behavior/snapshots/c2cpg.json';
const EXPECTED_ROUNDTRIPS_KEYS = ['version', 'fixtureId', 'graphSnapshot', 'graphDigest', 'nodeCount', 'edgeCount', 'nodeLabelCounts', 'edgeLabelCounts', 'roundTrips', 'observations'];
const EXPECTED_OBSERVATION_KEYS = ['binaryRoundTrip', 'dotDumpFiles', 'dotFlatgraphFiles', 'graphmlFiles', 'graphsonFiles', 'neo4jcsvFiles', 'sarif', 'sliceDataflowKeys', 'sliceUsageKeys', 'vectorsKeys'];
const EXPECTED_SARIF = { resultCount: 1, ruleCount: 1, runCount: 1, schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json', version: '2.1.0' };
const DOT_SUFFIXES = ['ast', 'cfg', 'cdg', 'ddg', 'pdg', 'cpg'];
const FORBIDDEN_PATTERNS = [
  /(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]/,
  /(?:^|[\s"'(=,:;])\/(?:Users|home|tmp|var\/folders)\//,
  /(?:^|[\\/])users[\\/]/i,
  /rustc_fingerprint/,
  /rustc \d+\.\d+\.\d+/,
  /x86_64-pc-windows-msvc/,
  /target[\\/]\.rustc_info\.json/
];

const SERIALIZATION_OWNERSHIP = {
  'cpg-binary': {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/CpgBasedTool.scala', ['CpgLoader.load', 'loadFromFile']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  dot: {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala', ['DotExporter', 'DumpAst', 'DumpCfg', 'DumpCdg', 'DumpDdg', 'DumpPdg', 'DumpCpg14', 'unsupportedCombination']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['dot representations']]]
  },
  graphml: {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala', ['GraphMLExporter']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  graphson: {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala', ['GraphSONExporter']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  neo4jcsv: {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala', ['Neo4jCsvExporter']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  sarif: {
    sources: [
      ['semanticcpg/src/main/scala/io/shiftleft/semanticcpg/language/SarifExtension.scala', ['toSarifJson', 'Sarif2_1_0']],
      ['semanticcpg/src/main/scala/io/shiftleft/semanticcpg/sarif/SarifSchema.scala', ['version', 'schema', 'runs']]
    ],
    tests: [
      ['semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/SarifTests.scala', ['create a valid SARIF JSON']],
      ['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]
    ]
  },
  'slice-dataflow-json': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernSlice.scala', ['DataFlowConfig', 'calculateDataFlowSlice', 'toJsonPretty', 'saveSlice']],
      ['dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/slicing/package.scala', ['DataFlowSlice', 'toJsonPretty']]
    ],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  'slice-usage-json': {
    sources: [
      ['dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/slicing/package.scala', ['ProgramUsageSlice', 'toJsonPretty']],
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernSlice.scala', ['UsagesConfig', 'saveSlice']]
    ],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest']]]
  },
  'vectors-json': {
    sources: [['joern-cli/src/main/scala/io/joern/joerncli/JoernVectors.scala', ['writeVectors', 'dimToFeature']]],
    tests: [['joern-cli/src/test/scala/io/joern/joerncli/JoernVectorsTests.scala', ['write valid JSON to the file']]]
  }
};

const CONSOLE_CONTRACTS = [
  { id: 'api', expectations: { array: true, emitOrder: ['name', 'author', 'title', 'description', 'score', 'traversal', 'traversalAsString', 'tags', 'language', 'codeExamples', 'multiFileCodeExamples'], objectKeys: ['author', 'codeExamples', 'description', 'language', 'multiFileCodeExamples', 'name', 'score', 'tags', 'title', 'traversal', 'traversalAsString'], traversal: {} } },
  { id: 'config', expectations: { defaultWorkspaceDirectory: 'workspace', envOverride: 'SHIFTLEFT_OCULAR_INSTALL_DIR', frontendConfigWithArgs: 'immutable-copy', rootMarker: '.installation_root' } },
  { id: 'frontend-server', expectations: { headers: { connection: 'close', contentType: 'text/plain; charset=UTF-8' }, jsonMapping: { input: 'positional', null: 'flag:--<key>', output: 'pair:--output <value>', string: 'pair:--<key> <value>' }, method: 'POST', route: '/run', status: { badRequest: 400, methodNotAllowed: 405, success: 200 } } },
  { id: 'plugin', expectations: { installedNamePattern: 'joernext-<zip-basename-without-.zip>-<jar-basename>', listPlugins: 'sorted-distinct-names', missingFileMessageContains: 'does not exist', missingPluginDirectoryMessageContains: 'does not exist', pluginDirectory: 'lib', rmReturnsRemovedPaths: true } },
  { id: 'repl', expectations: { commands: ['close', 'cpg', 'delete', 'exit', 'importCode', 'importCpg', 'open', 'openForInputPath', 'project', 'save', 'switchWorkspace', 'workspace'], helpHeader: 'Welcome to the interactive help system.' } },
  { id: 'script', expectations: { flags: ['--add-plugin', '--classpathEntry', '--command', '--dep', '--for-input-path', '--help', '--import', '--language', '--maxHeight', '--nocolors', '--overwrite', '--param', '--plugins', '--remove-plugin', '--repo', '--run', '--runAfter', '--runBefore', '--scalacOption', '--script', '--server', '--server-allowed-host', '--server-allowed-origin', '--server-auth-password', '--server-auth-token-file', '--server-auth-username', '--server-host', '--server-no-auth', '--server-port', '--src', '--store', '--verbose', '--version'], invalidParamWithoutEquals: 'parse-error', missingScript: { exitCode: 1, stdoutContains: ['does not exist', 'given script file'] }, paramMapExample: { name: 'value' }, paramSeparator: 'first-equals' } },
  { id: 'server-config', expectations: { allowedHostAndOriginUnbounded: true, authTokenEnvVar: 'JOERN_SERVER_AUTH_TOKEN', authUsernameWithoutPasswordRejected: true, crossOriginStatus: 403, defaultHost: 'localhost', defaultPort: 8080, defaultRequiresGeneratedToken: true, noAuthWithEnvTokenRejected: true, tokenFilePrecedenceOverEnv: true } },
  { id: 'workspace', expectations: { defaultWorkspaceDirectory: 'workspace', legacyCpg: 'cpg.bin.zip', overlayDirectory: 'overlays', persistentCpg: 'cpg.bin', projectDirectoryName: 'url-encoded', projectFile: 'project.json', projectFileKeys: ['inputPath', 'name'], workingCpg: 'cpg.bin.tmp' } }
];
export const CONSOLE_CONTRACT_IDS = CONSOLE_CONTRACTS.map((item) => item.id);

const CONSOLE_OWNERSHIP = {
  api: {
    sources: [['macros/src/main/scala/io/joern/console/QueryJsonSerialization.scala', ['QueryJsonSerialization', 'traversalAsString', 'multiFileCodeExamples']]],
    tests: [['macros/src/test/scala/io/joern/console/QueryJsonSerializationTests.scala', ['serialize queries to json', 'QueryJsonSerialization.write']]]
  },
  config: {
    sources: [
      ['console/src/main/scala/io/joern/console/ConsoleConfig.scala', ['SHIFTLEFT_OCULAR_INSTALL_DIR', '.installation_root']],
      ['console/src/main/scala/io/joern/console/Console.scala', ['resolve("workspace")']]
    ],
    tests: [['console/src/test/scala/io/joern/console/ConsoleConfigTest.scala', ['contract config defaults', 'SHIFTLEFT_OCULAR_INSTALL_DIR']]]
  },
  'frontend-server': {
    sources: [
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/server/FrontendHTTPServer.scala', ['/run', 'text/plain; charset=UTF-8', 'Connection', 'Method Not Allowed']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/server/FrontendHTTPClient.scala', ['buildRequest']]
    ],
    tests: [['joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/server/FrontendHTTPServerTests.scala', ['contract frontend server protocol', 'return 405 for non-POST requests', 'invoke the handler with the parsed arguments']]]
  },
  plugin: {
    sources: [['console/src/main/scala/io/joern/console/PluginManager.scala', ['joernext-', 'The file', 'Error reading zip', 'listPlugins', 'pluginDir']]],
    tests: [['console/src/test/scala/io/joern/console/PluginManagerTests.scala', ['copy jar files in zip to plugin dir', 'contract plugin messages']]]
  },
  repl: {
    sources: [
      ['console/src/main/scala/io/joern/console/Console.scala', ['@Doc', 'def workspace', 'def switchWorkspace', 'def project', 'def cpg', 'def open', 'def openForInputPath', 'def save', 'def close', 'def delete', 'def importCode', 'def importCpg']],
      ['console/src/main/scala/io/joern/console/Help.scala', ['Welcome to the interactive help system.']]
    ],
    tests: [['console/src/test/scala/io/joern/console/HelpTests.scala', ['provide overview of commands as table', 'contract repl commands']]]
  },
  script: {
    sources: [
      ['console/src/main/scala/io/joern/console/BridgeBase.scala', ['add-plugin', 'classpathEntry', 'command', 'dep', 'for-input-path', 'help', 'import', 'language', 'maxHeight', 'nocolors', 'overwrite', 'param', 'plugins', 'remove-plugin', 'repo', 'run', 'runAfter', 'runBefore', 'scalacOption', 'script', 'server', 'server-allowed-host', 'server-allowed-origin', 'server-auth-password', 'server-auth-token-file', 'server-auth-username', 'server-host', 'server-no-auth', 'server-port', 'src', 'store', 'verbose', 'version']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version']]
    ],
    tests: [['console/src/test/scala/io/joern/console/ServerConfigTests.scala', ['contract script flags and errors', 'parseConfig']]]
  },
  'server-config': {
    sources: [['console/src/main/scala/io/joern/console/BridgeBase.scala', ['serverConfig', 'AuthTokenEnvVar', 'JOERN_SERVER_AUTH_TOKEN']]],
    tests: [['console/src/test/scala/io/joern/console/ServerConfigTests.scala', ['require authentication by default', 'read the auth token from the environment', 'read the auth token from a file', 'refuse contradicting server options', 'refuse cross-origin requests']]]
  },
  workspace: {
    sources: [
      ['console/src/main/scala/io/joern/console/Console.scala', ['resolve("workspace")', 'nameOfLegacyCpgInProject']],
      ['console/src/main/scala/io/joern/console/workspacehandling/Project.scala', ['workCpgFileName', 'persistentCpgFileName']],
      ['console/src/main/scala/io/joern/console/workspacehandling/WorkspaceManager.scala', ['OVERLAY_DIR_NAME', 'overlays', 'project.json', 'URLEncoder']]
    ],
    tests: [['console/src/test/scala/io/joern/console/workspacehandling/WorkspaceManagerTests.scala', ['create project in correct location', 'contract workspace files']]]
  }
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeysEqual(value, expected) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expected].sort());
}

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function readCheckedJson(root, rel, violations) {
  if (!fileExists(root, rel)) {
    violations.push(`missing ${rel}`);
    return null;
  }
  try {
    return readJson(root, rel);
  } catch {
    violations.push(`invalid JSON ${rel}`);
    return null;
  }
}

function candidateLayout(root, options) {
  if (options.candidate === true) return true;
  return fileExists(root, 'serialization/formats.json') && !fileExists(root, 'guardrails/contracts/serialization/formats.json');
}

function layoutPaths(root, options) {
  if (candidateLayout(root, options)) {
    return {
      candidate: true,
      formats: 'serialization/formats.json',
      roundtrips: 'serialization/roundtrips.json',
      behaviorConfig: 'behavior/config.json',
      snapshotBase: '',
      snapshot: EXPECTED_GRAPH_SNAPSHOT,
      console: 'console/contracts.json',
      schema: 'cpg-schema.json'
    };
  }
  return {
    candidate: false,
    formats: 'guardrails/contracts/serialization/formats.json',
    roundtrips: 'guardrails/contracts/serialization/roundtrips.json',
    behaviorConfig: 'guardrails/contracts/behavior/config.json',
    snapshotBase: 'guardrails/contracts/',
    snapshot: `guardrails/contracts/${EXPECTED_GRAPH_SNAPSHOT}`,
    console: 'guardrails/contracts/console/contracts.json',
    schema: 'guardrails/contracts/cpg-schema.json'
  };
}

function validateFormatsSection(formats, violations, formatStatus) {
  if (!isPlainObject(formats) || formats.version !== 1 || !fieldKeysEqual(formats, ['version', 'fixture', 'formats', 'roundTrips'])) {
    violations.push('serialization format contract mismatch');
  }
  if (!isPlainObject(formats) || !isDeepStrictEqual(formats.fixture, EXPECTED_FIXTURE)) violations.push('serialization fixture mismatch');
  const actualFormats = Array.isArray(formats?.formats) ? formats.formats : [];
  const actualIds = actualFormats.map((item) => item?.id);
  if (!isDeepStrictEqual(actualIds, SERIALIZATION_FORMAT_IDS)) {
    for (const id of SERIALIZATION_FORMAT_IDS) {
      if (!actualIds.includes(id)) {
        violations.push(`serialization format ${id} mismatch`);
        formatStatus.set(id, false);
      }
    }
    for (const id of actualIds) {
      if (!SERIALIZATION_FORMAT_IDS.includes(id)) {
        violations.push(`serialization format ${id} mismatch`);
      }
    }
  }
  for (const expected of SERIALIZATION_FORMATS) {
    const actual = actualFormats.find((item) => item?.id === expected.id);
    if (actual !== undefined && (!fieldKeysEqual(actual, Object.keys(expected)) || !isDeepStrictEqual(actual, expected))) {
      violations.push(`serialization format ${expected.id} mismatch`);
      formatStatus.set(expected.id, false);
    }
    if (actual === undefined) formatStatus.set(expected.id, false);
  }
  const actualRoundTrips = Array.isArray(formats?.roundTrips) ? formats.roundTrips : [];
  const actualRoundTripIds = actualRoundTrips.map((item) => item?.id);
  if (!isDeepStrictEqual(actualRoundTripIds, ROUNDTRIP_IDS)) {
    for (const expected of EXPECTED_FORMAT_ROUNDTRIPS) {
      if (!actualRoundTripIds.includes(expected.id)) {
        violations.push(`serialization roundtrip ${expected.id} mismatch`);
        formatStatus.set(expected.id, false);
      }
    }
    for (const id of actualRoundTripIds) if (!ROUNDTRIP_IDS.includes(id)) violations.push(`serialization roundtrip ${id} mismatch`);
  }
  for (const expected of EXPECTED_FORMAT_ROUNDTRIPS) {
    const actual = actualRoundTrips.find((item) => item?.id === expected.id);
    if (actual !== undefined && (!fieldKeysEqual(actual, Object.keys(expected)) || !isDeepStrictEqual(actual, expected))) {
      violations.push(`serialization roundtrip ${expected.id} mismatch`);
      formatStatus.set(expected.id, false);
    }
  }
}

function checkOwnershipMap(root, map, violations, options) {
  const invalidIds = [];
  for (const [id, owner] of Object.entries(map)) {
    let valid = true;
    for (const [rel, markers] of owner.sources) {
      if (!fileExists(root, rel)) {
        violations.push(`${options.missingFile} ${rel}`);
        valid = false;
        continue;
      }
      const text = readText(root, rel);
      for (const marker of markers) {
        if (!text.includes(marker)) {
          violations.push(`${options.ownerMarker} ${rel} ${marker}`);
          valid = false;
        }
      }
    }
    for (const [rel, markers] of owner.tests) {
      if (!fileExists(root, rel)) {
        violations.push(`${options.missingFile} ${rel}`);
        valid = false;
        continue;
      }
      const text = readText(root, rel);
      for (const marker of markers) {
        if (!text.includes(marker)) {
          violations.push(`${options.testMarker} ${rel} ${marker}`);
          valid = false;
        }
      }
    }
    if (!valid) invalidIds.push(id);
  }
  return invalidIds;
}

function containsForbidden(value) {
  if (typeof value === 'string') return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some(containsForbidden);
  if (isPlainObject(value)) return Object.values(value).some(containsForbidden);
  return false;
}

function countsOf(records) {
  const counts = {};
  for (const record of records) {
    const label = typeof record?.label === 'string' ? record.label : '';
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

function validateSnapshotNodes(snapshot, violations) {
  const keys = new Set();
  let previous = null;
  let valid = true;
  for (const node of snapshot.nodes) {
    if (!fieldKeysEqual(node, ['key', 'label', 'properties']) || typeof node.key !== 'string' || typeof node.label !== 'string' || !isPlainObject(node.properties) || !Object.keys(node.properties).every((key, index, list) => index === 0 || list[index - 1] < key)) {
      valid = false;
      continue;
    }
    let payload;
    let expectedKey;
    try {
      payload = canonicalJson({ label: node.label, properties: node.properties });
      expectedKey = sha256Bytes(Buffer.from(payload, 'utf8'));
    } catch {
      valid = false;
      keys.add(node.key);
      continue;
    }
    if (node.key !== expectedKey || (previous !== null && previous > payload)) valid = false;
    previous = payload;
    keys.add(node.key);
  }
  if (!valid) violations.push('serialization roundtrips graph snapshot mismatch');
  return keys;
}

function validateSnapshotEdges(snapshot, schema, nodeKeys, violations) {
  let previous = null;
  let valid = true;
  for (const edge of snapshot.edges) {
    if (!fieldKeysEqual(edge, ['dst', 'label', 'property', 'src']) || typeof edge.src !== 'string' || typeof edge.dst !== 'string' || typeof edge.label !== 'string') {
      valid = false;
      continue;
    }
    if (!nodeKeys.has(edge.src) || !nodeKeys.has(edge.dst)) valid = false;
    const schemaProperty = isPlainObject(schema?.edgeProperties) ? schema.edgeProperties[edge.label] : undefined;
    const scalarProperty = typeof edge.property === 'string' || typeof edge.property === 'boolean' || Number.isSafeInteger(edge.property);
    const propertyValid = schemaProperty === null ? edge.property === null : schemaProperty !== undefined ? scalarProperty : (edge.property === null || scalarProperty);
    if (!propertyValid || containsForbidden(edge)) valid = false;
    let text;
    try {
      text = canonicalJson(edge);
    } catch {
      valid = false;
      continue;
    }
    if (previous !== null && previous > text) valid = false;
    previous = text;
  }
  if (!valid) violations.push('serialization roundtrips graph snapshot mismatch');
}

function validateSnapshotGraph(snapshot, schema, violations) {
  if (!isPlainObject(snapshot) || snapshot.version !== 2 || !Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0 || !Array.isArray(snapshot.edges) || snapshot.edges.length === 0) {
    violations.push('serialization roundtrips graph snapshot mismatch');
    return null;
  }
  const nodeKeys = validateSnapshotNodes(snapshot, violations);
  validateSnapshotEdges(snapshot, schema, nodeKeys, violations);
  const nodeCounts = countsOf(snapshot.nodes);
  const edgeCounts = countsOf(snapshot.edges);
  if (!isDeepStrictEqual(snapshot.nodeCounts, nodeCounts) || !isDeepStrictEqual(snapshot.edgeCounts, edgeCounts)) {
    violations.push('serialization roundtrips graph snapshot mismatch');
  }
  let digest = null;
  try {
    digest = sha256Bytes(Buffer.from(canonicalJson({ nodes: snapshot.nodes, edges: snapshot.edges }), 'utf8'));
  } catch {
    digest = null;
  }
  return { nodeCounts, edgeCounts, digest };
}

function dotDumpFiles(methodCount) {
  const files = [];
  for (let index = 0; index < methodCount; index += 1) for (const suffix of DOT_SUFFIXES) files.push(`${index}-${suffix}.dot`);
  return files.sort();
}

function validNeo4jFiles(files) {
  if (!Array.isArray(files) || files.length < 2 || new Set(files).size !== files.length) return false;
  if (!files.every((item) => typeof item === 'string' && /^(nodes|edges)_.+_(header|data|cypher)\.csv$/.test(item))) return false;
  if (!files.every((item, index) => index === 0 || files[index - 1] < item)) return false;
  return files.some((item) => item.endsWith('_header.csv')) && files.some((item) => item.endsWith('_data.csv'));
}

function validateObservations(observations, snapshot, violations) {
  if (!fieldKeysEqual(observations, EXPECTED_OBSERVATION_KEYS)) {
    violations.push('serialization roundtrips observations mismatch');
    return;
  }
  if (containsForbidden(observations)) violations.push('serialization roundtrips forbidden value');
  const methodCount = snapshot.nodeCounts.METHOD ?? 0;
  const expected = {
    binaryRoundTrip: true,
    dotDumpFiles: dotDumpFiles(methodCount),
    dotFlatgraphFiles: ['export.dot'],
    graphmlFiles: ['export.xml'],
    graphsonFiles: ['export.json'],
    sarif: EXPECTED_SARIF,
    sliceDataflowKeys: ['$type', 'edges', 'nodes'],
    sliceUsageKeys: ['$type', 'objectSlices', 'userDefinedTypes'],
    vectorsKeys: ['edges', 'objects', 'vectors']
  };
  let valid = true;
  for (const [key, expectedValue] of Object.entries(expected)) {
    if (!isDeepStrictEqual(observations[key], expectedValue)) valid = false;
  }
  if (!validNeo4jFiles(observations.neo4jcsvFiles)) valid = false;
  if (!valid) violations.push('serialization roundtrips observations mismatch');
}

function validateRoundtripsSection(roundtrips, formats, snapshot, schema, violations) {
  if (!isPlainObject(roundtrips)) {
    violations.push('serialization roundtrips graph snapshot mismatch');
    return;
  }
  if (JSON.stringify(Object.keys(roundtrips)) !== JSON.stringify(EXPECTED_ROUNDTRIPS_KEYS)) {
    violations.push('serialization roundtrips graph snapshot mismatch');
  }
  if (roundtrips.fixtureId !== EXPECTED_FIXTURE.id) violations.push('serialization fixture mismatch');
  if (roundtrips.graphSnapshot !== EXPECTED_GRAPH_SNAPSHOT) violations.push('serialization roundtrips graph snapshot mismatch');
  const graph = validateSnapshotGraph(snapshot, schema, violations);
  if (graph !== null) {
    if (roundtrips.graphDigest !== graph.digest) violations.push('serialization roundtrips graph digest mismatch');
    const countsValid = roundtrips.nodeCount === snapshot.nodes.length && roundtrips.edgeCount === snapshot.edges.length &&
      isDeepStrictEqual(roundtrips.nodeLabelCounts, snapshot.nodeCounts) && isDeepStrictEqual(roundtrips.edgeLabelCounts, snapshot.edgeCounts) &&
      isDeepStrictEqual(graph.nodeCounts, snapshot.nodeCounts) && isDeepStrictEqual(graph.edgeCounts, snapshot.edgeCounts);
    if (!countsValid) violations.push('serialization roundtrips counts mismatch');
    validateObservations(roundtrips.observations, snapshot, violations);
  }
  const expectedRoundTrips = ROUNDTRIP_IDS.map((id) => ({ id, equal: true }));
  if (!isDeepStrictEqual(roundtrips.roundTrips, expectedRoundTrips)) violations.push('serialization roundtrips roundTrips mismatch');
  if (containsForbidden(snapshot)) violations.push('serialization roundtrips forbidden value');
  if (formats !== null && roundtrips.fixtureId !== formats.fixture?.id) violations.push('serialization fixture mismatch');
}

export function validateSerializationContract(root = ROOT, options = {}) {
  const paths = layoutPaths(root, options);
  const violations = [];
  const formatStatus = new Map(SERIALIZATION_FORMAT_IDS.map((id) => [id, true]));
  const formats = readCheckedJson(root, paths.formats, violations);
  const roundtrips = readCheckedJson(root, paths.roundtrips, violations);
  const behaviorConfig = readCheckedJson(root, paths.behaviorConfig, violations);
  const snapshot = readCheckedJson(root, paths.snapshot, violations);
  const schema = fileExists(root, paths.schema) ? readJson(root, paths.schema) : null;
  if (formats !== null) validateFormatsSection(formats, violations, formatStatus);
  if (behaviorConfig !== null) {
    const fixtures = Array.isArray(behaviorConfig.fixtures) ? behaviorConfig.fixtures : [];
    const sourceId = formats?.fixture?.sourceBehaviorFixture ?? 'c2cpg';
    const expectedSnapshot = `${paths.snapshotBase}${EXPECTED_GRAPH_SNAPSHOT}`;
    if (!fixtures.some((fixture) => fixture?.id === sourceId && fixture?.snapshot === expectedSnapshot)) violations.push('serialization fixture mismatch');
  }
  if (roundtrips !== null && formats !== null && snapshot !== null) {
    validateRoundtripsSection(roundtrips, formats, snapshot, schema, violations);
  } else if (roundtrips !== null && snapshot !== null) {
    validateSnapshotGraph(snapshot, schema, violations);
    if (containsForbidden(snapshot) || containsForbidden(roundtrips)) violations.push('serialization roundtrips forbidden value');
  }
  if (options.ownership !== false && !paths.candidate) {
    const invalidIds = checkOwnershipMap(root, SERIALIZATION_OWNERSHIP, violations, {
      missingFile: 'serialization missing file',
      ownerMarker: 'serialization missing owner marker',
      testMarker: 'serialization missing test marker'
    });
    for (const id of invalidIds) formatStatus.set(id, false);
  }
  const uncovered = INTERCHANGE_FORMAT_IDS.filter((id) => !formatStatus.get(id));
  return {
    violations: sortedUnique(violations),
    serializationCoverage: { covered: INTERCHANGE_FORMAT_IDS.length - uncovered.length, total: INTERCHANGE_FORMAT_IDS.length, uncovered }
  };
}

function validateConsoleContractFile(root, paths, options) {
  const violations = [];
  const contract = readCheckedJson(root, paths.console, violations);
  const coveredIds = new Set();
  if (contract === null) {
    return { violations: sortedUnique(violations), consoleCoverage: { covered: 0, total: CONSOLE_CONTRACT_IDS.length, uncovered: [...CONSOLE_CONTRACT_IDS].sort() } };
  }
  if (!isPlainObject(contract) || contract.version !== 1) violations.push('console contract version must be 1');
  if (!isPlainObject(contract) || !fieldKeysEqual(contract, ['version', 'contracts'])) violations.push('console contract invalid contract shape');
  const contracts = Array.isArray(contract?.contracts) ? contract.contracts : [];
  if (!Array.isArray(contract?.contracts)) violations.push('console contract invalid contract shape');
  const actualIds = contracts.map((entry) => entry?.id);
  for (const id of actualIds) {
    if (typeof id !== 'string' || !CONSOLE_CONTRACT_IDS.includes(id)) violations.push(`console contract invalid contract ${String(id ?? 'shape')}`);
  }
  for (const id of CONSOLE_CONTRACT_IDS) if (!actualIds.includes(id)) violations.push(`console contract invalid contract ${id}`);
  if (new Set(actualIds).size !== actualIds.length) {
    for (const id of new Set(actualIds)) if (actualIds.filter((item) => item === id).length > 1) violations.push(`console contract invalid contract ${id}`);
  }
  if (isDeepStrictEqual([...actualIds].sort(), [...CONSOLE_CONTRACT_IDS].sort()) && !isDeepStrictEqual(actualIds, CONSOLE_CONTRACT_IDS)) {
    violations.push(`console contract ${actualIds.find((id, index) => id !== CONSOLE_CONTRACT_IDS[index]) ?? 'order'} mismatch`);
  }
  for (const expected of CONSOLE_CONTRACTS) {
    const actual = contracts.find((entry) => entry?.id === expected.id);
    if (actual === undefined) continue;
    if (!fieldKeysEqual(actual, ['id', 'expectations']) || !isPlainObject(actual.expectations)) {
      violations.push(`console contract invalid contract ${expected.id}`);
      continue;
    }
    if (!isDeepStrictEqual(actual.expectations, expected.expectations)) {
      violations.push(`console contract ${expected.id} expectations mismatch`);
      continue;
    }
    coveredIds.add(expected.id);
  }
  if (options.ownership !== false && !paths.candidate) {
    const invalidIds = checkOwnershipMap(root, CONSOLE_OWNERSHIP, violations, {
      missingFile: 'console contract missing file',
      ownerMarker: 'console missing owner marker',
      testMarker: 'console missing test marker'
    });
    for (const id of invalidIds) coveredIds.delete(id);
  }
  const uncovered = CONSOLE_CONTRACT_IDS.filter((id) => !coveredIds.has(id)).sort();
  return {
    violations: sortedUnique(violations),
    consoleCoverage: { covered: coveredIds.size, total: CONSOLE_CONTRACT_IDS.length, uncovered }
  };
}

export function validateConsoleContract(root = ROOT, options = {}) {
  const paths = layoutPaths(root, options);
  return validateConsoleContractFile(root, paths, options);
}

export function checkCliSerialization(root = ROOT, options = {}) {
  const serialization = validateSerializationContract(root, options);
  const consoleResult = validateConsoleContract(root, options);
  return {
    violations: sortedUnique([...serialization.violations, ...consoleResult.violations]),
    serializationCoverage: serialization.serializationCoverage,
    consoleCoverage: consoleResult.consoleCoverage
  };
}

cliMain(import.meta.url, (args) => {
  let target = ROOT;
  let options = {};
  if (args.length === 2 && args[0] === '--candidate' && args[1] !== '' && !args[1].startsWith('--')) {
    target = resolve(process.cwd(), args[1]);
    options = { candidate: true, ownership: false };
  } else if (args.length !== 0) {
    process.stderr.write('usage: check-cli-serialization.mjs [--candidate <dir>]\n');
    return 2;
  }
  const result = checkCliSerialization(target, options);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-cli-serialization', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`cli serialization: ${SERIALIZATION_FORMAT_IDS.length} formats (${INTERCHANGE_FORMAT_IDS.length} interchange), ${ROUNDTRIP_IDS.length} roundtrips and ${CONSOLE_CONTRACT_IDS.length} console contracts valid\n`);
  return 0;
});
