import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkDst } from '../check-dst.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const files = [
  'guardrails/dst',
  'guardrails/thresholds.json',
  'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala',
  'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala',
  'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala'
];

test('checkDst passes on repository config and simulation seams', () => {
  assert.deepEqual(checkDst(ROOT).violations, []);
});

test('checkDst rejects fewer seeds than the floor', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.seeds = [1];
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.some((item) => item.includes('dst smoke seeds below floor 4')), true);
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
    assert.equal(result.violations.includes('DataflowEngineSimulationTests missing nightly env consumer'), true);
  });
});

test('checkDst rejects unknown rule and fault references', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/dst/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].rules.push('unknown-rule');
    config.scenarios[0].faults.push('unknown-fault');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkDst(directory);
    assert.equal(result.violations.some((item) => item.includes('references unknown rules')), true);
    assert.equal(result.violations.some((item) => item.includes('references unknown faults')), true);
  });
});
