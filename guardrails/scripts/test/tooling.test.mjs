import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { checkTooling } from '../check-tooling.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const required = [
  'build.sbt',
  'project/build.properties',
  'project/Projects.scala',
  'project/GuardrailCoveragePlugin.scala',
  '.scalafmt.conf',
  'package.json',
  'package-lock.json',
  'guardrails/scripts/coverage/jacoco.json',
  'guardrails/scripts/tlc.json',
  'guardrails/port-bar.json',
  'slopbuster.config.json',
  '.github/workflows/guardrails.yml',
  '.github/workflows/guardrails-deep.yml',
  '.github/workflows/pr.yml'
];

test('checkTooling passes on the repository tooling', () => {
  assert.deepEqual(checkTooling(ROOT).violations, []);
});

test('checkTooling reports missing tooling files', () => {
  withTemp((directory) => {
    const result = checkTooling(directory);
    assert.equal(result.violations.includes('missing required tooling file build.sbt'), true);
    assert.equal(result.violations.includes('missing slopbuster.config.json'), true);
  });
});

test('checkTooling rejects mismatched pins and workflow permissions', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    writeFileSync(join(directory, 'project/build.properties'), 'sbt.version=1.10.0\n', 'utf8');
    const workflowPath = join(directory, '.github/workflows/guardrails.yml');
    const workflow = readFileSync(workflowPath, 'utf8').replace('permissions:\n  contents: read', 'permissions:\n  contents: write');
    writeFileSync(workflowPath, workflow, 'utf8');
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    const deep = readFileSync(deepPath, 'utf8').replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n  issues: write');
    writeFileSync(deepPath, deep, 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.some((item) => item.includes('sbt.version is not pinned')), true);
    assert.equal(result.violations.some((item) => item.includes('must grant only contents: read')), true);
    assert.equal(result.violations.some((item) => item.includes('.github/workflows/guardrails-deep.yml must grant only contents: read')), true);
  });
});

test('checkTooling rejects unpinned deep workflow actions and port-bar drift', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const deepPath = join(directory, '.github/workflows/guardrails-deep.yml');
    const deep = readFileSync(deepPath, 'utf8').replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@main');
    writeFileSync(deepPath, deep, 'utf8');
    const barPath = join(directory, 'guardrails/port-bar.json');
    const bar = JSON.parse(readFileSync(barPath, 'utf8'));
    bar.neutralChecks.push('extra neutral');
    bar.deepLanes.push('missing deep lane');
    writeFileSync(barPath, JSON.stringify(bar, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory);
    assert.equal(result.violations.some((item) => item.includes('.github/workflows/guardrails-deep.yml action is not pinned')), true);
    assert.equal(result.violations.some((item) => item.includes('neutralChecks must equal guardrails.yml job display names')), true);
    assert.equal(result.violations.some((item) => item.includes('deep lane not emitted by guardrails-deep.yml: missing deep lane')), true);
  });
});

test('checkTooling base-ref ratchet rejects lowered minScore and removed required checks', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const configPath = join(directory, 'slopbuster.config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.minScore = 10;
    config.requiredChecks = config.requiredChecks.filter((name) => name !== 'slop gate');
    config.assurance.mutation.evidence = config.assurance.mutation.evidence.filter((entry) => entry !== 'guardrails/scripts/sbt-test.mjs');
    config.pipeline.dst.evidence = config.pipeline.dst.evidence.filter((entry) => entry !== 'guardrails/dst/README.md');
    config.pipeline.model.check = config.pipeline.model.check.filter((entry) => entry !== '--static');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const barPath = join(directory, 'guardrails/port-bar.json');
    const bar = JSON.parse(readFileSync(barPath, 'utf8'));
    bar.neutralChecks = bar.neutralChecks.filter((name) => name !== 'guardrails mutation');
    writeFileSync(barPath, JSON.stringify(bar, null, 2) + '\n', 'utf8');
    const result = checkTooling(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('slopbuster minScore lowered against base'), true);
    assert.equal(result.violations.includes('required check removed against base: slop gate'), true);
    assert.equal(result.violations.includes('assurance lane mutation evidence removed against base: guardrails/scripts/sbt-test.mjs'), true);
    assert.equal(result.violations.includes('pipeline capability dst evidence removed against base: guardrails/dst/README.md'), true);
    assert.equal(result.violations.includes('pipeline capability model check argv removed against base: --static'), true);
    assert.equal(result.violations.includes('port-bar neutralChecks changed against base'), true);
  });
});

test('checkTooling rejects an unavailable base ref', () => {
  withTemp((directory) => {
    copyRel(directory, required);
    const result = checkTooling(directory, { baseRef: 'missing-ref' });
    assert.equal(result.violations.includes('base ref missing-ref is not available'), true);
  });
});
