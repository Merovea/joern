import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { checkPolicy, evaluatePolicy, validatePrivateIgnores } from '../check-policy.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const policy = {
  privatePathPrefixes: ['guardrails/private/', 'guardrails/private-rules/', 'guardrails/query-packs/'],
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
    ['guardrails/private/pack.sc', 'guardrails/private-rules/rules.sc', 'guardrails/query-packs/pack.sc', 'guardrails/scripts/tool.sc', 'guardrails/foo.jar']
  );
  assert.equal(result.violations.some((item) => item.includes('tracked private path guardrails/private/pack.sc')), true);
  assert.equal(result.violations.some((item) => item.includes('tracked private path guardrails/private-rules/rules.sc')), true);
  assert.equal(result.violations.some((item) => item.includes('tracked private path guardrails/query-packs/pack.sc')), true);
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
  const policyValue = JSON.parse(readFileSync(join(ROOT, 'guardrails/policy.json'), 'utf8'));
  assert.equal(policyValue.governanceFiles.length, 123);
  for (const rel of policyValue.governanceFiles) assert.equal(existsSync(join(ROOT, rel)), true, rel);
});

test('checkPolicy rejects private prefixes missing from ignore files', () => {
  withTemp((directory) => {
    copyRel(directory, ['.gitignore', 'slopbuster.config.json', 'guardrails/policy.json']);
    const policyPath = join(directory, 'guardrails/policy.json');
    const policyValue = JSON.parse(readFileSync(policyPath, 'utf8'));
    policyValue.governanceFiles = [];
    writeFileSync(policyPath, `${JSON.stringify(policyValue, null, 2)}\n`, 'utf8');
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.deepEqual(checkPolicy(directory).violations, []);
    const gitignorePath = join(directory, '.gitignore');
    const originalGitignore = readFileSync(gitignorePath, 'utf8');
    const slopPath = join(directory, 'slopbuster.config.json');
    const originalSlop = readFileSync(slopPath, 'utf8');
    const originalPolicy = readFileSync(policyPath, 'utf8');
    const restore = () => {
      writeFileSync(gitignorePath, originalGitignore, 'utf8');
      writeFileSync(slopPath, originalSlop, 'utf8');
      writeFileSync(policyPath, originalPolicy, 'utf8');
    };
    writeFileSync(gitignorePath, originalGitignore.replace('guardrails/private/\n', ''), 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/private/ missing from .gitignore'), true);
    restore();
    writeFileSync(gitignorePath, originalGitignore.replace('guardrails/private/', '# guardrails/private/'), 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/private/ missing from .gitignore'), true);
    restore();
    writeFileSync(gitignorePath, originalGitignore.replace('guardrails/private/', '!guardrails/private/'), 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/private/ is negated in .gitignore'), true);
    restore();
    writeFileSync(gitignorePath, `${originalGitignore}\nguardrails/private/sentinel.txt\n`, 'utf8');
    assert.deepEqual(checkPolicy(directory).violations, []);
    restore();
    writeFileSync(gitignorePath, originalGitignore.replace('guardrails/private/', 'guardrails/private/\n!guardrails/private*'), 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/private/ is negated in .gitignore'), true);
    restore();
    const slopValue = JSON.parse(originalSlop);
    slopValue.ignore = slopValue.ignore.filter((entry) => entry !== 'guardrails/private-rules/');
    writeFileSync(slopPath, `${JSON.stringify(slopValue, null, 2)}\n`, 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/private-rules/ missing from slopbuster.config.json ignore'), true);
    restore();
    const negatedSlop = JSON.parse(originalSlop);
    negatedSlop.ignore = negatedSlop.ignore.map((entry) => (entry === 'guardrails/query-packs/' ? '!guardrails/query-packs*' : entry));
    writeFileSync(slopPath, `${JSON.stringify(negatedSlop, null, 2)}\n`, 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path guardrails/query-packs/ is negated in slopbuster.config.json ignore'), true);
    restore();
    const invalidPolicy = JSON.parse(originalPolicy);
    invalidPolicy.privatePathPrefixes.push('guardrails/../evil/');
    writeFileSync(policyPath, `${JSON.stringify(invalidPolicy, null, 2)}\n`, 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path prefix invalid: guardrails/../evil/'), true);
    restore();
    const missingPrefix = JSON.parse(originalPolicy);
    missingPrefix.privatePathPrefixes = missingPrefix.privatePathPrefixes.filter((entry) => entry !== 'guardrails/query-packs/');
    writeFileSync(policyPath, `${JSON.stringify(missingPrefix, null, 2)}\n`, 'utf8');
    assert.equal(checkPolicy(directory).violations.includes('policy private path prefix missing: guardrails/query-packs/'), true);
    restore();
  });
  withTemp((directory) => {
    copyRel(directory, ['.gitignore', 'slopbuster.config.json']);
    const policyValue = JSON.parse(readFileSync(join(ROOT, 'guardrails/policy.json'), 'utf8'));
    policyValue.governanceFiles = [];
    const violations = [];
    validatePrivateIgnores(directory, policyValue, violations);
    assert.equal(violations.includes('policy private path guardrails/private/ is not effectively ignored'), true);
  });
});
