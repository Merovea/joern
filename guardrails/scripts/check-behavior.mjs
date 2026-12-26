import { isDeepStrictEqual } from 'node:util';
import { canonicalJson, fileExists, readJson, readText, ROOT, sha256Bytes } from './lib.mjs';

export const QUERY_KEYS = [
  'calls',
  'files',
  'identifiers',
  'literals',
  'locals',
  'methods',
  'overlays',
  'parameters',
  'typeDecls',
  'typeFullNames'
];
export const OBSERVABLE_KEYS = [
  'cdg',
  'cfg',
  'dominate',
  'pdg',
  'postDominate',
  'reachableBy',
  'resolvedCalls',
  'semantics',
  'sourceLocations'
];
export const SNAPSHOT_KEYS = [
  'version',
  'id',
  'frontend',
  'language',
  'nodes',
  'edges',
  'nodeCounts',
  'edgeCounts',
  'queryResults',
  'observables',
  'dataflowFlows',
  'errorInputs'
];
const NODE_RECORD_KEYS = ['key', 'label', 'properties'];
const EDGE_RECORD_KEYS = ['dst', 'label', 'property', 'src'];
const SNAPSHOT_EXCLUSIONS = new Map([['META_DATA', new Set(['HASH', 'ROOT'])]]);
const SEMANTICS_REGEX = '.*[Ss][Aa][Nn][Ii][Tt][Ii][Zz][Ee].*';
const DIVERGENCE_POINTER =
  /^\/(?:dataflowFlows\/[0-9]+|observables\/reachableBy\/[0-9]+|observables\/resolvedCalls\/[0-9]+\/(?:calleesNoResolve|calleesResolver|code|methodFullName|name|unresolvedFullNames)|observables\/semantics\/0\/(?:defaultFlows|directFlows|flows|regex)|errorInputs\/0\/(?:edgeCounts|nodeCounts|outcome|path))$/;
export const FORBIDDEN_SNAPSHOT_VALUE_PATTERNS = [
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

function sortedStrings(value) {
  return [...value].sort();
}

function fieldKeysEqual(value, expected) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), sortedStrings(expected));
}

function isSortedStringsAllowEmpty(value) {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item !== '') &&
    value.every((item, index) => index === 0 || value[index - 1] <= item)
  );
}

function isSortedUniqueStrings(value) {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item !== '') &&
    value.every((item, index) => index === 0 || value[index - 1] < item)
  );
}

function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function containsForbiddenSnapshotValue(value) {
  if (typeof value === 'string') return FORBIDDEN_SNAPSHOT_VALUE_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some(containsForbiddenSnapshotValue);
  if (isPlainObject(value)) {
    return Object.keys(value).some((key) => containsForbiddenSnapshotValue(key) || containsForbiddenSnapshotValue(value[key]));
  }
  return false;
}

function containsNativeManifestPath(value, nativePaths) {
  if (typeof value === 'string') return nativePaths.some((nativePath) => value.includes(nativePath));
  if (Array.isArray(value)) return value.some((item) => containsNativeManifestPath(item, nativePaths));
  if (isPlainObject(value)) {
    return Object.keys(value).some((key) => containsNativeManifestPath(key, nativePaths) || containsNativeManifestPath(value[key], nativePaths));
  }
  return false;
}

function isSafeCanonicalValue(value) {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (typeof value === 'string') return !containsForbiddenSnapshotValue(value);
  if (Array.isArray(value)) return value.every(isSafeCanonicalValue);
  if (!isPlainObject(value)) return false;
  return Object.keys(value).every((key) => !containsForbiddenSnapshotValue(key) && isSafeCanonicalValue(value[key]));
}

function tryCanonical(value) {
  try {
    return canonicalJson(value);
  } catch {
    return null;
  }
}

function validateProjectManifest(root, fixture, manifest, violations) {
  const id = fixture.id;
  if (!isPlainObject(manifest) || !isSortedKeys(manifest) || !fieldKeysEqual(manifest, ['errorInput', 'files', 'options', 'semantics', 'version'])) {
    violations.push(`behavior project ${id} manifest invalid`);
    return null;
  }
  if (manifest.version !== 1) {
    violations.push(`behavior project ${id} manifest invalid`);
    return null;
  }
  const files = manifest.files;
  if (!Array.isArray(files)) {
    violations.push(`behavior project ${id} files invalid`);
    return manifest;
  }
  if (files.length < 4) {
    violations.push(`behavior project ${id} files invalid`);
  }
  const paths = [];
  for (const file of files) {
    if (!isPlainObject(file) || !isSortedKeys(file) || !fieldKeysEqual(file, ['content', 'path'])) {
      violations.push(`behavior project ${id} files invalid`);
      continue;
    }
    if (!isSafeRelativePath(file.path)) violations.push(`behavior project ${id} path invalid`);
    else paths.push(file.path);
    if (typeof file.content !== 'string' || file.content === '' || file.content.includes('\u0000')) {
      violations.push(`behavior project ${id} files invalid`);
    }
  }
  if (new Set(paths).size !== paths.length || !paths.every((item, index) => index === 0 || paths[index - 1] < item)) {
    violations.push(`behavior project ${id} files invalid`);
  }
  validateProjectOptions(id, manifest.options, paths, violations);
  validateErrorInput(id, manifest.errorInput, paths, violations);
  validateSemantics(id, manifest.semantics, violations);
  return manifest;
}

function validateProjectOptions(id, options, paths, violations) {
  if (!isPlainObject(options) || !fieldKeysEqual(options, ['ignoredPaths'])) {
    violations.push(`behavior project ${id} options invalid`);
    return;
  }
  const ignoredPaths = options.ignoredPaths;
  const isValid =
    isSortedUniqueStrings(ignoredPaths) &&
    ignoredPaths.every((prefix) => isSafeRelativePath(prefix.slice(0, -1)) && prefix.endsWith('/'));
  if (!isValid || !paths.some((filePath) => ignoredPaths.some((prefix) => filePath.startsWith(prefix)))) {
    violations.push(`behavior project ${id} options invalid`);
  }
}

function validateErrorInput(id, errorInput, paths, violations) {
  const valid =
    isPlainObject(errorInput) &&
    isSortedKeys(errorInput) &&
    fieldKeysEqual(errorInput, ['content', 'expectedOutcome', 'path']) &&
    typeof errorInput.content === 'string' &&
    errorInput.content.trim() !== '' &&
    !errorInput.content.includes('\u0000') &&
    isSafeRelativePath(errorInput.path) &&
    !paths.includes(errorInput.path) &&
    (errorInput.expectedOutcome === 'cpg' || errorInput.expectedOutcome === 'rejected');
  if (!valid) violations.push(`behavior project ${id} errorInput invalid`);
}

function validateSemantics(id, semantics, violations) {
  const valid =
    Array.isArray(semantics) &&
    semantics.length === 1 &&
    isPlainObject(semantics[0]) &&
    fieldKeysEqual(semantics[0], ['regex']) &&
    semantics[0].regex === SEMANTICS_REGEX;
  if (!valid) violations.push(`behavior project ${id} semantics invalid`);
}

function validateDivergenceEntry(entry, fixtures, ids, targets, violations) {
  if (!isPlainObject(entry) || typeof entry.id !== 'string') {
    violations.push('behavior divergence <invalid> invalid');
    return;
  }
  const id = entry.id;
  if (!/^RD-\d{3}$/.test(id) || !fieldKeysEqual(entry, ['expected', 'fixture', 'id', 'pointer', 'reason'])) {
    violations.push(`behavior divergence ${id} invalid`);
    return;
  }
  if (ids.has(id)) {
    violations.push(`behavior divergence ${id} duplicate`);
    return;
  }
  ids.add(id);
  if (!fixtures.has(entry.fixture)) violations.push(`behavior divergence ${id} fixture unknown`);
  if (typeof entry.pointer !== 'string' || !DIVERGENCE_POINTER.test(entry.pointer)) {
    violations.push(`behavior divergence ${id} pointer invalid`);
  } else {
    const target = `${entry.fixture}\u0000${entry.pointer}`;
    if (targets.has(target)) violations.push(`behavior divergences duplicate target ${entry.fixture} ${entry.pointer}`);
    targets.add(target);
  }
  if (!Object.hasOwn(entry, 'expected') || !isSafeCanonicalValue(entry.expected)) {
    violations.push(`behavior divergence ${id} expected invalid`);
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim().length < 16) {
    violations.push(`behavior divergence ${id} reason missing`);
  }
}

function validateDivergences(divergences, fixtures, violations) {
  if (!Array.isArray(divergences)) {
    violations.push('behavior divergences must be sorted unique array');
    return;
  }
  if (!divergences.every((entry) => isPlainObject(entry) && typeof entry.id === 'string')) {
    violations.push('behavior divergences must be sorted unique array');
    return;
  }
  const idsList = divergences.map((entry) => entry.id);
  if (!idsList.every((id, index) => index === 0 || idsList[index - 1] < id)) {
    violations.push('behavior divergences must be sorted unique array');
  }
  const ids = new Set();
  const targets = new Set();
  for (const entry of divergences) validateDivergenceEntry(entry, fixtures, ids, targets, violations);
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
  if (record.key !== sha256Bytes(Buffer.from(payloadText, 'utf8'))) violations.push(`snapshot ${fixture.id} node key mismatch`);
  return { valid: true, label: record.label, payloadText, record };
}

function sortedCounts(counts) {
  const entries = Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return Object.fromEntries(entries);
}

function validateNodes(fixture, snapshot, schema, violations) {
  if (!Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0) {
    violations.push(`snapshot ${fixture.id} nodes must be non-empty array`);
    return { keys: new Set(), counts: {}, payloads: [], records: [], labelByKey: new Map() };
  }
  const keys = new Set();
  const counts = {};
  const payloads = [];
  const records = [];
  const labelByKey = new Map();
  for (const record of snapshot.nodes) {
    const checked = validateNodeRecord(fixture, schema, record, violations);
    if (typeof record?.key === 'string') keys.add(record.key);
    if (typeof record?.label === 'string') {
      counts[record.label] = (counts[record.label] ?? 0) + 1;
      if (typeof record.key === 'string') labelByKey.set(record.key, record.label);
    }
    if (checked.payloadText !== undefined) payloads.push(checked.payloadText);
    if (checked.record !== undefined) records.push(checked.record);
  }
  if (payloads.some((payload, index) => index > 0 && payloads[index - 1] > payload)) {
    violations.push(`snapshot ${fixture.id} nodes must be sorted canonical records`);
  }
  return { keys, counts: sortedCounts(counts), payloads, records, labelByKey };
}

function edgeEndpointMetadata(schema) {
  if (!isPlainObject(schema.edgeEndpoints) || schema.edgeEndpoints.source !== 'GraphSchema neighboraccessors' || !isPlainObject(schema.edgeEndpoints.edges)) return null;
  for (const [label, metadata] of Object.entries(schema.edgeEndpoints.edges)) {
    if (!isPlainObject(metadata) || !Array.isArray(metadata.pairs) || metadata.pairs.length === 0) return null;
    if (!metadata.pairs.every((pair) => isPlainObject(pair) && typeof pair.source === 'string' && typeof pair.target === 'string')) return null;
  }
  return schema.edgeEndpoints.edges;
}

function validateEdgeRecord(fixture, schema, record, nodeKeys, labelByKey, metadata, violations) {
  if (!fieldKeysEqual(record, EDGE_RECORD_KEYS) || typeof record.src !== 'string' || typeof record.dst !== 'string' || typeof record.label !== 'string') {
    violations.push(`snapshot ${fixture.id} edge record invalid`);
    return null;
  }
  const edgeTypes = new Set(Array.isArray(schema.edgeTypes) ? schema.edgeTypes : []);
  if (!edgeTypes.has(record.label)) violations.push(`snapshot ${fixture.id} edges unknown label ${record.label}`);
  for (const endpoint of [record.src, record.dst]) {
    if (!nodeKeys.has(endpoint)) violations.push(`snapshot ${fixture.id} edge endpoint missing ${endpoint}`);
  }
  if (metadata === null) {
    violations.push(`snapshot ${fixture.id} edge endpoint metadata unavailable`);
  } else if (edgeTypes.has(record.label) && labelByKey.has(record.src) && labelByKey.has(record.dst)) {
    const sourceLabel = labelByKey.get(record.src);
    const targetLabel = labelByKey.get(record.dst);
    const edgeMetadata = metadata[record.label];
    const allowed = isPlainObject(edgeMetadata) && Array.isArray(edgeMetadata.pairs) && edgeMetadata.pairs.some((pair) => pair.source === sourceLabel && pair.target === targetLabel);
    if (!allowed) violations.push(`snapshot ${fixture.id} edge endpoint not allowed ${record.label} ${sourceLabel}->${targetLabel}`);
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

function validateEdges(fixture, snapshot, schema, nodes, violations) {
  if (!Array.isArray(snapshot.edges) || snapshot.edges.length === 0) {
    violations.push(`snapshot ${fixture.id} edges must be non-empty array`);
    return { counts: {}, records: [] };
  }
  const metadata = edgeEndpointMetadata(schema);
  const counts = {};
  const records = [];
  const canonicalRecords = [];
  for (const record of snapshot.edges) {
    const text = validateEdgeRecord(fixture, schema, record, nodes.keys, nodes.labelByKey, metadata, violations);
    if (typeof record?.label === 'string') counts[record.label] = (counts[record.label] ?? 0) + 1;
    if (text !== null) {
      records.push(record);
      canonicalRecords.push(text);
    }
  }
  if (canonicalRecords.some((record, index) => index > 0 && canonicalRecords[index - 1] > record)) {
    violations.push(`snapshot ${fixture.id} edges must be sorted canonical records`);
  }
  return { counts: sortedCounts(counts), records };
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

function derivedFiles(nodes) {
  return [...new Set(nodes.records.filter((record) => record.label === 'FILE').map((record) => record.properties.NAME).filter((name) => typeof name === 'string' && name !== ''))].sort();
}

function derivedOverlays(nodes) {
  const values = nodes.records
    .filter((record) => record.label === 'META_DATA')
    .flatMap((record) => (Array.isArray(record.properties.OVERLAYS) ? record.properties.OVERLAYS : []))
    .filter((value) => typeof value === 'string' && value !== '');
  return [...new Set(values)].sort();
}

function derivedTypeNames(nodes) {
  const values = nodes.records.map((record) => record.properties.TYPE_FULL_NAME).filter((value) => typeof value === 'string' && value !== '');
  return [...new Set(values)].sort();
}

function validateQueryResults(fixture, snapshot, manifest, nodes, violations) {
  const query = snapshot.queryResults;
  if (!isPlainObject(query)) {
    violations.push(`snapshot ${fixture.id} missing queryResults`);
    return;
  }
  if (!isSortedKeys(query) || !isDeepStrictEqual(Object.keys(query), QUERY_KEYS)) {
    violations.push(`snapshot ${fixture.id} queryResults keys must be sorted exact query names`);
  }
  for (const key of QUERY_KEYS) {
    if (!isSortedStringsAllowEmpty(query[key])) violations.push(`snapshot ${fixture.id} queryResults.${key} must be sorted string array`);
  }
  const derived = { files: derivedFiles(nodes), overlays: derivedOverlays(nodes), typeFullNames: derivedTypeNames(nodes) };
  for (const [key, expected] of Object.entries(derived)) {
    if (isSortedStringsAllowEmpty(query[key]) && !isDeepStrictEqual(query[key], expected)) {
      violations.push(`snapshot ${fixture.id} queryResults.${key} mismatch`);
    }
  }
  const ignoredPaths = manifest?.options?.ignoredPaths ?? [];
  const allFiles = new Set([...(Array.isArray(query.files) ? query.files : []), ...nodes.records.filter((record) => record.label === 'FILE').map((record) => record.properties.NAME)]);
  for (const filePath of allFiles) {
    if (typeof filePath === 'string' && ignoredPaths.some((prefix) => filePath.startsWith(prefix))) {
      violations.push(`snapshot ${fixture.id} ignored project file present ${filePath}`);
    }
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

function derivedSourceLocations(nodes) {
  const locationProperties = ['LINE_NUMBER', 'COLUMN_NUMBER', 'LINE_NUMBER_END', 'COLUMN_NUMBER_END', 'OFFSET', 'OFFSET_END'];
  const valueOrNull = (value) => (typeof value === 'string' || Number.isSafeInteger(value) ? value : null);
  const records = nodes.records
    .filter((record) => locationProperties.some((name) => Object.hasOwn(record.properties, name)))
    .map((record) => {
      const properties = record.properties;
      return {
        code: valueOrNull(properties.CODE),
        column: valueOrNull(properties.COLUMN_NUMBER),
        columnEnd: valueOrNull(properties.COLUMN_NUMBER_END),
        label: record.label,
        line: valueOrNull(properties.LINE_NUMBER),
        lineEnd: valueOrNull(properties.LINE_NUMBER_END),
        offset: valueOrNull(properties.OFFSET),
        offsetEnd: valueOrNull(properties.OFFSET_END),
        order: valueOrNull(properties.ORDER),
        typeFullName: valueOrNull(properties.TYPE_FULL_NAME)
      };
    });
  return records.map((record) => ({ record, text: tryCanonical(record) })).filter((entry) => entry.text !== null).sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0)).map((entry) => entry.record);
}

function edgeProjection(edges, label, withProperty) {
  const records = edges.records
    .filter((record) => record.label === label && (!withProperty || typeof record.property === 'string'))
    .map((record) => (withProperty ? { dst: record.dst, property: record.property, src: record.src } : { dst: record.dst, src: record.src }))
    .map((record) => ({ record, text: tryCanonical(record) }))
    .filter((entry) => entry.text !== null)
    .sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0))
    .map((entry) => entry.record);
  return records;
}

function validateDerivedObservables(fixture, snapshot, nodes, edges, violations) {
  const expected = {
    cdg: edgeProjection(edges, 'CDG', false),
    cfg: edgeProjection(edges, 'CFG', false),
    dominate: edgeProjection(edges, 'DOMINATE', false),
    pdg: edgeProjection(edges, 'REACHING_DEF', true),
    postDominate: edgeProjection(edges, 'POST_DOMINATE', false),
    sourceLocations: derivedSourceLocations(nodes)
  };
  for (const [key, value] of Object.entries(expected)) {
    if (!isDeepStrictEqual(snapshot.observables[key], value)) {
      violations.push(`snapshot ${fixture.id} observables ${key} mismatch`);
    }
  }
}

function isValidFlowList(value, allowEmpty) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) return false;
  return value.every(
    (flow, index) =>
      Array.isArray(flow) &&
      flow.length >= 2 &&
      flow.every((item) => typeof item === 'string' && item !== '') &&
      (index === 0 || value[index - 1].join('\u0000') < flow.join('\u0000'))
  );
}

function flowHasSanitize(flow) {
  return flow.some((step) => step.toLowerCase().includes('sanitize'));
}

function validateSemanticsObservable(fixture, snapshot, violations) {
  const semantics = snapshot.observables.semantics;
  if (!Array.isArray(semantics) || semantics.length !== 1) {
    violations.push(`snapshot ${fixture.id} observables semantics invalid`);
    return;
  }
  const record = semantics[0];
  const validShape =
    isPlainObject(record) &&
    isSortedKeys(record) &&
    fieldKeysEqual(record, ['defaultFlows', 'directFlows', 'flows', 'regex']) &&
    record.regex === SEMANTICS_REGEX &&
    isValidFlowList(record.defaultFlows, false) &&
    isValidFlowList(record.flows, true) &&
    isValidFlowList(record.directFlows, false);
  if (!validShape) {
    violations.push(`snapshot ${fixture.id} observables semantics invalid`);
    return;
  }
  const defaultTexts = record.defaultFlows.map((flow) => flow.join('\u0000'));
  const customTexts = record.flows.map((flow) => flow.join('\u0000'));
  const strictSubset = customTexts.length < defaultTexts.length && customTexts.every((text) => defaultTexts.includes(text));
  const sanitizerShape = record.defaultFlows.every(flowHasSanitize) && record.flows.every((flow) => !flowHasSanitize(flow));
  if (!strictSubset || !sanitizerShape || !isDeepStrictEqual(record.directFlows, snapshot.dataflowFlows)) {
    violations.push(`snapshot ${fixture.id} observables semantics invalid`);
  }
}

function validateResolvedCalls(fixture, snapshot, nodes, violations) {
  const calls = snapshot.observables.resolvedCalls;
  const callCount = nodes.records.filter((record) => record.label === 'CALL').length;
  if (!Array.isArray(calls) || calls.length !== callCount) {
    violations.push(`snapshot ${fixture.id} observables resolvedCalls invalid`);
    return;
  }
  let texts = [];
  let valid = true;
  for (const record of calls) {
    const scalar = (value) => value === null || typeof value === 'string';
    const validRecord =
      isPlainObject(record) &&
      isSortedKeys(record) &&
      fieldKeysEqual(record, ['calleesNoResolve', 'calleesResolver', 'code', 'methodFullName', 'name', 'unresolvedFullNames']) &&
      isSortedUniqueStrings(record.calleesNoResolve) &&
      isSortedUniqueStrings(record.calleesResolver) &&
      isSortedUniqueStrings(record.unresolvedFullNames) &&
      scalar(record.code) &&
      scalar(record.methodFullName) &&
      scalar(record.name);
    if (!validRecord) valid = false;
    else {
      const text = tryCanonical(record);
      if (text === null) valid = false;
      else texts.push(text);
    }
  }
  if (valid && texts.some((text, index) => index > 0 && texts[index - 1] > text)) valid = false;
  if (!valid) violations.push(`snapshot ${fixture.id} observables resolvedCalls invalid`);
}

function validateReachableBy(fixture, snapshot, violations) {
  const reachableBy = snapshot.observables.reachableBy;
  const valid = isSortedUniqueStrings(reachableBy) && (!fixture.dataflow || reachableBy.length > 0);
  if (!valid) violations.push(`snapshot ${fixture.id} observables reachableBy invalid`);
}

function validateErrorInputs(fixture, snapshot, manifest, violations) {
  const errorInputs = snapshot.errorInputs;
  if (!Array.isArray(errorInputs) || errorInputs.length !== 1) {
    violations.push(`snapshot ${fixture.id} errorInputs invalid`);
    return;
  }
  const record = errorInputs[0];
  const countMapValid = (value) =>
    value === null ||
    (isPlainObject(value) && isSortedKeys(value) && Object.values(value).every((item) => Number.isInteger(item) && item > 0));
  const keysValid = isPlainObject(record) && isSortedKeys(record) && fieldKeysEqual(record, ['edgeCounts', 'nodeCounts', 'outcome', 'path']);
  const expected = manifest?.errorInput;
  const outcomeValid =
    keysValid &&
    record.path === expected?.path &&
    (record.outcome === 'cpg' || record.outcome === 'rejected') &&
    record.outcome === expected?.expectedOutcome &&
    (record.outcome === 'cpg' ? countMapValid(record.nodeCounts) && record.nodeCounts !== null && countMapValid(record.edgeCounts) && record.edgeCounts !== null : record.nodeCounts === null && record.edgeCounts === null);
  if (!outcomeValid) violations.push(`snapshot ${fixture.id} errorInputs invalid`);
}

function validateObservables(fixture, snapshot, manifest, nodes, edges, violations) {
  if (!isPlainObject(snapshot.observables) || !isSortedKeys(snapshot.observables) || !isDeepStrictEqual(Object.keys(snapshot.observables), OBSERVABLE_KEYS)) {
    violations.push(`snapshot ${fixture.id} observables keys invalid`);
    return;
  }
  validateDerivedObservables(fixture, snapshot, nodes, edges, violations);
  validateResolvedCalls(fixture, snapshot, nodes, violations);
  validateReachableBy(fixture, snapshot, violations);
  validateSemanticsObservable(fixture, snapshot, violations);
  validateErrorInputs(fixture, snapshot, manifest, violations);
}

export function validateSnapshotGraph(fixture, graph, queryResults, schema, violations, manifest = null) {
  if (!isPlainObject(graph)) {
    violations.push(`snapshot ${fixture.id} graph invalid`);
    return { nodes: { records: [] }, edges: { records: [] } };
  }
  const nodeContainer = { nodes: graph.nodes };
  const nodes = validateNodes(fixture, nodeContainer, schema, violations);
  validateCountMap(fixture, { nodeCounts: graph.nodeCounts }, 'nodeCounts', nodes.counts, violations);
  const edgeContainer = { edges: graph.edges };
  const edges = validateEdges(fixture, edgeContainer, schema, nodes, violations);
  validateCountMap(fixture, { edgeCounts: graph.edgeCounts }, 'edgeCounts', edges.counts, violations);
  validateQueryResults(fixture, { queryResults }, manifest, nodes, violations);
  return { nodes, edges };
}

function validateSnapshot(fixture, snapshot, schema, manifest, violations) {
  if (!isPlainObject(snapshot)) {
    violations.push(`snapshot ${fixture.id} top-level keys invalid`);
    return;
  }
  if (!isDeepStrictEqual(Object.keys(snapshot), SNAPSHOT_KEYS)) {
    violations.push(`snapshot ${fixture.id} top-level keys invalid`);
  }
  if (snapshot.version !== 3) violations.push(`snapshot ${fixture.id} version must be 3`);
  if (snapshot.id !== fixture.id || snapshot.frontend !== fixture.frontend || snapshot.language !== fixture.language) {
    violations.push(`snapshot ${fixture.id} identity mismatch`);
  }
  if (manifest !== null) {
    for (const file of manifest.files ?? []) {
      if (!isPlainObject(file) || typeof file.path !== 'string' || !file.path.includes('/')) continue;
      const nativePath = file.path.replaceAll('/', '\\');
      if (containsNativeManifestPath(snapshot, [nativePath])) {
        violations.push(`snapshot ${fixture.id} contains native path separator ${nativePath}`);
      }
    }
  }
  const graph = validateSnapshotGraph(fixture, snapshot, snapshot.queryResults, schema, violations, manifest);
  validateDataflowFlows(fixture, snapshot, violations);
  if (isPlainObject(snapshot.observables)) validateObservables(fixture, snapshot, manifest, graph?.nodes, graph?.edges, violations);
  else violations.push(`snapshot ${fixture.id} observables keys invalid`);
}

export function validateBehaviorSnapshot(root, fixtureId, snapshot) {
  const violations = [];
  const config = readJson(root, 'guardrails/contracts/behavior/config.json');
  const fixture = (config.fixtures ?? []).find((entry) => entry.id === fixtureId);
  if (fixture === undefined) return [`behavior fixture ${fixtureId} missing`];
  const schema = fileExists(root, 'guardrails/contracts/cpg-schema.json') ? readJson(root, 'guardrails/contracts/cpg-schema.json') : {};
  const manifest = fileExists(root, fixture.sourceFile) ? readJson(root, fixture.sourceFile) : null;
  validateSnapshot(fixture, snapshot, schema, manifest, violations);
  return violations;
}

export function validateBehaviorContract(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/contracts/behavior/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  const schema = fileExists(root, 'guardrails/contracts/cpg-schema.json') ? readJson(root, 'guardrails/contracts/cpg-schema.json') : {};
  if (config.version !== 2) violations.push('behavior config version must be 2');
  if (!fieldKeysEqual(config, ['dataflowGapFrontends', 'divergences', 'excluded', 'fixtures', 'version'])) {
    violations.push('behavior config keys invalid');
  }
  const fixtureIds = new Set();
  const coveredFrontends = new Set();
  const validFrontends = new Set();
  const fixtures = config.fixtures ?? [];
  for (const fixture of fixtures) {
    const start = violations.length;
    if (typeof fixture.id !== 'string' || fixture.id === '' || fixtureIds.has(fixture.id)) violations.push(`invalid or duplicate behavior fixture ${JSON.stringify(fixture.id)}`);
    fixtureIds.add(fixture.id);
    coveredFrontends.add(fixture.frontend);
    if (fixture.sourceFile !== `guardrails/contracts/behavior/fixtures/${fixture.id}.json`) {
      violations.push(`behavior fixture ${fixture.id} sourceFile must match guardrails/contracts/behavior/fixtures/${fixture.id}.json`);
    }
    for (const key of ['sourceFile', 'snapshot']) {
      if (!fileExists(root, fixture[key])) violations.push(`behavior fixture ${fixture.id} missing ${key} ${fixture[key]}`);
    }
    if (typeof fixture.dataflow !== 'boolean') violations.push(`behavior fixture ${fixture.id} dataflow must be boolean`);
    let manifest = null;
    if (fileExists(root, fixture.sourceFile)) {
      try {
        manifest = readJson(root, fixture.sourceFile);
      } catch {
        violations.push(`behavior project ${fixture.id} manifest invalid`);
      }
      if (manifest !== null) manifest = validateProjectManifest(root, fixture, manifest, violations);
    }
    if (fileExists(root, fixture.snapshot)) {
      try {
        validateSnapshot(fixture, readJson(root, fixture.snapshot), schema, manifest, violations);
      } catch {
        violations.push(`snapshot ${fixture.id} invalid JSON`);
      }
    }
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
  validateDivergences(config.divergences, fixtureIds, violations);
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
