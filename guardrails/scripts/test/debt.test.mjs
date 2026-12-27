import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson, runProcess, writeJson } from '../lib.mjs';
import { checkDebt, observedDebt } from '../check-debt.mjs';
import { copyRel, withTemp } from './helpers.mjs';
import { gitCommit, initCandidateRepo } from './differential-fixtures.mjs';

const LAZY_BLOCKS = 'joern-cli/frontends/kotlin2cpg/src/test/scala/io/joern/kotlin2cpg/querying/LazyBlocksTests.scala';
const THRESHOLDS_REL = 'guardrails/thresholds.json';
const INVENTORY_REL = 'guardrails/inventory.json';

function copyDebtFixture(directory) {
  copyRel(directory, [INVENTORY_REL, THRESHOLDS_REL, LAZY_BLOCKS]);
}

test('checkDebt reports repository open debt entries with metadata and writes deterministic summary', () => {
  const result = checkDebt(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.open, 2);
  assert.equal(result.maxOpenDebt, 2);
  assert.deepEqual(result.entries, ['cli-known-uncovered:joern-cpg2scpg', `zero-case-test-file:${LAZY_BLOCKS}`]);
  assert.deepEqual(observedDebt(ROOT).map((entry) => entry.id), result.entries);
  const cli = runProcess(process.execPath, ['guardrails/scripts/check-debt.mjs'], { cwd: ROOT, timeoutMs: 120000 });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout.trim(), 'debt: 2 open entries, max 2');
  const summary = readJson(ROOT, 'guardrails/reports/debt/summary.json');
  assert.equal(summary.version, 1);
  assert.equal(summary.status, 'passed');
  assert.equal(summary.open, 2);
  assert.equal(summary.maxOpenDebt, 2);
  assert.deepEqual(summary.entries, result.entries);
  assert.deepEqual(summary.violations, []);
});

test('checkDebt rejects missing or invalid owner and resolution metadata for all debt kinds', () => {
  withTemp((directory) => {
    copyDebtFixture(directory);
    const inventoryPath = join(directory, INVENTORY_REL);
    const thresholdsPath = join(directory, THRESHOLDS_REL);
    const inventory = readJson(directory, INVENTORY_REL);
    inventory.cliKnownUncovered[0].owner = '';
    writeJson(directory, INVENTORY_REL, inventory);
    assert.equal(checkDebt(directory).violations.includes('debt entry cli-known-uncovered:joern-cpg2scpg metadata invalid'), true);
    inventory.cliKnownUncovered[0].owner = 'CLI guardrail maintainer';
    inventory.cliKnownUncovered[0].resolution = 'short';
    writeJson(directory, INVENTORY_REL, inventory);
    assert.equal(checkDebt(directory).violations.includes('debt entry cli-known-uncovered:joern-cpg2scpg metadata invalid'), true);
    inventory.cliKnownUncovered[0].resolution = 'Add a staged CLI probe after bin/cpg-2-scpg maps to an executable, remove this cliKnownUncovered entry, and lower thresholds.debt.maxOpenDebt.';
    inventory.querydb.knownUntested = [{ scanner: 'querydb/src/main/scala/io/joern/scanners/c/Demo.scala', reason: 'Not yet covered by a scanner test.' }];
    writeJson(directory, INVENTORY_REL, inventory);
    assert.equal(checkDebt(directory).violations.includes('debt entry querydb-known-untested:querydb/src/main/scala/io/joern/scanners/c/Demo.scala metadata invalid'), true);
    const thresholds = readJson(directory, THRESHOLDS_REL);
    delete thresholds.testFiles[LAZY_BLOCKS].owner;
    writeJson(directory, THRESHOLDS_REL, thresholds);
    const result = checkDebt(directory);
    assert.equal(result.violations.includes(`debt entry zero-case-test-file:${LAZY_BLOCKS} metadata invalid`), true);
    assert.equal(result.violations.some((entry) => entry.includes('metadata invalid')), true);
    writeFileSync(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');
  });
});

test('checkDebt rejects missing test source, malformed thresholds.debt and open count mismatch', () => {
  withTemp((directory) => {
    copyDebtFixture(directory);
    const thresholds = readJson(directory, THRESHOLDS_REL);
    thresholds.debt.maxOpenDebt = 1;
    writeJson(directory, THRESHOLDS_REL, thresholds);
    assert.equal(checkDebt(directory).violations.includes('debt open entries 2 differ from thresholds.debt.maxOpenDebt 1'), true);
    thresholds.debt.maxOpenDebt = 'two';
    writeJson(directory, THRESHOLDS_REL, thresholds);
    assert.equal(checkDebt(directory).violations.includes('debt thresholds.debt.maxOpenDebt must be non-negative integer'), true);
    delete thresholds.debt;
    writeJson(directory, THRESHOLDS_REL, thresholds);
    assert.equal(checkDebt(directory).violations.includes('debt thresholds.debt.maxOpenDebt must be non-negative integer'), true);
    thresholds.debt = { maxOpenDebt: 2 };
    writeJson(directory, THRESHOLDS_REL, thresholds);
    rmSync(join(directory, LAZY_BLOCKS));
    const missing = checkDebt(directory);
    assert.equal(missing.violations.includes(`debt source test file missing ${LAZY_BLOCKS}`), true);
    assert.equal(missing.open, 2);
  });
});

test('checkDebt enforces burn-down lowering and rejects new debt count growth', () => {
  withTemp((directory) => {
    copyDebtFixture(directory);
    const inventory = readJson(directory, INVENTORY_REL);
    inventory.cliKnownUncovered = [];
    writeJson(directory, INVENTORY_REL, inventory);
    const thresholds = readJson(directory, THRESHOLDS_REL);
    assert.equal(checkDebt(directory).violations.includes('debt open entries 1 differ from thresholds.debt.maxOpenDebt 2'), true);
    thresholds.debt.maxOpenDebt = 1;
    writeJson(directory, THRESHOLDS_REL, thresholds);
    assert.deepEqual(checkDebt(directory).violations, []);
    thresholds.testFiles['src/NewZeroTests.scala'] = {
      minCases: 0,
      reason: 'New zero case entry with written reason.',
      owner: 'New test owner',
      resolution: 'Add real cases or remove the placeholder and lower maxOpenDebt.'
    };
    writeJson(directory, THRESHOLDS_REL, thresholds);
    mkdirSync(join(directory, 'src'), { recursive: true });
    writeFileSync(join(directory, 'src/NewZeroTests.scala'), 'class NewZeroTests\n', 'utf8');
    assert.equal(checkDebt(directory).violations.includes('debt open entries 2 differ from thresholds.debt.maxOpenDebt 1'), true);
  });
});

test('checkDebt ratchets maxOpenDebt against base and skips absent base debt field', () => {
  withTemp((directory) => {
    copyDebtFixture(directory);
    const thresholdsPath = join(directory, THRESHOLDS_REL);
    const current = readJson(directory, THRESHOLDS_REL);
    const base = structuredClone(current);
    delete base.debt;
    writeJson(directory, THRESHOLDS_REL, base);
    initCandidateRepo(directory);
    writeJson(directory, THRESHOLDS_REL, current);
    assert.deepEqual(checkDebt(directory, { baseRef: 'HEAD' }).violations, []);
    gitCommit(directory, 'add debt counter');
    const raised = structuredClone(current);
    raised.debt.maxOpenDebt = 3;
    writeJson(directory, THRESHOLDS_REL, raised);
    assert.equal(checkDebt(directory, { baseRef: 'HEAD' }).violations.includes('debt maxOpenDebt raised against base from 2 to 3'), true);
    const removed = structuredClone(current);
    delete removed.debt;
    writeJson(directory, THRESHOLDS_REL, removed);
    assert.equal(checkDebt(directory, { baseRef: 'HEAD' }).violations.includes('debt maxOpenDebt removed against base'), true);
    assert.equal(checkDebt(directory, { baseRef: 'missing-ref' }).violations.includes('debt base ref missing-ref is not available'), true);
    const cliFailure = runProcess(process.execPath, ['guardrails/scripts/check-debt.mjs'], {
      cwd: ROOT,
      timeoutMs: 120000,
      env: { ...process.env, GUARDRAILS_BASE_REF: 'missing-ref' }
    });
    assert.equal(cliFailure.status, 1);
    assert.equal(cliFailure.stderr.includes('debt base ref missing-ref is not available'), true);
    writeFileSync(thresholdsPath, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
  });
});
