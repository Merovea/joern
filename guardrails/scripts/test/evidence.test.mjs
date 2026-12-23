import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkEvidence } from '../check-all.mjs';
import { evaluateEvidence } from '../run-evidence.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function xml(name, tests, failures = 0, errors = 0) {
  return `<testsuite name="${name}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="0"></testsuite>`;
}

test('evaluateEvidence accepts executed suites with zero failures', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.A', 3) }], [{ class: 'io.joern.A' }]);
  assert.deepEqual(result.violations, []);
  assert.equal(result.suites.get('io.joern.A').tests, 3);
});

test('evaluateEvidence rejects a missing suite', () => {
  const result = evaluateEvidence([], [{ class: 'io.joern.Missing' }]);
  assert.deepEqual(result.violations, ['missing JUnit XML for evidence suite io.joern.Missing']);
});

test('evaluateEvidence rejects a suite that executed zero tests', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.ZeroTests', 0) }], [{ class: 'io.joern.ZeroTests' }]);
  assert.deepEqual(result.violations, ['evidence suite io.joern.ZeroTests executed zero tests']);
});

test('evaluateEvidence rejects failures and errors', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.Broken', 2, 1, 1) }], [{ class: 'io.joern.Broken' }]);
  assert.equal(result.violations.some((item) => item.includes('failures=1 errors=1')), true);
});

test('checkEvidence passes on repository manifest', () => {
  assert.deepEqual(checkEvidence(ROOT), []);
});

test('checkEvidence rejects duplicate suites and missing test paths', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/evidence.json']);
    const manifestPath = join(directory, 'guardrails/evidence.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.suites[1].id = manifest.suites[0].id;
    manifest.suites[0].testPath = 'missing/path/ExampleTests.scala';
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    const violations = checkEvidence(directory);
    assert.equal(violations.some((item) => item.includes('invalid or duplicate evidence suite')), true);
    assert.equal(violations.some((item) => item.includes('missing testPath missing/path/ExampleTests.scala')), true);
  });
});

test('evaluateEvidence aggregates reports from multiple modules', () => {
  const result = evaluateEvidence(
    [
      { rel: 'TEST-a.xml', xml: xml('io.joern.First', 1) },
      { rel: 'TEST-b.xml', xml: xml('io.joern.Second', 2) }
    ],
    [{ class: 'io.joern.First' }, { class: 'io.joern.Second' }]
  );
  assert.deepEqual(result.violations, []);
  assert.equal(result.suites.size, 2);
});
