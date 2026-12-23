import assert from 'node:assert/strict';
import test from 'node:test';
import { ROOT, readJson, readText } from '../lib.mjs';
import { checkStatechart } from '../check-statechart.mjs';
import { buildPaths, evaluateStatechart, validateMachine } from '../statechart.mjs';

const machine = readJson(ROOT, 'guardrails/statecharts/workspace-project.json');
const readme = readText(ROOT, 'docs/guardrails/README.md');

function clone() {
  return JSON.parse(JSON.stringify(machine));
}

test('evaluateStatechart passes for the workspace machine and README', () => {
  const result = evaluateStatechart(machine, readme);
  assert.deepEqual(result.violations, []);
  assert.equal(result.summary.transitions, machine.transitions.length);
  assert.equal(result.summary.coveredTransitions, machine.transitions.length);
});

test('checkStatechart passes on repository data', () => {
  const result = checkStatechart(ROOT);
  assert.deepEqual(result.violations, []);
});

test('validateMachine rejects duplicate events, unknown actions, and invalid results', () => {
  const invalid = clone();
  invalid.transitions[0].action = 'destroy';
  invalid.transitions[1].result = 'maybe';
  invalid.events.push({ id: 'create', description: 'duplicate' });
  const violations = validateMachine(invalid);
  assert.equal(violations.some((item) => item.includes('unknown action destroy')), true);
  assert.equal(violations.some((item) => item.includes('invalid result maybe')), true);
  assert.equal(violations.some((item) => item.includes('invalid or duplicate event')), true);
});

test('validateMachine rejects unreachable states and uncovered transitions', () => {
  const invalid = clone();
  invalid.states.push({ id: 'ghost', terminal: false, invariant: 'absent-no-project' });
  assert.equal(validateMachine(invalid).some((item) => item.includes('unreachable from absent')), true);
  const missing = clone();
  missing.transitions = missing.transitions.filter((entry) => !(entry.event === 'open' && entry.from === 'closed'));
  assert.equal(validateMachine(missing).some((item) => item.includes('state open unreachable from absent')), true);
});

test('rejected rows only allow open and close no-ops from absent', () => {
  const invalid = clone();
  invalid.transitions = invalid.transitions.filter((entry) => !(entry.event === 'open' && entry.from === 'closed'));
  invalid.rejected.push({ event: 'open', from: 'closed', expected: 'noop' });
  const violations = validateMachine(invalid);
  assert.equal(violations.some((item) => item.includes('rejected open/closed is not a supported noop absent operation')), true);
});

test('buildPaths covers every transition including self loops and return edges', () => {
  const paths = buildPaths(machine);
  const covered = new Set();
  for (const path of paths) {
    for (const transition of path) covered.add(`${transition.event}|${transition.from}|${transition.to}`);
  }
  for (const transition of machine.transitions) {
    assert.equal(covered.has(`${transition.event}|${transition.from}|${transition.to}`), true);
  }
});

test('evaluateStatechart requires the concurrency statement in README', () => {
  const result = evaluateStatechart(machine, 'missing statement');
  assert.equal(result.violations.includes('docs/guardrails/README.md missing concurrency.statement'), true);
});
