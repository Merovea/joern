import process from 'node:process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cliMain, fileExists, gitFileAt, gitRefExists, readJson, ROOT, violationsToError, writeJson } from './lib.mjs';
import { parseStrictJson } from './artifact-provenance.mjs';
import { evaluateProviderArtifacts } from './differential-artifacts.mjs';
import { exhaustiveModelCheck } from './differential-model.mjs';
import {
  BUDGET_MINIMUMS,
  DIFFERENTIAL_LANE_IDS,
  MODEL_EXPECTATIONS,
  PROPERTY_IDS,
  laneCorpusDigests,
  runPropertySuite
} from './differential-support.mjs';

const CONFIG_PATH = 'guardrails/contracts/differential/config.json';
const USAGE = 'usage: check-differential-lanes.mjs [--base-ref <ref>] | --artifacts <dir> --repo <repo> | --oracle <dir> --oracle-repo <repo> --candidate <dir> --candidate-repo <repo>';
const EXPECTED_LANES = [
  { id: 'fuzz', artifact: 'fuzz.json', modes: ['smoke', 'nightly'], budget: 'fuzz' },
  { id: 'dst', artifact: 'dst.json', modes: ['smoke', 'nightly'], budget: 'dst' },
  { id: 'property', artifact: 'property.json', modes: ['full'], budget: 'property' },
  { id: 'mutation', artifact: 'mutation.json', modes: ['smoke', 'full'], budget: 'mutation' },
  { id: 'model', artifact: 'model.json', modes: ['full'], budget: 'model' }
];
const BUDGET_KEYS = {
  fuzz: ['maxWallMs', 'maxPeakRssBytes', 'maxArtifactBytes', 'maxCpgNodesPerInput'],
  dst: ['maxWallMs', 'maxPeakRssBytes', 'maxArtifactBytes'],
  property: ['maxWallMs', 'maxPeakRssBytes', 'maxArtifactBytes'],
  mutation: ['maxWallMs', 'maxPeakRssBytes', 'maxArtifactBytes'],
  model: ['maxWallMs', 'maxPeakRssBytes', 'maxArtifactBytes']
};
const CONFIG_SOURCES = [
  'guardrails/fuzz/config.json',
  'guardrails/fuzz/corpus.json',
  'guardrails/dst/config.json',
  'guardrails/mutation/config.json',
  'guardrails/statecharts/workspace-project.json',
  'guardrails/model/WorkspaceLifecycle.tla',
  'guardrails/model/WorkspaceLifecycle.cfg'
];

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeys(value, expectedKeys) {
  return plainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort());
}

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validateConfigShape(config, violations) {
  if (!fieldKeys(config, ['version', 'lanes', 'propertyIds', 'budgets'])) {
    violations.push('differential config invalid');
    return false;
  }
  if (config.version !== 1) violations.push('differential version must be 1');
  if (JSON.stringify(config.lanes) !== JSON.stringify(EXPECTED_LANES)) violations.push('differential lanes mismatch');
  if (!Array.isArray(config.propertyIds) || JSON.stringify(config.propertyIds) !== JSON.stringify(PROPERTY_IDS)) violations.push('differential propertyIds mismatch');
  if (!fieldKeys(config.budgets, DIFFERENTIAL_LANE_IDS)) {
    violations.push('differential budgets mismatch');
  } else {
    for (const lane of DIFFERENTIAL_LANE_IDS) {
      if (!fieldKeys(config.budgets[lane], BUDGET_KEYS[lane])) {
        violations.push('differential budgets mismatch');
        continue;
      }
      for (const key of BUDGET_KEYS[lane]) {
        const value = config.budgets[lane][key];
        if (!Number.isInteger(value) || value < 0) violations.push(`differential budget ${lane} ${key} invalid`);
        else if (value < BUDGET_MINIMUMS[lane][key]) violations.push(`differential budget ${lane} ${key} below absolute minimum`);
      }
    }
  }
  return violations.length === 0;
}

function checkBaseRatchet(root, baseRef, config, violations) {
  if (baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`differential base ref ${baseRef} is not available`);
    return;
  }
  const baseText = gitFileAt(root, baseRef, CONFIG_PATH);
  if (baseText === null) return;
  let previous;
  try {
    previous = JSON.parse(baseText);
  } catch {
    return;
  }
  if (!plainObject(previous)) return;
  const currentLanes = Array.isArray(config.lanes) ? config.lanes.filter((lane) => plainObject(lane) && typeof lane.id === 'string') : [];
  const currentById = new Map(currentLanes.map((lane) => [lane.id, lane]));
  const previousLanes = Array.isArray(previous.lanes) ? previous.lanes : [];
  for (const oldLane of previousLanes) {
    if (!plainObject(oldLane) || typeof oldLane.id !== 'string') continue;
    const current = currentById.get(oldLane.id);
    if (current === undefined) {
      violations.push(`differential lane ${oldLane.id} removed against base`);
      continue;
    }
    if (current.artifact !== oldLane.artifact) violations.push(`differential lane ${oldLane.id} artifact changed against base`);
    const currentModes = Array.isArray(current.modes) ? current.modes : [];
    for (const mode of Array.isArray(oldLane.modes) ? oldLane.modes : []) {
      if (!currentModes.includes(mode)) violations.push(`differential lane ${oldLane.id} mode ${mode} removed against base`);
    }
  }
  const previousBudgets = plainObject(previous.budgets) ? previous.budgets : {};
  for (const [lane, oldBudgets] of Object.entries(previousBudgets)) {
    if (!plainObject(oldBudgets)) continue;
    for (const [key, oldValue] of Object.entries(oldBudgets)) {
      const currentBudget = plainObject(config.budgets?.[lane]) ? config.budgets[lane] : null;
      const currentValue = currentBudget?.[key];
      if (currentValue === undefined) violations.push(`differential budget ${lane} ${key} removed against base`);
      else if (typeof oldValue === 'number' && typeof currentValue === 'number' && currentValue > oldValue) {
        violations.push(`differential budget ${lane} ${key} raised from ${oldValue} to ${currentValue}`);
      }
    }
  }
  const currentPropertyIds = Array.isArray(config.propertyIds) ? config.propertyIds : [];
  for (const id of Array.isArray(previous.propertyIds) ? previous.propertyIds : []) {
    if (!currentPropertyIds.includes(id)) violations.push(`differential propertyId ${id} removed against base`);
  }
}

function checkSources(root, violations) {
  let valid = true;
  for (const rel of CONFIG_SOURCES) {
    if (!fileExists(root, rel)) {
      violations.push(`differential config source invalid ${rel}`);
      valid = false;
    }
  }
  return valid;
}

function emptyModel() {
  return { statesGenerated: 0, distinctStates: 0, statesDigest: null, invariants: [], operators: [] };
}

function checkPropertyAndModel(root, digests, violations) {
  let model = emptyModel();
  try {
    const suite = runPropertySuite(root);
    if (suite.digest !== digests.property) violations.push('differential property corpus digest mismatch');
    for (const property of suite.properties) {
      if (property.passed !== true || property.checked <= 0 || property.counterexample !== null) {
        violations.push(`differential property ${property.id} failed or skipped`);
      }
    }
  } catch {
    violations.push('differential config source invalid guardrails/fuzz/corpus.json');
  }
  try {
    const exhaustive = exhaustiveModelCheck(root);
    violations.push(...exhaustive.violations);
    if (exhaustive.violations.length === 0) {
      const countsMatch = exhaustive.statesGenerated === MODEL_EXPECTATIONS.statesGenerated &&
        exhaustive.distinctStates === MODEL_EXPECTATIONS.distinctStates &&
        exhaustive.operators.length === MODEL_EXPECTATIONS.operators &&
        exhaustive.invariants.length === MODEL_EXPECTATIONS.invariants;
      if (!countsMatch) violations.push('differential model expectations mismatch');
      if (exhaustive.invariants.some((entry) => entry.passed !== true || entry.checkedStates !== exhaustive.distinctStates)) {
        violations.push('differential model invariants failed');
      }
      if (exhaustive.operators.some((entry) => entry.evaluated !== true || entry.count <= 0)) {
        violations.push('differential model operator not evaluated');
      }
    }
    model = {
      statesGenerated: exhaustive.statesGenerated,
      distinctStates: exhaustive.distinctStates,
      statesDigest: exhaustive.statesDigest,
      invariants: exhaustive.invariants,
      operators: exhaustive.operators
    };
  } catch {
    violations.push('differential model machine invalid');
  }
  return model;
}

export function checkDifferentialContract(root = ROOT, options = {}) {
  const violations = [];
  let config;
  try {
    config = readJson(root, CONFIG_PATH);
  } catch {
    return {
      violations: [`differential config source invalid ${CONFIG_PATH}`],
      lanes: DIFFERENTIAL_LANE_IDS,
      propertyIds: PROPERTY_IDS,
      model: emptyModel(),
      budgets: {},
      corpusDigests: {}
    };
  }
  const shapeValid = validateConfigShape(config, violations);
  const baseRef = options.baseRef ?? '';
  if (plainObject(config)) checkBaseRatchet(root, baseRef, config, violations);
  if (!shapeValid) {
    return {
      violations: [...new Set(violations)].sort(ascending),
      lanes: DIFFERENTIAL_LANE_IDS,
      propertyIds: PROPERTY_IDS,
      model: emptyModel(),
      budgets: plainObject(config?.budgets) ? config.budgets : {},
      corpusDigests: {}
    };
  }
  const sourcesValid = checkSources(root, violations);
  let corpusDigests = {};
  let model = emptyModel();
  if (sourcesValid) {
    try {
      corpusDigests = laneCorpusDigests(root);
    } catch {
      violations.push('differential config source invalid guardrails/contracts/differential/config.json');
    }
    model = checkPropertyAndModel(root, corpusDigests, violations);
  }
  return {
    violations: [...new Set(violations)].sort(ascending),
    lanes: DIFFERENTIAL_LANE_IDS,
    propertyIds: config.propertyIds,
    model,
    budgets: config.budgets,
    corpusDigests
  };
}

function readArtifact(filePath, rel) {
  return parseStrictJson(readFileSync(filePath, 'utf8'), rel, 'differential invalid JSON');
}

export function compareDifferentialRuns(root, oracleDir, candidateDir, options = {}) {
  const oracle = evaluateProviderArtifacts(root, oracleDir, { repo: options.oracleRepo });
  const candidate = evaluateProviderArtifacts(root, candidateDir, { repo: options.candidateRepo });
  const violations = [...oracle.violations.map((entry) => `oracle: ${entry}`), ...candidate.violations.map((entry) => `candidate: ${entry}`)];
  if (violations.length === 0) {
    for (const lane of DIFFERENTIAL_LANE_IDS) {
      const oracleLane = oracle.lanes.find((entry) => entry.lane === lane);
      const candidateLane = candidate.lanes.find((entry) => entry.lane === lane);
      if (oracleLane === undefined || candidateLane === undefined || oracleLane.mode !== candidateLane.mode) {
        violations.push(`differential compare mode mismatch ${lane}`);
      }
    }
    const oracleMutation = readArtifact(resolve(root, oracleDir, 'mutation.json'), 'mutation.json');
    const candidateMutation = readArtifact(resolve(root, candidateDir, 'mutation.json'), 'mutation.json');
    const oracleStatuses = new Map((oracleMutation.mutants ?? []).map((entry) => [entry.id, entry.status]));
    const candidateStatuses = new Map((candidateMutation.mutants ?? []).map((entry) => [entry.id, entry.status]));
    for (const [id, status] of oracleStatuses.entries()) {
      if (status === 'killed' && candidateStatuses.get(id) !== 'killed') {
        violations.push(`differential mutation parity ${id} survived on candidate but killed by oracle`);
      }
    }
  }
  const sortedViolations = [...new Set(violations)].sort(ascending);
  return {
    violations: sortedViolations,
    matched: sortedViolations.length === 0 ? 5 : 0,
    total: 5,
    oracleProvider: oracle.provider,
    candidateProvider: candidate.provider,
    lanes: DIFFERENTIAL_LANE_IDS
  };
}

function parsePairs(args, expectedFlags) {
  if (args.length !== expectedFlags.length * 2) return null;
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!expectedFlags.includes(flag) || values.has(flag) || value === undefined || value === '' || value.startsWith('--')) return null;
    values.set(flag, value);
  }
  return values;
}

function parseArguments(args) {
  if (args.length === 0) return { mode: 'static', baseRef: '' };
  if (args.length === 2 && args[0] === '--base-ref' && args[1] !== '' && !args[1].startsWith('--')) return { mode: 'static', baseRef: args[1] };
  const artifacts = parsePairs(args, ['--artifacts', '--repo']);
  if (artifacts !== null) return { mode: 'artifacts', artifactDir: artifacts.get('--artifacts'), repo: artifacts.get('--repo') };
  const compare = parsePairs(args, ['--oracle', '--oracle-repo', '--candidate', '--candidate-repo']);
  if (compare !== null) {
    return {
      mode: 'compare',
      oracleDir: compare.get('--oracle'),
      oracleRepo: compare.get('--oracle-repo'),
      candidateDir: compare.get('--candidate'),
      candidateRepo: compare.get('--candidate-repo')
    };
  }
  return null;
}

function writeStaticSummary(root, result) {
  writeJson(root, 'guardrails/reports/differential/summary.json', {
    version: 1,
    status: result.violations.length === 0 ? 'passed' : 'failed',
    lanes: result.lanes,
    propertyIds: result.propertyIds,
    model: result.model,
    budgets: result.budgets,
    corpusDigests: result.corpusDigests,
    violations: result.violations
  });
}

cliMain(import.meta.url, (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (parsed.mode === 'static') {
    const baseRef = parsed.baseRef === '' ? (process.env.GUARDRAILS_BASE_REF ?? '') : parsed.baseRef;
    const result = checkDifferentialContract(ROOT, { baseRef });
    writeStaticSummary(ROOT, result);
    if (result.violations.length > 0) {
      process.stderr.write(`${violationsToError('check-differential-lanes', result.violations).message}\n`);
      return 1;
    }
    process.stdout.write('differential: 5 lanes, 4 properties, model 33/9, budgets valid\n');
    return 0;
  }
  if (parsed.mode === 'artifacts') {
    const result = evaluateProviderArtifacts(ROOT, parsed.artifactDir, { repo: parsed.repo });
    writeJson(ROOT, 'guardrails/reports/differential/artifacts-summary.json', {
      version: 1,
      status: result.violations.length === 0 && result.lanes.length === 5 ? 'passed' : 'failed',
      provider: result.provider,
      lanes: result.lanes,
      violations: result.violations
    });
    if (result.violations.length > 0 || result.lanes.length !== 5) {
      const violations = result.violations.length > 0 ? result.violations : [`differential artifacts ${result.lanes.length}/5 lanes valid`];
      process.stderr.write(`${violationsToError('check-differential-lanes', violations).message}\n`);
      return 1;
    }
    process.stdout.write('differential artifacts: 5/5 lanes valid\n');
    return 0;
  }
  const result = compareDifferentialRuns(ROOT, parsed.oracleDir, parsed.candidateDir, {
    oracleRepo: parsed.oracleRepo,
    candidateRepo: parsed.candidateRepo
  });
  writeJson(ROOT, 'guardrails/reports/differential/compare-summary.json', {
    version: 1,
    status: result.violations.length === 0 && result.matched === 5 ? 'passed' : 'failed',
    oracleProvider: result.oracleProvider,
    candidateProvider: result.candidateProvider,
    matched: result.matched,
    total: 5,
    lanes: result.lanes,
    violations: result.violations
  });
  if (result.violations.length > 0 || result.matched !== 5) {
    const violations = result.violations.length > 0 ? result.violations : [`differential compare matched ${result.matched}/5 lanes`];
    process.stderr.write(`${violationsToError('check-differential-lanes', violations).message}\n`);
    return 1;
  }
  process.stdout.write('differential: 5/5 lanes matched\n');
  return 0;
});
