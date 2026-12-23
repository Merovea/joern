import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, writeJson } from '../lib.mjs';
import { checkOntology } from '../check-ontology.mjs';
import { withTemp } from './helpers.mjs';

function fixture(directory, concepts, floor = 1) {
  writeJson(directory, 'guardrails/thresholds.json', { version: 1, ontology: { minConcepts: floor } });
  writeJson(directory, 'guardrails/ontology.json', { version: 1, concepts });
  mkdirSync(join(directory, 'docs/guardrails'), { recursive: true });
  writeFileSync(join(directory, 'docs/guardrails/ONTOLOGY.md'), concepts.map((concept) => concept.id).join('\n'), 'utf8');
  writeFileSync(join(directory, 'owner.txt'), 'owner', 'utf8');
  writeFileSync(join(directory, 'mechanism.txt'), 'mechanism', 'utf8');
  writeFileSync(join(directory, 'check.txt'), 'check', 'utf8');
  return directory;
}

test('checkOntology passes on repository concepts', () => {
  assert.deepEqual(checkOntology(ROOT).violations, []);
});

test('checkOntology enforces the concept floor', () => {
  withTemp((directory) => {
    const concepts = [
      {
        id: 'concept-a',
        unit: 'units',
        owner: 'owner.txt',
        mechanism: { type: 'script', path: 'mechanism.txt', check: 'check.txt' },
        invariant: 'holds'
      }
    ];
    fixture(directory, concepts, 2);
    const result = checkOntology(directory);
    assert.equal(result.violations.includes('ontology has 1 concepts, floor 2'), true);
  });
});

test('checkOntology rejects missing owner, mechanism, and documentation entries', () => {
  withTemp((directory) => {
    const concept = {
      id: 'concept-missing',
      unit: '',
      owner: 'no-owner.txt',
      mechanism: { type: 'test', path: 'no-path.txt', check: 'no-check.txt' },
      invariant: 'holds'
    };
    fixture(directory, [concept], 1);
    writeFileSync(join(directory, 'docs/guardrails/ONTOLOGY.md'), '', 'utf8');
    const result = checkOntology(directory);
    assert.equal(result.violations.some((item) => item.includes('unit missing')), true);
    assert.equal(result.violations.some((item) => item.includes('owner path missing')), true);
    assert.equal(result.violations.some((item) => item.includes('mechanism path missing')), true);
    assert.equal(result.violations.some((item) => item.includes('mechanism check path missing')), true);
    assert.equal(result.violations.some((item) => item.includes('ONTOLOGY.md missing concept concept-missing')), true);
  });
});
