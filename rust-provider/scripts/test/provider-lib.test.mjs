import assert from 'node:assert/strict';
import test from 'node:test';
import { fieldKeysEqual, isPlainObject, isPositiveUniqueInts, isSafeRelativePath, isSortedUniqueStrings, lanePath } from '../provider-lib.mjs';

test('provider-lib path guards accept safe relative paths and reject escapes', () => {
  assert.equal(isSafeRelativePath('rust-provider/guardrails/provider.json'), true);
  for (const value of ['', '/abs', 'C:/abs', 'a\\b', '..', '../x', 'a//b', 'a/./b', null, 1]) {
    assert.equal(isSafeRelativePath(value), false, String(value));
  }
});

test('provider-lib object and list guards reject malformed values', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(fieldKeysEqual({ alpha: 1, beta: 2 }, ['beta', 'alpha']), true);
  assert.equal(fieldKeysEqual({ alpha: 1 }, ['alpha', 'beta']), false);
  assert.equal(isSortedUniqueStrings(['a', 'b']), true);
  assert.equal(isSortedUniqueStrings(['b', 'a']), false);
  assert.equal(isSortedUniqueStrings(['a', 'a']), false);
  assert.equal(isPositiveUniqueInts([1, 2, 3]), true);
  assert.equal(isPositiveUniqueInts([0, 1]), false);
  assert.equal(isPositiveUniqueInts([1, 1]), false);
  assert.equal(lanePath({ lanes: { mutation: { config: 'x' } } }, 'mutation', 'config'), 'x');
});
