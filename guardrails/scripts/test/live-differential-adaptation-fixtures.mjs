import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyRel } from './helpers.mjs';
import { portFixtureFiles } from './port-contracts-fixtures.mjs';
import { validateBehaviorSnapshot, validateBehaviorContract, validateSnapshotGraph } from '../check-behavior.mjs';
import { validateLiveDifferentialContract } from '../check-live-differential.mjs';
import {
  buildFixtures,
  buildGraphObservation,
  decodeGraphson,
  loadLiveConfig,
  normalizeQueryFiles,
  prepareFixtureInput
} from '../live-differential-lib.mjs';
import {
  graphsonSample,
  queryValue,
  readJsonFile,
  writeJsonFile,
  writeLiveRoot
} from './live-differential-fixtures.mjs';

export function assertLiveLedgerIsolation() {
  const directory = mkdtempSync(join(tmpdir(), 'live-differential-ledger-'));
  try {
    copyRel(directory, [...portFixtureFiles(), 'guardrails/scripts/live-differential-scala-provider.mjs']);
    assert.deepEqual(validateBehaviorContract(directory).violations, []);
    const liveLedgerPath = join(directory, 'guardrails/contracts/live-differential/divergences.json');
    writeJsonFile(liveLedgerPath, { version: 2, entries: [] });
    assert.deepEqual(validateBehaviorContract(directory).violations, []);
    assert.equal(validateLiveDifferentialContract(directory).violations.includes('live differential ledger version must be 1'), true);
    writeJsonFile(liveLedgerPath, { version: 1, entries: [] });
    assert.deepEqual(validateLiveDifferentialContract(directory).violations, []);
    const behaviorPath = join(directory, 'guardrails/contracts/behavior/config.json');
    const original = readFileSync(behaviorPath, 'utf8');
    const behavior = JSON.parse(original);
    behavior.divergences = [{
      expected: 'value',
      fixture: 'c2cpg',
      id: 'RD-001',
      pointer: '/observables/not-a-pointer',
      reason: 'Invalid behavior parity ledger entry used for isolation.'
    }];
    writeFileSync(behaviorPath, `${JSON.stringify(behavior, null, 2)}\n`, 'utf8');
    assert.deepEqual(validateLiveDifferentialContract(directory).violations, []);
    assert.equal(validateBehaviorContract(directory).violations.some((item) => item.startsWith('behavior divergence RD-001')), true);
    writeFileSync(behaviorPath, original, 'utf8');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function assertLiveStagingAndSalt() {
  const directory = mkdtempSync(join(tmpdir(), 'live-differential-staging-'));
  try {
    const fixtures = buildFixtures();
    assert.equal(fixtures.length, 13);
    const c2cpg = fixtures.find((fixture) => fixture.id === 'c2cpg');
    assert.equal(c2cpg.files.some((file) => file.path === 'ignored/Generated.c'), false);
    assert.equal(c2cpg.files.some((file) => file.path === 'src/Main.c'), true);
    assert.equal(fixtures.find((fixture) => fixture.id === 'jimple2cpg').preparation, 'compile-java');
    assert.equal(fixtures.find((fixture) => fixture.id === 'java2cpg'), undefined);
    assert.equal(fixtures.find((fixture) => fixture.id === 'javasrc2cpg').preparation, 'none');
    const normalized = normalizeQueryFiles(c2cpg, {
      ...queryValue(),
      queries: { ...queryValue().queries, files: ['Minimal.c', 'Main.c'] }
    });
    assert.deepEqual(normalized.queries.files, ['src/Main.c', 'src/Minimal.c']);
    const rust = fixtures.find((fixture) => fixture.id === 'rust2cpg');
    const cargo = rust.files.find((file) => file.path === 'Cargo.toml');
    const library = rust.files.find((file) => file.path === 'src/lib.rs');
    assert.equal(rust.files.some((file) => file.path.startsWith('ignored/') || file.path.startsWith('target/')), false);
    const salted = join(directory, 'salted');
    prepareFixtureInput(rust, {}, salted, 1);
    assert.equal(readFileSync(join(salted, 'Cargo.toml'), 'utf8'), cargo.content);
    assert.equal(readFileSync(join(salted, 'src/lib.rs'), 'utf8'), `\n${library.content}`);
    assert.equal(existsSync(join(salted, 'ignored/Generated.rs')), false);
    const unsalted = join(directory, 'unsalted');
    prepareFixtureInput(rust, {}, unsalted, 4);
    assert.equal(readFileSync(join(unsalted, 'src/lib.rs'), 'utf8'), library.content);
    const badFixture = { preparation: 'none', language: 'c', files: [{ content: 'int a;', path: 'src/a.c' }, { content: 'int b;', path: 'src/a.c' }] };
    assert.throws(() => prepareFixtureInput(badFixture, {}, join(directory, 'duplicate'), 1), /live differential fixture duplicate path src\/a\.c/);
    assert.throws(() => prepareFixtureInput({ ...badFixture, files: [{ content: 'int a;', path: 'src/a.c' }, { content: 'int b;', path: 'SRC/A.c' }] }, {}, join(directory, 'case'), 1), /live differential fixture case-colliding path/);
    assert.throws(() => prepareFixtureInput({ ...badFixture, files: [{ content: 'int a;', path: '../a.c' }] }, {}, join(directory, 'unsafe'), 1), /unsafe fixture path/);
    assert.throws(() => prepareFixtureInput({ ...badFixture, ignoredPaths: ['src/'], files: [{ content: 'int a;', path: 'src/a.c' }] }, {}, join(directory, 'ignored'), 1), /live differential fixture ignored path/);
    const root = writeLiveRoot(join(directory, 'root'));
    const manifestPath = join(root, 'guardrails/contracts/behavior/fixtures/c2cpg.json');
    const originalManifest = readFileSync(manifestPath, 'utf8');
    const cases = [
      [(manifest) => { manifest.files.push({ content: 'int dup;', path: 'src/Helper.c' }); }, 'live differential fixture c2cpg duplicate path src/Helper.c'],
      [(manifest) => { manifest.files.push({ content: 'int dup;', path: 'src/helper.c' }); }, 'live differential fixture c2cpg case-colliding path src/helper.c'],
      [(manifest) => { manifest.files.push({ content: 'int dup;', path: '../escape.c' }); }, 'live differential fixture c2cpg unsafe path ../escape.c'],
      [(manifest) => { manifest.files.push({ content: 'int dup;', path: 'src/Other/Helper.c' }); }, 'live differential fixture c2cpg ambiguous basename Helper.c'],
      [(manifest) => { manifest.options.ignoredPaths = ['../bad/']; }, 'live differential fixture c2cpg ignored paths invalid'],
      [(manifest) => { manifest.files = manifest.files.filter((file) => file.path.startsWith('ignored/')); }, 'live differential fixture c2cpg missing files']
    ];
    for (const [mutate, expected] of cases) {
      const manifest = JSON.parse(originalManifest);
      mutate(manifest);
      writeJsonFile(manifestPath, manifest);
      assert.throws(() => buildFixtures(root), (error) => error.message === expected);
      assert.deepEqual((await validateLiveStagingRun(root)).violations, [expected]);
      writeFileSync(manifestPath, originalManifest, 'utf8');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function validateLiveStagingRun(root) {
  const { runLiveDifferential } = await import('../check-live-differential.mjs');
  return runLiveDifferential(root, {});
}

export function assertFullSnapshotBoundary() {
  const schema = readJsonFile(join(process.cwd(), 'guardrails/contracts/cpg-schema.json'));
  const config = loadLiveConfig();
  const fixture = { id: 'abap2cpg', frontend: 'abap2cpg', language: 'abap', dataflow: false };
  const observation = buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample()), 'sample.json'), schema, config, 'oracle');
  const query = queryValue();
  const coreViolations = [];
  validateSnapshotGraph(fixture, observation.snapshotGraph, query.queries, schema, coreViolations);
  assert.deepEqual(coreViolations, []);
  const projected = {
    version: 3,
    id: 'abap2cpg',
    frontend: 'abap2cpg',
    language: 'abap',
    ...observation.snapshotGraph,
    queryResults: query.queries,
    dataflowFlows: query.flows
  };
  const fullViolations = validateBehaviorSnapshot(process.cwd(), 'abap2cpg', projected);
  assert.equal(fullViolations.includes('snapshot abap2cpg top-level keys invalid'), true);
  assert.equal(fullViolations.some((item) => item.includes('observables') || item.includes('errorInputs')), true);
}
