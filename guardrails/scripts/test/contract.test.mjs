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
  const result = checkContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.behaviorCoverage.covered, 13);
  assert.equal(result.behaviorCoverage.total, 13);
  assert.equal(result.cliCoverage.covered, 21);
  assert.equal(result.cliCoverage.total, 22);
  assert.deepEqual(result.cliCoverage.uncovered, ['joern-cpg2scpg']);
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

test('checkContract rejects CLI probe parity mismatches in both directions', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const cliPath = join(directory, 'guardrails/contracts/behavior/cli.json');
    const cli = JSON.parse(readFileSync(cliPath, 'utf8'));
    cli.entries = cli.entries.filter((entry) => entry.binary !== 'joern');
    writeFileSync(cliPath, JSON.stringify(cli, null, 2) + '\n', 'utf8');
    const missingProbe = checkContract(directory);
    assert.equal(missingProbe.violations.includes('cli.json missing probe for inventory binary joern'), true);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.cli = inventory.cli.filter((entry) => entry.binary !== 'c2cpg');
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const missingInventory = checkContract(directory);
    assert.equal(missingInventory.violations.includes('cli.json probe binary missing from inventory cli: c2cpg'), true);
  });
});

test('checkContract rejects a probe for a known-uncovered binary and reports behavior debt', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const cliPath = join(directory, 'guardrails/contracts/behavior/cli.json');
    const cli = JSON.parse(readFileSync(cliPath, 'utf8'));
    cli.entries.push({ binary: 'joern-cpg2scpg', args: ['--help'], exitCode: 0, firstToken: 'joern' });
    cli.entries.sort((left, right) => (left.binary < right.binary ? -1 : left.binary > right.binary ? 1 : 0));
    writeFileSync(cliPath, JSON.stringify(cli, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.includes('cliKnownUncovered binary must not have cli.json probe: joern-cpg2scpg'), true);
  });
});

test('checkContract rejects duplicate CLI probe binaries', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const cliPath = join(directory, 'guardrails/contracts/behavior/cli.json');
    const cli = JSON.parse(readFileSync(cliPath, 'utf8'));
    cli.entries.splice(1, 0, { ...cli.entries[0] });
    writeFileSync(cliPath, JSON.stringify(cli, null, 2) + '\n', 'utf8');
    const result = checkContract(directory);
    assert.equal(result.violations.includes('cli.json has duplicate probe binaries'), true);
  });
});
