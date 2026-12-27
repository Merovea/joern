import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, readJson } from '../lib.mjs';
import { checkModelStatic, checkModelTlc, evaluateTlcCoverage, parseTlcStates } from '../check-model.mjs';
import { generateModel, modelOperatorNames } from '../model-template.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const tlaPath = 'guardrails/model/WorkspaceLifecycle.tla';

test('checkModelStatic passes for generated TLA+ and cfg', () => {
  assert.deepEqual(checkModelStatic(ROOT).violations, []);
});

test('checkModelStatic reports drift in generated files', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/statecharts/workspace-project.json', 'guardrails/model', 'guardrails/thresholds.json']);
    writeFileSync(join(directory, tlaPath), `${readFileSync(join(directory, tlaPath), 'utf8')}\n`, 'utf8');
    const result = checkModelStatic(directory);
    assert.equal(result.violations.includes(`${tlaPath} differs from model-template generated text`), true);
  });
});

test('checkModelStatic reports missing model files', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/statecharts/workspace-project.json', 'guardrails/thresholds.json']);
    const result = checkModelStatic(directory);
    assert.equal(result.violations.includes('missing generated model file guardrails/model/WorkspaceLifecycle.tla'), true);
    assert.equal(result.violations.includes('missing generated model file guardrails/model/WorkspaceLifecycle.cfg'), true);
  });
});

test('generateModel rejects invalid statechart machines', () => {
  const machine = readJson(ROOT, 'guardrails/statecharts/workspace-project.json');
  machine.initial = 'missing';
  assert.throws(() => generateModel(machine), /invalid statechart machine/);
});

test('modelOperatorNames lists TLC operators while generateModel operatorNames stays invariants', () => {
  const machine = readJson(ROOT, 'guardrails/statecharts/workspace-project.json');
  const generated = generateModel(machine);
  const operators = modelOperatorNames(machine);
  assert.equal(operators.length, 19);
  assert.deepEqual(operators.slice(-generated.operatorNames.length), generated.operatorNames);
  assert.equal(generated.operatorNames.length, 5);
});

test('evaluateTlcCoverage parses operator blocks and counts evaluated operators', () => {
  const stdout = [
    'The coverage statistics at 2026-12-23',
    '<Init line 1, col 1 to line 1, col 4>: 1:1',
    '  line 2, col 5 to line 2, col 20: 1',
    '<Acquire line 3, col 1 to line 3, col 10>: 0:0',
    '  line 4, col 8 to line 4, col 20: 0',
    '<Release line 5, col 1 to line 5, col 10>: 2:6',
    'End of statistics.',
    '33 states generated, 9 distinct states found, 0 states left on queue.'
  ].join('\n');
  const coverage = evaluateTlcCoverage(stdout, ['Init', 'Acquire', 'Release', 'Missing']);
  assert.equal(coverage.covered, 2);
  assert.equal(coverage.expected, 4);
  assert.equal(coverage.coverage, 50);
  assert.equal(coverage.operators.find((entry) => entry.name === 'Acquire').evaluated, false);
  assert.equal(coverage.operators.find((entry) => entry.name === 'Missing').evaluated, false);
});

test('parseTlcStates extracts generated and distinct state counts', () => {
  assert.deepEqual(parseTlcStates('33 states generated, 9 distinct states found, 0 states left on queue.'), { generated: 33, distinct: 9 });
  assert.deepEqual(parseTlcStates('no states'), { generated: 0, distinct: 0 });
});

test('checkModelStatic rejects a threshold below the absolute floor', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/statecharts/workspace-project.json', 'guardrails/model', 'guardrails/thresholds.json']);
    const path = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(path, 'utf8'));
    thresholds.model.minStates = 2;
    thresholds.model.minCoverage = 99;
    writeFileSync(path, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkModelStatic(directory);
    assert.equal(result.violations.includes('thresholds.model.minStates invalid'), true);
    assert.equal(result.violations.includes('thresholds.model.minCoverage invalid'), true);
  });
});

function tlcFixture(directory) {
  copyRel(directory, ['guardrails/statecharts/workspace-project.json', 'guardrails/model', 'guardrails/thresholds.json', 'guardrails/scripts/tlc.json']);
}

async function runFakeTlc(result, expected) {
  const directory = mkdtempSync(join(tmpdir(), 'guardrails-model-'));
  try {
    tlcFixture(directory);
    const response = await checkModelTlc(directory, { fetch: async () => join(directory, 'fake.jar'), run: () => result });
    const summary = JSON.parse(readFileSync(join(directory, 'guardrails/reports/model/summary.json'), 'utf8'));
    assert.equal(existsSync(join(directory, 'guardrails/reports/model/tlc.log')), true);
    assert.equal(response.violations.some((item) => item.includes(expected)), true);
    assert.equal(summary.status, 'failed');
    assert.equal(summary.tlcClean, false);
    assert.equal(summary.floor, 100);
    assert.equal(summary.expectedOperators, 19);
    assert.equal(summary.counts.transitions, 10);
    return response;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('checkModelTlc writes failed summaries for missing Java, timeout, non-zero exit, and missing clean text', async () => {
  const base = { status: null, stdout: '', stderr: '', missing: false, timedOut: false };
  const responses = [
    await runFakeTlc({ ...base, missing: true }, 'java not available for TLC'),
    await runFakeTlc({ ...base, timedOut: true }, 'TLC timed out'),
    await runFakeTlc({ ...base, status: 2 }, 'TLC exited 2'),
    await runFakeTlc({ ...base, status: 0, stdout: 'Model checking completed.' }, 'TLC did not report a clean model check')
  ];
  assert.equal(responses.length, 4);
  assert.equal(responses.every((entry) => entry.violations.length > 0 && entry.summary.status === 'failed'), true);
});

test('checkModelTlc writes a static failure summary with counts and operator list', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'guardrails-model-'));
  try {
    tlcFixture(directory);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.model.minStates = 99;
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = await checkModelTlc(directory);
    const summary = JSON.parse(readFileSync(join(directory, 'guardrails/reports/model/summary.json'), 'utf8'));
    assert.equal(result.violations.includes('model states 3 below floor 99'), true);
    assert.equal(summary.status, 'failed');
    assert.equal(summary.tlcClean, false);
    assert.equal(summary.counts.states, 3);
    assert.equal(summary.expectedOperators, 19);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('checkModelTlc writes a failed deterministic summary on missing inputs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'guardrails-model-'));
  try {
    const result = await checkModelTlc(directory);
    assert.equal(result.violations.length > 0, true);
    const summaryPath = join(directory, 'guardrails/reports/model/summary.json');
    assert.equal(existsSync(summaryPath), true);
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    assert.equal(summary.version, 1);
    assert.equal(summary.status, 'failed');
    assert.equal(summary.mode, 'tlc');
    assert.equal(summary.tlcClean, false);
    assert.equal(summary.coverage, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('checkModelTlc cross-checks clean TLC state counts against exhaustive expectations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'guardrails-model-'));
  try {
    tlcFixture(directory);
    const machine = readJson(directory, 'guardrails/statecharts/workspace-project.json');
    const operators = modelOperatorNames(machine);
    const cleanStdout = (generated, distinct) => [
      'The coverage statistics at 2026-12-25',
      ...operators.map((name) => `<${name} line 1, col 1 to line 1, col 4>: 1:1`),
      'End of statistics.',
      'No error has been found.',
      `${generated} states generated, ${distinct} distinct states found, 0 states left on queue.`
    ].join('\n');
    const fetch = async () => join(directory, 'fake.jar');
    const matching = await checkModelTlc(directory, {
      fetch,
      run: () => ({ status: 0, stdout: cleanStdout(33, 9), stderr: '', missing: false, timedOut: false })
    });
    assert.deepEqual(matching.violations, []);
    assert.equal(matching.summary.status, 'passed');
    assert.equal(matching.summary.tlcClean, true);
    assert.equal(matching.summary.coverage, 100);
    assert.equal(matching.summary.statesGenerated, 33);
    assert.equal(matching.summary.distinctStates, 9);
    const mismatched = await checkModelTlc(directory, {
      fetch,
      run: () => ({ status: 0, stdout: cleanStdout(33, 8), stderr: '', missing: false, timedOut: false })
    });
    assert.equal(mismatched.violations.includes('TLC states 33/8 differ from exhaustive model 33/9'), true);
    assert.equal(mismatched.summary.status, 'failed');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
