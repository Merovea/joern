import { isDeepStrictEqual } from 'node:util';
import { canonicalJson, normalizeLf, sha256Bytes } from './lib.mjs';
import { parseStrictJson } from './check-port-parity.mjs';
import { QUERY_KEYS, validateSnapshotGraph } from './check-contract.mjs';

const FORBIDDEN_PATTERNS = [
  /(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]/,
  /(?:^|[\s"'(=,:;])\/(?:Users|home|tmp|var\/folders)\//,
  /(?:^|[\\/])users[\\/]/i,
  /rustc_fingerprint/,
  /rustc \d+\.\d+\.\d+/,
  /x86_64-pc-windows-msvc/,
  /target[\\/]\.rustc_info\.json/
];
const VOLATILE_JVM_PATTERNS = [
  /^Picked up (?:JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS).*/,
  /^OpenJDK \d+.*/,
  /^Java HotSpot\(TM\).*/,
  /^JVM warning:.*/
];
const PATH_RULES = [
  [/(?<![A-Za-z0-9])[A-Za-z]:[\\/](?:[^\s"'<>|]*)/g, '<PATH>'],
  [/\\\\[^\s"'<>|]+/g, '<PATH>'],
  [/(?<![A-Za-z0-9_.:/\\-])\/(?:[^\s"'<>|\/]+\/)*[^\s"'<>|\/]*/g, '<PATH>']
];

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function manifestBasenameMap(fixture) {
  const map = new Map();
  for (const file of Array.isArray(fixture?.files) ? fixture.files : []) {
    if (typeof file?.path !== 'string') continue;
    const base = file.path.split('/').pop();
    if (base !== '') map.set(base, file.path);
  }
  return map;
}

export function normalizeQueryFiles(fixture, queryResult) {
  if (!isPlainObject(queryResult) || !isPlainObject(queryResult.queries) || !Array.isArray(queryResult.queries.files)) return queryResult;
  const map = manifestBasenameMap(fixture);
  const files = queryResult.queries.files.map((value) => typeof value === 'string' && map.has(value) ? map.get(value) : value).sort();
  return { ...queryResult, queries: { ...queryResult.queries, files } };
}

function normalizeFixturePathProperties(label, properties, fixture) {
  const map = manifestBasenameMap(fixture);
  if (map.size === 0) return properties;
  const output = { ...properties };
  if (label === 'FILE' && typeof output.NAME === 'string' && map.has(output.NAME)) output.NAME = map.get(output.NAME);
  if (typeof output.FILENAME === 'string' && map.has(output.FILENAME)) output.FILENAME = map.get(output.FILENAME);
  if (label === 'CONFIG_FILE' && typeof output.NAME === 'string' && map.has(output.NAME)) output.NAME = map.get(output.NAME);
  return output;
}

export function nodeMaxSafe(value) {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export function sameKeys(value, keys) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), sortedUnique(keys));
}

function redactPaths(text) {
  let output = String(text);
  for (const [pattern, replacement] of PATH_RULES) output = output.replace(pattern, replacement);
  return output;
}

export function sanitizeText(text) {
  let output = redactPaths(String(text)).replace(/\s+/g, ' ').trim();
  if (output.length > 160) output = output.slice(0, 160);
  return output;
}


function forbidden(value) {
  return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(String(value)));
}

function sha256Text(value) {
  return sha256Bytes(Buffer.from(value, 'utf8'));
}

function normalizeStringProperty(label, name, value) {
  let normalized = normalizeLf(String(value)).replaceAll('\r', '\n');
  if ((label === 'FILE' && name === 'NAME') || name === 'FILENAME') {
    const parts = normalized.replaceAll('\\', '/').split('/').filter((part) => part !== '');
    normalized = parts.length === 0 ? '/' : parts[parts.length - 1];
  } else if (label === 'CONFIG_FILE' && name === 'NAME') {
    normalized = normalized.replaceAll('\\', '/');
  }
  if (forbidden(normalized)) throw new Error('forbidden snapshot value');
  return normalized;
}

function decodeId(value, label) {
  if (!isPlainObject(value) || value['@type'] !== 'g:Int64' || !Object.hasOwn(value, '@value')) {
    throw new Error(`graphson invalid ${label}`);
  }
  if (!nodeMaxSafe(value['@value'])) throw new Error(`graphson invalid ${label}`);
  return value['@value'];
}

function decodeEndpoint(value) {
  if (!isPlainObject(value) || !Object.hasOwn(value, '@value')) throw new Error('graphson invalid endpoint');
  const type = value['@type'];
  if (type !== 'g:Int64' && type !== 'g:VertexId') throw new Error('graphson invalid endpoint');
  if (!nodeMaxSafe(value['@value'])) throw new Error('graphson invalid endpoint');
  return value['@value'];
}

function decodeTyped(value) {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('graphson non-finite number');
    if (!Number.isSafeInteger(value)) throw new Error('graphson unsupported number');
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => decodeTyped(item));
  if (!isPlainObject(value) || typeof value['@type'] !== 'string' || !Object.hasOwn(value, '@value')) {
    throw new Error('graphson unsupported value');
  }
  const type = value['@type'];
  const inner = value['@value'];
  if (type === 'g:VertexProperty' || type === 'g:Property') return decodeTyped(inner);
  if (type === 'g:String') {
    if (typeof inner !== 'string') throw new Error('graphson invalid string');
    return inner;
  }
  if (type === 'g:Boolean') {
    if (typeof inner !== 'boolean') throw new Error('graphson invalid boolean');
    return inner;
  }
  if (type === 'g:Int32' || type === 'g:Int64' || type === 'g:VertexId') {
    if (!nodeMaxSafe(inner)) throw new Error('graphson invalid integer');
    return inner;
  }
  if (type === 'g:List') {
    if (!Array.isArray(inner)) throw new Error('graphson invalid list');
    return inner.map((item) => decodeTyped(item));
  }
  throw new Error('graphson unsupported type');
}

function decodeVertexProperty(value) {
  if (!isPlainObject(value) || value['@type'] !== 'g:VertexProperty' || !Object.hasOwn(value, '@value')) {
    throw new Error('graphson invalid vertex property');
  }
  return decodeTyped(value['@value']);
}

export function decodeGraphson(text, rel = 'graphson') {
  const doc = parseStrictJson(text, rel, { allowFloats: true });
  if (!isPlainObject(doc) || doc['@type'] !== 'tinker:graph' || !isPlainObject(doc['@value'])) {
    throw new Error('graphson invalid root');
  }
  const body = doc['@value'];
  if (!Array.isArray(body.vertices) || !Array.isArray(body.edges)) throw new Error('graphson invalid graph');
  const vertices = [];
  const ids = new Set();
  for (const vertex of body.vertices) {
    if (!isPlainObject(vertex) || vertex['@type'] !== 'g:Vertex' || typeof vertex.label !== 'string' || !isPlainObject(vertex.properties)) {
      throw new Error('graphson invalid vertex');
    }
    const id = decodeId(vertex.id, 'vertex id');
    if (ids.has(id)) throw new Error('graphson duplicate vertex id');
    ids.add(id);
    const properties = {};
    for (const name of Object.keys(vertex.properties).sort()) properties[name] = decodeVertexProperty(vertex.properties[name]);
    vertices.push({ id, label: vertex.label, properties });
  }
  const edges = [];
  for (const edge of body.edges) {
    if (!isPlainObject(edge) || edge['@type'] !== 'g:Edge' || typeof edge.label !== 'string' || !isPlainObject(edge.properties)) {
      throw new Error('graphson invalid edge');
    }
    decodeId(edge.id, 'edge id');
    const srcId = decodeEndpoint(edge.outV);
    const dstId = decodeEndpoint(edge.inV);
    const names = Object.keys(edge.properties);
    if (names.length > 1) throw new Error('graphson invalid edge properties');
    const property = names.length === 0 ? null : decodeTyped(edge.properties[names[0]]);
    if (!ids.has(srcId) || !ids.has(dstId)) throw new Error('graphson edge endpoint missing');
    edges.push({ srcId, dstId, label: edge.label, property });
  }
  return { vertices, edges };
}

function scalarMatchesType(value, formalType) {
  if (typeof formalType !== 'string') return false;
  if (typeof value === 'number' && !nodeMaxSafe(value)) return false;
  if (formalType.startsWith('Bool')) return typeof value === 'boolean';
  if (['Int', 'Long', 'Short', 'Byte', 'Ref'].some((prefix) => formalType.startsWith(prefix))) return nodeMaxSafe(value);
  if (formalType.startsWith('String')) return typeof value === 'string';
  if (formalType.startsWith('Float') || formalType.startsWith('Double')) return false;
  return value === null;
}

function propertyValueValid(value, typeEntry) {
  if (typeEntry === undefined) return false;
  if (typeEntry.formalQuantity === 'QtyMulti') {
    return Array.isArray(value) && value.every((item) => item !== null && scalarMatchesType(item, typeEntry.formalType));
  }
  if (value === null || Array.isArray(value)) return false;
  return scalarMatchesType(value, typeEntry.formalType);
}

function normalizePropertyValue(label, name, value) {
  if (typeof value === 'string') return normalizeStringProperty(label, name, value);
  if (typeof value === 'boolean' || nodeMaxSafe(value)) return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return normalizeStringProperty(label, name, item);
      if (typeof item === 'boolean' || nodeMaxSafe(item)) return item;
      throw new Error('graph unsupported property value');
    });
  }
  throw new Error('graph unsupported property value');
}

function unwrapPropertyValue(value, typeEntry) {
  if (typeEntry === undefined) throw new Error('graph invalid property type');
  if (typeEntry.formalQuantity === 'QtyMulti') {
    if (!Array.isArray(value)) throw new Error('graph invalid property type');
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new Error('graph invalid property type');
    return value[0];
  }
  return value;
}

export function normalizeGraphProperties(label, properties, schema) {
  const allowed = new Set(Array.isArray(schema.nodeProperties?.[label]) ? schema.nodeProperties[label] : []);
  const output = {};
  for (const name of Object.keys(properties).sort()) {
    if (label === 'META_DATA' && (name === 'HASH' || name === 'ROOT' || name === 'VERSION')) continue;
    if (!allowed.has(name)) throw new Error('graph unknown property');
    const typeEntry = schema.propertyTypes?.[name];
    const rawValue = unwrapPropertyValue(properties[name], typeEntry);
    const value = normalizePropertyValue(label, name, rawValue);
    if (!propertyValueValid(value, typeEntry)) throw new Error('graph invalid property type');
    if (schema.propertyDefaults && Object.hasOwn(schema.propertyDefaults, name) && isDeepStrictEqual(value, schema.propertyDefaults[name])) {
      continue;
    }
    output[name] = value;
  }
  return output;
}

export function normalizeEdgeProperty(label, name, property, schema) {
  const expected = schema.edgeProperties?.[label];
  if (expected === undefined) throw new Error('graph unknown edge property');
  if (expected === null) {
    if (property !== null) throw new Error('graph edge property invalid');
    return null;
  }
  if (property === null) throw new Error('graph edge property invalid');
  if (typeof property === 'string') return normalizeStringProperty(label, expected, property);
  if (typeof property === 'boolean' || nodeMaxSafe(property)) return property;
  throw new Error('graph edge property invalid');
}

export function sortedCountMap(counts) {
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

function refineTopology(rawNodes, rawEdges, rounds) {
  const colors = new Map(rawNodes.map((node) => [node.id, sha256Text(node.payloadText)]));
  for (let round = 0; round < rounds; round += 1) {
    const next = new Map();
    for (const node of rawNodes) {
      const neighbors = [];
      for (const edge of rawEdges) {
        if (edge.srcId === node.id) neighbors.push({ direction: 'out', label: edge.label, property: edge.property, color: colors.get(edge.dstId) });
        if (edge.dstId === node.id) neighbors.push({ direction: 'in', label: edge.label, property: edge.property, color: colors.get(edge.srcId) });
      }
      neighbors.sort((left, right) => (canonicalJson(left) < canonicalJson(right) ? -1 : 1));
      next.set(node.id, sha256Text(canonicalJson({ color: colors.get(node.id), neighbors })));
    }
    for (const [id, color] of next.entries()) colors.set(id, color);
  }
  return rawNodes.map((node) => ({
    color: colors.get(node.id),
    label: node.label,
    properties: node.properties,
    text: canonicalJson({ color: colors.get(node.id), label: node.label, properties: node.properties })
  })).sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0))
    .map((node) => ({ color: node.color, label: node.label, properties: node.properties }));
}

function checkOverlays(rawNodes, requiredPrefix) {
  const overlayNode = rawNodes.find((node) => node.label === 'META_DATA');
  const overlays = overlayNode?.properties?.OVERLAYS;
  const valid = Array.isArray(overlays) && overlays.length >= requiredPrefix.length &&
    requiredPrefix.every((entry, index) => overlays[index] === entry) &&
    overlays.every((entry) => typeof entry === 'string') && new Set(overlays).size === overlays.length;
  if (!valid) throw new Error('overlay mismatch');
}

function buildObservationValue(rawNodes, rawEdges, schema, requiredOverlayPrefix, rounds) {
  const keyById = new Map(rawNodes.map((node) => [node.id, sha256Text(node.payloadText)]));
  const edgeEntries = rawEdges.map((edge) => {
    const record = {
      dst: keyById.get(edge.dstId),
      label: edge.label,
      property: normalizeEdgeProperty(edge.label, edge.propertyName ?? edge.label, edge.rawProperty, schema),
      src: keyById.get(edge.srcId)
    };
    return { record, text: canonicalJson(record) };
  }).sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0));
  const nodes = rawNodes.map((node) => ({
    record: { key: keyById.get(node.id), label: node.label, properties: node.properties },
    text: node.payloadText
  })).sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0)).map((entry) => entry.record);
  const edges = edgeEntries.map((entry) => entry.record);
  const nodeCounts = {};
  for (const record of nodes) nodeCounts[record.label] = (nodeCounts[record.label] ?? 0) + 1;
  const edgeCounts = {};
  for (const record of edges) edgeCounts[record.label] = (edgeCounts[record.label] ?? 0) + 1;
  const normalizedEdges = rawEdges.map((edge) => ({
    srcId: edge.srcId,
    dstId: edge.dstId,
    label: edge.label,
    property: normalizeEdgeProperty(edge.label, edge.propertyName ?? edge.label, edge.rawProperty, schema)
  }));
  const topology = refineTopology(rawNodes, normalizedEdges, rounds);
  checkOverlays(rawNodes, requiredOverlayPrefix);
  return {
    snapshotGraph: {
      nodes,
      edges,
      nodeCounts: sortedCountMap(nodeCounts),
      edgeCounts: sortedCountMap(edgeCounts)
    },
    topology
  };
}

export function buildGraphObservation(fixture, decoded, schema, config, role) {
  try {
    if (!isPlainObject(decoded) || !Array.isArray(decoded.vertices) || !Array.isArray(decoded.edges)) {
      throw new Error('graph observation invalid');
    }
    const nodeTypes = new Set(schema.nodeTypes ?? []);
    const edgeTypes = new Set(schema.edgeTypes ?? []);
    const rawNodes = [];
    for (const vertex of decoded.vertices) {
      if (!nodeTypes.has(vertex.label)) throw new Error('graph unknown label');
      const properties = normalizeFixturePathProperties(vertex.label, normalizeGraphProperties(vertex.label, vertex.properties, schema), fixture);
      rawNodes.push({ id: vertex.id, label: vertex.label, properties, payloadText: canonicalJson({ label: vertex.label, properties }) });
    }
    const ids = new Set(rawNodes.map((node) => node.id));
    const rawEdges = [];
    for (const edge of decoded.edges) {
      if (!edgeTypes.has(edge.label)) throw new Error('graph unknown edge label');
      if (!ids.has(edge.srcId) || !ids.has(edge.dstId)) throw new Error('graph edge endpoint missing');
      rawEdges.push({
        srcId: edge.srcId,
        dstId: edge.dstId,
        label: edge.label,
        propertyName: edge.propertyName,
        rawProperty: edge.property
      });
    }
    const value = buildObservationValue(rawNodes, rawEdges, schema, config.protocol.requiredOverlayPrefix, config.protocol.refinementRounds);
    return { ...value, violations: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { snapshotGraph: null, topology: [], violations: [message] };
  }
}

export function validateQueryResult(queryResult, config = {}, expectedFlows = undefined) {
  const violations = [];
  if (!isPlainObject(queryResult) || !sameKeys(queryResult, ['flows', 'queries', 'version']) || queryResult.version !== 1) {
    violations.push('query result version');
    return violations;
  }
  const queries = queryResult.queries;
  if (!sameKeys(queries, QUERY_KEYS)) violations.push('query keys');
  for (const key of QUERY_KEYS) {
    const value = queries?.[key];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item !== '') || value.some((item, index) => index > 0 && value[index - 1] > item)) {
      violations.push(`query result ${key}`);
    }
  }
  const flows = queryResult.flows;
  const flowsValid = Array.isArray(flows) && flows.every((flow, index) => Array.isArray(flow) && flow.length >= 2 &&
    flow.every((item) => typeof item === 'string' && item !== '') &&
    (index === 0 || flows[index - 1].join('\u0000') < flow.join('\u0000')));
  if (!flowsValid) violations.push('query result flows');
  if (expectedFlows === false && Array.isArray(flows) && flows.length > 0) violations.push('query result flows');
  if (expectedFlows === true && Array.isArray(flows) && flows.length === 0) violations.push('query result flows');
  if (config.queries !== undefined && !isDeepStrictEqual(config.queries, QUERY_KEYS)) violations.push('query config');
  return sortedUnique(violations);
}

export function validateLiveSnapshot(fixture, graphObservation, queryResult, schema, role) {
  try {
    if (!isPlainObject(graphObservation) || !isPlainObject(graphObservation.snapshotGraph) || !isPlainObject(queryResult) || !isPlainObject(fixture)) {
      return ['snapshot shape'];
    }
    const violations = [];
    validateSnapshotGraph(fixture, graphObservation.snapshotGraph, queryResult.queries, schema, violations);
    violations.push(...validateQueryResult(queryResult, {}, fixture.dataflow));
    return sortedUnique(violations.map((violation) => sanitizeText(violation)));
  } catch (error) {
    return [`snapshot validation error ${sanitizeText(error instanceof Error ? error.message : String(error))}`];
  }
}

export function normalizeCliStream(text) {
  const lines = normalizeLf(String(text)).replaceAll('\r', '\n').split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .filter((line) => !VOLATILE_JVM_PATTERNS.some((pattern) => pattern.test(line)));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const output = redactPaths(lines.join('\n'));
  return output === '' ? '' : `${output}\n`;
}

export function normalizeCliResult(result) {
  return {
    exitCode: result.exitCode,
    stdout: normalizeCliStream(result.stdout),
    stderr: normalizeCliStream(result.stderr)
  };
}

export function firstToken(result) {
  const text = String(result.stdout).trim() !== '' ? String(result.stdout) : String(result.stderr);
  for (const line of text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')) {
    const trimmed = line.trim();
    if (trimmed !== '') return trimmed.split(/\s+/)[0];
  }
  return null;
}
