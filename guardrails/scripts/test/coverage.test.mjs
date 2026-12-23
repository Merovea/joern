import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateCoverage, findProjectClassDirs, parseJacocoXml, zipContainsClassFile } from '../coverage.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function jacocoXml(lineCovered, lineMissed, branchCovered = 8, branchMissed = 2) {
  return [
    '<report name="all">',
    '<package name="example">',
    `<counter type="LINE" missed="${lineMissed}" covered="${lineCovered}"/>`,
    `<counter type="BRANCH" missed="${branchMissed}" covered="${branchCovered}"/>`,
    '</package>',
    `<counter type="LINE" missed="${lineMissed}" covered="${lineCovered}"/>`,
    `<counter type="BRANCH" missed="${branchMissed}" covered="${branchCovered}"/>`,
    '</report>'
  ].join('');
}

test('parseJacocoXml reads totals and package counters', () => {
  const parsed = parseJacocoXml(jacocoXml(30, 10, 5, 5));
  assert.deepEqual(parsed.totals.LINE, { missed: 10, covered: 30 });
  assert.deepEqual(parsed.totals.BRANCH, { missed: 5, covered: 5 });
  assert.equal(parsed.packages.length, 1);
  assert.deepEqual(parsed.packages[0].counters.LINE, { missed: 10, covered: 30 });
});

test('evaluateCoverage enforces overall line and branch floors', () => {
  const thresholds = { coverage: { line: 90, branch: 80, groups: {} } };
  const result = evaluateCoverage(jacocoXml(30, 10, 5, 5), {}, thresholds);
  assert.equal(result.violations.includes('overall line coverage 75.0 below floor 90'), true);
  assert.equal(result.violations.includes('overall branch coverage 50.0 below floor 80'), true);
});

test('evaluateCoverage enforces per-project line floors and missing reports', () => {
  const thresholds = { coverage: { line: 50, branch: 40, groups: { c2cpg: { minLine: 80 }, console: { minLine: 10 } } } };
  const result = evaluateCoverage(jacocoXml(90, 10, 8, 2), { c2cpg: jacocoXml(50, 50, 8, 2) }, thresholds);
  assert.equal(result.violations.includes('project c2cpg line coverage 50.0 below floor 80'), true);
  assert.equal(result.violations.includes('missing JaCoCo project report for console'), true);
});

test('evaluateCoverage requires a written reason when minLine is zero', () => {
  const thresholds = {
    coverage: {
      line: 50,
      branch: 40,
      groups: {
        integrationTests: { minLine: 0 },
        linterRulesInput: { minLine: 0, reason: 'Fixture corpus covered through static glob floors.' }
      }
    }
  };
  const result = evaluateCoverage(jacocoXml(90, 10, 8, 2), {}, thresholds);
  assert.equal(result.violations.includes('coverage group integrationTests minLine 0 requires a written reason'), true);
  assert.equal(result.violations.some((item) => item.includes('linterRulesInput minLine 0 requires')), false);
});

test('findProjectClassDirs maps output names to project ids', () => {
  withTemp((directory) => {
    const classes = join(directory, 'target/out/jvm/scala-3.9.0/joerncli/classes/io/joern');
    mkdirSync(classes, { recursive: true });
    writeFileSync(join(classes, 'Example.class'), 'class');
    const empty = join(directory, 'target/out/jvm/scala-3.9.0/console/classes');
    mkdirSync(empty, { recursive: true });
    const inventory = {
      projects: [
        { id: 'joerncli', kind: 'sbt', providers: { scala: { path: 'joern-cli' } } },
        { id: 'console', kind: 'sbt', providers: { scala: { path: 'console' } } }
      ]
    };
    const found = findProjectClassDirs(directory, inventory);
    assert.equal(found.has('joerncli'), true);
    assert.equal(found.get('joerncli').length, 1);
    assert.equal(found.has('console'), false);
  });
});

test('findProjectClassDirs maps unmapped outputs to other', () => {
  withTemp((directory) => {
    const classes = join(directory, 'target/out/jvm/scala-3.9.0/mystery-output/classes/example');
    mkdirSync(classes, { recursive: true });
    writeFileSync(join(classes, 'Example.class'), 'class');
    const inventory = { projects: [{ id: 'joerncli', kind: 'sbt', providers: { scala: { path: 'joern-cli' } } }] };
    const found = findProjectClassDirs(directory, inventory);
    assert.equal(found.has('other'), true);
    assert.equal(found.get('other')[0].includes('mystery-output'), true);
  });
});

test('evaluateCoverage records the other group and requires a written reason', () => {
  const withoutReason = { coverage: { line: 50, branch: 40, groups: { other: { minLine: 0 } } } };
  const missing = evaluateCoverage(jacocoXml(90, 10, 8, 2), { other: jacocoXml(50, 50, 8, 2) }, withoutReason);
  assert.equal(missing.violations.includes('coverage group other minLine 0 requires a written reason'), true);
  const withReason = { coverage: { line: 50, branch: 40, groups: { other: { minLine: 0, reason: 'Unmapped fixture output is reported without a product floor.' } } } };
  const recorded = evaluateCoverage(jacocoXml(90, 10, 8, 2), { other: jacocoXml(50, 50, 8, 2) }, withReason);
  assert.deepEqual(recorded.violations, []);
  assert.equal(recorded.summary.groups.other.line, 50);
});

test('findProjectClassDirs discovers cached classes.sbtdir.zip archives', () => {
  withTemp((directory) => {
    const output = join(directory, 'target/out/jvm/scala-3.9.0/c2cpg');
    mkdirSync(output, { recursive: true });
    copyRel(directory, ['joern-cli/frontends/jimple2cpg/src/test/resources/unpacking/HelloWorld.jar']);
    writeFileSync(join(output, 'classes.sbtdir.zip'), readFileSync(join(directory, 'joern-cli/frontends/jimple2cpg/src/test/resources/unpacking/HelloWorld.jar')));
    const inventory = { projects: [{ id: 'c2cpg', kind: 'sbt', providers: { scala: { path: 'joern-cli/frontends/c2cpg' } } }] };
    const found = findProjectClassDirs(directory, inventory);
    assert.equal(found.has('c2cpg'), true);
    assert.equal(found.get('c2cpg')[0].endsWith('classes.sbtdir.zip'), true);
    assert.equal(zipContainsClassFile(join(output, 'classes.sbtdir.zip')), true);
  });
});

test('findProjectClassDirs follows symlinked output directories', () => {
  withTemp((directory) => {
    const realOutput = join(directory, 'real-output');
    mkdirSync(realOutput, { recursive: true });
    copyRel(directory, ['joern-cli/frontends/jimple2cpg/src/test/resources/unpacking/HelloWorld.jar']);
    writeFileSync(join(realOutput, 'classes.sbtdir.zip'), readFileSync(join(directory, 'joern-cli/frontends/jimple2cpg/src/test/resources/unpacking/HelloWorld.jar')));
    const scalaOut = join(directory, 'target/out/jvm/scala-3.9.0');
    mkdirSync(scalaOut, { recursive: true });
    symlinkSync(realOutput, join(scalaOut, 'c2cpg'), process.platform === 'win32' ? 'junction' : 'dir');
    const inventory = { projects: [{ id: 'c2cpg', kind: 'sbt', providers: { scala: { path: 'joern-cli/frontends/c2cpg' } } }] };
    const found = findProjectClassDirs(directory, inventory);
    assert.equal(found.has('c2cpg'), true);
    assert.equal(found.get('c2cpg')[0].endsWith('classes.sbtdir.zip'), true);
  });
});

test('zipContainsClassFile rejects archives without class entries', () => {
  withTemp((directory) => {
    const path = join(directory, 'empty.zip');
    writeFileSync(path, Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    assert.equal(zipContainsClassFile(path), false);
  });
});
