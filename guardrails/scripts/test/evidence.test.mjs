import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkEvidence } from '../check-all.mjs';
import { clearEvidenceTargets, evaluateEvidence, evidenceCommands, runEvidence } from '../run-evidence.mjs';
import { sbtArgs } from '../sbt-test.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function xml(name, tests, failures = 0, errors = 0) {
  return `<testsuite name="${name}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="0"></testsuite>`;
}

test('evaluateEvidence accepts executed suites with zero failures', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.A', 3) }], [{ class: 'io.joern.A' }]);
  assert.deepEqual(result.violations, []);
  assert.equal(result.suites.get('io.joern.A').tests, 3);
  assert.equal(sbtArgs(['console/testOnly io.joern.console.FaultInjectionTests'], { uncached: true })[0], '-Dsbt.cache_test_result=false');
  assert.equal(sbtArgs(['console/testOnly io.joern.console.FaultInjectionTests']).includes('-Dsbt.cache_test_result=false'), false);
});

test('evaluateEvidence rejects a missing suite', () => {
  const result = evaluateEvidence([], [{ class: 'io.joern.Missing' }]);
  assert.deepEqual(result.violations, ['missing JUnit XML for evidence suite io.joern.Missing']);
  withTemp((directory) => {
    const manifest = { suites: [{ class: 'io.joern.StaleTests', module: 'console', testOnly: '*StaleTests' }] };
    const reportDirectory = join(directory, 'target/out/jvm/console/test-reports');
    copyRel(directory, ['guardrails/evidence.json']);
    const targetFile = join(reportDirectory, 'TEST-io.joern.StaleTests.xml');
    writeFileSync(join(directory, 'guardrails/evidence.json'), JSON.stringify(manifest), 'utf8');
    mkdirSync(reportDirectory, { recursive: true });
    writeFileSync(targetFile, xml('io.joern.StaleTests', 1), 'utf8');
    const removed = clearEvidenceTargets(directory, manifest);
    assert.deepEqual(removed, ['target/out/jvm/console/test-reports/TEST-io.joern.StaleTests.xml']);
    assert.equal(existsSync(targetFile), false);
    const resultStale = runEvidence(directory, {
      commit: 'a'.repeat(40),
      runSbtCommands: () => ({ stdout: '', stderr: '', status: 0, missing: false, timedOut: false })
    });
    assert.equal(resultStale.violations.includes('missing JUnit XML for evidence suite io.joern.StaleTests'), true);
    assert.equal(evidenceCommands({ suites: [{ module: 'console', class: 'io.joern.ConsoleTests' }] })[0], 'console/testOnly io.joern.ConsoleTests');
  });
});

test('evaluateEvidence rejects a suite that executed zero tests', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.ZeroTests', 0) }], [{ class: 'io.joern.ZeroTests' }]);
  assert.deepEqual(result.violations, ['evidence suite io.joern.ZeroTests executed zero tests']);
});

test('evaluateEvidence rejects failures and errors', () => {
  const result = evaluateEvidence([{ rel: 'TEST-a.xml', xml: xml('io.joern.Broken', 2, 1, 1) }], [{ class: 'io.joern.Broken' }]);
  assert.equal(result.violations.some((item) => item.includes('failures=1 errors=1')), true);
  assert.equal(sbtArgs(['console/testOnly io.joern.console.FaultInjectionTests'], { uncached: true })[0], '-Dsbt.cache_test_result=false');
});

test('checkEvidence passes on repository manifest', () => {
  assert.deepEqual(checkEvidence(ROOT), []);
  const manifest = JSON.parse(readFileSync(join(ROOT, 'guardrails/evidence.json'), 'utf8'));
  assert.equal(evidenceCommands(manifest).every((command) => command.includes('testOnly io.') && !command.includes('*')), true);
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
    assert.equal(evidenceCommands(manifest).length, 13);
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
  withTemp((directory) => {
    const reportDirectory = join(directory, 'target/out/jvm/console/test-reports');
    mkdirSync(reportDirectory, { recursive: true });
    const targetFile = join(reportDirectory, 'TEST-io.joern.First.xml');
    writeFileSync(targetFile, xml('io.joern.First', 1), 'utf8');
    writeFileSync(join(directory, 'guardrails-evidence.json'), '{}', 'utf8');
    const manifest = { suites: [{ class: 'io.joern.First', module: 'console' }] };
    copyRel(directory, ['guardrails/evidence.json']);
    writeFileSync(join(directory, 'guardrails/evidence.json'), JSON.stringify(manifest), 'utf8');
    const cleared = clearEvidenceTargets(directory, manifest);
    assert.equal(cleared.length, 1);
    assert.equal(existsSync(targetFile), false);
    writeFileSync(targetFile, xml('io.joern.First', 1), 'utf8');
    const evaluated = evaluateEvidence(evidenceReports(directory), manifest.suites);
    assert.deepEqual(evaluated.violations, []);
  });
});

function evidenceReports(directory) {
  const reportDirectory = join(directory, 'target/out/jvm/console/test-reports');
  return [{ rel: 'TEST-io.joern.First.xml', xml: readFileSync(join(reportDirectory, 'TEST-io.joern.First.xml'), 'utf8') }];
}
