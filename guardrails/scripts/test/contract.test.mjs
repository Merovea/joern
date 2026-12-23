import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson } from '../lib.mjs';
import { checkContract } from '../check-contract.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function fixtureFiles() {
  const config = readJson(ROOT, 'guardrails/contracts/behavior/config.json');
  return [
    'build.sbt',
    'guardrails/contracts',
    'guardrails/inventory.json',
    'guardrails/scripts/check_cli_contract.py',
    'testDistro.py',
    'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala',
    ...config.fixtures.map((fixture) => fixture.providers.scala.testPath)
  ];
}

test('checkContract passes on repository contracts and snapshots', () => {
  assert.deepEqual(checkContract(ROOT).violations, []);
});

test('checkContract rejects an unsorted snapshot query result', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const snapshotPath = join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json');
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    snapshot.queryResults.methods = ['z', 'a'];
    writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.some((item) => item.includes('snapshot c2cpg queryResults.methods must be sorted string array')), true);
  });
});

test('checkContract rejects cpgVersion drift and missing CLI owner', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const schemaPath = join(directory, 'guardrails/contracts/cpg-schema.json');
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    schema.cpgVersion = '0.0.0';
    writeFileSync(schemaPath, JSON.stringify(schema, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.some((item) => item.includes('cpgVersion') && item.includes('differs from build.sbt')), true);
  });
});

test('checkContract rejects unsorted or malformed dataflow flows', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const snapshotPath = join(directory, 'guardrails/contracts/behavior/snapshots/javasrc2cpg.json');
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    snapshot.dataflowFlows = [['sink', 'source'], ['only-one']];
    writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.some((item) => item.includes('dataflowFlows must be sorted unique non-empty string arrays')), true);
  });
});

test('checkContract rejects excluded frontends beyond ghidra2cpg', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const configPath = join(directory, 'guardrails/contracts/behavior/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.excluded.push({ frontend: 'c2cpg', reason: 'Bypass the behavior snapshot for the C frontend.' });
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.some((item) => item.includes('must not bypass frontend "c2cpg"')), true);
  });
});
