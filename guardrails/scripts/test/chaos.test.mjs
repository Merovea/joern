import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkChaos } from '../check-chaos.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const files = [
  'guardrails/chaos/scenarios.json',
  'console/src/test/scala/io/joern/console/FaultInjectionTests.scala',
  'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala'
];

test('checkChaos passes on repository scenarios and handlers', () => {
  assert.deepEqual(checkChaos(ROOT).violations, []);
});

test('checkChaos rejects unknown handlers and dependencies', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].handler = 'missing-handler';
    config.scenarios[1].dependency = 'filesystem';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.some((item) => item.includes('references unknown handler missing-handler')), true);
    assert.equal(result.violations.some((item) => item.includes('dependency invalid')), true);
  });
});

test('checkChaos rejects missing dependency coverage and unused handlers', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.handlers.push({ id: 'unused-handler', description: 'never referenced by a scenario.' });
    config.scenarios = config.scenarios.filter((scenario) => scenario.dependency !== 'network');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.includes('chaos scenarios missing dependency kind network'), true);
    assert.equal(result.violations.includes('chaos handler unused-handler unused by scenarios'), true);
  });
});
