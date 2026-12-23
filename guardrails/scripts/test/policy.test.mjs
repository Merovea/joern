import assert from 'node:assert/strict';
import test from 'node:test';
import { ROOT } from '../lib.mjs';
import { checkPolicy, evaluatePolicy } from '../check-policy.mjs';

const policy = {
  privatePathPrefixes: ['guardrails/private/'],
  privateExtensions: ['.sc'],
  governanceFiles: ['docs/guardrails/README.md'],
  forbiddenArtifacts: ['guardrails/**/*.jar'],
  allowedScGlobs: ['joern-cli/src/main/resources/scripts/**/*.sc']
};

test('evaluatePolicy accepts allowed script globs and governance paths', () => {
  const violations = [];
  const result = evaluatePolicy(ROOT, { ...policy, governanceFiles: ['docs/guardrails/README.md'] }, ['joern-cli/src/main/resources/scripts/c/x.sc']);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(violations, []);
});

test('evaluatePolicy rejects private and unsupported script paths', () => {
  const result = evaluatePolicy(
    ROOT,
    policy,
    ['guardrails/private/pack.sc', 'guardrails/scripts/tool.sc', 'guardrails/foo.jar']
  );
  assert.equal(result.violations.some((item) => item.includes('tracked private path guardrails/private/pack.sc')), true);
  assert.equal(result.violations.some((item) => item.includes('tracked private extension file guardrails/scripts/tool.sc')), true);
  assert.equal(result.violations.some((item) => item.includes('tracked .sc outside allowed upstream script globs: guardrails/scripts/tool.sc')), true);
  assert.equal(result.violations.some((item) => item.includes('tracked generated artifact under guardrails: guardrails/foo.jar')), true);
});

test('evaluatePolicy rejects a missing governance file', () => {
  const result = evaluatePolicy('/nonexistent-guardrail-root', { ...policy, governanceFiles: ['missing.md'] }, []);
  assert.equal(result.violations.some((item) => item.includes('missing governance file missing.md')), true);
});

test('checkPolicy passes against tracked repository files', () => {
  const result = checkPolicy(ROOT);
  assert.deepEqual(result.violations, []);
});
