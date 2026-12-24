import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateBranchProtection, evaluatePullRequest, latestCheck, mergeGate } from '../merge-gate.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';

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

test('evaluateBranchProtection compares context sets and supports checks arrays', () => {
  const required = ['slop gate', 'guardrails fast'];
  const passing = evaluateBranchProtection({ required_status_checks: { contexts: ['guardrails fast', 'slop gate'] } }, required);
  assert.equal(passing.ok, true);
  assert.deepEqual(passing.violations, []);
  const fromChecks = evaluateBranchProtection(
    { required_status_checks: { checks: [{ context: 'slop gate' }, { context: 'guardrails fast' }] } },
    required
  );
  assert.equal(fromChecks.ok, true);
  const missing = evaluateBranchProtection({ required_status_checks: { contexts: ['slop gate'] } }, required);
  assert.equal(missing.violations.includes('branch protection missing required check guardrails fast'), true);
  const extra = evaluateBranchProtection({ required_status_checks: { contexts: ['slop gate', 'guardrails fast', 'extra'] } }, required);
  assert.equal(extra.violations.includes('branch protection has extra required check extra'), true);
  const absent = evaluateBranchProtection({}, required);
  assert.equal(absent.violations.includes('branch protection missing required_status_checks contexts'), true);
  const malformed = evaluateBranchProtection({ required_status_checks: { checks: [{ context: 'slop gate' }, { context: 5 }] } }, required);
  assert.equal(malformed.violations.includes('branch protection missing required_status_checks contexts'), true);
});

function protectionResponse(required) {
  return { required_status_checks: { contexts: [...required] } };
}

test('mergeGate verifies baseRefName branch protection through injected gh responses', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'slopbuster.config.json'), 'utf8'));
  const required = config.requiredChecks;
  const calls = [];
  const fakeRun = (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'pr') {
      const pull = { ...pullRequest(required.map((name) => run(name, 'SUCCESS'))), baseRefName: 'master' };
      return { status: 0, stdout: JSON.stringify(pull), stderr: '', missing: false };
    }
    if (args[0] === 'repo') return { status: 0, stdout: JSON.stringify({ nameWithOwner: 'Merovea/joern' }), stderr: '', missing: false };
    if (args[0] === 'api') {
      assert.equal(args[1], 'repos/Merovea/joern/branches/master/protection');
      return { status: 0, stdout: JSON.stringify(protectionResponse(required)), stderr: '', missing: false };
    }
    return { status: 1, stdout: '', stderr: 'unexpected command', missing: false };
  };
  const result = mergeGate(ROOT, '7', { run: fakeRun });
  assert.equal(result.code, 0);
  assert.equal(result.violations.length, 0);
  assert.equal(calls[0].args.includes('number,title,state,url,mergeable,statusCheckRollup,baseRefName'), true);
  assert.equal(result.lines.some((line) => line.includes(`branch protection: ${required.length} required contexts match`)), true);
});

test('mergeGate fails closed when branch protection cannot be read', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'slopbuster.config.json'), 'utf8'));
  const required = config.requiredChecks;
  const fakeRun = (command, args) => {
    if (args[0] === 'pr') {
      return { status: 0, stdout: JSON.stringify({ ...pullRequest(required.map((name) => run(name, 'SUCCESS'))), baseRefName: 'master' }), stderr: '', missing: false };
    }
    if (args[0] === 'repo') return { status: 0, stdout: JSON.stringify({ nameWithOwner: 'Merovea/joern' }), stderr: '', missing: false };
    return { status: 1, stdout: '', stderr: 'Not Found', missing: false };
  };
  const result = mergeGate(ROOT, '7', { run: fakeRun });
  assert.equal(result.code, 2);
  assert.equal(result.violations.includes('cannot read branch protection: Not Found'), true);
});

test('mergeGate wraps repository lookup failures with the branch-protection error prefix', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'slopbuster.config.json'), 'utf8'));
  const required = config.requiredChecks;
  const fakeRun = (command, args) => {
    if (args[0] === 'pr') {
      return { status: 0, stdout: JSON.stringify({ ...pullRequest(required.map((name) => run(name, 'SUCCESS'))), baseRefName: 'master' }), stderr: '', missing: false };
    }
    return { status: 1, stdout: '', stderr: 'repo failed', missing: false };
  };
  const result = mergeGate(ROOT, '7', { run: fakeRun });
  assert.equal(result.code, 2);
  assert.equal(result.violations.includes('cannot read branch protection: repo failed'), true);
});
