import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  canonicalJson,
  compareNumericFloors,
  countTestCases,
  evaluateJUnit,
  fetchPinned,
  globToRegExp,
  matchesAny,
  materializeConformanceCase,
  normalizeLf,
  parseJUnitXml,
  parseStrictJson,
  quoteCmd,
  sha256Bytes,
  toPosix,
  walkFiles
} from '../lib.mjs';
import { withTemp } from './helpers.mjs';

test('toPosix normalizes separators', () => {
  assert.equal(toPosix('a\\b/c'), 'a/b/c');
});

test('globToRegExp and matchesAny handle globstar and stars', () => {
  const regex = globToRegExp('a/**/b/*.scala');
  assert.equal(regex.test('a/x/y/b/One.scala'), true);
  assert.equal(regex.test('a/b/Two.scala'), true);
  assert.equal(regex.test('a/x/b/nested/Three.scala'), false);
  assert.equal(matchesAny('dir/file.test.mjs', ['**/*.test.mjs']), true);
});

test('countTestCases recognizes ScalaTest it blocks and keeps existing forms', () => {
  const source = [
    'class Example extends AnyFunSpec {',
    '  it("one") { }',
    '  it("two") { }',
    '  "three" in { }'
  ].join('\n');
  assert.equal(countTestCases(source), 3);
});

test('countTestCases recognizes ScalaTest and linter case forms', () => {
  const source = [
    '"suite" should {',
    '"one" in { }',
    '"two" in Fixture(...) { }',
    '"three" in new Fixture { }',
    '"four" in withHelper(1) { }',
    'test("five") { }',
    'ignore { }',
    'runAllTests()'
  ].join('\n');
  assert.equal(countTestCases(source), 7);
});

test('compareNumericFloors rejects lowered and removed floors', () => {
  const violations = [];
  compareNumericFloors({ a: 10, nested: { b: 4 }, list: ['x', 'y'] }, { a: 9, nested: {}, list: ['x'] }, 'floors', violations);
  assert.equal(violations.includes('floors.a lowered from 10 to 9'), true);
  assert.equal(violations.includes('floors.nested.b was removed'), true);
  assert.equal(violations.includes('floors.list removed entry "y"'), true);
});

test('compareNumericFloors accepts raised and expanded values', () => {
  const violations = [];
  compareNumericFloors({ a: 10, list: ['x'] }, { a: 12, list: ['x', 'y'], extra: 3 }, 'floors', violations);
  assert.deepEqual(violations, []);
});

test('parseJUnitXml reads suite counts and evaluateJUnit enforces floors', () => {
  const xml = '<testsuites><testsuite name="example.Suite" tests="5" failures="0" errors="0" skipped="1"></testsuite></testsuites>';
  const suites = parseJUnitXml(xml);
  assert.deepEqual(suites, [{ name: 'example.Suite', tests: 5, failures: 0, errors: 0, skipped: 1 }]);
  const ok = evaluateJUnit([{ rel: 'TEST-example.xml', xml }], { suites: { 'example.Suite': { minTests: 5, maxSkipped: 1 } } });
  assert.deepEqual(ok.violations, []);
  const failed = evaluateJUnit([{ rel: 'TEST-example.xml', xml }], { suites: { 'example.Suite': { minTests: 6, maxSkipped: 0 } } });
  assert.equal(failed.violations.some((item) => item.includes('executed 5 tests')), true);
  assert.equal(failed.violations.some((item) => item.includes('skipped 1')), true);
  const missing = evaluateJUnit([], { suites: { 'missing.Suite': { minTests: 1, maxSkipped: 0 } } });
  assert.equal(missing.violations.some((item) => item.includes('missing JUnit suite missing.Suite')), true);
});

test('parseJUnitXml reports failures and errors', () => {
  const xml = '<testsuite name="bad.Suite" tests="2" failures="1" errors="1" skipped="0"></testsuite>';
  const result = evaluateJUnit([{ rel: 'TEST-bad.xml', xml }], { suites: {} });
  assert.equal(result.violations.some((item) => item.includes('failures=1 errors=1')), true);
});

test('sha256Bytes and normalizeLf are deterministic', () => {
  assert.equal(sha256Bytes(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(normalizeLf('a\r\nb\r\n'), 'a\nb\n');
  assert.equal(normalizeLf('a\r\nb\r\n'), 'a\nb\n');
  assert.equal(normalizeLf('a\rb\r'), 'a\nb\n');
  assert.equal(normalizeLf('a\nb'), 'a\nb');
  assert.equal(normalizeLf('a\n\n\n'), 'a\n\n\n');
  assert.equal(sha256Bytes(Buffer.from(normalizeLf('a\r\nb\r\n'), 'utf8')), sha256Bytes(Buffer.from('a\nb\n', 'utf8')));
  assert.equal(sha256Bytes(Buffer.from(normalizeLf('a\rb\r'), 'utf8')), sha256Bytes(Buffer.from('a\nb\n', 'utf8')));
  assert.equal(sha256Bytes(Buffer.from(normalizeLf('a\nb'), 'utf8')), sha256Bytes(Buffer.from('a\nb', 'utf8')));
  assert.equal(sha256Bytes(Buffer.from(normalizeLf('a\n\n\n'), 'utf8')), sha256Bytes(Buffer.from('a\n\n\n', 'utf8')));
  const schemaBase = 'guardrails/contracts/cpg-schema.json';
  assert.equal(materializeConformanceCase(schemaBase, null), materializeConformanceCase(schemaBase, null));
  const schemaText = materializeConformanceCase(schemaBase, 'schema-version-2');
  assert.equal(parseStrictJson(schemaText).version, 2);
  assert.equal(materializeConformanceCase(null, 'canonical-sorted-keys'), '{"b":2,"a":1}');
  assert.equal(canonicalJson(parseStrictJson(materializeConformanceCase(null, 'canonical-sorted-keys'))), '{"a":1,"b":2}');
  assert.throws(() => materializeConformanceCase('guardrails/contracts/cpg-schema.json', 'missing-mutation'));
  assert.throws(() => materializeConformanceCase(null, 'schema-version-2'));
});

test('quoteCmd quotes spaces and quotes', () => {
  assert.equal(quoteCmd('plain'), 'plain');
  assert.equal(quoteCmd('two words'), '"two words"');
});

test('fetchPinned rejects a corrupt cached file without downloading', async () => {
  await withTemp(async (directory) => {
    const destination = join(directory, 'cached.jar');
    writeFileSync(destination, 'corrupt');
    await assert.rejects(() => fetchPinned('https://example.invalid/x.jar', '0'.repeat(64), destination), /cached sha256 mismatch/);
  });
});

test('walkFiles skips dependency and target directories and sorts output', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'src'));
    mkdirSync(join(directory, 'target'));
    mkdirSync(join(directory, 'node_modules'));
    writeFileSync(join(directory, 'src', 'b.txt'), 'b');
    writeFileSync(join(directory, 'src', 'a.txt'), 'a');
    writeFileSync(join(directory, 'target', 'ignored.txt'), 'x');
    writeFileSync(join(directory, 'node_modules', 'ignored.txt'), 'x');
    assert.deepEqual(walkFiles(directory), ['src/a.txt', 'src/b.txt']);
  });
});
