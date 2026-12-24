import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkFuzz } from '../check-fuzz.mjs';
import { evaluateFuzzNightly, fuzzCommands, runFuzzNightly } from '../run-fuzz-nightly.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function copyFuzzFixture(directory) {
  copyRel(directory, ['guardrails/fuzz', 'guardrails/inventory.json', 'guardrails/thresholds.json']);
  const config = JSON.parse(readFileSync(join(directory, 'guardrails/fuzz/config.json'), 'utf8'));
  const testPaths = config.targets.map((target) => target.providers.scala.testPath);
  copyRel(directory, testPaths);
  const baselines = config.targets.flatMap((target) => target.providers.scala.validBaseline ?? []);
  copyRel(directory, baselines);
  copyRel(directory, ['joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/GuardrailFuzzSupport.scala']);
}

test('checkFuzz passes on repository config and corpus', () => {
  assert.deepEqual(checkFuzz(ROOT).violations, []);
});

test('fuzzCommands emits one testOnly command per target', () => {
  const commands = fuzzCommands(ROOT);
  assert.equal(commands.length, 13);
  assert.equal(commands.some((command) => command.startsWith('jimple2cpg/testOnly *GuardrailHostileBytecodeFuzzTests')), true);
});

test('checkFuzz rejects unknown corpus keys and oversized hostile entries', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const corpusPath = join(directory, 'guardrails/fuzz/corpus.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
    config.targets[0].corpusKeys.push('missing-key');
    config.targets[0].validKeys.push('hostile-only-key');
    corpus.hostile['hostile-only-key'] = ['hostile'];
    corpus.hostile.c2cpg.push('x'.repeat(config.maxInputBytes + 1));
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    writeFileSync(corpusPath, JSON.stringify(corpus, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('unknown corpus key missing-key')), true);
    assert.equal(result.violations.some((item) => item.includes('unknown corpus key hostile-only-key')), true);
    assert.equal(result.violations.some((item) => item.includes('exceeds maxInputBytes')), true);
  });
});

test('checkFuzz rejects inconsistent file extension metadata', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.targets[0].providers.scala.extension = '.wrong';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('testPath missing extension .wrong')), true);
  });
});

test('checkFuzz rejects invalid base64 corpus entries and oversized decoded blobs', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const corpusPath = join(directory, 'guardrails/fuzz/corpus.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
    corpus.hostile.jimple2cpg.push('not-base64');
    corpus.hostile.c2cpg.push(`base64:${Buffer.alloc(config.maxInputBytes + 1).toString('base64')}`);
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    writeFileSync(corpusPath, JSON.stringify(corpus, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('bytecode target jimple2cpg hostile key jimple2cpg entry must start with base64:')), true);
    assert.equal(result.violations.some((item) => item.includes('fuzz corpus.hostile.c2cpg exceeds maxInputBytes')), true);
  });
});

test('checkFuzz rejects a target input floor above supplied inputs', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.targets[0].minCpgInputs = 1000;
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('below minCpgInputs 1000')), true);
  });
});

test('checkFuzz rejects missing valid buckets and mismatched suiteClass paths', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.targets[0].validKeys = [];
    config.targets[0].providers.scala.suiteClass = 'io.joern.wrong.GuardrailHostileSourceFuzzTests';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('requires non-empty validKeys')), true);
    assert.equal(result.violations.some((item) => item.includes('testPath does not match suiteClass')), true);
  });
});

test('checkFuzz rejects unknown categories, invalid minCpgInputs, duplicate keys, and loses coverage for invalid targets', () => {
  withTemp((directory) => {
    copyFuzzFixture(directory);
    const configPath = join(directory, 'guardrails/fuzz/config.json');
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.frontends.push({ id: 'unknown2cpg', category: 'mystery' });
    delete config.targets[0].minCpgInputs;
    config.targets[1].corpusKeys.push(config.targets[1].corpusKeys[0]);
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const result = checkFuzz(directory);
    assert.equal(result.violations.some((item) => item.includes('frontend unknown2cpg unknown category mystery')), true);
    assert.equal(result.violations.some((item) => item.includes('minCpgInputs invalid')), true);
    assert.equal(result.violations.some((item) => item.includes('duplicate corpusKeys')), true);
    assert.equal(result.coverage.covered, 11);
    assert.equal(result.coverage.uncovered.includes('abap2cpg'), true);
    assert.equal(result.coverage.uncovered.includes('c2cpg'), true);
  });
});

function suiteXml(name, failures = 0) {
  return `<testsuites><testsuite name="${name}" tests="1" failures="${failures}" errors="0" skipped="0"></testsuite></testsuites>`;
}

function writeFuzzMarker(directory, target, overrides = {}) {
  const baseline = target.kind === 'bytecode' ? 2 : 0;
  const marker = {
    version: 1,
    lane: 'fuzz',
    frontend: target.frontend,
    kind: target.kind,
    nightly: true,
    seedCount: 12,
    casesPerSeed: 12,
    validInputs: 2,
    hostileInputs: target.kind === 'bytecode' ? 3 : 4,
    generatedInputs: 144,
    baselineInputs: baseline,
    totalInputs: 2 + (target.kind === 'bytecode' ? 3 : 4) + 144 + baseline,
    ...overrides
  };
  const path = join(directory, 'guardrails/reports/fuzz/runtime', `${target.frontend}.json`);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(marker, null, 2) + '\n', 'utf8');
}

test('evaluateFuzzNightly accepts complete runtime markers and exact JUnit suites', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/fuzz/config.json'), 'utf8'));
    const inventory = JSON.parse(readFileSync(join(ROOT, 'guardrails/inventory.json'), 'utf8'));
    const thresholds = JSON.parse(readFileSync(join(ROOT, 'guardrails/thresholds.json'), 'utf8'));
    for (const target of config.targets) writeFuzzMarker(directory, target);
    const reports = config.targets.map((target) => ({ rel: 'TEST.xml', xml: suiteXml(target.providers.scala.suiteClass) }));
    const result = evaluateFuzzNightly(directory, config, inventory, thresholds, { reports });
    assert.deepEqual(result.violations, []);
    assert.equal(result.report.status, 'passed');
    assert.equal(result.report.coverage, 100);
    assert.equal(result.report.coveredFrontends, 13);
    assert.equal(result.report.targets.length, 13);
  });
});

test('evaluateFuzzNightly fails closed on missing markers and marker count mismatch', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/fuzz/config.json'), 'utf8'));
    const inventory = JSON.parse(readFileSync(join(ROOT, 'guardrails/inventory.json'), 'utf8'));
    const thresholds = JSON.parse(readFileSync(join(ROOT, 'guardrails/thresholds.json'), 'utf8'));
    writeFuzzMarker(directory, config.targets[0], { frontend: 'wrong-frontend', generatedInputs: 143 });
    const reports = config.targets.map((target) => ({ rel: 'TEST.xml', xml: suiteXml(target.providers.scala.suiteClass) }));
    reports[0] = { rel: 'TEST.xml', xml: suiteXml('wrong.Suite') };
    const result = evaluateFuzzNightly(directory, config, inventory, thresholds, { reports });
    assert.equal(result.report.status, 'failed');
    assert.equal(result.report.coveredFrontends, 0);
    assert.equal(result.violations.some((item) => item.includes('identity mismatch')), true);
    assert.equal(result.violations.some((item) => item.includes('generatedInputs mismatch')), true);
    assert.equal(result.violations.some((item) => item.includes('missing fuzz runtime marker')), true);
    const missingRow = result.report.targets.find((row) => row.frontend === config.targets[1].frontend);
    assert.equal(missingRow.status, 'missing');
    assert.equal(missingRow.totalInputs, 0);
    assert.equal(missingRow.nightly, false);
  });
});

test('evaluateFuzzNightly zeroes failed rows with valid markers but missing or failing JUnit suites', () => {
  withTemp((directory) => {
    const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/fuzz/config.json'), 'utf8'));
    const inventory = JSON.parse(readFileSync(join(ROOT, 'guardrails/inventory.json'), 'utf8'));
    const thresholds = JSON.parse(readFileSync(join(ROOT, 'guardrails/thresholds.json'), 'utf8'));
    for (const target of config.targets) writeFuzzMarker(directory, target);
    const reports = config.targets.map((target) => ({ rel: 'TEST.xml', xml: suiteXml(target.providers.scala.suiteClass) }));
    reports[0] = { rel: 'TEST.xml', xml: suiteXml(config.targets[0].providers.scala.suiteClass, 1) };
    reports[1] = { rel: 'TEST.xml', xml: suiteXml('wrong.Suite') };
    const result = evaluateFuzzNightly(directory, config, inventory, thresholds, { reports });
    assert.equal(result.report.status, 'failed');
    for (const frontend of [config.targets[0].frontend, config.targets[1].frontend]) {
      const row = result.report.targets.find((entry) => entry.frontend === frontend);
      assert.equal(row.status, 'failed');
      assert.equal(row.totalInputs, 0);
      assert.equal(row.generatedInputs, 0);
      assert.equal(row.seedCount, 0);
      assert.equal(row.nightly, false);
    }
  });
});

test('runFuzzNightly writes failed summaries when sbt is missing or times out', () => {
  for (const [resultShape, expected] of [
    [{ missing: true, timedOut: false, status: null }, 'sbt command not found'],
    [{ missing: false, timedOut: true, status: null }, 'fuzz nightly sbt run timed out']
  ]) {
    withTemp((directory) => {
      copyRel(directory, ['guardrails/fuzz/config.json', 'guardrails/inventory.json', 'guardrails/thresholds.json']);
      const result = runFuzzNightly(directory, { runSbt: () => resultShape });
      assert.equal(result.violations.includes(expected), true);
      const summary = JSON.parse(readFileSync(join(directory, 'guardrails/reports/fuzz/summary.json'), 'utf8'));
      assert.equal(summary.status, 'failed');
      assert.equal(summary.mode, 'nightly');
      assert.equal(summary.targets.length, 13);
    });
  }
});
