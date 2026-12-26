import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson, runProcess, sha256Bytes, writeJson } from '../lib.mjs';
import { checkDifferentialContract, compareDifferentialRuns } from '../check-differential-lanes.mjs';
import { evaluateProviderArtifacts } from '../differential-artifacts.mjs';
import { exhaustiveModelCheck } from '../differential-model.mjs';
import { generateModel, modelOperatorNames } from '../model-template.mjs';
import {
  MODEL_EXPECTATIONS,
  PROPERTY_IDS,
  generateByteMutations,
  generateSourceMutations,
  laneCorpusDigests,
  expectedFuzzInputs,
  runPropertySuite
} from '../differential-support.mjs';
import { withTemp } from './helpers.mjs';
import { buildArtifacts, copyContractTree, gitCommit, initCandidateRepo, writeArtifacts } from './differential-fixtures.mjs';

const LANES = ['fuzz', 'dst', 'property', 'mutation', 'model'];
const CONFIG_REL = 'guardrails/contracts/differential/config.json';

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function setupArtifactFixture(directory, options = {}) {
  const repo = initCandidateRepo(join(directory, 'repo'));
  const digests = laneCorpusDigests(ROOT);
  const artifacts = buildArtifacts({ root: ROOT, digests, provider: options.provider ?? 'rust', fuzzMode: options.fuzzMode, dstMode: options.dstMode });
  return { repo, digests, artifacts };
}

function evaluateVariant(directory, artifacts, repo) {
  const artifactDir = join(directory, 'artifacts');
  writeArtifacts(ROOT, artifactDir, artifacts, { repo: repo.repo });
  return evaluateProviderArtifacts(ROOT, artifactDir, { repo: repo.repo });
}

function mutateManifest(directory, artifactDir, mutator) {
  const path = join(artifactDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  mutator(manifest);
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function manifestViolation(directory, repo, artifacts, mutator, expected) {
  const artifactDir = join(directory, 'artifacts');
  writeArtifacts(ROOT, artifactDir, artifacts, { repo: repo.repo });
  mutateManifest(directory, artifactDir, mutator);
  const result = evaluateProviderArtifacts(ROOT, artifactDir, { repo: repo.repo });
  assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
}

function treeTamperCases(directory, repo, artifacts) {
  const baseDir = join(directory, 'artifacts');
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  rmSync(join(baseDir, 'fuzz.json'));
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential missing artifact fuzz.json'), true);
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  writeFileSync(join(baseDir, 'extra.json'), '{}\n', 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential unexpected artifact extra.json'), true);
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  mkdirSync(join(baseDir, 'sub'));
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential unexpected directory sub'), true);
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  writeFileSync(join(baseDir, 'dst.json'), '{"version":\n', 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential invalid JSON dst.json'), true);
  if (process.platform !== 'win32') {
    writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
    symlinkSync(join(baseDir, 'fuzz.json'), join(baseDir, 'linked.json'));
    assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential unexpected symlink linked.json'), true);
  }
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  rmSync(join(baseDir, 'manifest.json'));
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential missing artifact manifest.json'), true);
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  writeFileSync(join(baseDir, 'manifest.json'), '{', 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential invalid JSON manifest.json'), true);
  writeFileSync(join(baseDir, 'manifest.json'), '{}\n', 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential invalid manifest'), true);
}

function manifestTamperCases(directory, repo, artifacts) {
  manifestViolation(directory, repo, artifacts, (manifest) => { manifest.producer.path = '../outside'; }, 'differential unsafe candidate path ../outside');
  manifestViolation(directory, repo, artifacts, (manifest) => { manifest.producer.sha256 = '0'.repeat(64); }, 'differential producer hash mismatch');
  manifestViolation(directory, repo, artifacts, (manifest) => { manifest.generatorCommand = ['other-producer', 'emit']; }, 'differential generator command mismatch');
  manifestViolation(directory, repo, artifacts, (manifest) => { manifest.implementationCommit = '0'.repeat(40); }, 'differential implementation commit mismatch');
  manifestViolation(directory, repo, artifacts, (manifest) => { manifest.oracleCommit = '1'.repeat(40); }, 'differential oracle commit mismatch');
  manifestViolation(directory, repo, artifacts, (manifest) => { delete manifest.artifacts['fuzz.json']; }, 'differential manifest artifacts invalid');
  const baseDir = join(directory, 'artifacts');
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  writeFileSync(join(repo.repo, 'untracked.txt'), 'dirty\n', 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential candidate tree dirty'), true);
  rmSync(join(repo.repo, 'untracked.txt'));
  writeArtifacts(ROOT, baseDir, artifacts, { repo: repo.repo });
  const fuzzPath = join(baseDir, 'fuzz.json');
  const manifestPath = join(baseDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const changedData = JSON.parse(readFileSync(fuzzPath, 'utf8'));
  changedData.metrics.wallMs += 1;
  writeFileSync(fuzzPath, `${JSON.stringify(changedData, null, 2)}\n`, 'utf8');
  const hashed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  hashed.artifacts['fuzz.json'] = sha256Bytes(Buffer.from(readFileSync(fuzzPath)));
  writeFileSync(manifestPath, `${JSON.stringify(hashed, null, 2)}\n`, 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.length > 0, false);
  const stale = JSON.parse(readFileSync(manifestPath, 'utf8'));
  stale.artifacts['fuzz.json'] = sha256Bytes(Buffer.from(`${JSON.stringify(changedData, null, 2)}\n`.replace('"wallMs": 1001', '"wallMs": 1002')));
  writeFileSync(manifestPath, `${JSON.stringify(stale, null, 2)}\n`, 'utf8');
  assert.equal(evaluateProviderArtifacts(ROOT, baseDir, { repo: repo.repo }).violations.includes('differential manifest hash mismatch fuzz.json'), true);
  assert.equal(manifest.version, 1);
}

test('checkDifferentialContract passes on repository contracts and derives deterministic corpus digests', () => {
  const result = checkDifferentialContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.lanes, LANES);
  assert.deepEqual(result.propertyIds, PROPERTY_IDS);
  assert.deepEqual({
    statesGenerated: result.model.statesGenerated,
    distinctStates: result.model.distinctStates,
    operators: result.model.operators.length,
    invariants: result.model.invariants.length
  }, MODEL_EXPECTATIONS);
  assert.equal(result.model.invariants.every((entry) => entry.passed === true && entry.checkedStates === 9), true);
  assert.equal(result.model.operators.every((entry) => entry.evaluated === true && entry.count > 0), true);
  assert.equal(result.model.statesDigest, '3ac005bf5ff3267c9d15d20b29c559d736dd8339b537c924478ec48f63cc53ca');
  assert.deepEqual(result.corpusDigests, {
    fuzz: '286bb8484b4c7804ed64b5c769f3dc078d12f4c0c1f21a6200b246cb810a09b1',
    dst: '40051e0475c64d9832c38e64ecad4a90ea302b5b2c59bd7d181b81661a73d661',
    property: '239114c74c08032a229cd214f5022c1bdb94227ca34c6b2fed4338b0a08fa247',
    mutation: 'c3574a1150d4267928eee58b88f66d12e65d78494471c9c8b6d2dcad164747b2',
    model: '2f2ae924b518e5858a39f9ff5a8403a10e8758ae6b037be72cbe1e64091ebd13'
  });
  assert.deepEqual(laneCorpusDigests(ROOT), result.corpusDigests);
  const suite = runPropertySuite(ROOT);
  assert.equal(suite.digest, result.corpusDigests.property);
  assert.deepEqual(suite.properties.map((entry) => [entry.id, entry.passed, entry.checked]), [
    ['canonical-json-determinism', true, 77],
    ['dst-seed-contract', true, 21],
    ['fuzz-corpus-bounded', true, 77],
    ['fuzz-generated-determinism', true, 2028]
  ]);
});

test('exhaustiveModelCheck evaluates generated TLA actions and invariants for all reachable states', () => {
  const result = exhaustiveModelCheck(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.statesGenerated, 33);
  assert.equal(result.distinctStates, 9);
  assert.equal(result.statesDigest, '3ac005bf5ff3267c9d15d20b29c559d736dd8339b537c924478ec48f63cc53ca');
  const machine = readJson(ROOT, 'guardrails/statecharts/workspace-project.json');
  assert.deepEqual(result.invariants.map((entry) => entry.name), ['AbsentNoProject', 'ClosedImpliesInactive', 'ClosedNoCpg', 'NoActiveWithoutProject', 'OpenActiveCpg', 'TypeOK']);
  assert.deepEqual(result.operators.map((entry) => entry.name), [...modelOperatorNames(machine)].sort(ascending));
  assert.equal(result.invariants.every((entry) => entry.passed && entry.checkedStates === 9), true);
  assert.equal(result.operators.every((entry) => entry.evaluated && entry.count > 0), true);
  assert.deepEqual(result.invariantFailures, []);
});

test('exhaustiveModelCheck fails closed on invariant violation, template drift and unsupported expressions', () => {
  withTemp((directory) => {
    copyContractTree(directory);
    const tlaPath = join(directory, 'guardrails/model/WorkspaceLifecycle.tla');
    const cfgPath = join(directory, 'guardrails/model/WorkspaceLifecycle.cfg');
    const originalTla = readFileSync(tlaPath, 'utf8');
    writeFileSync(tlaPath, `${originalTla}\nEXTRA\n`, 'utf8');
    assert.equal(exhaustiveModelCheck(directory).violations.includes('differential model template drift guardrails/model/WorkspaceLifecycle.tla'), true);
    writeFileSync(tlaPath, originalTla.replace('(active = FALSE)', '(active & FALSE)'), 'utf8');
    assert.equal(exhaustiveModelCheck(directory).violations.some((entry) => entry.startsWith('differential model unsupported expression')), true);
    writeFileSync(tlaPath, originalTla, 'utf8');
    const machine = readJson(directory, 'guardrails/statecharts/workspace-project.json');
    machine.transitions.find((transition) => transition.event === 'open' && transition.from === 'closed').action = 'close';
    writeJson(directory, 'guardrails/statecharts/workspace-project.json', machine);
    const generated = generateModel(machine);
    writeFileSync(tlaPath, generated.tla, 'utf8');
    writeFileSync(cfgPath, generated.cfg, 'utf8');
    const result = exhaustiveModelCheck(directory);
    assert.equal(result.violations.some((entry) => entry.startsWith('differential model invariant OpenActiveCpg failed at')), true);
    assert.equal(result.invariantFailures.length > 0, true);
    assert.equal(result.invariants.find((entry) => entry.name === 'OpenActiveCpg').passed, false);
  });
});

test('checkDifferentialContract rejects malformed config, budget minimums, propertyIds and missing sources', () => {
  withTemp((directory) => {
    copyContractTree(directory);
    assert.deepEqual(checkDifferentialContract(directory).violations, []);
    const original = readJson(directory, CONFIG_REL);
    const expectViolation = (mutator, expected) => {
      const next = structuredClone(original);
      mutator(next);
      writeJson(directory, CONFIG_REL, next);
      const result = checkDifferentialContract(directory);
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    expectViolation((config) => { config.version = 2; }, 'differential version must be 1');
    expectViolation((config) => { delete config.version; }, 'differential config invalid');
    expectViolation((config) => { config.lanes = []; }, 'differential lanes mismatch');
    expectViolation((config) => { config.propertyIds = ['canonical-json-determinism']; }, 'differential propertyIds mismatch');
    expectViolation((config) => { config.budgets.model.maxWallMs = 1; }, 'differential budget model maxWallMs below absolute minimum');
    expectViolation((config) => { config.budgets.fuzz.maxWallMs = 1.5; }, 'differential budget fuzz maxWallMs invalid');
    writeJson(directory, CONFIG_REL, original);
    rmSync(join(directory, 'guardrails/model/WorkspaceLifecycle.tla'));
    assert.equal(checkDifferentialContract(directory).violations.includes('differential config source invalid guardrails/model/WorkspaceLifecycle.tla'), true);
  });
});

test('checkDifferentialContract ratchets lanes, modes, propertyIds and budgets against base and skips absent base config', () => {
  withTemp((directory) => {
    copyContractTree(directory);
    const original = readJson(directory, CONFIG_REL);
    rmSync(join(directory, CONFIG_REL));
    initCandidateRepo(directory);
    writeJson(directory, CONFIG_REL, original);
    assert.deepEqual(checkDifferentialContract(directory, { baseRef: 'HEAD' }).violations, []);
    gitCommit(directory, 'add differential config');
    const malformed = structuredClone(original);
    malformed.lanes = {};
    writeJson(directory, CONFIG_REL, malformed);
    const malformedResult = checkDifferentialContract(directory, { baseRef: 'HEAD' });
    assert.equal(malformedResult.violations.includes('differential lanes mismatch'), true);
    assert.equal(malformedResult.violations.includes('differential lane fuzz removed against base'), true);
    const expectRatchet = (mutator, expected) => {
      const next = structuredClone(original);
      mutator(next);
      writeJson(directory, CONFIG_REL, next);
      const result = checkDifferentialContract(directory, { baseRef: 'HEAD' });
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    expectRatchet((config) => { config.budgets.fuzz.maxWallMs = 8000000; }, 'differential budget fuzz maxWallMs raised from 7200000 to 8000000');
    expectRatchet((config) => { config.lanes[0].modes = ['smoke']; }, 'differential lane fuzz mode nightly removed against base');
    expectRatchet((config) => { delete config.budgets.fuzz.maxCpgNodesPerInput; }, 'differential budget fuzz maxCpgNodesPerInput removed against base');
    expectRatchet((config) => { config.lanes[0].artifact = 'other.json'; }, 'differential lane fuzz artifact changed against base');
    expectRatchet((config) => { config.lanes = config.lanes.filter((lane) => lane.id !== 'model'); }, 'differential lane model removed against base');
    expectRatchet((config) => { config.propertyIds = config.propertyIds.slice(1); }, 'differential propertyId canonical-json-determinism removed against base');
    const tightened = structuredClone(original);
    tightened.budgets.fuzz.maxWallMs = 600000;
    writeJson(directory, CONFIG_REL, tightened);
    assert.deepEqual(checkDifferentialContract(directory, { baseRef: 'HEAD' }).violations, []);
    assert.equal(checkDifferentialContract(directory, { baseRef: 'missing-ref' }).violations.includes('differential base ref missing-ref is not available'), true);
  });
});

test('fuzz input manifests match Scala golden vectors and exact smoke and nightly counts', () => {
  const vectors = readJson(ROOT, 'guardrails/contracts/differential/fuzz-vectors.json');
  for (const vector of vectors.source) {
    assert.deepEqual(generateSourceMutations(vector.pool, vector.seed, vector.count), vector.expected);
  }
  for (const vector of vectors.bytecode) {
    const pool = vector.poolBase64.map((entry) => Buffer.from(entry, 'base64'));
    const actual = generateByteMutations(pool, vector.seed, vector.count).map((entry) => entry.toString('base64'));
    assert.deepEqual(actual, vector.expectedBase64);
  }
  const smoke = expectedFuzzInputs(ROOT, 'smoke');
  const nightly = expectedFuzzInputs(ROOT, 'nightly');
  const smokeCounts = Object.fromEntries(smoke.targets.map((target) => [target.frontend, target.cases.length]));
  const nightlyCounts = Object.fromEntries(nightly.targets.map((target) => [target.frontend, target.cases.length]));
  assert.equal(smokeCounts.abap2cpg, 18);
  assert.equal(smokeCounts.jimple2cpg, 19);
  assert.equal(nightlyCounts.abap2cpg, 150);
  assert.equal(nightlyCounts.jimple2cpg, 151);
  const jimple = smoke.targets.find((target) => target.frontend === 'jimple2cpg');
  const buckets = Object.fromEntries(['baseline', 'valid', 'hostile', 'generated'].map((bucket) => [bucket, jimple.cases.filter((entry) => entry.bucket === bucket).length]));
  assert.deepEqual(buckets, { baseline: 2, valid: 2, hostile: 3, generated: 12 });
});

test('reference property suite reports exact evidence and detects tampered corpus and DST metadata', () => {
  withTemp((directory) => {
    copyContractTree(directory);
    const clean = runPropertySuite(directory);
    assert.equal(clean.properties.every((entry) => entry.passed && entry.counterexample === null), true);
    const corpusPath = join(directory, 'guardrails/fuzz/corpus.json');
    const corpus = readJson(directory, corpusPath);
    const config = readJson(directory, 'guardrails/fuzz/config.json');
    corpus.valid.c2cpg.push('x'.repeat(config.maxInputBytes + 1));
    writeJson(directory, corpusPath, corpus);
    let suite = runPropertySuite(directory);
    assert.equal(suite.properties.find((entry) => entry.id === 'fuzz-corpus-bounded').counterexample, 'size valid.c2cpg[2]');
    assert.equal(checkDifferentialContract(directory).violations.includes('differential property fuzz-corpus-bounded failed or skipped'), true);
    const originalCorpus = readJson(ROOT, 'guardrails/fuzz/corpus.json');
    originalCorpus.hostile.jimple2cpg.push('base64:not-base64!');
    writeJson(directory, corpusPath, originalCorpus);
    suite = runPropertySuite(directory);
    assert.equal(suite.properties.find((entry) => entry.id === 'fuzz-corpus-bounded').counterexample, 'base64 hostile.jimple2cpg[3]');
    writeJson(directory, corpusPath, readJson(ROOT, 'guardrails/fuzz/corpus.json'));
    const dstPath = join(directory, 'guardrails/dst/config.json');
    const dst = readJson(directory, dstPath);
    dst.seeds[1] = dst.seeds[0];
    writeJson(directory, dstPath, dst);
    suite = runPropertySuite(directory);
    assert.equal(suite.properties.find((entry) => entry.id === 'dst-seed-contract').counterexample, 'dst seed list invalid');
    assert.equal(checkDifferentialContract(directory).violations.includes('differential property dst-seed-contract failed or skipped'), true);
  });
});

test('evaluateProviderArtifacts accepts a complete provenance-bound artifact directory', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const artifactDir = join(directory, 'artifacts');
    writeArtifacts(ROOT, artifactDir, fixture.artifacts, { repo: fixture.repo.repo });
    const result = evaluateProviderArtifacts(ROOT, artifactDir, { repo: fixture.repo.repo });
    assert.deepEqual(result.violations, []);
    assert.equal(result.provider, 'rust');
    assert.deepEqual(result.lanes.map((entry) => entry.lane), LANES);
    assert.deepEqual(result.lanes.map((entry) => entry.mode), ['smoke', 'smoke', 'full', 'full', 'full']);
    assert.equal(result.lanes.every((entry) => entry.metrics.wallMs === 1000 && entry.metrics.peakRssBytes === 1048576), true);
  });
});

test('evaluateProviderArtifacts rejects artifact tree, manifest and provenance tampering', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    treeTamperCases(directory, fixture.repo, fixture.artifacts);
    manifestTamperCases(directory, fixture.repo, fixture.artifacts);
    assert.equal(evaluateProviderArtifacts(ROOT, join(directory, 'missing'), { repo: fixture.repo.repo }).violations.includes('differential artifact directory invalid'), true);
    assert.equal(evaluateProviderArtifacts(ROOT, join(directory, 'artifacts'), {}).violations.includes('differential candidate repo required'), true);
    assert.equal(evaluateProviderArtifacts(ROOT, join(directory, 'artifacts'), { repo: join(directory, 'absent-repo') }).violations.includes('differential candidate repo unavailable'), true);
  });
});

test('evaluateProviderArtifacts rejects fuzz input drift, invalid outcomes, CPG floors and node budgets', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const mutateFuzz = (mutator, expected) => {
      const next = structuredClone(fixture.artifacts);
      mutator(next.fuzz);
      const result = evaluateVariant(directory, next, fixture.repo);
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    mutateFuzz((fuzz) => { fuzz.targets[0].cases.pop(); }, 'differential fuzz target abap2cpg cases mismatch');
    mutateFuzz((fuzz) => { fuzz.targets[0].cases = fuzz.targets[0].cases.map((entry) => ({ ...entry, outcome: 'nonfatal', cpgNodes: 0 })); }, 'differential fuzz target abap2cpg cpg floor not met');
    mutateFuzz((fuzz) => { fuzz.targets[0].cases[0].cpgNodes = 1000001; }, 'differential fuzz target abap2cpg budget exceeded maxCpgNodesPerInput 1000001 > 1000000');
    mutateFuzz((fuzz) => { fuzz.targets = fuzz.targets.reverse(); }, 'differential fuzz targets mismatch');
    mutateFuzz((fuzz) => { const valid = fuzz.targets[0].cases.find((entry) => entry.bucket === 'valid'); valid.outcome = 'nonfatal'; valid.cpgNodes = 0; }, 'differential fuzz target abap2cpg valid outcome invalid');
    mutateFuzz((fuzz) => { fuzz.targets[0].cases.find((entry) => entry.outcome === 'cpg').cpgNodes = 0; }, 'differential fuzz target abap2cpg case invalid');
    mutateFuzz((fuzz) => { fuzz.targets[0].cases[0] = null; }, 'differential fuzz target abap2cpg case invalid');
    const allowed = structuredClone(fixture.artifacts);
    for (const target of allowed.fuzz.targets) {
      for (const entry of target.cases) {
        if (entry.bucket === 'hostile' || entry.bucket === 'generated') {
          entry.outcome = 'nonfatal';
          entry.cpgNodes = 0;
        }
      }
    }
    assert.deepEqual(evaluateVariant(directory, allowed, fixture.repo).violations, []);
  });
});

test('evaluateProviderArtifacts rejects DST seeds, rules, faults, cases, flow invariance and task accounting failures', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const mutateDst = (mutator, expected) => {
      const next = structuredClone(fixture.artifacts);
      mutator(next.dst);
      const result = evaluateVariant(directory, next, fixture.repo);
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    mutateDst((dst) => { dst.scenarios[1].seeds = dst.scenarios[1].seeds.slice(0, 3); }, 'differential dst scenario dataflow-engine-scheduler seeds mismatch');
    mutateDst((dst) => { dst.scenarios[1].rules = dst.scenarios[1].rules.slice(1); }, 'differential dst scenario dataflow-engine-scheduler rules mismatch');
    mutateDst((dst) => { dst.scenarios[1].faults = dst.scenarios[1].faults.slice(1); }, 'differential dst scenario dataflow-engine-scheduler faults mismatch');
    mutateDst((dst) => { dst.scenarios[1].cases.pop(); }, 'differential dst scenario dataflow-engine-scheduler cases mismatch');
    mutateDst((dst) => { dst.scenarios[1].cases[0].flowDigest = 'b'.repeat(64); }, 'differential dst scenario dataflow-engine-scheduler flow invariant failed');
    mutateDst((dst) => { dst.scenarios[1].cases[0].flowDigest = 'xyz'; }, 'differential dst scenario dataflow-engine-scheduler flow invariant failed');
    mutateDst((dst) => { dst.scenarios[1].cases[0].tasksCompleted = 1; dst.scenarios[1].cases[0].tasksHeld = 0; }, 'differential dst scenario dataflow-engine-scheduler task accounting failed');
    mutateDst((dst) => { dst.scenarios[1].cases[0].cpgClosed = false; }, 'differential dst scenario dataflow-engine-scheduler task accounting failed');
    mutateDst((dst) => { dst.scenarios[1].cases[0].tasksSubmitted = 0; }, 'differential dst scenario dataflow-engine-scheduler task accounting failed');
    mutateDst((dst) => { dst.scenarios[1].cases[0] = null; }, 'differential dst scenario dataflow-engine-scheduler case invalid');
    mutateDst((dst) => { dst.scenarios = dst.scenarios.reverse(); }, 'differential dst scenarios mismatch');
  });
});

test('evaluateProviderArtifacts rejects property, mutation and model evidence failures', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const mutateLane = (lane, mutator, expected) => {
      const next = structuredClone(fixture.artifacts);
      mutator(next[lane]);
      const result = evaluateVariant(directory, next, fixture.repo);
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    mutateLane('property', (property) => { property.properties[0].checked += 1; }, 'differential property canonical-json-determinism failed or skipped');
    mutateLane('property', (property) => { property.properties[1].evidenceDigest = '0'.repeat(64); }, 'differential property dst-seed-contract failed or skipped');
    mutateLane('property', (property) => { property.properties[2].passed = false; }, 'differential property fuzz-corpus-bounded failed or skipped');
    mutateLane('property', (property) => { delete property.properties[3].evidenceDigest; }, 'differential property fuzz-generated-determinism invalid');
    mutateLane('mutation', (mutation) => { mutation.floor = 81; }, 'differential mutation floor mismatch');
    mutateLane('mutation', (mutation) => { mutation.coverageFloor = 99; }, 'differential mutation coverageFloor mismatch');
    mutateLane('mutation', (mutation) => { mutation.requiredKilled = []; }, 'differential mutation requiredKilled mismatch');
    mutateLane('mutation', (mutation) => { mutation.mutants.pop(); }, 'differential mutation ids mismatch');
    mutateLane('mutation', (mutation) => { mutation.mutants[0].status = 'skipped'; }, 'differential mutation row invalid');
    mutateLane('mutation', (mutation) => { mutation.mutants.find((entry) => entry.id === 'dangerous-functions-full-name').status = 'survived'; }, 'differential mutation required mutant dangerous-functions-full-name was survived');
    mutateLane('mutation', (mutation) => {
      const nonRequired = mutation.mutants.filter((entry) => !mutation.requiredKilled.includes(entry.id)).slice(0, 3);
      for (const entry of nonRequired) entry.status = 'survived';
    }, 'differential mutation score below floor');
    mutateLane('model', (model) => { model.statesGenerated = 32; }, 'differential model counts mismatch');
    mutateLane('model', (model) => { model.statesDigest = '0'.repeat(64); }, 'differential model statesDigest mismatch');
    mutateLane('model', (model) => { model.invariants[0].passed = false; }, 'differential model invariant failed');
    mutateLane('model', (model) => { model.invariants[0].checkedStates = 8; }, 'differential model checkedStates mismatch');
    mutateLane('model', (model) => { model.invariants.pop(); }, 'differential model invariants mismatch');
    mutateLane('model', (model) => { model.operators[0].evaluated = false; }, 'differential model operator not evaluated');
    mutateLane('model', (model) => { model.operators.pop(); }, 'differential model operators mismatch');
    mutateLane('model', (model) => { model.invariantFailures = ['failure']; }, 'differential model invariantFailures present');
  });
});

test('evaluateProviderArtifacts rejects invalid metrics and budget overruns', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const mutateFuzz = (mutator, expected) => {
      const next = structuredClone(fixture.artifacts);
      mutator(next.fuzz);
      const result = evaluateVariant(directory, next, fixture.repo);
      assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
    };
    mutateFuzz((fuzz) => { fuzz.metrics.wallMs = 7200001; }, 'differential fuzz budget exceeded wallMs 7200001 > 7200000');
    mutateFuzz((fuzz) => { fuzz.metrics.peakRssBytes = 4294967297; }, 'differential fuzz budget exceeded peakRssBytes 4294967297 > 4294967296');
    mutateFuzz((fuzz) => { fuzz.metrics.wallMs = 0; }, 'differential fuzz metrics invalid');
    mutateFuzz((fuzz) => { fuzz.metrics.wallMs = 1.5; }, 'differential invalid JSON fuzz.json');
    mutateFuzz((fuzz) => { fuzz.metrics.wallMs = '100'; }, 'differential fuzz metrics invalid');
    mutateFuzz((fuzz) => { fuzz.metrics.wallMs = -1; }, 'differential fuzz metrics invalid');
    const oversized = structuredClone(fixture.artifacts);
    const artifactDir = join(directory, 'artifacts');
    writeArtifacts(ROOT, artifactDir, oversized, { repo: fixture.repo.repo });
    const modelPath = join(artifactDir, 'model.json');
    const text = readFileSync(modelPath, 'utf8');
    const padded = `${text}${' '.repeat(1048577 - Buffer.byteLength(text, 'utf8'))}`;
    writeFileSync(modelPath, padded, 'utf8');
    mutateManifest(directory, artifactDir, (manifest) => { manifest.artifacts['model.json'] = sha256Bytes(Buffer.from(padded, 'utf8')); });
    const result = evaluateProviderArtifacts(ROOT, artifactDir, { repo: fixture.repo.repo });
    assert.equal(result.violations.some((entry) => entry.startsWith('differential model budget exceeded artifactBytes') && entry.endsWith('> 1048576')), true, JSON.stringify(result.violations));
  });
});

test('compareDifferentialRuns validates provenance-bound sets, mode parity and mutation kill superset', () => {
  withTemp((directory) => {
    const repo = initCandidateRepo(join(directory, 'repo'));
    const digests = laneCorpusDigests(ROOT);
    const oracleArtifacts = buildArtifacts({ root: ROOT, digests, provider: 'scala' });
    const candidateArtifacts = buildArtifacts({ root: ROOT, digests, provider: 'rust' });
    const oracleDir = join(directory, 'oracle');
    const candidateDir = join(directory, 'candidate');
    writeArtifacts(ROOT, oracleDir, oracleArtifacts, { repo: repo.repo });
    writeArtifacts(ROOT, candidateDir, candidateArtifacts, { repo: repo.repo });
    let result = compareDifferentialRuns(ROOT, oracleDir, candidateDir, { oracleRepo: repo.repo, candidateRepo: repo.repo });
    assert.deepEqual(result.violations, []);
    assert.equal(result.matched, 5);
    assert.equal(result.total, 5);
    assert.equal(result.oracleProvider, 'scala');
    assert.equal(result.candidateProvider, 'rust');
    assert.deepEqual(result.lanes, LANES);
    const mutated = structuredClone(candidateArtifacts);
    const target = mutated.mutation.mutants.find((entry) => !mutated.mutation.requiredKilled.includes(entry.id));
    target.status = 'survived';
    writeArtifacts(ROOT, candidateDir, mutated, { repo: repo.repo });
    result = compareDifferentialRuns(ROOT, oracleDir, candidateDir, { oracleRepo: repo.repo, candidateRepo: repo.repo });
    assert.equal(result.violations.includes(`differential mutation parity ${target.id} survived on candidate but killed by oracle`), true, JSON.stringify(result.violations));
    assert.equal(result.matched, 0);
    writeArtifacts(ROOT, oracleDir, buildArtifacts({ root: ROOT, digests, provider: 'scala', dstMode: 'nightly' }), { repo: repo.repo });
    writeArtifacts(ROOT, candidateDir, candidateArtifacts, { repo: repo.repo });
    result = compareDifferentialRuns(ROOT, oracleDir, candidateDir, { oracleRepo: repo.repo, candidateRepo: repo.repo });
    assert.equal(result.violations.includes('differential compare mode mismatch dst'), true, JSON.stringify(result.violations));
    rmSync(join(oracleDir, 'fuzz.json'));
    result = compareDifferentialRuns(ROOT, oracleDir, candidateDir, { oracleRepo: repo.repo, candidateRepo: repo.repo });
    assert.equal(result.violations.includes('oracle: differential missing artifact fuzz.json'), true, JSON.stringify(result.violations));
    result = compareDifferentialRuns(ROOT, oracleDir, candidateDir, {});
    assert.equal(result.violations.includes('oracle: differential candidate repo required'), true);
    assert.equal(result.violations.includes('candidate: differential candidate repo required'), true);
    assert.equal(result.matched, 0);
  });
});

test('checkDifferentialLanes CLI validates static, artifact and compare modes and reports', () => {
  withTemp((directory) => {
    const fixture = setupArtifactFixture(directory);
    const artifactDir = join(directory, 'artifacts');
    writeArtifacts(ROOT, artifactDir, fixture.artifacts, { repo: fixture.repo.repo });
    const staticRun = runProcess(process.execPath, ['guardrails/scripts/check-differential-lanes.mjs'], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(staticRun.status, 0, staticRun.stderr);
    assert.equal(staticRun.stdout.includes('differential: 5 lanes, 4 properties, model 33/9, budgets valid'), true);
    const summary = readJson(ROOT, 'guardrails/reports/differential/summary.json');
    assert.equal(summary.status, 'passed');
    assert.deepEqual(summary.lanes, LANES);
    const baseRun = runProcess(process.execPath, ['guardrails/scripts/check-differential-lanes.mjs', '--base-ref', 'HEAD'], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(baseRun.status, 0, baseRun.stderr);
    const artifactsRun = runProcess(process.execPath, ['guardrails/scripts/check-differential-lanes.mjs', '--artifacts', artifactDir, '--repo', fixture.repo.repo], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(artifactsRun.status, 0, artifactsRun.stderr);
    assert.equal(artifactsRun.stdout.includes('differential artifacts: 5/5 lanes valid'), true);
    const artifactSummary = readJson(ROOT, 'guardrails/reports/differential/artifacts-summary.json');
    assert.equal(artifactSummary.status, 'passed');
    assert.equal(artifactSummary.lanes.length, 5);
    const invalidRun = runProcess(process.execPath, ['guardrails/scripts/check-differential-lanes.mjs', '--artifacts', join(directory, 'missing'), '--repo', fixture.repo.repo], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(invalidRun.status, 1);
    assert.equal(invalidRun.stderr.includes('differential artifact directory invalid'), true);
    const oracleDir = join(directory, 'oracle');
    writeArtifacts(ROOT, oracleDir, buildArtifacts({ root: ROOT, digests: fixture.digests, provider: 'scala' }), { repo: fixture.repo.repo });
    const compareRun = runProcess(process.execPath, [
      'guardrails/scripts/check-differential-lanes.mjs',
      '--oracle', oracleDir, '--oracle-repo', fixture.repo.repo,
      '--candidate', artifactDir, '--candidate-repo', fixture.repo.repo,
    ], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(compareRun.status, 0, compareRun.stderr);
    assert.equal(compareRun.stdout.includes('differential: 5/5 lanes matched'), true);
    const compareSummary = readJson(ROOT, 'guardrails/reports/differential/compare-summary.json');
    assert.equal(compareSummary.status, 'passed');
    assert.equal(compareSummary.matched, 5);
    assert.equal(compareSummary.oracleProvider, 'scala');
    assert.equal(compareSummary.candidateProvider, 'rust');
    const usageRun = runProcess(process.execPath, ['guardrails/scripts/check-differential-lanes.mjs', '--unknown'], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(usageRun.status, 2);
    assert.equal(usageRun.stderr.includes('usage: check-differential-lanes.mjs [--base-ref <ref>] | --artifacts <dir> --repo <repo> | --oracle <dir> --oracle-repo <repo> --candidate <dir> --candidate-repo <repo>'), true);
  });
});
