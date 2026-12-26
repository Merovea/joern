import { fileExists, readJson, readText } from '../../guardrails/scripts/lib.mjs';
import { fieldKeysEqual, isPlainObject, isPositiveUniqueInts, isSafeRelativePath, isSortedUniqueStrings, lanePath } from './provider-lib.mjs';

export const LANE_NAMES = ['model', 'mutation', 'fuzz', 'dst', 'evidence', 'parity'];
export const REQUIRED_KILLED = ['manifest-accepts-unsafe-producer', 'model-coverage-tenths'];
const REPORT_PREFIX = 'rust-provider/target/reports/';
const LANE_FIELDS = {
  model: ['config', 'report', 'log', 'tlcPin', 'tlcCache'],
  mutation: ['config', 'report', 'smokeReport'],
  fuzz: ['config', 'corpus', 'report'],
  dst: ['config', 'report'],
  evidence: ['config', 'report', 'fastReport'],
  parity: ['comparator', 'oracleContract']
};
const FUZZ_TARGET_IDS = ['bundle-paths', 'contract-projection', 'manifest-fields'];
const DST_RULE_IDS = ['bundle-equals-baseline', 'no-lost-tasks', 'all-staging-closed', 'artifact-outcome-contract'];
const DST_FAULT_IDS = ['clock-jump', 'reverse-order', 'io-fault'];
const DST_SCENARIOS = ['bundle-publish', 'bundle-io-fault'];
const MODEL_FLOORS = { minStates: 4, minEvents: 5, minRejected: 2, minTransitions: 9, minInvariants: 6, minOperators: 19, minCoverage: 100 };

function pushUnique(violations, message) {
  if (!violations.includes(message)) violations.push(message);
}

function validateCommonPaths(root, config, violations) {
  if (!isPlainObject(config.lanes) || !fieldKeysEqual(config.lanes, LANE_NAMES)) {
    pushUnique(violations, 'provider lane invalid');
    return false;
  }
  let valid = true;
  for (const lane of LANE_NAMES) {
    const definition = config.lanes[lane];
    if (!fieldKeysEqual(definition, LANE_FIELDS[lane])) {
      pushUnique(violations, `provider lane ${lane} invalid`);
      valid = false;
      continue;
    }
    for (const field of LANE_FIELDS[lane]) {
      const value = definition[field];
      if (!isSafeRelativePath(value)) {
        pushUnique(violations, `provider lane unsafe path ${String(value)}`);
        valid = false;
      }
    }
    for (const field of ['report', 'smokeReport', 'log', 'fastReport']) {
      if (definition[field] !== undefined && !definition[field].startsWith(REPORT_PREFIX)) {
        pushUnique(violations, `provider lane ${lane} report path invalid ${definition[field]}`);
        valid = false;
      }
    }
  }
  for (const relative of [lanePath(config, 'model', 'config'), lanePath(config, 'model', 'tlcPin'), lanePath(config, 'mutation', 'config'), lanePath(config, 'fuzz', 'config'), lanePath(config, 'fuzz', 'corpus'), lanePath(config, 'dst', 'config'), lanePath(config, 'evidence', 'config'), lanePath(config, 'parity', 'comparator'), lanePath(config, 'parity', 'oracleContract')]) {
    if (typeof relative === 'string' && !fileExists(root, relative)) pushUnique(violations, `provider lane file missing ${relative}`);
  }
  if (lanePath(config, 'model', 'tlcCache') !== 'guardrails/.cache/tlc/tla2tools-1.7.4.jar') pushUnique(violations, 'provider model tlcCache invalid');
  if (lanePath(config, 'mutation', 'report') !== lanePath(config, 'mutation', 'smokeReport')) pushUnique(violations, 'provider mutation report path mismatch');
  return valid;
}

function validateEvidenceLane(root, config, violations) {
  const relative = lanePath(config, 'evidence', 'config');
  if (!fileExists(root, relative)) return;
  let evidence;
  try {
    evidence = readJson(root, relative);
  } catch {
    pushUnique(violations, 'provider evidence config invalid');
    return;
  }
  if (!isPlainObject(evidence) || evidence.version !== 1 || !Array.isArray(evidence.suites) || evidence.suites.length === 0) {
    pushUnique(violations, 'provider evidence config invalid');
    return;
  }
  const ids = new Set();
  for (const suite of evidence.suites) {
    if (!fieldKeysEqual(suite, ['id', 'package', 'requiredTests', 'testTarget']) || typeof suite.id !== 'string' || suite.id === '' || ids.has(suite.id) || suite.package !== 'joern-provider' || !isSafeRelativePath(suite.testTarget) || !isSortedUniqueStrings(suite.requiredTests)) {
      pushUnique(violations, `provider evidence suite invalid ${JSON.stringify(suite?.id ?? null)}`);
      continue;
    }
    ids.add(suite.id);
    const testPath = `rust-provider/crates/joern-provider/tests/${suite.testTarget}.rs`;
    if (!fileExists(root, testPath)) {
      pushUnique(violations, `provider evidence test target missing ${testPath}`);
      continue;
    }
    const source = readText(root, testPath);
    for (const testName of suite.requiredTests) {
      const pattern = new RegExp(`fn\\s+${testName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
      if (!pattern.test(source)) pushUnique(violations, `provider evidence required test missing ${testName}`);
    }
  }
}

function mutationTargetFor(file) {
  if (['paths.rs', 'manifest.rs', 'contracts.rs', 'bundle.rs'].some((name) => file.endsWith(name))) return 'evidence';
  if (['model.rs', 'fuzz.rs', 'dst.rs', 'writer.rs'].some((name) => file.endsWith(name))) return 'lanes';
  return '';
}

function validateMutationCommand(root, mutant, target, violations) {
  const command = mutant.providers?.rust?.testCommand;
  const expected = ['cargo', 'test', '--manifest-path', 'rust-provider/Cargo.toml', '--locked', '--quiet', '--test', target];
  if (!Array.isArray(command) || JSON.stringify(command) !== JSON.stringify(expected)) {
    pushUnique(violations, `provider mutation ${mutant.id} testCommand invalid`);
    return;
  }
  const testPath = `rust-provider/crates/joern-provider/tests/${target}.rs`;
  if (!fileExists(root, testPath)) pushUnique(violations, `provider mutation ${mutant.id} test target missing`);
}

function validateMutationLane(root, config, violations) {
  const relative = lanePath(config, 'mutation', 'config');
  if (!fileExists(root, relative)) return;
  let mutation;
  try {
    mutation = readJson(root, relative);
  } catch {
    pushUnique(violations, 'provider mutation config invalid');
    return;
  }
  const baseValid = isPlainObject(mutation) && mutation.version === 1 && Number.isInteger(mutation.floor) && mutation.floor >= 80 && mutation.floor <= 100 && mutation.coverageFloor === 100 && Number.isInteger(mutation.timeoutMs) && mutation.timeoutMs > 0 && Array.isArray(mutation.mutants) && Array.isArray(mutation.requiredKilled);
  if (!baseValid) {
    pushUnique(violations, 'provider mutation config invalid');
    return;
  }
  const ids = new Set();
  const tierCounts = { smoke: 0, full: 0 };
  for (const mutant of mutation.mutants) {
    if (!isPlainObject(mutant) || !fieldKeysEqual(mutant, ['file', 'find', 'id', 'language', 'providers', 'reason', 'replace', 'tier']) || typeof mutant.id !== 'string' || mutant.id === '' || ids.has(mutant.id) || !['smoke', 'full'].includes(mutant.tier) || mutant.language !== 'rust' || typeof mutant.find !== 'string' || mutant.find === '' || typeof mutant.replace !== 'string' || mutant.find === mutant.replace || typeof mutant.reason !== 'string' || mutant.reason === '') {
      pushUnique(violations, `provider mutation mutant invalid ${JSON.stringify(mutant?.id ?? null)}`);
      continue;
    }
    ids.add(mutant.id);
    tierCounts[mutant.tier] += 1;
    if (!isSafeRelativePath(mutant.file) || !fileExists(root, mutant.file)) {
      pushUnique(violations, `provider mutation mutant ${mutant.id} file missing`);
      continue;
    }
    const count = readText(root, mutant.file).split(mutant.find).length - 1;
    if (count !== 1) pushUnique(violations, `provider mutation mutant ${mutant.id} find count ${count}`);
    const target = mutationTargetFor(mutant.file);
    const commandTarget = mutant.providers?.rust?.testCommand?.[7];
    if (target === '' || commandTarget !== target) pushUnique(violations, `provider mutation mutant ${mutant.id} test target mismatch`);
    validateMutationCommand(root, mutant, target, violations);
  }
  if (tierCounts.smoke !== 4 || tierCounts.full !== 5) pushUnique(violations, 'provider mutation tier counts invalid');
  if (mutation.mutants.length !== 9) pushUnique(violations, 'provider mutation count invalid');
  if (!isSortedUniqueStrings([...mutation.requiredKilled].sort()) || !REQUIRED_KILLED.every((id) => mutation.requiredKilled.includes(id)) || !mutation.requiredKilled.every((id) => ids.has(id))) pushUnique(violations, 'provider mutation requiredKilled invalid');
}

function validateFuzzLane(root, config, violations) {
  const configPath = lanePath(config, 'fuzz', 'config');
  const corpusPath = lanePath(config, 'fuzz', 'corpus');
  if (!fileExists(root, configPath) || !fileExists(root, corpusPath)) return;
  let fuzz;
  let corpus;
  try {
    fuzz = readJson(root, configPath);
    corpus = readJson(root, corpusPath);
  } catch {
    pushUnique(violations, 'provider fuzz config invalid');
    return;
  }
  if (!isPlainObject(fuzz) || fuzz.version !== 1 || !isPositiveUniqueInts(fuzz.seeds) || fuzz.seeds?.length < 3 || fuzz.casesPerSeed < 4 || !isPositiveUniqueInts(fuzz.nightlySeeds) || fuzz.nightlySeeds?.length < 12 || fuzz.nightlyCasesPerSeed < 12 || !Number.isInteger(fuzz.maxInputBytes) || fuzz.maxInputBytes <= 0 || fuzz.maxInputBytes > 8192 || !Array.isArray(fuzz.targets)) {
    pushUnique(violations, 'provider fuzz config invalid');
    return;
  }
  if (!isPlainObject(corpus) || corpus.version !== 1 || !isPlainObject(corpus.valid) || !isPlainObject(corpus.hostile)) {
    pushUnique(violations, 'provider fuzz corpus invalid');
    return;
  }
  if (fuzz.targets.length !== FUZZ_TARGET_IDS.length || fuzz.targets.some((target, index) => !isPlainObject(target) || target.id !== FUZZ_TARGET_IDS[index] || target.kind !== target.id || !isSortedUniqueStrings(target.corpusKeys) || !isSortedUniqueStrings(target.validKeys) || JSON.stringify(target.corpusKeys) !== JSON.stringify([target.id]) || JSON.stringify(target.validKeys) !== JSON.stringify([target.id]))) {
    pushUnique(violations, 'provider fuzz targets invalid');
  }
  for (const target of fuzz.targets) {
    for (const [bucket, minimum] of [['valid', 2], ['hostile', 4]]) {
      const entries = corpus[bucket]?.[target?.id];
      if (!Array.isArray(entries) || entries.length < minimum || !entries.every((entry) => typeof entry === 'string' && Buffer.byteLength(entry, 'utf8') <= fuzz.maxInputBytes)) {
        pushUnique(violations, `provider fuzz ${target?.id} ${bucket} entries invalid`);
      }
    }
    const smokeInputs = (corpus.valid?.[target?.id]?.length ?? 0) + (corpus.hostile?.[target?.id]?.length ?? 0) + fuzz.seeds.length * fuzz.casesPerSeed;
    const nightlyInputs = (corpus.valid?.[target?.id]?.length ?? 0) + (corpus.hostile?.[target?.id]?.length ?? 0) + fuzz.nightlySeeds.length * fuzz.nightlyCasesPerSeed;
    if (smokeInputs < 17 || nightlyInputs < 149) pushUnique(violations, `provider fuzz ${target?.id} input floor invalid`);
  }
}

function validateDstLane(root, config, violations) {
  const relative = lanePath(config, 'dst', 'config');
  if (!fileExists(root, relative)) return;
  let dst;
  try {
    dst = readJson(root, relative);
  } catch {
    pushUnique(violations, 'provider dst config invalid');
    return;
  }
  const baseValid = isPlainObject(dst) && dst.version === 1 && isPositiveUniqueInts(dst.seeds) && dst.seeds.length >= 4 && isPositiveUniqueInts(dst.nightlySeeds) && dst.nightlySeeds.length >= 8 && Array.isArray(dst.rules) && Array.isArray(dst.faults) && Array.isArray(dst.scenarios) && isPlainObject(dst.floors);
  if (!baseValid) {
    pushUnique(violations, 'provider dst config invalid');
    return;
  }
  const ruleIds = dst.rules.map((rule) => rule?.id);
  const faultIds = dst.faults.map((fault) => fault?.id);
  if (JSON.stringify([...ruleIds].sort()) !== JSON.stringify([...DST_RULE_IDS].sort()) || JSON.stringify([...faultIds].sort()) !== JSON.stringify([...DST_FAULT_IDS].sort())) {
    pushUnique(violations, 'provider dst catalog invalid');
  }
  if (dst.scenarios.length !== 2 || dst.scenarios.some((scenario) => !isPlainObject(scenario) || typeof scenario.usesSeeds !== 'boolean' || !Array.isArray(scenario.rules) || !Array.isArray(scenario.faults) || !scenario.rules.every((rule) => ruleIds.includes(rule)) || !scenario.faults.every((fault) => faultIds.includes(fault)))) {
    pushUnique(violations, 'provider dst scenarios invalid');
  }
  const scenarioIds = dst.scenarios.map((scenario) => scenario?.id);
  if (JSON.stringify([...scenarioIds].sort()) !== JSON.stringify([...DST_SCENARIOS].sort())) pushUnique(violations, 'provider dst scenario ids invalid');
  for (const [key, minimum] of [['minSeeds', 4], ['minNightlySeeds', 8], ['minScenarios', 2], ['minRules', 4], ['minFaults', 3], ['minCoverage', 100]]) {
    if (!Number.isInteger(dst.floors[key]) || dst.floors[key] < minimum) pushUnique(violations, `provider dst floor ${key} invalid`);
  }
}

function validateModelLane(root, config, violations) {
  const configPath = lanePath(config, 'model', 'config');
  if (!fileExists(root, configPath)) return;
  let model;
  try {
    model = readJson(root, configPath);
  } catch {
    pushUnique(violations, 'provider model config invalid');
    return;
  }
  if (!isPlainObject(model) || model.version !== 1 || !isPlainObject(model.floors) || JSON.stringify(Object.keys(model.floors).sort()) !== JSON.stringify(Object.keys(MODEL_FLOORS).sort())) {
    pushUnique(violations, 'provider model config invalid');
    return;
  }
  for (const [key, minimum] of Object.entries(MODEL_FLOORS)) {
    if (!Number.isInteger(model.floors[key]) || model.floors[key] < minimum) pushUnique(violations, `provider model floor ${key} invalid`);
  }
  for (const field of ['statechart', 'tla', 'cfg']) {
    if (!isSafeRelativePath(model[field]) || !fileExists(root, model[field])) pushUnique(violations, `provider model file missing ${String(model[field])}`);
  }
  const tlcPinPath = lanePath(config, 'model', 'tlcPin');
  if (!fileExists(root, tlcPinPath)) {
    pushUnique(violations, 'provider model tlc pin missing');
    return;
  }
  let pin;
  try {
    pin = readJson(root, tlcPinPath);
  } catch {
    pushUnique(violations, 'provider model tlc pin invalid');
    return;
  }
  if (!isPlainObject(pin) || pin.version !== '1.7.4' || !String(pin.url).endsWith('v1.7.4/tla2tools.jar') || !/^[0-9a-f]{64}$/.test(pin.sha256 ?? '')) pushUnique(violations, 'provider model tlc pin invalid');
  const statechartPath = model.statechart;
  if (statechartPath && fileExists(root, statechartPath)) {
    try {
      const machine = readJson(root, statechartPath);
      if (machine?.version !== 1 || machine?.id !== 'bundle-publish' || !Array.isArray(machine.states) || machine.states.length !== 4 || !Array.isArray(machine.events) || machine.events.length !== 5 || !Array.isArray(machine.transitions) || machine.transitions.length !== 9 || !Array.isArray(machine.rejected) || machine.rejected.length !== 2) pushUnique(violations, 'provider model statechart invalid');
    } catch {
      pushUnique(violations, 'provider model statechart invalid');
    }
  }
  for (const field of ['tla', 'cfg']) {
    if (typeof model[field] === 'string' && fileExists(root, model[field]) && readText(root, model[field]).trim() === '') pushUnique(violations, `provider model ${field} empty`);
  }
}

export function validateLanes(root, config, violations) {
  if (!validateCommonPaths(root, config, violations)) return;
  validateEvidenceLane(root, config, violations);
  validateMutationLane(root, config, violations);
  validateFuzzLane(root, config, violations);
  validateDstLane(root, config, violations);
  validateModelLane(root, config, violations);
}
