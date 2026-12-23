import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkFuzz } from '../check-fuzz.mjs';
import { fuzzCommands } from '../run-fuzz-nightly.mjs';
import { copyRel, withTemp } from './helpers.mjs';

function copyFuzzFixture(directory) {
  copyRel(directory, ['guardrails/fuzz', 'guardrails/inventory.json', 'guardrails/thresholds.json']);
  const config = JSON.parse(readFileSync(join(directory, 'guardrails/fuzz/config.json'), 'utf8'));
  const testPaths = config.targets.map((target) => target.providers.scala.testPath);
  copyRel(directory, testPaths);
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
