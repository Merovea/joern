import { isDeepStrictEqual } from 'node:util';
import { fileExists, gitFileAt, gitRefExists, readJson, ROOT } from './lib.mjs';
import { isSafeRelativePath } from './check-port-parity.mjs';
import { QUERY_KEYS } from './check-contract.mjs';
import { isPlainObject, sameKeys } from './live-differential-normalize.mjs';

const EXPECTED_SURFACES = ['cpg', 'queryResults', 'dataflowFlows', 'cli', 'serialization'];
const EXPECTED_OVERLAYS = ['base', 'controlflow', 'typerel', 'callgraph', 'dataflowOss'];
const EXPECTED_INPUTS = {
  schema: 'guardrails/contracts/cpg-schema.json',
  behavior: 'guardrails/contracts/behavior/config.json',
  cli: 'guardrails/contracts/behavior/cli.json',
  port: 'guardrails/contracts/port/config.json'
};
const EXPECTED_OVERRIDES = {
  jimple2cpg: { preparation: 'compile-java' },
  rust2cpg: {
    path: 'lib.rs',
    additionalFiles: [
      { path: 'Cargo.toml', content: '[package]\nname = "rust2cpgtest"\nversion = "0.1.0"\nedition = "2021"\n\n[lib]\npath = "lib.rs"\n' }
    ]
  }
};
const EXPECTED_SERIALIZATION = [
  { id: 'c2cpg-all-graphml', behaviorScenario: 'c2cpg', representation: 'all', format: 'graphml' },
  { id: 'c2cpg-all-neo4jcsv', behaviorScenario: 'c2cpg', representation: 'all', format: 'neo4jcsv' }
];
const EXPECTED_FILES = {
  ledger: 'guardrails/contracts/live-differential/divergences.json',
  report: 'guardrails/reports/live-differential/report.json',
  diffs: 'guardrails/reports/live-differential/diffs'
};
const EXPECTED_ENV_KEYS = [];
const CONFIG_KEYS = ['files', 'inputs', 'inputOverrides', 'protocol', 'providers', 'queries', 'serializationScenarios', 'version'];
const PROTOCOL_KEYS = ['maxLedgerEntries', 'maxOutputBytes', 'operationTimeoutMs', 'probeTimeoutMs', 'refinementRounds', 'requiredOverlayPrefix', 'surfaces', 'version'];
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function validateProtocol(protocol, violations) {
  const valid = sameKeys(protocol, PROTOCOL_KEYS) && protocol.version === 1 &&
    isDeepStrictEqual(protocol.surfaces, EXPECTED_SURFACES) &&
    isPositiveInteger(protocol.operationTimeoutMs) && protocol.operationTimeoutMs <= 3600000 &&
    isPositiveInteger(protocol.probeTimeoutMs) && protocol.probeTimeoutMs <= 3600000 &&
    isPositiveInteger(protocol.maxOutputBytes) && protocol.maxOutputBytes <= MAX_OUTPUT_BYTES &&
    Number.isInteger(protocol.refinementRounds) && protocol.refinementRounds >= 1 && protocol.refinementRounds <= 10 &&
    Number.isInteger(protocol.maxLedgerEntries) && protocol.maxLedgerEntries >= 0 && protocol.maxLedgerEntries <= 1000 &&
    isDeepStrictEqual(protocol.requiredOverlayPrefix, EXPECTED_OVERLAYS);
  if (!valid) violations.push('live differential config protocol invalid');
}

function validateInputs(root, inputs, violations) {
  const keys = ['schema', 'behavior', 'cli', 'port'];
  if (!sameKeys(inputs, keys) || !isDeepStrictEqual(inputs, EXPECTED_INPUTS) || !keys.every((key) => fileExists(root, inputs[key]))) {
    violations.push('live differential config input paths invalid');
  }
}

function validateInputOverrides(overrides, behaviorFixtures, violations) {
  if (!isPlainObject(overrides) || !isDeepStrictEqual(overrides, EXPECTED_OVERRIDES)) {
    violations.push('live differential config input overrides invalid');
    return;
  }
  const fixtureIds = new Set(behaviorFixtures.map((fixture) => fixture.id));
  for (const [id, override] of Object.entries(overrides)) {
    if (!fixtureIds.has(id) || (override.path !== undefined && !isSafeRelativePath(override.path))) {
      violations.push('live differential config input overrides invalid');
      return;
    }
    for (const file of override.additionalFiles ?? []) {
      if (!isSafeRelativePath(file.path) || typeof file.content !== 'string') {
        violations.push('live differential config input overrides invalid');
        return;
      }
    }
  }
}

function validateSerialization(scenarios, behaviorFixtures, violations) {
  const fixtureIds = new Set(behaviorFixtures.map((fixture) => fixture.id));
  if (!Array.isArray(scenarios)) {
    violations.push('live differential config serialization scenarios must be sorted unique ids');
    return;
  }
  const ids = scenarios.map((scenario) => scenario?.id);
  if (ids.some((id) => typeof id !== 'string' || id === '') || new Set(ids).size !== ids.length ||
      ids.some((id, index) => index > 0 && ids[index - 1] > id)) {
    violations.push('live differential config serialization scenarios must be sorted unique ids');
  }
  for (const scenario of scenarios) {
    if (!isPlainObject(scenario) || !sameKeys(scenario, ['behaviorScenario', 'format', 'id', 'representation'])) {
      violations.push(`live differential config serialization ${String(scenario?.id)} invalid`);
      continue;
    }
    if (!fixtureIds.has(scenario.behaviorScenario)) {
      violations.push(`live differential config serialization ${scenario.id} behavior scenario missing`);
    }
    const expected = EXPECTED_SERIALIZATION.find((entry) => entry.id === scenario.id);
    if (expected === undefined || !isDeepStrictEqual(scenario, expected)) {
      violations.push(`live differential config serialization ${scenario.id} invalid`);
    }
  }
  for (const expected of EXPECTED_SERIALIZATION) {
    if (!ids.includes(expected.id)) violations.push(`live differential config serialization ${expected.id} invalid`);
  }
}

function validateProviders(root, providers, violations) {
  const oracleKeys = ['binDir', 'id', 'implementation', 'script'];
  const candidateKeys = ['environmentKeys', 'id', 'manifest', 'portProvider'];
  if (!isPlainObject(providers) || !sameKeys(providers, ['candidate', 'oracle']) || !isPlainObject(providers.oracle) || !isPlainObject(providers.candidate)) {
    violations.push('live differential config providers invalid');
    return;
  }
  const oracle = providers.oracle;
  const candidate = providers.candidate;
  const oracleValid = sameKeys(oracle, oracleKeys) && oracle.id === 'scala-joern' && oracle.implementation === 'scala-joern-cli' &&
    oracle.script === 'guardrails/scripts/live-differential-scala-provider.mjs' && isSafeRelativePath(oracle.script) &&
    oracle.binDir === 'joern-cli/target/universal/stage/bin' && isSafeRelativePath(oracle.binDir) &&
    fileExists(root, oracle.script);
  const candidateValid = sameKeys(candidate, candidateKeys) && candidate.id === 'rust' && candidate.portProvider === 'rust' &&
    candidate.manifest === 'manifest.json' && Array.isArray(candidate.environmentKeys) &&
    isDeepStrictEqual(candidate.environmentKeys, EXPECTED_ENV_KEYS);
  if (!oracleValid || !candidateValid) violations.push('live differential config providers invalid');
  if (!candidateValid) return;
  let port = null;
  try {
    port = readJson(root, EXPECTED_INPUTS.port);
  } catch {
    port = null;
  }
  const manifest = port?.bundle?.candidateManifest;
  if (port === null || port.bundle?.version !== 1 || !isPlainObject(manifest) ||
      manifest.path !== candidate.manifest || manifest.provider !== candidate.id || manifest.version !== 1) {
    violations.push('live differential config port candidate contract mismatch');
  }
}

function validateFiles(root, files, violations) {
  if (!isPlainObject(files)) {
    violations.push('live differential config paths unsafe files');
    return;
  }
  for (const key of Object.keys(files)) {
    if (!Object.hasOwn(EXPECTED_FILES, key)) violations.push(`live differential config paths unsafe ${key}`);
  }
  for (const [key, expected] of Object.entries(EXPECTED_FILES)) {
    const value = files[key];
    if (typeof value !== 'string' || value !== expected || !isSafeRelativePath(value)) {
      violations.push(`live differential config paths unsafe ${String(value)}`);
      continue;
    }
    if (key === 'report' && (!value.startsWith('guardrails/reports/live-differential/') || !value.endsWith('.json'))) {
      violations.push(`live differential config paths unsafe ${value}`);
    }
    if (key === 'diffs' && !value.startsWith('guardrails/reports/live-differential/')) {
      violations.push(`live differential config paths unsafe ${value}`);
    }
    if (key === 'ledger' && !fileExists(root, value)) {
      violations.push('live differential ledger entries must be an array');
    }
  }
}

function validateRatchet(root, baseRef, config, violations) {
  if (typeof baseRef !== 'string' || baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`base ref ${baseRef} is not available`);
    return;
  }
  const baseText = gitFileAt(root, baseRef, 'guardrails/contracts/live-differential/config.json');
  if (baseText === null) return;
  let previous = null;
  try {
    previous = JSON.parse(baseText);
  } catch {
    return;
  }
  for (const scenario of previous.serializationScenarios ?? []) {
    const current = (config.serializationScenarios ?? []).find((entry) => entry?.id === scenario.id);
    if (current === undefined || !isDeepStrictEqual(current, scenario)) {
      violations.push(`live differential config serialization scenario ${scenario.id} changed against base`);
    }
  }
  for (const query of previous.queries ?? []) {
    if (!(config.queries ?? []).includes(query)) violations.push(`live differential config query ${query} removed against base`);
  }
  for (const key of ['operationTimeoutMs', 'probeTimeoutMs', 'maxOutputBytes', 'refinementRounds']) {
    const oldValue = previous.protocol?.[key];
    const newValue = config.protocol?.[key];
    if (typeof oldValue === 'number' && typeof newValue === 'number' && newValue < oldValue) {
      violations.push(`live differential config protocol ${key} lowered against base`);
    }
  }
  const oldLedger = previous.protocol?.maxLedgerEntries;
  const newLedger = config.protocol?.maxLedgerEntries;
  if (typeof oldLedger === 'number' && typeof newLedger === 'number' && newLedger > oldLedger) {
    violations.push('live differential config protocol maxLedgerEntries increased against base');
  }
}

export function validateLedger(ledger, config, violations) {
  if (!isPlainObject(ledger) || !sameKeys(ledger, ['entries', 'version']) || ledger.version !== 1) {
    violations.push('live differential ledger version must be 1');
  }
  if (!Array.isArray(ledger?.entries)) {
    violations.push('live differential ledger entries must be an array');
    return;
  }
  const ids = new Set();
  const keys = new Set();
  let sorted = true;
  for (let i = 0; i < ledger.entries.length; i += 1) {
    const entry = ledger.entries[i];
    const label = typeof entry?.id === 'string' ? entry.id : String(i);
    const shapeValid = isPlainObject(entry) && sameKeys(entry, ['fingerprint', 'id', 'owner', 'reason', 'scenario', 'subject', 'surface']);
    const idValid = typeof entry?.id === 'string' && /^LD-\d{3}$/.test(entry.id);
    const surfaceValid = EXPECTED_SURFACES.includes(entry?.surface);
    const scenarioValid = typeof entry?.scenario === 'string' && entry.scenario !== '' && !/[\u0000-\u001f]/.test(entry.scenario);
    const subjectValid = typeof entry?.subject === 'string' && entry.subject !== '' && !/[\u0000-\u001f]/.test(entry.subject);
    const ownerValid = typeof entry?.owner === 'string' && entry.owner.trim() !== '';
    if (!shapeValid || !idValid || !surfaceValid || !scenarioValid || !subjectValid || !ownerValid) {
      violations.push(`live differential ledger entry invalid ${label}`);
    }
    if (typeof entry?.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(entry.fingerprint)) {
      violations.push(`live differential ledger invalid fingerprint ${label}`);
    }
    const reasonWords = typeof entry?.reason === 'string' ? entry.reason.trim().split(/\s+/).filter(Boolean).length : 0;
    if (reasonWords < 4) violations.push(`live differential ledger entry reason incomplete ${label}`);
    if (idValid) {
      if (ids.has(entry.id)) violations.push(`live differential ledger duplicate id ${entry.id}`);
      ids.add(entry.id);
    }
    if (typeof entry?.surface === 'string' && typeof entry?.scenario === 'string' && typeof entry?.subject === 'string') {
      const key = `${entry.surface}/${entry.scenario}/${entry.subject}`;
      if (keys.has(key)) violations.push(`live differential ledger duplicate key ${key}`);
      keys.add(key);
    }
    if (i > 0 && typeof entry?.id === 'string' && typeof ledger.entries[i - 1]?.id === 'string' && ledger.entries[i - 1].id > entry.id) {
      sorted = false;
    }
  }
  if (!sorted) violations.push('live differential ledger entries must be sorted by id');
  const limit = Number.isInteger(config?.protocol?.maxLedgerEntries) ? config.protocol.maxLedgerEntries : 64;
  if (ledger.entries.length > limit) violations.push('live differential ledger exceeds max entries');
}

export function validateConfigValues(root, configInput, ledgerInput, options, violations) {
  const config = configInput;
  const ledger = ledgerInput;
  if (!isPlainObject(config) || config.version !== 1) violations.push('live differential config version must be 1');
  if (!sameKeys(config, CONFIG_KEYS)) {
    violations.push('live differential config keys mismatch');
    return;
  }
  validateProtocol(config.protocol, violations);
  validateInputs(root, config.inputs, violations);
  if (!Array.isArray(config.queries) || !isDeepStrictEqual(config.queries, QUERY_KEYS)) {
    violations.push('live differential config queries must equal sorted snapshot query names');
  }
  let behaviorFixtures = [];
  let behaviorValid = true;
  try {
    const behavior = readJson(root, config.inputs?.behavior);
    behaviorFixtures = Array.isArray(behavior.fixtures) ? behavior.fixtures : [];
    behaviorValid = Array.isArray(behavior.fixtures) && behaviorFixtures.every((fixture) =>
      typeof fixture.id === 'string' && typeof fixture.sourceFile === 'string' && isSafeRelativePath(fixture.sourceFile) && fileExists(root, fixture.sourceFile));
  } catch {
    behaviorValid = false;
  }
  if (!behaviorValid) violations.push('live differential config input paths invalid');
  validateInputOverrides(config.inputOverrides, behaviorFixtures, violations);
  validateSerialization(config.serializationScenarios, behaviorFixtures, violations);
  validateProviders(root, config.providers, violations);
  validateFiles(root, config.files, violations);
  if (ledger !== null && ledger !== undefined) validateLedger(ledger, config, violations);
  validateRatchet(root, options?.baseRef ?? '', config, violations);
}

export function validateLiveDifferentialContract(root = ROOT, options = {}) {
  const violations = [];
  let config = null;
  try {
    config = readJson(root, 'guardrails/contracts/live-differential/config.json');
  } catch {
    violations.push('live differential config version must be 1');
  }
  if (config !== null) {
    let ledger = null;
    let ledgerReadable = false;
    try {
      ledger = readJson(root, config.files?.ledger ?? EXPECTED_FILES.ledger);
      ledgerReadable = true;
    } catch {
      ledgerReadable = false;
    }
    validateConfigValues(root, config, ledger, options, violations);
    if (!ledgerReadable) {
      violations.push('live differential ledger version must be 1');
      violations.push('live differential ledger entries must be an array');
    }
  }
  return { violations: sortedUnique(violations) };
}
