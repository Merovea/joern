import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';
import { validateBehaviorContract, validateBehaviorSnapshot } from './check-behavior.mjs';

export { validateBehaviorContract, validateBehaviorSnapshot };

const FORMAL_TYPE_PATTERN = /^(Bool|Byte|Short|Int|Long|Float|Double|String|Ref|Nothing)Type(WithDefault)?$/;
const FORMAL_QUANTITY_PATTERN = /^(QtyNone|QtyOne|QtyOption|QtyMulti)$/;
const CARDINALITIES = new Set(['one', 'zeroOrOne', 'many']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSortedKeys(value) {
  return Object.keys(value).every((key, index, keys) => index === 0 || keys[index - 1] < key);
}

function isSortedStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] < item);
}

function fieldKeysEqual(value, expected) {
  return isPlainObject(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expected].sort());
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
  if (!isSortedKeys(contract.nodeProperties) || !isDeepStrictEqual(labels, contract.nodeTypes ?? [])) {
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
  if (!isPlainObject(contract.propertyTypes) || !isSortedKeys(contract.propertyTypes) || !isDeepStrictEqual(Object.keys(contract.propertyTypes), expected)) {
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
  if (!isPlainObject(contract.edgeProperties) || !isSortedKeys(contract.edgeProperties) || !isDeepStrictEqual(Object.keys(contract.edgeProperties), contract.edgeTypes ?? [])) {
    violations.push('cpg-schema edgeProperties keys must equal edgeTypes');
    return;
  }
  for (const [label, value] of Object.entries(contract.edgeProperties)) {
    if (!(value === null || (typeof value === 'string' && value !== ''))) violations.push(`cpg-schema edgeProperties ${label} must be non-empty string or null`);
  }
}

function validEndpointPair(pair, nodeTypeSet) {
  if (!fieldKeysEqual(pair, ['cardinalityIn', 'cardinalityOut', 'source', 'target'])) return { valid: false, unknown: null };
  if (!CARDINALITIES.has(pair.cardinalityIn) || !CARDINALITIES.has(pair.cardinalityOut)) return { valid: false, unknown: null };
  for (const label of [pair.source, pair.target]) {
    if (typeof label !== 'string' || label === '') return { valid: false, unknown: null };
    if (!nodeTypeSet.has(label)) return { valid: false, unknown: label };
  }
  return { valid: true, unknown: null };
}

function validateEdgeEndpointEntry(label, entry, nodeTypeSet, violations) {
  if (!fieldKeysEqual(entry, ['pairs', 'sources', 'targets']) || !isSortedKeys(entry)) {
    violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
    return;
  }
  const pairs = entry.pairs;
  const validPairs = Array.isArray(pairs) && pairs.length > 0;
  const seen = new Set();
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const checked = validEndpointPair(pair, nodeTypeSet);
    if (checked.unknown !== null) {
      violations.push(`cpg-schema edgeEndpoints references unknown node label ${checked.unknown}`);
      return;
    }
    if (!checked.valid) {
      violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
      return;
    }
    const key = `${pair.source}\u0000${pair.target}`;
    if (seen.has(key)) {
      violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
      return;
    }
    seen.add(key);
  }
  if (!validPairs) {
    violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
    return;
  }
  const sortedPairs = [...pairs].sort((left, right) => (left.source < right.source ? -1 : left.source > right.source ? 1 : left.target < right.target ? -1 : left.target > right.target ? 1 : 0));
  if (!isDeepStrictEqual(pairs, sortedPairs)) {
    violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
    return;
  }
  const sources = [...new Set(pairs.map((pair) => pair.source))].sort();
  const targets = [...new Set(pairs.map((pair) => pair.target))].sort();
  if (!isSortedStrings(entry.sources) || !isSortedStrings(entry.targets) || !isDeepStrictEqual(entry.sources, sources) || !isDeepStrictEqual(entry.targets, targets)) {
    violations.push(`cpg-schema edgeEndpoints ${label} invalid`);
  }
}

function validateEdgeEndpoints(contract, violations) {
  const endpointValue = contract.edgeEndpoints;
  if (!isPlainObject(endpointValue) || !isSortedKeys(endpointValue) || !fieldKeysEqual(endpointValue, ['edges', 'source']) || endpointValue.source !== 'GraphSchema neighboraccessors') {
    violations.push('cpg-schema edgeEndpoints metadata invalid');
    return;
  }
  if (!isPlainObject(endpointValue.edges) || !isSortedKeys(endpointValue.edges)) {
    violations.push('cpg-schema edgeEndpoints metadata invalid');
    return;
  }
  if (!isDeepStrictEqual(Object.keys(endpointValue.edges), contract.edgeTypes ?? [])) {
    violations.push('cpg-schema edgeEndpoints keys must equal edgeTypes');
    return;
  }
  const nodeTypeSet = new Set(Array.isArray(contract.nodeTypes) ? contract.nodeTypes : []);
  for (const [label, entry] of Object.entries(endpointValue.edges)) {
    validateEdgeEndpointEntry(label, entry, nodeTypeSet, violations);
  }
}

export function validateSchemaContract(root = ROOT) {
  const violations = [];
  const build = readText(root, 'build.sbt');
  const match = build.match(/val cpgVersion\s*=\s*"([^"]+)"/);
  if (match === null) violations.push('build.sbt missing cpgVersion');
  const contract = readJson(root, 'guardrails/contracts/cpg-schema.json');
  if (contract.version !== 3) violations.push('cpg-schema version must be 3');
  if (match !== null && contract.cpgVersion !== match[1]) violations.push(`cpg-schema cpgVersion ${contract.cpgVersion} differs from build.sbt ${match[1]}`);
  for (const key of ['nodeTypes', 'edgeTypes', 'properties', 'languages', 'operators']) {
    if (!isSortedStrings(contract[key])) violations.push(`cpg-schema ${key} must be a sorted non-empty unique string array`);
  }
  const propertySet = new Set(Array.isArray(contract.properties) ? contract.properties : []);
  validateNodeProperties(contract, propertySet, violations);
  validatePropertyTypes(contract, violations);
  validatePropertyDefaults(contract, violations);
  validateEdgeProperties(contract, violations);
  validateEdgeEndpoints(contract, violations);
  const testPath = 'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala';
  if (!fileExists(root, testPath)) violations.push(`missing ${testPath}`);
  else if (!readText(root, testPath).includes('CpgSchemaContractTests')) violations.push(`${testPath} missing test class marker`);
  return violations;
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
