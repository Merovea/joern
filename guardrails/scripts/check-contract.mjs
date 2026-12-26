import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { canonicalJson, cliMain, fileExists, readJson, readText, ROOT, sha256Bytes, violationsToError } from './lib.mjs';

export const QUERY_KEYS = ['calls', 'files', 'identifiers', 'literals', 'locals', 'methods', 'parameters', 'typeDecls'];
const NODE_RECORD_KEYS = ['key', 'label', 'properties'];
const EDGE_RECORD_KEYS = ['dst', 'label', 'property', 'src'];
const SNAPSHOT_EXCLUSIONS = new Map([['META_DATA', new Set(['HASH', 'ROOT'])]]);
const FORMAL_TYPE_PATTERN = /^(Bool|Byte|Short|Int|Long|Float|Double|String|Ref|Nothing)Type(WithDefault)?$/;
const FORMAL_QUANTITY_PATTERN = /^(QtyNone|QtyOne|QtyOption|QtyMulti)$/;
const FORBIDDEN_SNAPSHOT_VALUE_PATTERNS = [
  /(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]/,
  /(?:^|[\s"'(=,:;])\/(?:Users|home|tmp|var\/folders)\//,
  /(?:^|[\\/])users[\\/]/i,
  /rustc_fingerprint/,
  /rustc \d+\.\d+\.\d+/,
  /x86_64-pc-windows-msvc/,
  /target[\\/]\.rustc_info\.json/
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSortedKeys(value) {
  return Object.keys(value).every((key, index, keys) => index === 0 || keys[index - 1] < key);
}

function isSortedStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] < item);
}

function isSortedStringsAllowEmpty(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] <= item);
}

function fieldKeysEqual(value, expected) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function isScalarDefault(value) {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isInteger(value);
}

function validateNodeProperties(contract, propertySet, violations) {
  if (!isPlainObject(contract.nodeProperties)) {
    violations.push('cpg-schema nodeProperties keys must equal nodeTypes');
    return;
  }
  const labels = Object.keys(contract.nodeProperties);
  if (!isSortedKeys(contract.nodeProperties) || JSON.stringify(labels) !== JSON.stringify(contract.nodeTypes ?? [])) {
    violations.push('cpg-schema nodeProperties keys must equal nodeTypes');
  }
  for (const [label, properties] of Object.entries(contract.nodeProperties)) {
    if (!Array.isArray(properties) || !properties.every((item) => typeof item === 'string' && item !== '') || !properties.every((item, index) => index === 0 || properties[index - 1] < item)) {
      violations.push(`cpg-schema nodeProperties ${label} must be sorted unique string array`);
    }
    for (const name of Array.isArray(properties) ? properties : []) {
      if (!propertySet.has(name)) violations.push(`cpg-schema nodeProperties references unknown property ${name}`);
    }
  }
}

function validatePropertyTypes(contract, violations) {
  const union = new Set();
  if (isPlainObject(contract.nodeProperties)) {
    for (const properties of Object.values(contract.nodeProperties)) {
      if (Array.isArray(properties)) for (const name of properties) union.add(name);
    }
  }
  const expected = [...union].sort();
  if (!isPlainObject(contract.propertyTypes) || !isSortedKeys(contract.propertyTypes) || JSON.stringify(Object.keys(contract.propertyTypes)) !== JSON.stringify(expected)) {
    violations.push('cpg-schema propertyTypes keys must equal nodeProperties property union');
    return;
  }
  for (const [name, entry] of Object.entries(contract.propertyTypes)) {
    const valid =
      fieldKeysEqual(entry, ['formalType', 'formalQuantity']) &&
      typeof entry.formalType === 'string' &&
      FORMAL_TYPE_PATTERN.test(entry.formalType) &&
      typeof entry.formalQuantity === 'string' &&
      FORMAL_QUANTITY_PATTERN.test(entry.formalQuantity);
    if (!valid) violations.push(`cpg-schema propertyTypes ${name} invalid`);
  }
}

function validatePropertyDefaults(contract, violations) {
  if (!isPlainObject(contract.propertyDefaults)) {
    violations.push('cpg-schema propertyDefaults keys must be sorted subset of propertyTypes');
    return;
  }
  const typeKeys = isPlainObject(contract.propertyTypes) ? Object.keys(contract.propertyTypes) : [];
  const defaultsKeys = Object.keys(contract.propertyDefaults);
  if (!isSortedKeys(contract.propertyDefaults) || !defaultsKeys.every((key) => typeKeys.includes(key))) {
    violations.push('cpg-schema propertyDefaults keys must be sorted subset of propertyTypes');
  }
  for (const [name, value] of Object.entries(contract.propertyDefaults)) {
    if (!isScalarDefault(value)) violations.push(`cpg-schema propertyDefaults ${name} must be scalar`);
  }
}

function validateEdgeProperties(contract, violations) {
  if (!isPlainObject(contract.edgeProperties) || !isSortedKeys(contract.edgeProperties) || JSON.stringify(Object.keys(contract.edgeProperties)) !== JSON.stringify(contract.edgeTypes ?? [])) {
    violations.push('cpg-schema edgeProperties keys must equal edgeTypes');
    return;
  }
  for (const [label, value] of Object.entries(contract.edgeProperties)) {
    if (!(value === null || (typeof value === 'string' && value !== ''))) violations.push(`cpg-schema edgeProperties ${label} must be non-empty string or null`);
  }
}

export function validateSchemaContract(root = ROOT) {
  const violations = [];
  const build = readText(root, 'build.sbt');
  const match = build.match(/val cpgVersion\s*=\s*"([^"]+)"/);
  if (match === null) violations.push('build.sbt missing cpgVersion');
  const contract = readJson(root, 'guardrails/contracts/cpg-schema.json');
  if (contract.version !== 2) violations.push('cpg-schema version must be 2');
  if (match !== null && contract.cpgVersion !== match[1]) violations.push(`cpg-schema cpgVersion ${contract.cpgVersion} differs from build.sbt ${match[1]}`);
  for (const key of ['nodeTypes', 'edgeTypes', 'properties', 'languages', 'operators']) {
    if (!isSortedStrings(contract[key])) violations.push(`cpg-schema ${key} must be a sorted non-empty unique string array`);
  }
  const propertySet = new Set(Array.isArray(contract.properties) ? contract.properties : []);
  validateNodeProperties(contract, propertySet, violations);
  validatePropertyTypes(contract, violations);
  validatePropertyDefaults(contract, violations);
  validateEdgeProperties(contract, violations);
  const testPath = 'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala';
  if (!fileExists(root, testPath)) violations.push(`missing ${testPath}`);
  else if (!readText(root, testPath).includes('CpgSchemaContractTests')) violations.push(`${testPath} missing test class marker`);
  return violations;
}

function containsForbiddenSnapshotValue(value) {
  if (typeof value === 'string') return FORBIDDEN_SNAPSHOT_VALUE_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some(containsForbiddenSnapshotValue);
  return false;
}

function scalarMatchesType(value, formalType) {
  if (typeof formalType !== 'string') return false;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return false;
  if (formalType.startsWith('Bool')) return typeof value === 'boolean';
  if (['Int', 'Long', 'Short', 'Byte'].some((prefix) => formalType.startsWith(prefix))) return Number.isInteger(value);
  if (formalType.startsWith('String')) return typeof value === 'string';
  if (formalType.startsWith('Float') || formalType.startsWith('Double')) return typeof value === 'number';
  if (formalType.startsWith('Ref')) return Number.isInteger(value);
  return value === null;
}

function propertyValueValid(value, typeEntry) {
  if (typeEntry === undefined) return false;
  const quantity = typeEntry.formalQuantity;
  if (quantity === 'QtyMulti') {
    return Array.isArray(value) && value.every((item) => item !== null && scalarMatchesType(item, typeEntry.formalType));
  }
  if (value === null || Array.isArray(value)) return false;
  return scalarMatchesType(value, typeEntry.formalType);
}

function validateNodeRecord(fixture, schema, record, violations) {
  if (!fieldKeysEqual(record, NODE_RECORD_KEYS) || typeof record.key !== 'string' || typeof record.label !== 'string' || !isPlainObject(record.properties)) {
    violations.push(`snapshot ${fixture.id} node record invalid`);
    return { valid: false };
  }
  const nodeTypes = new Set(Array.isArray(schema.nodeTypes) ? schema.nodeTypes : []);
  if (!nodeTypes.has(record.label)) {
    violations.push(`snapshot ${fixture.id} nodes unknown label ${record.label}`);
    return { valid: false };
  }
  const allowedProperties = new Set(Array.isArray(schema.nodeProperties?.[record.label]) ? schema.nodeProperties[record.label] : []);
  const excluded = SNAPSHOT_EXCLUSIONS.get(record.label) ?? new Set();
  const propertyNames = Object.keys(record.properties);
  let propertiesValid = isSortedKeys(record.properties);
  for (const name of propertyNames) {
    if (excluded.has(name) || !allowedProperties.has(name)) propertiesValid = false;
    const typeEntry = schema.propertyTypes?.[name];
    if (!propertyValueValid(record.properties[name], typeEntry)) propertiesValid = false;
    if (containsForbiddenSnapshotValue(record.properties[name])) propertiesValid = false;
    if (schema.propertyDefaults && Object.hasOwn(schema.propertyDefaults, name) && isDeepStrictEqual(record.properties[name], schema.propertyDefaults[name])) propertiesValid = false;
  }
  if (!propertiesValid) {
    violations.push(`snapshot ${fixture.id} node properties invalid`);
    return { valid: false };
  }
  const payload = { label: record.label, properties: record.properties };
  const payloadText = canonicalJson(payload);
  const expectedKey = sha256Bytes(Buffer.from(payloadText, 'utf8'));
  if (record.key !== expectedKey) violations.push(`snapshot ${fixture.id} node key mismatch`);
  return { valid: true, label: record.label, payloadText };
}

function validateNodes(fixture, snapshot, schema, violations) {
  if (!Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0) {
    violations.push(`snapshot ${fixture.id} nodes must be non-empty array`);
    return { keys: new Set(), counts: {}, payloads: [] };
  }
  const keys = new Set();
  const counts = {};
  const payloads = [];
  for (const record of snapshot.nodes) {
    const checked = validateNodeRecord(fixture, schema, record, violations);
    if (typeof record?.key === 'string') keys.add(record.key);
    if (typeof record?.label === 'string') counts[record.label] = (counts[record.label] ?? 0) + 1;
    if (checked.payloadText !== undefined) payloads.push(checked.payloadText);
  }
  if (payloads.some((payload, index) => index > 0 && payloads[index - 1] > payload)) {
    violations.push(`snapshot ${fixture.id} nodes must be sorted canonical records`);
  }
  return { keys, counts: sortedCounts(counts), payloads };
}

function sortedCounts(counts) {
  const entries = Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return Object.fromEntries(entries);
}

function validateEdgeRecord(fixture, schema, record, nodeKeys, violations) {
  if (!fieldKeysEqual(record, EDGE_RECORD_KEYS) || typeof record.src !== 'string' || typeof record.dst !== 'string' || typeof record.label !== 'string') {
    violations.push(`snapshot ${fixture.id} edge record invalid`);
    return null;
  }
  const edgeTypes = new Set(Array.isArray(schema.edgeTypes) ? schema.edgeTypes : []);
  if (!edgeTypes.has(record.label)) violations.push(`snapshot ${fixture.id} edges unknown label ${record.label}`);
  for (const endpoint of [record.src, record.dst]) {
    if (!nodeKeys.has(endpoint)) violations.push(`snapshot ${fixture.id} edge endpoint missing ${endpoint}`);
  }
  const expectedProperty = schema.edgeProperties?.[record.label] ?? null;
  const propertyValid =
    expectedProperty === null
      ? record.property === null
      : (typeof record.property === 'string' || typeof record.property === 'boolean' || Number.isSafeInteger(record.property)) &&
        !containsForbiddenSnapshotValue(record.property);
  if (!propertyValid) {
    violations.push(`snapshot ${fixture.id} edge property invalid`);
    return null;
  }
  return canonicalJson(record);
}

function validateEdges(fixture, snapshot, schema, nodeKeys, violations) {
  if (!Array.isArray(snapshot.edges) || snapshot.edges.length === 0) {
    violations.push(`snapshot ${fixture.id} edges must be non-empty array`);
    return { counts: {} };
  }
  const counts = {};
  const records = [];
  for (const record of snapshot.edges) {
    const text = validateEdgeRecord(fixture, schema, record, nodeKeys, violations);
    if (typeof record?.label === 'string') counts[record.label] = (counts[record.label] ?? 0) + 1;
    if (text !== null) records.push(text);
  }
  if (records.some((record, index) => index > 0 && records[index - 1] > record)) {
    violations.push(`snapshot ${fixture.id} edges must be sorted canonical records`);
  }
  return { counts: sortedCounts(counts) };
}

function validateCountMap(fixture, snapshot, key, expected, violations) {
  const map = snapshot[key];
  if (!isPlainObject(map)) {
    violations.push(`snapshot ${fixture.id} ${key} must be an object`);
    return;
  }
  const keys = Object.keys(map);
  if (keys.length === 0 || !isSortedKeys(map) || !Object.values(map).every((value) => Number.isInteger(value) && value >= 0)) {
    violations.push(`snapshot ${fixture.id} ${key} keys must be sorted non-empty`);
  }
  if (!isDeepStrictEqual(map, expected)) violations.push(`snapshot ${fixture.id} ${key} mismatch`);
}

function validateQueryResults(fixture, snapshot, violations) {
  const query = snapshot.queryResults;
  if (!isPlainObject(query)) {
    violations.push(`snapshot ${fixture.id} missing queryResults`);
    return;
  }
  if (!isSortedKeys(query) || JSON.stringify(Object.keys(query)) !== JSON.stringify(QUERY_KEYS)) {
    violations.push(`snapshot ${fixture.id} queryResults keys must be sorted exact query names`);
  }
  for (const key of QUERY_KEYS) {
    if (!isSortedStringsAllowEmpty(query[key])) violations.push(`snapshot ${fixture.id} queryResults.${key} must be sorted string array`);
  }
}

function validateDataflowFlows(fixture, snapshot, violations) {
  const flows = snapshot.dataflowFlows;
  const validFlows =
    Array.isArray(flows) &&
    flows.every(
      (flow, index) =>
        Array.isArray(flow) &&
        flow.length >= 2 &&
        flow.every((item) => typeof item === 'string' && item !== '') &&
        (index === 0 || flows[index - 1].join('\u0000') < flow.join('\u0000'))
    );
  if (!validFlows) violations.push(`snapshot ${fixture.id} dataflowFlows must be sorted unique non-empty string arrays of length at least 2`);
  const flowList = Array.isArray(flows) ? flows : [];
  if (fixture.dataflow === false && flowList.length > 0) violations.push(`snapshot ${fixture.id} has flows while dataflow false`);
  if (fixture.dataflow === true && flowList.length === 0) violations.push(`snapshot ${fixture.id} has no flows while dataflow true`);
}

export function validateSnapshot(fixture, snapshot, schema, violations) {
  if (snapshot.version !== 2) violations.push(`snapshot ${fixture.id} version must be 2`);
  if (snapshot.id !== fixture.id || snapshot.frontend !== fixture.frontend || snapshot.language !== fixture.language) violations.push(`snapshot ${fixture.id} identity mismatch`);
  const nodes = validateNodes(fixture, snapshot, schema, violations);
  validateCountMap(fixture, snapshot, 'nodeCounts', nodes.counts, violations);
  const edges = validateEdges(fixture, snapshot, schema, nodes.keys, violations);
  validateCountMap(fixture, snapshot, 'edgeCounts', edges.counts, violations);
  validateQueryResults(fixture, snapshot, violations);
  validateDataflowFlows(fixture, snapshot, violations);
}

export function validateBehaviorContract(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/contracts/behavior/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  const schema = fileExists(root, 'guardrails/contracts/cpg-schema.json') ? readJson(root, 'guardrails/contracts/cpg-schema.json') : {};
  if (config.version !== 1) violations.push('behavior config version must be 1');
  const fixtureIds = new Set();
  const coveredFrontends = new Set();
  const validFrontends = new Set();
  const fixtures = config.fixtures ?? [];
  for (const fixture of fixtures) {
    const start = violations.length;
    if (typeof fixture.id !== 'string' || fixture.id === '' || fixtureIds.has(fixture.id)) violations.push(`invalid or duplicate behavior fixture ${JSON.stringify(fixture.id)}`);
    fixtureIds.add(fixture.id);
    coveredFrontends.add(fixture.frontend);
    for (const key of ['sourceFile', 'snapshot']) {
      if (!fileExists(root, fixture[key])) violations.push(`behavior fixture ${fixture.id} missing ${key} ${fixture[key]}`);
    }
    if (typeof fixture.dataflow !== 'boolean') violations.push(`behavior fixture ${fixture.id} dataflow must be boolean`);
    const snapshot = fileExists(root, fixture.snapshot) ? readJson(root, fixture.snapshot) : null;
    if (snapshot !== null) validateSnapshot(fixture, snapshot, schema, violations);
    const provider = fixture.providers?.scala;
    if (provider === undefined) violations.push(`behavior fixture ${fixture.id} missing providers.scala`);
    else {
      if (!fileExists(root, provider.testPath)) violations.push(`behavior fixture ${fixture.id} missing testPath ${provider.testPath}`);
      else {
        const source = readText(root, provider.testPath);
        if (!source.includes(provider.testClass)) violations.push(`behavior fixture ${fixture.id} testPath missing ${provider.testClass}`);
        if (!source.includes(provider.testName)) violations.push(`behavior fixture ${fixture.id} testPath missing testName ${provider.testName}`);
      }
    }
    if (violations.length === start && typeof fixture.frontend === 'string') validFrontends.add(fixture.frontend);
  }
  const gapFrontends = fixtures.filter((fixture) => fixture.dataflow === false).map((fixture) => fixture.frontend).sort();
  if (!isSortedStringsAllowEmpty(config.dataflowGapFrontends) || !isDeepStrictEqual(config.dataflowGapFrontends, gapFrontends)) {
    violations.push('behavior dataflowGapFrontends mismatch');
  }
  const eligible = [];
  for (const frontend of inventory.frontends ?? []) {
    if (!['source', 'bytecode', 'binary', 'framework'].includes(frontend.category)) violations.push(`frontend ${frontend.id} unknown category ${frontend.category}`);
    if (frontend.category === 'source' || frontend.category === 'bytecode') {
      eligible.push(frontend.id);
      if (!coveredFrontends.has(frontend.id) && !(config.excluded ?? []).some((entry) => entry.frontend === frontend.id)) violations.push(`missing behavior fixture for frontend ${frontend.id}`);
    }
  }
  const excluded = config.excluded ?? [];
  for (const entry of excluded) {
    if (typeof entry.frontend !== 'string' || entry.frontend !== 'ghidra2cpg') violations.push(`behavior excluded must not bypass frontend ${JSON.stringify(entry.frontend)}`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 8) violations.push(`behavior excluded ${entry.frontend} reason missing`);
  }
  if (!excluded.some((entry) => entry.frontend === 'ghidra2cpg' && typeof entry.reason === 'string' && entry.reason.trim().length >= 8)) violations.push('behavior excluded must record ghidra2cpg with reason');
  if (coveredFrontends.has('ghidra2cpg') || coveredFrontends.has('x2cpg')) violations.push('ghidra2cpg and x2cpg must not have behavior fixtures');
  const covered = eligible.filter((id) => validFrontends.has(id));
  return {
    violations,
    behaviorCoverage: { covered: covered.length, total: eligible.length, uncovered: eligible.filter((id) => !validFrontends.has(id)).sort() }
  };
}

export function validateCliContract(root = ROOT) {
  const violations = [];
  const inventory = readJson(root, 'guardrails/inventory.json');
  const cli = readJson(root, 'guardrails/contracts/behavior/cli.json');
  if (cli.version !== 1) violations.push('cli.json version must be 1');
  const binaries = (cli.entries ?? []).map((entry) => entry.binary);
  if (!Array.isArray(binaries) || binaries.length === 0 || !binaries.every((item, index) => index === 0 || binaries[index - 1] < item)) violations.push('cli.json entries must be sorted by binary');
  const inventoryBinaries = (inventory.cli ?? []).map((entry) => entry.binary);
  const knownBinaries = (inventory.cliKnownUncovered ?? []).map((entry) => entry.binary);
  const probeSet = new Set(binaries);
  const inventorySet = new Set(inventoryBinaries);
  if (probeSet.size !== binaries.length) violations.push('cli.json has duplicate probe binaries');
  for (const binary of inventoryBinaries) if (!probeSet.has(binary)) violations.push(`cli.json missing probe for inventory binary ${binary}`);
  for (const binary of binaries) if (!inventorySet.has(binary)) violations.push(`cli.json probe binary missing from inventory cli: ${binary}`);
  for (const binary of knownBinaries) if (probeSet.has(binary)) violations.push(`cliKnownUncovered binary must not have cli.json probe: ${binary}`);
  const validProbes = new Set();
  for (const entry of cli.entries ?? []) {
    if (!Array.isArray(entry.args) || typeof entry.exitCode !== 'number' || typeof entry.firstToken !== 'string' || entry.firstToken === '') {
      violations.push(`cli.json probe invalid for ${entry.binary}`);
    } else if (inventorySet.has(entry.binary)) validProbes.add(entry.binary);
  }
  if (!fileExists(root, 'guardrails/scripts/check_cli_contract.py')) violations.push('missing guardrails/scripts/check_cli_contract.py');
  const distro = fileExists(root, 'testDistro.py') ? readText(root, 'testDistro.py') : '';
  if (!distro.includes('check_cli_contract.py')) violations.push('testDistro.py does not run check_cli_contract.py');
  const uncovered = [...new Set([...knownBinaries, ...inventoryBinaries.filter((binary) => !validProbes.has(binary))])].sort();
  return {
    violations,
    cliCoverage: { covered: validProbes.size, total: inventoryBinaries.length + knownBinaries.length, uncovered }
  };
}

export function checkContract(root = ROOT) {
  const schemaViolations = validateSchemaContract(root);
  const behavior = validateBehaviorContract(root);
  const cli = validateCliContract(root);
  return {
    violations: [...schemaViolations, ...behavior.violations, ...cli.violations],
    behaviorCoverage: behavior.behaviorCoverage,
    cliCoverage: cli.cliCoverage
  };
}

cliMain(import.meta.url, () => {
  const result = checkContract(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-contract', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('contract: schema, behavior fixtures/snapshots and CLI probes valid\n');
  return 0;
});
