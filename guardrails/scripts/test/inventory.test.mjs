import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { checkInventory } from '../check-inventory.mjs';
import { copyRel, withTemp } from './helpers.mjs';

test('checkInventory passes against the repository floors', () => {
  assert.deepEqual(checkInventory(ROOT).violations, []);
});

test('checkInventory rejects missing project suites and test files in a sparse tree', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const result = checkInventory(directory);
    assert.equal(result.violations.some((item) => item.includes('project joerncli suites 0 below floor')), true);
    assert.equal(result.violations.some((item) => item.includes('thresholds.testFiles entry gone')), true);
    assert.equal(result.violations.some((item) => item.includes('missing governance file')), false);
  });
});

test('checkInventory rejects a missing test file entry in thresholds', () => {
  withTemp((directory) => {
    copyRel(directory, [
      'guardrails/inventory.json',
      'guardrails/thresholds.json',
      'guardrails/ontology.json',
      'project/Projects.scala',
      'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/OverlaysTests.scala'
    ]);
    const result = checkInventory(directory);
    assert.equal(result.violations.some((item) => item.includes('thresholds.testFiles entry gone:')), true);
  });
});

test('checkInventory base-ref ratchet rejects a lowered project floor', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.testProjects.joerncli.minSuites = 1;
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('thresholds.testProjects.joerncli.minSuites lowered from 7 to 1'), true);
  });
});

test('checkInventory ratchet rejects newly added debt and allows pruning', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.querydb.knownUntested.push({ scanner: 'querydb/src/main/scala/io/joern/scanners/c/NewScanner.scala', reason: 'Not yet covered by a scanner test.' });
    inventory.cliKnownUncovered.push({ binary: 'joern-unknown', reason: 'Temporary uncovered binary entry.' });
    inventory.cliKnownUncovered = inventory.cliKnownUncovered.filter((entry) => entry.binary !== 'joern-cpg2scpg');
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('guardrails/inventory.json added querydb.querydb/src/main/scala/io/joern/scanners/c/NewScanner.scala against base'), true);
    assert.equal(result.violations.includes('guardrails/inventory.json added cliKnownUncovered.joern-unknown against base'), true);
    assert.equal(result.violations.some((item) => item.includes('removed cliKnownUncovered')), false);
  });
});

test('checkInventory rejects missing coverage groups, missing reasons and unavailable base refs', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    delete thresholds.coverage.groups.c2cpg;
    delete thresholds.coverage.groups.other;
    thresholds.coverage.groups.integrationTests = { minLine: 0 };
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'missing-ref' });
    assert.equal(result.violations.includes('thresholds.coverage.groups missing project c2cpg'), true);
    assert.equal(result.violations.includes('thresholds.coverage.groups missing other'), true);
    assert.equal(result.violations.includes('coverage group integrationTests minLine 0 requires a written reason'), true);
    assert.equal(result.violations.includes('base ref missing-ref is not available'), true);
  });
});

test('checkInventory base-ref ratchet rejects removed frontends, closures and concepts', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.frontends = inventory.frontends.filter((frontend) => frontend.id !== 'x2cpg');
    inventory.closures = inventory.closures.filter((closure) => closure.artifact !== 'guardrails/evidence.json');
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const ontologyPath = join(directory, 'guardrails/ontology.json');
    const ontology = JSON.parse(readFileSync(ontologyPath, 'utf8'));
    ontology.concepts = ontology.concepts.filter((concept) => concept.id !== 'merge-gate');
    writeFileSync(ontologyPath, JSON.stringify(ontology, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('guardrails/inventory.json removed frontends.x2cpg against base'), true);
    assert.equal(result.violations.includes('guardrails/inventory.json removed closures.guardrails/evidence.json against base'), true);
    assert.equal(result.violations.includes('guardrails/ontology.json removed concepts.merge-gate against base'), true);
  });
});
