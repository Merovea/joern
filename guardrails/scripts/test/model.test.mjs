import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson } from '../lib.mjs';
import { checkModelStatic } from '../check-model.mjs';
import { generateModel } from '../model-template.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const tlaPath = 'guardrails/model/WorkspaceLifecycle.tla';

test('checkModelStatic passes for generated TLA+ and cfg', () => {
  assert.deepEqual(checkModelStatic(ROOT).violations, []);
});

test('checkModelStatic reports drift in generated files', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/statecharts/workspace-project.json', 'guardrails/model']);
    writeFileSync(join(directory, tlaPath), `${readFileSync(join(directory, tlaPath), 'utf8')}\n`, 'utf8');
    const result = checkModelStatic(directory);
    assert.equal(result.violations.includes(`${tlaPath} differs from model-template generated text`), true);
  });
});

test('checkModelStatic reports missing model files', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/statecharts/workspace-project.json']);
    const result = checkModelStatic(directory);
    assert.equal(result.violations.includes('missing generated model file guardrails/model/WorkspaceLifecycle.tla'), true);
    assert.equal(result.violations.includes('missing generated model file guardrails/model/WorkspaceLifecycle.cfg'), true);
  });
});

test('generateModel rejects invalid statechart machines', () => {
  const machine = readJson(ROOT, 'guardrails/statecharts/workspace-project.json');
  machine.initial = 'missing';
  assert.throws(() => generateModel(machine), /invalid statechart machine/);
});
