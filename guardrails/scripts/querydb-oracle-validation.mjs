import { isDeepStrictEqual } from 'node:util';
import { FORBIDDEN_SNAPSHOT_VALUE_PATTERNS } from './check-contract.mjs';
import { canonicalJson, fileExists, isSafeRelativePath, normalizeText, parseStrictJson, readText, ROOT, sha256Bytes } from './lib.mjs';
import { ALLOWED_EMPTY_QUERY_NAMES, REQUIRED_QUERYDB_FIXTURE_PATHS, REQUIRED_QUERYDB_EXPECTED_PATHS, REQUIRED_QUERYDB_QUERIES, REQUIRED_QUERYDB_SCANNERS, REQUIRED_TRAVERSAL_OPERATIONS } from './querydb-oracle-contracts.mjs';

export const QUERYDB_DIR = 'guardrails/contracts/querydb';
const CONFIG_PATH = `${QUERYDB_DIR}/config.json`;
export const TRAVERSAL_PATH = `${QUERYDB_DIR}/traversal.json`;
const SCHEMA_PATH = 'guardrails/contracts/cpg-schema.json';
const SCALA_TEST_PATHS = [
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleSupport.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractCTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractJavaTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractKotlinTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractPHPTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleTraversalTests.scala'
];
const PRIVATE_MARKERS = ['guardrails/private/', 'guardrails/private-rules/', 'guardrails/query-packs/'];
const FRONTENDS = new Set(['c2cpg', 'javasrc2cpg', 'kotlin2cpg', 'php2cpg']);
const TRAVERSAL_ARGUMENT_KEYS = {
  method_regex_call_codes: ['pattern'],
  method_regex_enclosing_method_names: ['pattern'],
  call_argument_codes: ['callName', 'argumentIndex'],
  call_argument_non_literal_calls: ['methodRegex', 'argumentIndex'],
  method_internal_parameter_threshold: ['minParameters'],
  method_return_eval_type: ['typeName'],
  cfg_next_codes: ['methodName'],
  reachable_by_call_codes: ['sourceCallName', 'sinkCallName', 'sourceArgumentIndex', 'sinkArgumentIndex']
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expectedKeys].sort());
}

function isSortedKeys(value) {
  return Object.keys(value).every((key, index, keys) => index === 0 || keys[index - 1] < key);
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

function readOracleJson(root, rel, violations) {
  if (!fileExists(root, rel)) {
    violations.push(`querydb oracle missing ${rel}`);
    return null;
  }
  try {
    return parseStrictJson(readText(root, rel), rel, 'querydb oracle');
  } catch {
    violations.push(`querydb oracle invalid JSON ${rel}`);
    return null;
  }
}

function readSchema(root, violations) {
  if (!fileExists(root, SCHEMA_PATH)) {
    violations.push('querydb oracle schema invalid');
    return null;
  }
  try {
    const schema = parseStrictJson(readText(root, SCHEMA_PATH), SCHEMA_PATH, 'querydb oracle');
    if (!isPlainObject(schema) || schema.version !== 2 || !Array.isArray(schema.nodeTypes) || !isPlainObject(schema.nodeProperties) || !isPlainObject(schema.propertyTypes) || !isPlainObject(schema.propertyDefaults)) {
      violations.push('querydb oracle schema invalid');
      return null;
    }
    return schema;
  } catch {
    violations.push('querydb oracle schema invalid');
    return null;
  }
}

function normalizeEvidenceString(label, propertyName, value) {
  const normalizedLf = value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  if ((label === 'FILE' && propertyName === 'NAME') || propertyName === 'FILENAME') {
    const parts = normalizedLf.replaceAll('\\', '/').split('/').filter((segment) => segment !== '');
    return parts.length === 0 ? '/' : parts[parts.length - 1];
  }
  if (label === 'CONFIG_FILE' && propertyName === 'NAME') return normalizedLf.replaceAll('\\', '/');
  return normalizedLf;
}

function normalizeEvidenceValue(value, label, propertyName) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return normalizeEvidenceString(label, propertyName, value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
  if (Array.isArray(value)) {
    const mapped = value.map((item) => normalizeEvidenceValue(item, label, propertyName));
    return mapped.some((item) => item === undefined) ? undefined : mapped;
  }
  return undefined;
}

function containsForbiddenValue(value) {
  if (typeof value === 'string') return FORBIDDEN_SNAPSHOT_VALUE_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some(containsForbiddenValue);
  return false;
}

function normalizedRawProperties(label, rawProperties, defaults) {
  const entries = [];
  for (const [propertyName, rawValue] of Object.entries(rawProperties)) {
    if (label === 'META_DATA' && (propertyName === 'HASH' || propertyName === 'ROOT')) continue;
    const normalized = normalizeEvidenceValue(rawValue, label, propertyName);
    if (normalized === null || normalized === undefined) continue;
    if (Object.hasOwn(defaults, propertyName) && isDeepStrictEqual(normalized, defaults[propertyName])) continue;
    entries.push([propertyName, normalized]);
  }
  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return Object.fromEntries(entries);
}

function validateCanonicalVector(config, schema, violations) {
  const canonical = config.canonical;
  if (!isPlainObject(canonical) || !fieldKeysEqual(canonical, ['canonicalJson', 'input', 'label', 'output']) || typeof canonical.label !== 'string' || !isPlainObject(canonical.input) || !isPlainObject(canonical.output) || typeof canonical.canonicalJson !== 'string') {
    violations.push('querydb oracle canonical vector mismatch');
    return false;
  }
  if (schema === null) return false;
  const properties = normalizedRawProperties(canonical.label, canonical.input, schema.propertyDefaults);
  const record = { label: canonical.label, properties };
  if (!isDeepStrictEqual(properties, canonical.output) || canonicalJson(record) !== canonical.canonicalJson) {
    violations.push('querydb oracle canonical vector mismatch');
    return false;
  }
  return true;
}

function validateConfigTopLevel(root, config, schema, violations) {
  if (!isPlainObject(config) || !fieldKeysEqual(config, ['canonical', 'scanners', 'traversal', 'version'])) {
    violations.push('querydb oracle config keys invalid');
    return false;
  }
  let valid = true;
  if (config.version !== 1) {
    violations.push('querydb oracle config version must be 1');
    valid = false;
  }
  if (config.traversal !== 'traversal.json') {
    violations.push('querydb oracle traversal invalid');
    valid = false;
  }
  if (!validateCanonicalVector(config, schema, violations)) valid = false;
  if (!Array.isArray(config.scanners)) {
    violations.push('querydb oracle config keys invalid');
    valid = false;
  }
  return valid;
}

function scalarMatchesType(value, formalType) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return false;
  if (formalType.startsWith('Bool')) return typeof value === 'boolean';
  if (['Int', 'Long', 'Short', 'Byte'].some((prefix) => formalType.startsWith(prefix))) return Number.isInteger(value);
  if (formalType.startsWith('String')) return typeof value === 'string';
  if (formalType.startsWith('Ref')) return Number.isInteger(value);
  return false;
}

function propertyValueValid(value, typeEntry) {
  if (typeEntry === undefined) return false;
  if (typeEntry.formalQuantity === 'QtyMulti') {
    return Array.isArray(value) && value.every((item) => item !== null && scalarMatchesType(item, typeEntry.formalType));
  }
  if (value === null || Array.isArray(value)) return false;
  return scalarMatchesType(value, typeEntry.formalType);
}

function validateEvidenceRecord(record, schema, fixtureId, queryName, violations) {
  const label = record?.label;
  const properties = record?.properties;
  const validShape = fieldKeysEqual(record, ['label', 'properties']) && typeof label === 'string' && isPlainObject(properties);
  const nodeTypes = new Set(schema.nodeTypes);
  if (!validShape || !nodeTypes.has(label)) {
    violations.push(`querydb oracle scanner ${fixtureId} query ${queryName} evidence invalid`);
    return null;
  }
  const allowedProperties = new Set(schema.nodeProperties[label] ?? []);
  let propertiesValid = isSortedKeys(properties);
  for (const [propertyName, value] of Object.entries(properties)) {
    const excluded = label === 'META_DATA' && (propertyName === 'HASH' || propertyName === 'ROOT');
    if (excluded || !allowedProperties.has(propertyName)) propertiesValid = false;
    const typeEntry = schema.propertyTypes[propertyName];
    if (!propertyValueValid(value, typeEntry)) propertiesValid = false;
    if (containsForbiddenValue(value)) propertiesValid = false;
    if (Object.hasOwn(schema.propertyDefaults, propertyName) && isDeepStrictEqual(value, schema.propertyDefaults[propertyName])) propertiesValid = false;
  }
  if (!propertiesValid) {
    violations.push(`querydb oracle scanner ${fixtureId} query ${queryName} evidence invalid`);
    return null;
  }
  return canonicalJson(record);
}

function validateExpectedQueries(scanner, expected, schema, violations) {
  if (!Array.isArray(expected.queries)) {
    violations.push(`querydb oracle scanner ${scanner.id} queries mismatch`);
    return { queryCount: 0, nonEmptyCount: 0 };
  }
  const names = expected.queries.map((entry) => entry?.name);
  if (!isDeepStrictEqual(names, scanner.queries) || !isSortedUniqueStrings(names) || names.length !== scanner.queries.length) {
    violations.push(`querydb oracle scanner ${scanner.id} queries mismatch`);
  }
  let queryCount = 0;
  let nonEmptyCount = 0;
  for (const entry of expected.queries) {
    if (!isPlainObject(entry) || !fieldKeysEqual(entry, ['evidence', 'name']) || typeof entry.name !== 'string' || !Array.isArray(entry.evidence)) {
      violations.push(`querydb oracle scanner ${scanner.id} queries mismatch`);
      continue;
    }
    queryCount += 1;
    if (!scanner.queries.includes(entry.name)) continue;
    const canonicalRecords = [];
    let evidenceValid = true;
    for (const record of entry.evidence) {
      const canonical = validateEvidenceRecord(record, schema, scanner.id, entry.name, violations);
      if (canonical === null) evidenceValid = false;
      else canonicalRecords.push(canonical);
    }
    if (evidenceValid && canonicalRecords.some((record, index) => index > 0 && canonicalRecords[index - 1] > record)) {
      violations.push(`querydb oracle scanner ${scanner.id} query ${entry.name} evidence unsorted`);
    }
    if (entry.evidence.length === 0 && !ALLOWED_EMPTY_QUERY_NAMES.includes(entry.name)) {
      violations.push(`querydb oracle scanner ${scanner.id} query ${entry.name} evidence empty`);
    }
    if (entry.evidence.length > 0) nonEmptyCount += 1;
  }
  return { queryCount, nonEmptyCount };
}

function validateExpectedFixtures(root, scanner, expected, violations) {
  const expectedPaths = scanner.fixtureFiles;
  if (!Array.isArray(expected.fixtures) || expected.fixtures.length !== expectedPaths.length) {
    violations.push(`querydb oracle scanner ${scanner.id} fixtures mismatch`);
    return;
  }
  const paths = expected.fixtures.map((entry) => entry?.path);
  if (!isDeepStrictEqual(paths, expectedPaths) || !paths.every((path, index) => index === 0 || paths[index - 1] < path)) {
    violations.push(`querydb oracle scanner ${scanner.id} fixtures mismatch`);
  }
  for (const entry of expected.fixtures) {
    if (!isPlainObject(entry) || !fieldKeysEqual(entry, ['path', 'sha256']) || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      violations.push(`querydb oracle scanner ${scanner.id} fixtures mismatch`);
      continue;
    }
    const rel = `${QUERYDB_DIR}/${entry.path}`;
    if (!fileExists(root, rel)) {
      violations.push(`querydb oracle scanner ${scanner.id} fixture missing ${entry.path}`);
      continue;
    }
    if (sha256Bytes(Buffer.from(normalizeText(readText(root, rel)), 'utf8')) !== entry.sha256) {
      violations.push(`querydb oracle scanner ${scanner.id} fixture digest mismatch ${entry.path}`);
    }
    const text = readText(root, rel);
    if (containsForbiddenValue(text)) violations.push(`querydb oracle scanner ${scanner.id} fixture files invalid`);
  }
}

function validateScanner(root, scanner, schema, violations) {
  const start = violations.length;
  if (!isPlainObject(scanner) || !fieldKeysEqual(scanner, ['expected', 'fixtureFiles', 'frontend', 'id', 'language', 'queries']) || typeof scanner.id !== 'string') {
    violations.push(`querydb oracle scanner ${scanner?.id ?? 'null'} invalid`);
    return { valid: false, queryCount: 0, nonEmptyCount: 0, fixtureCount: 0 };
  }
  if (!FRONTENDS.has(scanner.frontend)) violations.push(`querydb oracle scanner ${scanner.id} frontend invalid`);
  if (scanner.language !== scanner.id.split('/')[0]) violations.push(`querydb oracle scanner ${scanner.id} language mismatch`);
  const expectedQueries = REQUIRED_QUERYDB_QUERIES[scanner.id];
  if (expectedQueries === undefined || !isSortedUniqueStrings(scanner.queries)) {
    violations.push(`querydb oracle scanner ${scanner.id} queries invalid`);
  } else if (!isDeepStrictEqual(scanner.queries, expectedQueries)) {
    violations.push(`querydb oracle scanner ${scanner.id} query set mismatch`);
  }
  const expectedFixtures = REQUIRED_QUERYDB_FIXTURE_PATHS.filter((path) => path.startsWith(`fixtures/${scanner.id}/`));
  if (!isSortedUniqueStrings(scanner.fixtureFiles) || !isDeepStrictEqual(scanner.fixtureFiles, expectedFixtures)) {
    violations.push(`querydb oracle scanner ${scanner.id} fixture set mismatch`);
  }
  if (scanner.expected !== `expected/${scanner.id}.json`) violations.push(`querydb oracle scanner ${scanner.id} invalid`);
  let fixtureCount = 0;
  for (const fixture of scanner.fixtureFiles) {
    if (!isSafeRelativePath(fixture) || !fixture.startsWith(`fixtures/${scanner.id}/`)) {
      violations.push(`querydb oracle scanner ${scanner.id} fixture unsafe path ${fixture}`);
      continue;
    }
    const rel = `${QUERYDB_DIR}/${fixture}`;
    if (!fileExists(root, rel)) {
      violations.push(`querydb oracle scanner ${scanner.id} fixture missing ${fixture}`);
    } else {
      fixtureCount += 1;
      if (containsForbiddenValue(readText(root, rel))) violations.push(`querydb oracle scanner ${scanner.id} fixture files invalid`);
    }
  }
  let queryCount = 0;
  let nonEmptyCount = 0;
  const expectedRel = `${QUERYDB_DIR}/${scanner.expected}`;
  if (!fileExists(root, expectedRel)) {
    violations.push(`querydb oracle scanner ${scanner.id} expected missing ${scanner.expected}`);
  } else {
    let expected = null;
    try {
      expected = parseStrictJson(readText(root, expectedRel), expectedRel, 'querydb oracle');
    } catch {
      violations.push(`querydb oracle scanner ${scanner.id} expected invalid`);
    }
    if (expected !== null) {
      const shapeValid = isPlainObject(expected) && fieldKeysEqual(expected, ['fixtures', 'language', 'queries', 'scanner', 'version']) && expected.version === 1 && expected.scanner === scanner.id && expected.language === scanner.language;
      if (!shapeValid) {
        violations.push(`querydb oracle scanner ${scanner.id} expected invalid`);
      } else if (schema !== null) {
        validateExpectedFixtures(root, scanner, expected, violations);
        const queryCounts = validateExpectedQueries(scanner, expected, schema, violations);
        queryCount = queryCounts.queryCount;
        nonEmptyCount = queryCounts.nonEmptyCount;
      }
    }
  }
  return { valid: violations.length === start, queryCount, nonEmptyCount, fixtureCount };
}

function scanPrivateMarkers(root, violations) {
  for (const rel of [CONFIG_PATH, TRAVERSAL_PATH, ...REQUIRED_QUERYDB_EXPECTED_PATHS, ...REQUIRED_QUERYDB_FIXTURE_PATHS]) {
    const full = rel.startsWith(QUERYDB_DIR) ? rel : `${QUERYDB_DIR}/${rel}`;
    if (!fileExists(root, full)) continue;
    const text = readText(root, full);
    if (PRIVATE_MARKERS.some((marker) => text.includes(marker))) violations.push(`querydb oracle private marker ${full}`);
  }
}

function validateTraversalArguments(operation, operationArguments) {
  if (!isPlainObject(operationArguments)) return false;
  const expectedKeys = TRAVERSAL_ARGUMENT_KEYS[operation];
  if (expectedKeys === undefined || !fieldKeysEqual(operationArguments, expectedKeys)) return false;
  const stringKeys = expectedKeys.filter((key) => key !== 'argumentIndex' && key !== 'sourceArgumentIndex' && key !== 'sinkArgumentIndex' && key !== 'minParameters');
  if (stringKeys.some((key) => typeof operationArguments[key] !== 'string' || operationArguments[key] === '')) return false;
  if (operation === 'method_internal_parameter_threshold') return Number.isInteger(operationArguments.minParameters) && operationArguments.minParameters >= 0;
  const indexKeys = ['argumentIndex', 'sourceArgumentIndex', 'sinkArgumentIndex'].filter((key) => expectedKeys.includes(key));
  return indexKeys.every((key) => Number.isInteger(operationArguments[key]) && operationArguments[key] >= 1);
}

function validateTraversalCase(entry, seenIds, seenOperations, violations) {
  const caseId = typeof entry?.id === 'string' ? entry.id : 'unknown';
  if (seenIds.has(caseId)) {
    violations.push(`querydb oracle traversal duplicate case ${caseId}`);
    return false;
  }
  seenIds.add(caseId);
  if (!isPlainObject(entry) || !fieldKeysEqual(entry, ['arguments', 'expected', 'id', 'operation', 'ordered']) || typeof entry.id !== 'string' || typeof entry.operation !== 'string' || entry.ordered !== false) {
    violations.push(`querydb oracle traversal case ${caseId} invalid`);
    return false;
  }
  if (seenOperations.has(entry.operation)) {
    violations.push(`querydb oracle traversal duplicate case ${caseId}`);
    return false;
  }
  if (TRAVERSAL_ARGUMENT_KEYS[entry.operation] === undefined) {
    violations.push(`querydb oracle traversal unknown operation ${entry.operation}`);
    return false;
  }
  seenOperations.add(entry.operation);
  if (!validateTraversalArguments(entry.operation, entry.arguments)) {
    violations.push(`querydb oracle traversal case ${caseId} invalid`);
    return false;
  }
  if (!isSortedUniqueStrings(entry.expected)) {
    violations.push(`querydb oracle traversal expected invalid ${caseId}`);
    return false;
  }
  return true;
}

function validateTraversal(root, violations) {
  const traversal = readOracleJson(root, TRAVERSAL_PATH, violations);
  if (traversal === null) return 0;
  if (
    !isPlainObject(traversal) ||
    !fieldKeysEqual(traversal, ['cases', 'fixture', 'version']) ||
    traversal.version !== 1 ||
    !isPlainObject(traversal.fixture) ||
    !fieldKeysEqual(traversal.fixture, ['path', 'sha256']) ||
    typeof traversal.fixture.path !== 'string' ||
    typeof traversal.fixture.sha256 !== 'string'
  ) {
    violations.push('querydb oracle traversal invalid');
    return 0;
  }
  if (!isSafeRelativePath(traversal.fixture.path)) {
    violations.push(`querydb oracle traversal fixture unsafe path ${traversal.fixture.path}`);
    return 0;
  }
  if (traversal.fixture.path !== 'fixtures/traversal/Fixture.c') {
    violations.push('querydb oracle traversal invalid');
    return 0;
  }
  const fixtureRel = `${QUERYDB_DIR}/${traversal.fixture.path}`;
  if (!fileExists(root, fixtureRel)) {
    violations.push('querydb oracle traversal fixture missing');
  } else if (sha256Bytes(Buffer.from(normalizeText(readText(root, fixtureRel)), 'utf8')) !== traversal.fixture.sha256) {
    violations.push('querydb oracle traversal fixture digest mismatch');
  }
  if (!Array.isArray(traversal.cases)) {
    violations.push('querydb oracle traversal invalid');
    return 0;
  }
  const seenIds = new Set();
  const seenOperations = new Set();
  let validCases = 0;
  let casesValid = true;
  for (const entry of traversal.cases) {
    if (validateTraversalCase(entry, seenIds, seenOperations, violations)) validCases += 1;
    else casesValid = false;
  }
  const ids = traversal.cases.map((entry) => entry?.id);
  if (!ids.every((id, index) => index === 0 || (typeof id === 'string' && typeof ids[index - 1] === 'string' && ids[index - 1] < id))) {
    violations.push('querydb oracle traversal invalid');
    casesValid = false;
  }
  for (const operation of REQUIRED_TRAVERSAL_OPERATIONS) {
    if (!seenOperations.has(operation)) {
      violations.push(`querydb oracle traversal missing operation ${operation}`);
      casesValid = false;
    }
  }
  if (traversal.cases.length !== REQUIRED_TRAVERSAL_OPERATIONS.length || seenIds.size !== REQUIRED_TRAVERSAL_OPERATIONS.length) {
    violations.push('querydb oracle traversal invalid');
    casesValid = false;
  }
  if (!casesValid && traversal.cases.length === 0) validCases = 0;
  return casesValid ? validCases : 0;
}

function validateScalaBinding(root, violations) {
  for (const scannerId of REQUIRED_QUERYDB_SCANNERS) {
    const rel = `querydb/src/main/scala/io/joern/scanners/${scannerId}.scala`;
    if (!fileExists(root, rel)) violations.push(`querydb oracle scanner source missing ${rel}`);
  }
  let combined = '';
  for (const rel of SCALA_TEST_PATHS) {
    if (!fileExists(root, rel)) {
      violations.push(`querydb oracle missing scala test ${rel}`);
    } else {
      combined += `\n${readText(root, rel)}`;
    }
  }
  for (const marker of ['guardrails/contracts/querydb/config.json', 'guardrails/contracts/querydb/traversal.json', 'UPDATE_QUERYDB_ORACLE']) {
    if (!combined.includes(marker)) violations.push('querydb oracle scala binding missing');
  }
}

export function validateQuerydbOracle(root = ROOT) {
  const violations = [];
  const zeroCoverage = { covered: 0, total: 37, uncovered: sortedStrings(REQUIRED_QUERYDB_SCANNERS) };
  const config = readOracleJson(root, CONFIG_PATH, violations);
  const schema = readSchema(root, violations);
  if (config === null) {
    return { violations: [...new Set(violations)].sort(), coverage: zeroCoverage, scannerCount: 0, fixtureCount: 0, queryCount: 0, nonEmptyQueryCount: 0, traversalCaseCount: 0 };
  }
  if (!validateConfigTopLevel(root, config, schema, violations)) {
    return { violations: [...new Set(violations)].sort(), coverage: zeroCoverage, scannerCount: 0, fixtureCount: 0, queryCount: 0, nonEmptyQueryCount: 0, traversalCaseCount: 0 };
  }
  const seen = new Set();
  let validScanners = 0;
  let fixtureCount = 0;
  let queryCount = 0;
  let nonEmptyQueryCount = 0;
  const uncovered = [];
  for (const scanner of config.scanners) {
    const id = typeof scanner?.id === 'string' ? scanner.id : null;
    if (id === null || seen.has(id)) {
      violations.push(`querydb oracle duplicate scanner ${id ?? 'null'}`);
      continue;
    }
    seen.add(id);
    if (!REQUIRED_QUERYDB_SCANNERS.includes(id)) {
      violations.push(`querydb oracle unknown scanner ${id}`);
      continue;
    }
    const result = validateScanner(root, scanner, schema, violations);
    if (result.valid) validScanners += 1;
    else uncovered.push(id);
    fixtureCount += result.fixtureCount;
    queryCount += result.queryCount;
    nonEmptyQueryCount += result.nonEmptyCount;
  }
  for (const id of REQUIRED_QUERYDB_SCANNERS) {
    if (!seen.has(id)) {
      violations.push(`querydb oracle missing scanner ${id}`);
      uncovered.push(id);
    }
  }
  if (config.scanners.length !== REQUIRED_QUERYDB_SCANNERS.length) {
    violations.push('querydb oracle config keys invalid');
  }
  const traversalCaseCount = validateTraversal(root, violations);
  if (fileExists(root, `${QUERYDB_DIR}/fixtures/traversal/Fixture.c`)) fixtureCount += 1;
  validateScalaBinding(root, violations);
  scanPrivateMarkers(root, violations);
  const total = 37;
  return {
    violations: [...new Set(violations)].sort(),
    coverage: { covered: [...new Set(REQUIRED_QUERYDB_SCANNERS.filter((id) => !uncovered.includes(id)))].length, total, uncovered: [...new Set(uncovered)].sort() },
    scannerCount: validScanners,
    fixtureCount,
    queryCount,
    nonEmptyQueryCount,
    traversalCaseCount
  };
}
