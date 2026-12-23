import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePullRequest, latestCheck } from '../merge-gate.mjs';

function run(name, conclusion, status = 'COMPLETED', createdAt = '2026-12-23T10:00:00Z') {
  return { name, status, conclusion, startedAt: createdAt };
}

function context(name, state, createdAt = '2026-12-23T10:00:00Z') {
  return { __typename: 'StatusContext', context: name, state, createdAt };
}

function pullRequest(rollup, state = 'OPEN', mergeable = 'MERGEABLE') {
  return { number: 7, title: 'Guardrails', state, mergeable, statusCheckRollup: rollup };
}

test('evaluatePullRequest passes when all reported and required checks are green', () => {
  const result = evaluatePullRequest(
    pullRequest([run('slop gate', 'SUCCESS'), run('guardrails fast', 'SUCCESS'), run('extra', 'NEUTRAL')]),
    ['slop gate', 'guardrails fast']
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
  assert.equal(result.lines.some((line) => line.includes('ok   slop gate: SUCCESS')), true);
});

test('evaluatePullRequest rejects a failed reported check', () => {
  const result = evaluatePullRequest(pullRequest([run('slop gate', 'FAILURE'), run('guardrails fast', 'SUCCESS')]), ['slop gate']);
  assert.equal(result.ok, false);
  assert.equal(result.violations.includes('check slop gate is FAILURE'), true);
});

test('evaluatePullRequest rejects a pending or missing required check', () => {
  const pending = evaluatePullRequest(pullRequest([run('slop gate', 'SUCCESS', 'IN_PROGRESS')]), ['slop gate', 'guardrails fast']);
  assert.equal(pending.violations.includes('check slop gate is IN_PROGRESS'), true);
  assert.equal(pending.violations.includes('required check guardrails fast is missing'), true);
});

test('evaluatePullRequest rejects closed and conflicting pull requests', () => {
  const closed = evaluatePullRequest(pullRequest([run('slop gate', 'SUCCESS')], 'CLOSED'), ['slop gate']);
  assert.equal(closed.violations.includes('state: CLOSED (must be OPEN)'), true);
  const conflict = evaluatePullRequest(pullRequest([run('slop gate', 'SUCCESS')], 'OPEN', 'CONFLICTING'), ['slop gate']);
  assert.equal(conflict.violations.includes('mergeable: CONFLICTING (must be MERGEABLE)'), true);
});

test('evaluatePullRequest rejects unknown mergeability and an empty rollup', () => {
  const result = evaluatePullRequest(pullRequest([], 'OPEN', 'UNKNOWN'), ['slop gate']);
  assert.equal(result.violations.includes('mergeable: UNKNOWN (must be MERGEABLE)'), true);
  assert.equal(result.violations.includes('checks: none reported'), true);
  assert.equal(result.violations.includes('required check slop gate is missing'), true);
});

test('latestCheck uses the newest run for a duplicated check name', () => {
  const rollup = [
    run('slop gate', 'SUCCESS', 'COMPLETED', '2026-12-23T10:00:00Z'),
    run('slop gate', 'FAILURE', 'COMPLETED', '2026-12-23T11:00:00Z')
  ];
  assert.equal(latestCheck(rollup, 'slop gate').conclusion, 'FAILURE');
  assert.equal(evaluatePullRequest(pullRequest(rollup), ['slop gate']).ok, false);
});

test('status contexts are evaluated through their state field', () => {
  const result = evaluatePullRequest(pullRequest([context('lint-and-format', 'SUCCESS')]), ['lint-and-format']);
  assert.equal(result.ok, true);
});

test('a missing required check fails even when every reported check is green', () => {
  const result = evaluatePullRequest(pullRequest([run('slop gate', 'SUCCESS')]), ['slop gate', 'guardrails fast']);
  assert.deepEqual(result.violations, ['required check guardrails fast is missing']);
});
