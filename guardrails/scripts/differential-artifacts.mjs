import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readJson, sha256Bytes } from './lib.mjs';
import { parseStrictJson, validateManifestShape, verifyArtifactProvenance, walkArtifactTree } from './artifact-provenance.mjs';
import { exhaustiveModelCheck } from './differential-model.mjs';
import {
  MANIFEST_FILE,
  dstProjection,
  expectedFuzzInputs,
  laneCorpusDigests,
  runPropertySuite
} from './differential-support.mjs';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const PAYLOAD_KEYS = {
  fuzz: ['targets'],
  dst: ['scenarios'],
  property: ['properties'],
  mutation: ['floor', 'coverageFloor', 'requiredKilled', 'mutants'],
  model: ['statesGenerated', 'distinctStates', 'statesDigest', 'invariants', 'operators', 'invariantFailures']
};
const COMMON_KEYS = ['version', 'lane', 'provider', 'mode', 'corpusDigest', 'metrics'];

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeys(value, expectedKeys) {
  return plainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort());
}

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isHash(value) {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

function casesMatch(actualCases, expectedCases) {
  if (!Array.isArray(actualCases) || actualCases.length !== expectedCases.length) return false;
  return expectedCases.every((expected, index) => actualCases[index]?.bucket === expected.bucket && actualCases[index]?.digest === expected.digest);
}

function validateFuzzCase(caseValue) {
  if (!fieldKeys(caseValue, ['bucket', 'digest', 'outcome', 'cpgNodes'])) return false;
  if (!['baseline', 'generated', 'hostile', 'valid'].includes(caseValue.bucket)) return false;
  if (!isHash(caseValue.digest)) return false;
  if (!['cpg', 'nonfatal'].includes(caseValue.outcome)) return false;
  if (!Number.isSafeInteger(caseValue.cpgNodes) || caseValue.cpgNodes < 0) return false;
  if (caseValue.outcome === 'cpg') return caseValue.cpgNodes >= 1;
  return caseValue.cpgNodes === 0;
}

function sortFuzzCases(cases) {
  return [...cases].sort((left, right) => ascending(left.bucket, right.bucket) || ascending(left.digest, right.digest) || ascending(left.outcome, right.outcome) || left.cpgNodes - right.cpgNodes);
}

function validateFuzzTarget(target, expectedTarget, budget, violations) {
  const frontend = target.frontend;
  if (!fieldKeys(target, ['frontend', 'kind', 'cases']) || target.frontend !== expectedTarget.frontend || target.kind !== expectedTarget.kind || !Array.isArray(target.cases)) {
    violations.push(`differential fuzz target ${frontend} cases mismatch`);
    return;
  }
  for (const caseValue of target.cases) {
    if (!validateFuzzCase(caseValue)) violations.push(`differential fuzz target ${frontend} case invalid`);
  }
  const sortable = target.cases.every((entry) => plainObject(entry) && typeof entry.bucket === 'string' && typeof entry.digest === 'string' &&
    typeof entry.outcome === 'string' && Number.isSafeInteger(entry.cpgNodes));
  if (sortable) {
    const sorted = sortFuzzCases(target.cases);
    const sortedJson = JSON.stringify(target.cases.map((entry) => [entry.bucket, entry.digest, entry.outcome, entry.cpgNodes]));
    const sortedExpectedJson = JSON.stringify(sorted.map((entry) => [entry.bucket, entry.digest, entry.outcome, entry.cpgNodes]));
    if (sortedJson !== sortedExpectedJson || !casesMatch(sorted, expectedTarget.cases)) {
      violations.push(`differential fuzz target ${frontend} cases mismatch`);
    }
  }
  for (const entry of target.cases) {
    if ((entry?.bucket === 'valid' || entry?.bucket === 'baseline') && (entry?.outcome !== 'cpg' || entry.cpgNodes < 1)) {
      violations.push(`differential fuzz target ${frontend} valid outcome invalid`);
    }
  }
  const cpgCases = target.cases.filter((entry) => plainObject(entry) && entry.outcome === 'cpg');
  if (cpgCases.length < expectedTarget.minCpgInputs) violations.push(`differential fuzz target ${frontend} cpg floor not met`);
  if (cpgCases.length > 0 && budget.maxCpgNodesPerInput !== undefined) {
    const maxNodes = Math.max(...cpgCases.map((entry) => entry.cpgNodes));
    if (maxNodes > budget.maxCpgNodesPerInput) {
      violations.push(`differential fuzz target ${frontend} budget exceeded maxCpgNodesPerInput ${maxNodes} > ${budget.maxCpgNodesPerInput}`);
    }
  }
}

function validateFuzzPayload(root, value, mode, budget, violations) {
  const expected = expectedFuzzInputs(root, mode);
  if (!Array.isArray(value.targets) || value.targets.length !== expected.targets.length) {
    violations.push('differential fuzz targets mismatch');
    return;
  }
  for (let index = 0; index < expected.targets.length; index += 1) {
    const target = value.targets[index];
    if (!plainObject(target) || target.frontend !== expected.targets[index].frontend) {
      violations.push('differential fuzz targets mismatch');
      continue;
    }
    validateFuzzTarget(target, expected.targets[index], budget, violations);
  }
}

function scenarioExpected(targetScenario, mode, root) {
  const projection = dstProjection(root);
  const seeds = targetScenario.usesSeeds
    ? [...(mode === 'nightly' ? projection.nightlySeeds : projection.seeds)].sort((left, right) => left - right)
    : [];
  const cases = [];
  if (targetScenario.usesSeeds) {
    for (const seed of seeds) {
      cases.push({ seed, variant: 'clock-jump' });
      cases.push({ seed, variant: 'no-jump' });
    }
  } else {
    cases.push({ seed: 0, variant: 'fault-suite' });
  }
  return { ...projection.scenarios.find((entry) => entry.id === targetScenario.id), seeds, cases };
}

function validateDstCase(caseValue) {
  return fieldKeys(caseValue, ['variant', 'seed', 'flowDigest', 'tasksSubmitted', 'tasksCompleted', 'tasksHeld', 'cpgClosed']) &&
    typeof caseValue.variant === 'string' && Number.isInteger(caseValue.seed) &&
    (caseValue.flowDigest === null || typeof caseValue.flowDigest === 'string') &&
    Number.isSafeInteger(caseValue.tasksSubmitted) && Number.isSafeInteger(caseValue.tasksCompleted) && Number.isSafeInteger(caseValue.tasksHeld) &&
    typeof caseValue.cpgClosed === 'boolean';
}

function validateDstScenario(row, expected, violations) {
  const id = expected.id;
  if (!fieldKeys(row, ['id', 'seeds', 'rules', 'faults', 'cases']) || row.id !== id ||
    !Array.isArray(row.seeds) || !Array.isArray(row.rules) || !Array.isArray(row.faults) || !Array.isArray(row.cases)) {
    violations.push(`differential dst scenario ${id} invalid`);
    return { valid: false, rules: [], faults: [] };
  }
  if (JSON.stringify(row.seeds) !== JSON.stringify(expected.seeds)) violations.push(`differential dst scenario ${id} seeds mismatch`);
  if (JSON.stringify(row.rules) !== JSON.stringify(expected.rules)) violations.push(`differential dst scenario ${id} rules mismatch`);
  if (JSON.stringify(row.faults) !== JSON.stringify(expected.faults)) violations.push(`differential dst scenario ${id} faults mismatch`);
  const casesShapeValid = row.cases.every(validateDstCase);
  for (const caseValue of row.cases) {
    if (!validateDstCase(caseValue)) violations.push(`differential dst scenario ${id} case invalid`);
  }
  if (casesShapeValid) {
    const sorted = [...row.cases].sort((left, right) => left.seed - right.seed || ascending(left.variant, right.variant));
    const sortedPairs = row.cases.map((entry) => `${entry.seed}:${entry.variant}`);
    const expectedPairs = sorted.map((entry) => `${entry.seed}:${entry.variant}`);
    if (JSON.stringify(sortedPairs) !== JSON.stringify(expectedPairs) || JSON.stringify(sortedPairs) !== JSON.stringify(expected.cases.map((entry) => `${entry.seed}:${entry.variant}`))) {
      violations.push(`differential dst scenario ${id} cases mismatch`);
    }
    const flowOk = expected.usesSeeds
      ? row.cases.every((entry) => isHash(entry.flowDigest)) && row.cases.every((entry) => entry.flowDigest === row.cases[0]?.flowDigest)
      : row.cases.every((entry) => entry.flowDigest === null);
    if (!flowOk) violations.push(`differential dst scenario ${id} flow invariant failed`);
    const taskOk = expected.usesSeeds
      ? row.cases.every((entry) => entry.tasksSubmitted > 0 && entry.tasksCompleted >= 0 && entry.tasksHeld >= 0 && entry.tasksCompleted + entry.tasksHeld === entry.tasksSubmitted && entry.cpgClosed === true)
      : row.cases.every((entry) => entry.tasksSubmitted === 0 && entry.tasksCompleted === 0 && entry.tasksHeld === 0 && entry.cpgClosed === true);
    if (!taskOk) violations.push(`differential dst scenario ${id} task accounting failed`);
  }
  const valid = casesShapeValid && row.cases.length > 0 && row.rules.length > 0 && row.faults.length > 0;
  return { valid, rules: row.rules, faults: row.faults };
}

function validateDstPayload(root, value, mode, violations) {
  const projection = dstProjection(root);
  if (!Array.isArray(value.scenarios) || value.scenarios.length !== projection.scenarios.length) {
    violations.push('differential dst scenarios mismatch');
    return;
  }
  const coveredRules = new Set();
  const coveredFaults = new Set();
  for (let index = 0; index < projection.scenarios.length; index += 1) {
    const expected = scenarioExpected(projection.scenarios[index], mode, root);
    const row = value.scenarios[index];
    if (!plainObject(row) || row.id !== expected.id) {
      violations.push('differential dst scenarios mismatch');
      continue;
    }
    const checked = validateDstScenario(row, expected, violations);
    if (checked.valid) {
      for (const rule of checked.rules) coveredRules.add(rule);
      for (const fault of checked.faults) coveredFaults.add(fault);
    }
  }
  const allRules = projection.rules.map((rule) => rule.id);
  const allFaults = projection.faults.map((fault) => fault.id);
  if (!allRules.every((rule) => coveredRules.has(rule)) || !allFaults.every((fault) => coveredFaults.has(fault))) {
    violations.push('differential dst coverage below 100');
  }
}

function validatePropertyPayload(root, value, propertyIds, violations) {
  if (!Array.isArray(value.properties)) {
    violations.push('differential property ids mismatch');
    return;
  }
  const ids = value.properties.map((entry) => entry?.id);
  if (JSON.stringify(ids) !== JSON.stringify([...propertyIds].sort(ascending))) {
    violations.push('differential property ids mismatch');
  }
  const reference = new Map(runPropertySuite(root).properties.map((entry) => [entry.id, entry]));
  for (const expectedId of [...propertyIds].sort(ascending)) {
    const row = value.properties.find((entry) => entry?.id === expectedId);
    if (row === undefined) {
      violations.push(`differential property ${expectedId} failed or skipped`);
      continue;
    }
    if (!fieldKeys(row, ['id', 'passed', 'checked', 'counterexample', 'evidenceDigest'])) {
      violations.push(`differential property ${expectedId} invalid`);
      continue;
    }
    const referenceRow = reference.get(expectedId);
    if (row.passed !== true || row.counterexample !== null || !Number.isInteger(row.checked) || row.checked <= 0 ||
      row.checked !== referenceRow.checked || !isHash(row.evidenceDigest) || row.evidenceDigest !== referenceRow.evidenceDigest) {
      violations.push(`differential property ${expectedId} failed or skipped`);
    }
  }
}

function validateMutationPayload(root, value, mode, violations) {
  const config = readJson(root, 'guardrails/mutation/config.json');
  if (value.floor !== config.floor) violations.push('differential mutation floor mismatch');
  if (value.coverageFloor !== config.coverageFloor) violations.push('differential mutation coverageFloor mismatch');
  if (JSON.stringify(value.requiredKilled) !== JSON.stringify(config.requiredKilled)) violations.push('differential mutation requiredKilled mismatch');
  const expectedIds = (mode === 'full' ? config.mutants : config.mutants.filter((mutant) => mutant.tier === 'smoke')).map((mutant) => mutant.id).sort(ascending);
  if (!Array.isArray(value.mutants)) {
    violations.push('differential mutation ids mismatch');
    return;
  }
  const rowIds = [];
  const statusById = new Map();
  const invalid = [];
  for (const row of value.mutants) {
    if (!fieldKeys(row, ['id', 'status']) || typeof row.id !== 'string' || !['killed', 'survived'].includes(row.status)) {
      violations.push('differential mutation row invalid');
      invalid.push(row);
      continue;
    }
    rowIds.push(row.id);
    statusById.set(row.id, row.status);
  }
  if (JSON.stringify(rowIds) !== JSON.stringify(expectedIds) || invalid.length > 0) {
    violations.push('differential mutation ids mismatch');
  }
  const killed = [...statusById.values()].filter((status) => status === 'killed').length;
  const total = statusById.size;
  if (total === 0 || killed * 100 < config.floor * total) violations.push('differential mutation score below floor');
  if (mode === 'full') {
    for (const id of config.requiredKilled) {
      if (statusById.has(id) && statusById.get(id) !== 'killed') violations.push(`differential mutation required mutant ${id} was ${statusById.get(id)}`);
    }
  }
}

function validateModelPayload(root, value, violations) {
  const reference = exhaustiveModelCheck(root);
  if (value.statesGenerated !== reference.statesGenerated || value.distinctStates !== reference.distinctStates) violations.push('differential model counts mismatch');
  if (value.statesDigest !== reference.statesDigest) violations.push('differential model statesDigest mismatch');
  const expectedInvariants = reference.invariants.map((entry) => entry.name).sort(ascending);
  const invariantNames = Array.isArray(value.invariants) ? value.invariants.map((entry) => entry?.name) : [];
  if (JSON.stringify(invariantNames) !== JSON.stringify(expectedInvariants)) violations.push('differential model invariants mismatch');
  if (Array.isArray(value.invariants)) {
    for (const row of value.invariants) {
      if (!fieldKeys(row, ['name', 'checkedStates', 'passed'])) {
        violations.push('differential model invariants mismatch');
        continue;
      }
      if (row.passed !== true) violations.push('differential model invariant failed');
      if (row.checkedStates !== reference.distinctStates) violations.push('differential model checkedStates mismatch');
    }
  }
  const expectedOperators = reference.operators.map((entry) => entry.name).sort(ascending);
  const operatorNames = Array.isArray(value.operators) ? value.operators.map((entry) => entry?.name) : [];
  if (JSON.stringify(operatorNames) !== JSON.stringify(expectedOperators)) violations.push('differential model operators mismatch');
  if (Array.isArray(value.operators)) {
    for (const row of value.operators) {
      if (!fieldKeys(row, ['name', 'evaluated'])) {
        violations.push('differential model operators mismatch');
        continue;
      }
      if (row.evaluated !== true) violations.push('differential model operator not evaluated');
    }
  }
  if (!Array.isArray(value.invariantFailures) || value.invariantFailures.length > 0) violations.push('differential model invariantFailures present');
}

function validatePayload(root, lane, value, mode, budget, propertyIds, violations) {
  if (lane === 'fuzz') validateFuzzPayload(root, value, mode, budget, violations);
  else if (lane === 'dst') validateDstPayload(root, value, mode, violations);
  else if (lane === 'property') validatePropertyPayload(root, value, propertyIds, violations);
  else if (lane === 'mutation') validateMutationPayload(root, value, mode, violations);
  else if (lane === 'model') validateModelPayload(root, value, violations);
}

function validateLaneTopLevel(lane, data, manifestValid, manifest, context, violations) {
  const expectedKeys = [...COMMON_KEYS, ...PAYLOAD_KEYS[lane]];
  if (!fieldKeys(data, expectedKeys) || data.version !== 1 || data.lane !== lane) {
    violations.push(`differential ${lane} artifact invalid`);
    return false;
  }
  if (typeof data.provider !== 'string' || !/^[a-z][a-z0-9-]*$/.test(data.provider)) violations.push(`differential ${lane} provider invalid`);
  else if (manifestValid && data.provider !== manifest.provider) violations.push(`differential ${lane} provider mismatch`);
  if (!context.laneModes[lane].includes(data.mode)) {
    violations.push(`differential ${lane} mode invalid`);
  }
  if (!isHash(data.corpusDigest) || data.corpusDigest !== context.digests[lane]) violations.push(`differential ${lane} corpusDigest mismatch`);
  if (!fieldKeys(data.metrics, ['wallMs', 'peakRssBytes']) || !Number.isSafeInteger(data.metrics.wallMs) || data.metrics.wallMs <= 0 ||
    !Number.isSafeInteger(data.metrics.peakRssBytes) || data.metrics.peakRssBytes <= 0) {
    violations.push(`differential ${lane} metrics invalid`);
  }
  const budget = context.budgets[lane];
  if (fieldKeys(data.metrics, ['wallMs', 'peakRssBytes'])) {
    if (Number.isSafeInteger(data.metrics.wallMs) && Number.isSafeInteger(budget.maxWallMs) && data.metrics.wallMs > budget.maxWallMs) {
      violations.push(`differential ${lane} budget exceeded wallMs ${data.metrics.wallMs} > ${budget.maxWallMs}`);
    }
    if (Number.isSafeInteger(data.metrics.peakRssBytes) && Number.isSafeInteger(budget.maxPeakRssBytes) && data.metrics.peakRssBytes > budget.maxPeakRssBytes) {
      violations.push(`differential ${lane} budget exceeded peakRssBytes ${data.metrics.peakRssBytes} > ${budget.maxPeakRssBytes}`);
    }
  }
  return true;
}

function treeViolations(directory, expectedPaths, violations) {
  const tree = walkArtifactTree(directory);
  const expectedSet = new Set(expectedPaths);
  const expectedLower = new Map(expectedPaths.map((path) => [path.toLowerCase(), path]));
  for (const symlink of tree.symlinks) violations.push(`differential unexpected symlink ${symlink}`);
  for (const directoryPath of tree.directories) violations.push(`differential unexpected directory ${directoryPath}`);
  for (const rel of tree.files) {
    if (expectedSet.has(rel)) continue;
    if (expectedLower.has(rel.toLowerCase()) && expectedLower.get(rel.toLowerCase()) !== rel) violations.push(`differential unexpected case-colliding ${rel}`);
    else violations.push(`differential unexpected artifact ${rel}`);
  }
  const actualFiles = new Set(tree.files);
  for (const expected of [...expectedPaths].sort(ascending)) {
    if (!actualFiles.has(expected)) violations.push(`differential missing artifact ${expected}`);
  }
  return actualFiles;
}

function loadManifestState(root, directory, actualFiles, lanePaths, repo, violations) {
  let manifest = null;
  let manifestParsed = false;
  let manifestValid = false;
  if (actualFiles.has(MANIFEST_FILE)) {
    try {
      manifest = parseStrictJson(readFileSync(resolve(directory, MANIFEST_FILE), 'utf8'), MANIFEST_FILE, 'differential invalid JSON');
      manifestParsed = true;
    } catch {
      violations.push('differential invalid JSON manifest.json');
    }
  }
  if (manifestParsed) {
    manifestValid = validateManifestShape(manifest, { label: 'differential', provider: null, artifactPaths: lanePaths }, violations);
  }
  let provenanceOk = false;
  if (manifestValid) {
    const start = violations.length;
    verifyArtifactProvenance({ root, repo, manifest, label: 'differential', violations });
    provenanceOk = violations.length === start;
  }
  return { manifest, manifestValid, provenanceOk };
}

function evaluateLaneFile(root, directory, lane, actualFiles, loaded, context, config, violations) {
  if (!actualFiles.has(lane.artifact)) return null;
  const start = violations.length;
  const bytes = readFileSync(resolve(directory, lane.artifact));
  const hashOk = loaded.manifestValid && sha256Bytes(bytes) === loaded.manifest.artifacts[lane.artifact];
  if (loaded.manifestValid && !hashOk) violations.push(`differential manifest hash mismatch ${lane.artifact}`);
  if (bytes.length > config.budgets[lane.id].maxArtifactBytes) {
    violations.push(`differential ${lane.id} budget exceeded artifactBytes ${bytes.length} > ${config.budgets[lane.id].maxArtifactBytes}`);
  }
  let data;
  try {
    data = parseStrictJson(bytes.toString('utf8'), lane.artifact, 'differential invalid JSON');
  } catch {
    violations.push(`differential invalid JSON ${lane.artifact}`);
    return null;
  }
  if (!validateLaneTopLevel(lane.id, data, loaded.manifestValid, loaded.manifest, context, violations)) return null;
  validatePayload(root, lane.id, data, data.mode, config.budgets[lane.id], config.propertyIds, violations);
  if (violations.length === start && loaded.manifestValid && loaded.provenanceOk && hashOk) {
    return { lane: lane.id, mode: data.mode, metrics: { wallMs: data.metrics.wallMs, peakRssBytes: data.metrics.peakRssBytes } };
  }
  return null;
}

export function evaluateProviderArtifacts(root, artifactDir, options = {}) {
  const config = readJson(root, 'guardrails/contracts/differential/config.json');
  const context = {
    laneModes: Object.fromEntries(config.lanes.map((lane) => [lane.id, lane.modes])),
    digests: laneCorpusDigests(root),
    budgets: config.budgets
  };
  const violations = [];
  const directory = resolve(root, artifactDir);
  let stat = null;
  try {
    stat = lstatSync(directory);
  } catch {
    stat = null;
  }
  if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) {
    return { violations: ['differential artifact directory invalid'], provider: null, lanes: [] };
  }
  const lanePaths = config.lanes.map((lane) => lane.artifact);
  const actualFiles = treeViolations(directory, [...lanePaths, MANIFEST_FILE], violations);
  const loaded = loadManifestState(root, directory, actualFiles, lanePaths, options.repo, violations);
  const lanes = [];
  for (const lane of config.lanes) {
    const evaluated = evaluateLaneFile(root, directory, lane, actualFiles, loaded, context, config, violations);
    if (evaluated !== null) lanes.push(evaluated);
  }
  return {
    violations: [...new Set(violations)].sort(ascending),
    provider: loaded.manifestValid ? loaded.manifest.provider : null,
    lanes
  };
}
