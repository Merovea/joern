import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkDst } from '../check-dst.mjs';
import { evaluateDstNightly, runDstNightly } from '../run-dst-nightly.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const files = [
  'guardrails/dst',
  'guardrails/thresholds.json',
  'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala',
  'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala',
  'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala'
];

function suiteXml(name, tests = 1, failures = 0) {
  return `<testsuites><testsuite name="${name}" tests="${tests}" failures="${failures}" errors="0" skipped="0"></testsuite></testsuites>`;
}

function writeMarker(directory, scenario, overrides = {}) {
  const marker = {
    version: 1,
    lane: 'dst',
    scenario: scenario.id,
    mode: 'nightly',
    scenarioSeeds: scenario.usesSeeds ? [11, 12, 13, 14, 15, 16, 17, 18] : [],
    rules: [...scenario.rules].sort(),
    faults: [...scenario.faults].sort(),
    ...overrides
  };
  const path = join(directory, 'guardrails/reports/dst/runtime', `${scenario.id}.json`);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(marker, null, 2) + '\n', 'utf8');
}

test('checkDst passes on repository config and simulation seams', () => {
  const result = checkDst(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.coverage.covered, 7);
  assert.equal(result.coverage.total, 7);
  assert.equal(result.coverage.score, 100);
});

test('checkDst rejects fewer seeds than the floor', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.seeds = [1];
    config.nightlySeeds = [1];
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.some((item) => item.includes('dst seeds length 1 below floor 4')), true);
    assert.equal(result.violations.some((item) => item.includes('dst nightlySeeds length 1 below floor 8')), true);
  });
});

test('checkDst rejects a missing scheduler seam and nightly env consumer', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const enginePath = join(directory, 'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala');
    writeFileSync(enginePath, readFileSync(enginePath, 'utf8').replaceAll('TaskExecutionScheduler', 'Executor'), 'utf8');
    const testPath = join(directory, 'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala');
    writeFileSync(testPath, readFileSync(testPath, 'utf8').replaceAll('GUARDRAILS_DST_NIGHTLY', 'OTHER_ENV'), 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.includes('Engine.scala missing TaskExecutionScheduler seam'), true);
    assert.equal(result.violations.includes('dst scenario dataflow-engine-scheduler testPath missing nightly env consumer'), true);
  });
});

test('checkDst rejects unknown and duplicate rule and fault references', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].rules.push('flow-equals-baseline');
    config.scenarios[0].faults.push('clock-jump');
    config.scenarios[0].rules.push('unknown-rule');
    config.scenarios[0].faults.push('unknown-fault');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.some((item) => item.includes('references unknown rules')), true);
    assert.equal(result.violations.some((item) => item.includes('references unknown faults')), true);
    assert.equal(result.violations.includes('dst scenario dataflow-engine-scheduler has duplicate rules'), true);
    assert.equal(result.violations.includes('dst scenario dataflow-engine-scheduler has duplicate faults'), true);
  });
});

test('checkDst flags a configured rule not referenced by any scenario', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.rules.push({ id: 'unused-rule', description: 'Unused rule must reduce coverage.' });
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.coverage.uncovered.includes('rule:unused-rule'), true);
    assert.equal(result.violations.some((item) => item.includes('dst coverage') && item.includes('below floor 100')), true);
  });
});

test('evaluateDstNightly validates markers and JUnit suites then writes passing coverage', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/dst/config.json'), 'utf8'));
    for (const scenario of config.scenarios) writeMarker(directory, scenario);
    const reports = config.scenarios.map((scenario) => ({ rel: 'TEST.xml', xml: suiteXml(scenario.providers.scala.suiteClass) }));
    const result = evaluateDstNightly(directory, config, { dst: { minCoverage: 100 } }, { reports });
    assert.deepEqual(result.violations, []);
    assert.equal(result.report.status, 'passed');
    assert.equal(result.report.coverage, 100);
    assert.equal(result.report.rules.covered, 4);
    assert.equal(result.report.faults.covered, 3);
    assert.equal(result.report.scenarios.length, 2);
  });
});

test('evaluateDstNightly reports missing markers with empty scenario rows and failing coverage', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/dst/config.json'), 'utf8'));
    writeMarker(directory, config.scenarios.find((entry) => entry.id === 'artifact-network'), { mode: 'smoke', scenarioSeeds: [1] });
    const reports = config.scenarios.map((entry) => ({ rel: 'TEST.xml', xml: suiteXml(entry.providers.scala.suiteClass) }));
    const result = evaluateDstNightly(directory, config, { dst: { minCoverage: 100 } }, { reports });
    assert.equal(result.report.status, 'failed');
    assert.equal(result.report.coverage, 0);
    const row = result.report.scenarios.find((entry) => entry.id === 'artifact-network');
    assert.equal(row.status, 'failed');
    assert.deepEqual(row.seeds, []);
    assert.deepEqual(row.rules, []);
    assert.deepEqual(row.faults, []);
    assert.equal(result.violations.some((item) => item.includes('not in nightly mode')), true);
  });
});

test('checkDst uses raised thresholds.dst floors', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.dst.minSeeds = 5;
    thresholds.dst.minNightlySeeds = 9;
    thresholds.dst.minScenarios = 3;
    thresholds.dst.minRules = 5;
    thresholds.dst.minFaults = 4;
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.includes('dst seeds length 4 below floor 5'), true);
    assert.equal(result.violations.includes('dst nightlySeeds length 8 below floor 9'), true);
    assert.equal(result.violations.includes('dst scenarios 2 below floor 3'), true);
    assert.equal(result.violations.includes('dst rules 4 below floor 5'), true);
    assert.equal(result.violations.includes('dst faults 3 below floor 4'), true);
  });
});

test('checkDst does not count rules or faults from invalid scenarios', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].rules.push('unknown-rule');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.coverage.covered, 2);
    assert.equal(result.coverage.total, 7);
    assert.equal(result.coverage.uncovered.includes('rule:flow-equals-baseline'), true);
    assert.equal(result.coverage.uncovered.includes('fault:clock-jump'), true);
    assert.equal(result.violations.some((item) => item.includes('dst coverage') && item.includes('below floor 100')), true);
  });
});

test('evaluateDstNightly clears failed rows when a valid marker has a failing JUnit suite', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/dst/config.json'), 'utf8'));
    for (const scenario of config.scenarios) writeMarker(directory, scenario);
    const reports = config.scenarios.map((scenario) => ({ rel: 'TEST.xml', xml: suiteXml(scenario.providers.scala.suiteClass) }));
    const artifact = config.scenarios.find((entry) => entry.id === 'artifact-network');
    reports[config.scenarios.indexOf(artifact)] = { rel: 'TEST.xml', xml: suiteXml(artifact.providers.scala.suiteClass, 1, 1) };
    const result = evaluateDstNightly(directory, config, { dst: { minCoverage: 100 } }, { reports });
    const row = result.report.scenarios.find((entry) => entry.id === 'artifact-network');
    assert.equal(row.status, 'failed');
    assert.deepEqual(row.seeds, []);
    assert.deepEqual(row.rules, []);
    assert.deepEqual(row.faults, []);
    assert.equal(result.report.rules.covered, 3);
    assert.equal(result.report.faults.covered, 2);
    assert.equal(result.report.coverage, 71.4);
  });
});

test('runDstNightly writes failed summaries when sbt is missing or times out', () => {
  for (const [resultShape, expected] of [
    [{ missing: true, timedOut: false, status: null }, 'sbt command not found'],
    [{ missing: false, timedOut: true, status: null }, 'dst nightly sbt run timed out']
  ]) {
    withTemp((directory) => {
      copyRel(directory, ['guardrails/dst/config.json', 'guardrails/thresholds.json']);
      const result = runDstNightly(directory, { runSbt: () => resultShape });
      assert.equal(result.violations.includes(expected), true);
      const summary = JSON.parse(readFileSync(join(directory, 'guardrails/reports/dst/summary.json'), 'utf8'));
      assert.equal(summary.status, 'failed');
      assert.equal(summary.mode, 'nightly');
      assert.equal(summary.scenarios.length, 2);
    });
  }
});
