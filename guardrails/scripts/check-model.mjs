import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { cliMain, fetchPinned, normalizeLf, readJson, readText, ROOT, runProcess, violationsToError, writeJson } from './lib.mjs';
import { generateModel, modelOperatorNames } from './model-template.mjs';
import { exhaustiveModelCheck } from './differential-model.mjs';

const MIN_MODEL = {
  minStates: 3,
  minEvents: 4,
  minRejected: 2,
  minTransitions: 10,
  minInvariants: 5,
  minCoverage: 100
};

function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

function validateModelThresholds(thresholds, violations) {
  const model = thresholds?.model;
  if (model === null || typeof model !== 'object' || Array.isArray(model)) {
    violations.push('thresholds.model missing');
    return MIN_MODEL;
  }
  for (const [key, minimum] of Object.entries(MIN_MODEL)) {
    if (!Number.isInteger(model[key]) || model[key] < minimum) violations.push(`thresholds.model.${key} invalid`);
  }
  return model;
}

function modelCounts(machine, generated) {
  return {
    counts: {
      states: machine.states?.length ?? 0,
      events: machine.events?.length ?? 0,
      rejected: machine.rejected?.length ?? 0,
      transitions: machine.transitions?.length ?? 0,
      invariants: generated?.operatorNames?.length ?? 0
    }
  };
}

function validateModelStructure(machine, generated, model, violations) {
  const { counts } = modelCounts(machine, generated);
  for (const [key, minimum] of [
    ['minStates', 'states'],
    ['minEvents', 'events'],
    ['minRejected', 'rejected'],
    ['minTransitions', 'transitions'],
    ['minInvariants', 'invariants']
  ]) {
    if (counts[minimum] < model[key]) violations.push(`model ${minimum} ${counts[minimum]} below floor ${model[key]}`);
  }
  return counts;
}

export function checkModelStatic(root = ROOT) {
  const violations = [];
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const model = validateModelThresholds(thresholds, violations);
  const machine = readJson(root, 'guardrails/statecharts/workspace-project.json');
  const generated = generateModel(machine);
  const counts = validateModelStructure(machine, generated, model, violations);
  const tlaPath = 'guardrails/model/WorkspaceLifecycle.tla';
  const cfgPath = 'guardrails/model/WorkspaceLifecycle.cfg';
  for (const [rel, expected] of [[tlaPath, generated.tla], [cfgPath, generated.cfg]]) {
    let actual;
    try {
      actual = readText(root, rel);
    } catch {
      violations.push(`missing generated model file ${rel}`);
      continue;
    }
    if (normalizeLf(actual) !== normalizeLf(expected)) violations.push(`${rel} differs from model-template generated text`);
  }
  let exhaustive = null;
  try {
    exhaustive = exhaustiveModelCheck(root);
    violations.push(...exhaustive.violations);
  } catch {
    violations.push('differential model machine invalid');
  }
  return { violations, operatorNames: generated.operatorNames, expectedOperators: modelOperatorNames(machine), machine, generated, counts, exhaustive };
}

export function parseTlcStates(stdout) {
  const match = /(\d+)\s+states generated,\s*(\d+)\s+distinct states found/.exec(stdout);
  return match === null ? { generated: 0, distinct: 0 } : { generated: Number(match[1]), distinct: Number(match[2]) };
}

function coverageBlocks(stdout) {
  const start = stdout.indexOf('The coverage statistics');
  const blocks = new Map();
  if (start === -1) return blocks;
  let current = null;
  for (const line of stdout.slice(start).split(/\r?\n/)) {
    if (line.startsWith('End of statistics')) break;
    const header = /^<([A-Za-z0-9_]+)[^>]*>(?::\s*([\d:]+))?\s*$/.exec(line);
    if (header !== null) {
      current = { name: header[1], evaluated: false };
      blocks.set(current.name, current);
      if (header[2] !== undefined && header[2].split(':').some((part) => Number(part) > 0)) current.evaluated = true;
      continue;
    }
    const counts = /:\s*([\d:]+)\s*$/.exec(line);
    if (current !== null && counts !== null && counts[1].split(':').some((part) => Number(part) > 0)) current.evaluated = true;
  }
  return blocks;
}

export function evaluateTlcCoverage(stdout, expectedOperators) {
  const blocks = coverageBlocks(stdout);
  const operators = expectedOperators.map((name) => ({ name, evaluated: blocks.get(name)?.evaluated ?? false }));
  const covered = operators.filter((entry) => entry.evaluated).length;
  const expected = operators.length;
  const coverage = expected === 0 ? 0 : truncateOne((covered / expected) * 100);
  return { operators, covered, expected, coverage };
}

function emptyCounts() {
  return { states: 0, events: 0, rejected: 0, transitions: 0, invariants: 0 };
}

function makeSummary(fields) {
  return {
    version: 1,
    lane: 'model',
    mode: 'tlc',
    status: fields.violations.length === 0 ? 'passed' : 'failed',
    tlcClean: fields.tlcClean,
    coverage: fields.coverage,
    floor: fields.floor,
    coveredOperators: fields.coveredOperators,
    expectedOperators: fields.expectedOperators,
    counts: fields.counts,
    statesGenerated: fields.statesGenerated,
    distinctStates: fields.distinctStates,
    violations: fields.violations
  };
}

function failedSummary(staticResult, violations) {
  const expectedOperators = staticResult?.expectedOperators ?? [];
  return makeSummary({
    tlcClean: false,
    coverage: 0,
    floor: MIN_MODEL.minCoverage,
    coveredOperators: 0,
    expectedOperators: expectedOperators.length,
    counts: staticResult?.counts ?? emptyCounts(),
    statesGenerated: 0,
    distinctStates: 0,
    violations
  });
}

export async function checkModelTlc(root = ROOT, options = {}) {
  let staticResult;
  try {
    staticResult = checkModelStatic(root);
  } catch (error) {
    const violations = [error instanceof Error ? error.message : String(error)];
    const summary = failedSummary(null, violations);
    writeJson(root, 'guardrails/reports/model/summary.json', summary);
    return { violations, operatorNames: [], summary };
  }
  if (staticResult.violations.length > 0) {
    const summary = failedSummary(staticResult, staticResult.violations);
    writeJson(root, 'guardrails/reports/model/summary.json', summary);
    return { violations: staticResult.violations, operatorNames: staticResult.operatorNames, summary };
  }
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const floor = thresholds.model.minCoverage;
  const pin = readJson(root, 'guardrails/scripts/tlc.json');
  const reportDir = join(root, 'guardrails', 'reports', 'model');
  const metaDir = join(reportDir, 'tlc-states');
  mkdirSync(metaDir, { recursive: true });
  const run = options.run ?? runProcess;
  const fetch = options.fetch ?? fetchPinned;
  const tla = join(root, 'guardrails', 'model', 'WorkspaceLifecycle.tla');
  const cfg = join(root, 'guardrails', 'model', 'WorkspaceLifecycle.cfg');
  const violations = [];
  let result = { status: null, stdout: '', stderr: '', missing: false, timedOut: false };
  try {
    const jar = await fetch(pin.url, pin.sha256, join(root, 'guardrails', '.cache', 'tlc', `tla2tools-${pin.version}.jar`));
    result = run('java', ['-cp', jar, 'tlc2.TLC', '-coverage', '1', '-config', cfg, '-metadir', metaDir, tla], {
      cwd: root,
      timeoutMs: 180000
    });
  } catch (error) {
    violations.push(`TLC failed to start: ${error instanceof Error ? error.message : String(error)}`);
  }
  writeFileSync(join(reportDir, 'tlc.log'), `${result.stdout}\n${result.stderr}`, 'utf8');
  if (violations.length === 0) {
    if (result.missing) violations.push('java not available for TLC');
    else if (result.timedOut) violations.push('TLC timed out');
    else if (result.status !== 0) violations.push(`TLC exited ${result.status}`);
    else if (!result.stdout.includes('No error has been found')) violations.push('TLC did not report a clean model check');
  }
  const coverage = evaluateTlcCoverage(result.stdout, staticResult.expectedOperators);
  const tlcChecksClean = violations.length === 0;
  if (coverage.coverage < floor) violations.push(`model operator coverage ${coverage.coverage.toFixed(1)} below floor ${floor}`);
  const states = parseTlcStates(result.stdout);
  const exhaustive = staticResult.exhaustive;
  if (tlcChecksClean && coverage.coverage >= floor && exhaustive !== null && (states.generated !== 0 || states.distinct !== 0)) {
    if (states.generated !== exhaustive.statesGenerated || states.distinct !== exhaustive.distinctStates) {
      violations.push(`TLC states ${states.generated}/${states.distinct} differ from exhaustive model ${exhaustive.statesGenerated}/${exhaustive.distinctStates}`);
    }
  }
  const tlcClean = violations.length === 0;
  const summary = makeSummary({
    tlcClean,
    coverage: coverage.coverage,
    floor,
    coveredOperators: coverage.covered,
    expectedOperators: coverage.expected,
    counts: staticResult.counts,
    statesGenerated: states.generated,
    distinctStates: states.distinct,
    violations
  });
  writeJson(root, 'guardrails/reports/model/summary.json', summary);
  return { violations, operatorNames: staticResult.operatorNames, summary };
}

cliMain(import.meta.url, async (args) => {
  const staticOnly = args.includes('--static');
  const result = staticOnly ? checkModelStatic(ROOT) : await checkModelTlc(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-model', result.violations).message}\n`);
    return 1;
  }
  if (staticOnly) {
    process.stdout.write(`model: static equality valid with ${result.operatorNames.length} invariants\n`);
    return 0;
  }
  process.stdout.write(`model: TLC valid, coverage ${result.summary.coverage.toFixed(1)} / floor ${result.summary.floor} (${result.summary.coveredOperators}/${result.summary.expectedOperators} operators), ${result.summary.statesGenerated} states generated, ${result.summary.distinctStates} distinct\n`);
  return 0;
});
