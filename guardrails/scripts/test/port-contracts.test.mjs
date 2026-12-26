import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { PORT_ABSOLUTE_FLOORS, REQUIRED_PORT_LAYERS, bundleArtifacts, checkPortOracle } from '../check-port-oracle.mjs';
import { comparePortBundles, exportOracleBundle, isSafeRelativePath } from '../check-port-parity.mjs';
import { copyRel, withTemp } from './helpers.mjs';
import {
  EXPECTED_BUNDLE_PATHS,
  buildCandidateManifest,
  initCandidateRepo,
  portFixtureFiles,
  readCandidateJson,
  writeCandidateFile,
  writeCandidateFixture,
  writeCandidateManifest
} from './port-contracts-fixtures.mjs';

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function withPortTree(callback) {
  withTemp((directory) => {
    copyRel(directory, portFixtureFiles());
    callback(directory);
  });
}

function withCandidate(callback) {
  withTemp((directory) => {
    const candidate = join(directory, 'candidate');
    const repo = join(directory, 'repo');
    mkdirSync(candidate, { recursive: true });
    mkdirSync(repo, { recursive: true });
    writeCandidateFixture(ROOT, candidate);
    initCandidateRepo(repo);
    const manifest = buildCandidateManifest(ROOT, candidate, repo);
    writeCandidateManifest(candidate, manifest);
    callback({ directory, candidate, repo, manifest });
  });
}

function listRelativeFiles(root, relDir = '') {
  const files = [];
  const absolute = relDir === '' ? root : join(root, ...relDir.split('/'));
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...listRelativeFiles(root, rel));
    else files.push(rel);
  }
  return files.sort();
}

function assertTopLevelFailure(result, message) {
  assert.equal(result.violations.includes(message), true, `expected ${message} in ${JSON.stringify(result.violations)}`);
  assert.equal(result.violations.some((item) => item.includes('port config invalid:')), false);
  assert.deepEqual(result.violations, [...result.violations].sort());
  assert.deepEqual(result.coverage, { covered: 0, total: 9, uncovered: [...REQUIRED_PORT_LAYERS].sort() });
  assert.equal(result.layers.every((layer) => layer.covered === false), true);
}

function assertLayerFailure(result, layerId, messagePart) {
  assert.equal(result.violations.some((item) => item.includes(messagePart)), true, `expected ${messagePart} in ${JSON.stringify(result.violations)}`);
  assert.deepEqual(result.coverage, { covered: 8, total: 9, uncovered: [layerId] });
  assert.equal(result.layers.find((layer) => layer.id === layerId).covered, false);
}

test('checkPortOracle passes repository manifest and reports nine layers', () => {
  withPortTree((directory) => {
    const result = checkPortOracle(directory);
    assert.deepEqual(result.violations, []);
    assert.deepEqual(result.coverage, { covered: 9, total: 9, uncovered: [] });
    assert.deepEqual(result.layers, REQUIRED_PORT_LAYERS.map((id) => ({ id, covered: true })));
  });
  assert.deepEqual(checkPortOracle(ROOT).violations, []);
});

test('checkPortOracle rejects malformed manifest, layer order, lowered floors and missing or unknown layers', () => {
  withPortTree((directory) => {
    const configPath = join(directory, 'guardrails/contracts/port/config.json');
    const original = readFileSync(configPath, 'utf8');
    const mutate = (change, expected) => {
      const config = JSON.parse(original);
      change(config);
      writeJson(configPath, config);
      assertTopLevelFailure(checkPortOracle(directory), expected);
    };
    mutate((config) => {
      config.version = 2;
    }, 'port config version must be 1');
    mutate((config) => {
      [config.layers[0], config.layers[1]] = [config.layers[1], config.layers[0]];
    }, 'port config layers must contain exactly 9 layers in order');
    mutate((config) => {
      config.layers.find((layer) => layer.id === 'behavior').floors.minFixtures = 12;
    }, 'port config layer behavior floor minFixtures below absolute minimum 13');
    mutate((config) => {
      config.layers.find((layer) => layer.id === 'behavior').floors.minDataflowFixtures = 12;
    }, 'port config layer behavior floor minDataflowFixtures below absolute minimum 13');
    mutate((config) => {
      config.layers = config.layers.filter((layer) => layer.id !== 'model');
    }, 'port config missing layer model');
    mutate((config) => {
      config.layers[0].id = 'provider';
      config.layers[0].validator = 'provider';
    }, 'port config unknown layer provider');
    mutate((config) => {
      config.bundle = null;
    }, 'port config bundle invalid');
    mutate((config) => {
      delete config.bundle;
    }, 'port config bundle invalid');
    mutate((config) => {
      config.bundle.snapshotExclusions = { META_DATA: ['ROOT'] };
    }, 'port config snapshotExclusions invalid');
    writeFileSync(configPath, original, 'utf8');
  });
});

test('checkPortOracle rejects tampered schema, behavior, CLI, querydb, fuzz, mutation, dst, chaos and model artifact layers', () => {
  withPortTree((directory) => {
    const runTamper = (rel, kind, mutate, layerId, messagePart) => {
      const path = join(directory, ...rel.split('/'));
      const original = readFileSync(path);
      try {
        if (kind === 'text') {
          const next = mutate(original.toString('utf8'));
          writeFileSync(path, next, 'utf8');
        } else {
          const value = JSON.parse(original.toString('utf8'));
          mutate(value);
          writeJson(path, value);
        }
        assertLayerFailure(checkPortOracle(directory), layerId, messagePart);
      } finally {
        writeFileSync(path, original);
      }
    };
    runTamper('guardrails/contracts/cpg-schema.json', 'json', (value) => {
      value.cpgVersion = '0.0.0';
    }, 'schema', 'cpg-schema cpgVersion 0.0.0 differs from build.sbt');
    runTamper('guardrails/contracts/behavior/snapshots/c2cpg.json', 'json', (value) => {
      value.version = 1;
    }, 'behavior', 'snapshot c2cpg version must be 3');
    runTamper('guardrails/contracts/behavior/cli.json', 'json', (value) => {
      value.entries = value.entries.filter((entry) => entry.binary !== 'joern');
    }, 'cli', 'cli.json missing probe for inventory binary joern');
    runTamper('guardrails/inventory.json', 'json', (value) => {
      value.querydb.aliases.push({ scanner: 'bad/scanner', tests: ['querydb/src/test/scala/io/joern/scanners/c/DemoTests.scala'] });
    }, 'querydb', 'querydb alias scanner invalid or duplicate: bad/scanner');
    runTamper('guardrails/fuzz/config.json', 'json', (value) => {
      value.targets[0].minCpgInputs = 0;
    }, 'fuzz', 'minCpgInputs invalid or below threshold floor');
    runTamper('guardrails/mutation/config.json', 'json', (value) => {
      value.floor = 50;
    }, 'mutation', 'mutation floor must be integer >= 80');
    runTamper('guardrails/dst/config.json', 'json', (value) => {
      value.scenarios = value.scenarios.filter((scenario) => scenario.id !== 'dataflow-engine-scheduler');
    }, 'dst', 'dst missing scenario dataflow-engine-scheduler');
    runTamper('guardrails/chaos/scenarios.json', 'json', (value) => {
      value.handlers.pop();
    }, 'chaos', 'unknown handler');
    runTamper('guardrails/model/WorkspaceLifecycle.tla', 'text', (value) => `${value}\nEXTRA\n`, 'model', 'differs from model-template generated text');
    const schemaPath = join(directory, 'guardrails/contracts/cpg-schema.json');
    const originalSchema = readFileSync(schemaPath);
    try {
      const schema = JSON.parse(originalSchema.toString('utf8'));
      schema.nodeProperties.CALL = [];
      writeJson(schemaPath, schema);
      const structural = checkPortOracle(directory);
      assert.deepEqual(structural.coverage.uncovered, ['behavior', 'schema']);
      assert.equal(structural.violations.some((item) => item.includes('cpg-schema propertyTypes keys must equal nodeProperties property union')), true);
      assert.equal(structural.violations.some((item) => item.includes('node properties invalid')), true);
    } finally {
      writeFileSync(schemaPath, originalSchema);
    }
    const configPath = join(directory, 'guardrails/contracts/port/config.json');
    const originalConfig = readFileSync(configPath);
    try {
      const config = JSON.parse(originalConfig.toString('utf8'));
      const actuals = {
        schema: { minArtifacts: 1 },
        behavior: { minFixtures: 13, minDataflowFixtures: 13 },
        cli: { minEntries: 21 },
        querydb: { minScanners: 37, minTests: 41 },
        fuzz: { minTargets: 13, minSeeds: 3, minCasesPerSeed: 4 },
        mutation: { minMutants: 12, minScore: 80, minCoverage: 100 },
        dst: { minScenarios: 2, minSeeds: 4, minNightlySeeds: 8 },
        chaos: { minHandlers: 14, minScenarios: 14 },
        model: { minFiles: 3 }
      };
      for (const layer of config.layers) {
        for (const key of Object.keys(layer.floors)) layer.floors[key] = actuals[layer.id][key] + 1;
      }
      writeJson(configPath, config);
      const floors = checkPortOracle(directory);
      assert.deepEqual(floors.coverage, { covered: 0, total: 9, uncovered: [...REQUIRED_PORT_LAYERS].sort() });
      for (const layer of REQUIRED_PORT_LAYERS) {
        for (const key of Object.keys(PORT_ABSOLUTE_FLOORS[layer])) {
          assert.equal(floors.violations.includes(`port config layer ${layer} floor ${key} not met: got ${actuals[layer][key]}`), true);
        }
      }
    } finally {
      writeFileSync(configPath, originalConfig);
    }
  });
});

test('checkPortOracle validates Rust provider check partition and rejects changed neutral, deep or producer checks', () => {
  withPortTree((directory) => {
    const configPath = join(directory, 'guardrails/contracts/port/config.json');
    const original = readFileSync(configPath, 'utf8');
    const mutate = (change, expected) => {
      const config = JSON.parse(original);
      change(config);
      writeJson(configPath, config);
      assertTopLevelFailure(checkPortOracle(directory), expected);
    };
    mutate((config) => {
      config.rustProvider.neutralChecks = config.rustProvider.neutralChecks.filter((entry) => entry !== 'slop gate');
    }, 'port config rustProvider neutralChecks mismatch');
    mutate((config) => {
      config.rustProvider.requiredDeepChecks.pop();
    }, 'port config rustProvider requiredDeepChecks mismatch');
    mutate((config) => {
      config.rustProvider.producerChecks = config.rustProvider.producerChecks.filter((entry) => entry !== 'clippy');
    }, 'port config rustProvider producerChecks mismatch');
    mutate((config) => {
      config.rustProvider.extraChecks = ['extra'];
    }, 'port config rustProvider invalid');
    writeFileSync(configPath, original, 'utf8');
  });
});

test('checkPortOracle maps any manifest violation to zero covered layers and sorted violations', () => {
  withPortTree((directory) => {
    const configRel = 'guardrails/contracts/port/config.json';
    const configPath = join(directory, ...configRel.split('/'));
    const originalConfig = readFileSync(configPath, 'utf8');
    const behaviorPath = join(directory, 'guardrails/contracts/behavior/config.json');
    const originalBehavior = readFileSync(behaviorPath, 'utf8');
    const mutate = (rel, original, change, expected, extra) => {
      const target = join(directory, ...rel.split('/'));
      const value = JSON.parse(original);
      change(value);
      writeJson(target, value);
      assertTopLevelFailure(checkPortOracle(directory), expected);
      if (extra !== undefined) extra();
      writeFileSync(target, original, 'utf8');
    };
    mutate(configRel, originalConfig, (config) => {
      config.bundle.artifacts[0].candidate = '../outside.json';
    }, 'port config bundle unsafe path ../outside.json');
    mutate(configRel, originalConfig, (config) => {
      config.bundle.artifacts.find((artifact) => artifact.id === 'schema').candidate = 'schema2.json';
    }, 'port config bundle artifact schema mismatch', () => {
      assert.throws(() => bundleArtifacts(directory), /port config bundle artifact schema mismatch/);
    });
    mutate(configRel, originalConfig, (config) => {
      config.layers.find((layer) => layer.id === 'schema').files.push('guardrails/contracts/extra.json');
    }, 'port config layer schema files mismatch');
    mutate('guardrails/contracts/behavior/config.json', originalBehavior, (behavior) => {
      const fixture = behavior.fixtures.find((entry) => entry.id === 'abap2cpg');
      fixture.id = 'c2cpg';
      fixture.sourceFile = 'guardrails/contracts/behavior/fixtures/c2cpg.json';
      fixture.snapshot = 'guardrails/contracts/behavior/snapshots/c2cpg.json';
    }, 'port config bundle duplicate candidate path behavior/fixtures/c2cpg/c2cpg.json');
    mutate('guardrails/contracts/behavior/config.json', originalBehavior, (behavior) => {
      const fixture = behavior.fixtures.find((entry) => entry.id === 'abap2cpg');
      fixture.id = 'C2CPG';
      fixture.sourceFile = 'guardrails/contracts/behavior/fixtures/c2cpg.json';
      fixture.snapshot = 'guardrails/contracts/behavior/snapshots/c2cpg.json';
    }, 'port config bundle case-colliding candidate path behavior/fixtures/c2cpg/c2cpg.json');
    mutate('guardrails/contracts/behavior/config.json', originalBehavior, (behavior) => {
      behavior.fixtures.find((entry) => entry.id === 'abap2cpg').sourceFile = 'guardrails/contracts/behavior/fixtures/abap2cpg/renamed.abap';
    }, 'port config bundle expanded artifacts mismatch');
    writeFileSync(configPath, originalConfig, 'utf8');
    writeFileSync(behaviorPath, originalBehavior, 'utf8');
  });
});

test('exportOracleBundle writes exactly thirty-seven deterministic artifacts and validates empty destination', () => {
  withTemp((first) => {
    withTemp((second) => {
      withTemp((nonEmpty) => {
        const firstResult = exportOracleBundle(ROOT, first);
        assert.deepEqual(firstResult.violations, []);
        assert.deepEqual(firstResult.artifacts, EXPECTED_BUNDLE_PATHS);
        const secondResult = exportOracleBundle(ROOT, second);
        assert.deepEqual(secondResult.violations, []);
        assert.deepEqual(secondResult.artifacts, EXPECTED_BUNDLE_PATHS);
        assert.deepEqual(listRelativeFiles(first), EXPECTED_BUNDLE_PATHS);
        assert.equal(existsSync(join(first, 'manifest.json')), false);
        for (const rel of EXPECTED_BUNDLE_PATHS) {
          assert.equal(readFileSync(join(first, ...rel.split('/'))).equals(readFileSync(join(second, ...rel.split('/')))), true);
        }
        const stale = join(nonEmpty, 'stale.txt');
        writeFileSync(stale, 'stale', 'utf8');
        const blocked = exportOracleBundle(ROOT, nonEmpty);
        assert.deepEqual(blocked.violations, ['port parity export destination not empty']);
        assert.deepEqual(blocked.artifacts, []);
        assert.equal(readFileSync(stale, 'utf8'), 'stale');
      });
    });
  });
});

test('comparePortBundles accepts a valid candidate bundle with clean repository provenance', () => {
  withCandidate(({ candidate, repo }) => {
    const result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.deepEqual(result.violations, []);
    assert.equal(result.matched, 37);
    assert.equal(result.total, 37);
  });
});

test('comparePortBundles rejects an exported oracle directory without a candidate manifest', () => {
  withTemp((directory) => {
    const candidate = join(directory, 'bundle');
    const repo = join(directory, 'repo');
    mkdirSync(repo, { recursive: true });
    initCandidateRepo(repo);
    const exported = exportOracleBundle(ROOT, candidate);
    assert.deepEqual(exported.violations, []);
    const result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity missing manifest.json'), true);
    assert.equal(result.matched, 0);
    assert.equal(result.total, 37);
  });
});

test('comparePortBundles rejects missing, unexpected, symlinked and case-colliding candidate files', () => {
  withCandidate(({ candidate, repo }) => {
    rmSync(join(candidate, 'behavior', 'fixtures', 'c2cpg', 'c2cpg.json'));
    const missing = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(missing.violations.includes('port parity missing behavior/fixtures/c2cpg/c2cpg.json'), true);
    assert.equal(missing.matched, 36);
  });
  withCandidate(({ candidate, repo }) => {
    writeCandidateFile(candidate, 'target/extra.json', '{}');
    const unexpected = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(unexpected.violations.includes('port parity unexpected target/extra.json'), true);
    assert.equal(unexpected.matched, 37);
  });
  withCandidate(({ candidate, repo }) => {
    let created = false;
    try {
      symlinkSync(join(candidate, 'cli.json'), join(candidate, 'extra-link'));
      created = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) throw error;
    }
    if (created) {
      const linked = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
      assert.equal(linked.violations.includes('port parity unexpected symlink extra-link'), true);
      assert.equal(linked.matched, 37);
    }
  });
  withCandidate(({ candidate, repo }) => {
    writeCandidateFile(candidate, 'behavior/CONFIG.json', readCandidateJson(candidate, 'behavior/config.json'));
    if (readdirSync(join(candidate, 'behavior')).includes('CONFIG.json')) {
      const collided = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
      assert.equal(collided.violations.includes('port parity unexpected case-colliding behavior/CONFIG.json'), true);
      assert.equal(collided.matched, 37);
    }
  });
});

test('comparePortBundles rejects dirty, mismatched or missing candidate repository and producer provenance', () => {
  assert.equal(isSafeRelativePath('bin/rust-producer'), true);
  assert.equal(isSafeRelativePath('D:/outside/producer'), false);
  assert.equal(isSafeRelativePath('//server/share/producer'), false);
  assert.equal(isSafeRelativePath('../outside/producer'), false);
  withCandidate(({ directory, candidate, repo, manifest }) => {
    const compare = () => comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    const baseline = JSON.parse(JSON.stringify(manifest));
    const withManifest = (change, expected) => {
      const next = JSON.parse(JSON.stringify(baseline));
      change(next);
      writeCandidateManifest(candidate, next);
      const result = compare();
      assert.equal(result.violations.includes(expected), true, `expected ${expected} in ${JSON.stringify(result.violations)}`);
      return result;
    };
    const untracked = join(repo, 'untracked.txt');
    writeFileSync(untracked, 'dirty', 'utf8');
    writeCandidateManifest(candidate, baseline);
    assert.equal(compare().violations.includes('port parity candidate tree dirty'), true);
    rmSync(untracked);
    withManifest((value) => {
      value.implementationCommit = '0'.repeat(40);
    }, 'port parity implementation commit mismatch');
    withManifest((value) => {
      value.producer.path = 'bin/missing-producer';
      value.generatorCommand = ['bin/missing-producer', 'export'];
    }, 'port parity producer missing bin/missing-producer');
    withManifest((value) => {
      value.producer.sha256 = '0'.repeat(64);
    }, 'port parity producer hash mismatch');
    withManifest((value) => {
      value.generatorCommand = ['other-producer', 'export'];
    }, 'port parity generator command mismatch');
    withManifest((value) => {
      value.oracleCommit = '0'.repeat(40);
    }, 'port parity oracle commit mismatch');
    writeCandidateManifest(candidate, baseline);
    const unavailable = comparePortBundles(ROOT, candidate, { candidateRepo: join(directory, 'missing-repo') });
    assert.equal(unavailable.violations.includes('port parity candidate repo unavailable'), true);
    const unsafe = withManifest((value) => {
      value.producer.path = '../outside';
    }, 'port parity unsafe candidate path ../outside');
    assert.equal(unsafe.matched, 0);
  });
  withTemp((directory) => {
    const candidate = join(directory, 'candidate');
    const repo = join(directory, 'repo');
    const outside = join(directory, 'outside');
    mkdirSync(candidate, { recursive: true });
    mkdirSync(repo, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeCandidateFixture(ROOT, candidate);
    let linked = false;
    try {
      symlinkSync(outside, join(repo, 'bin'), process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) throw error;
    }
    if (linked) {
      initCandidateRepo(repo);
      const manifest = buildCandidateManifest(ROOT, candidate, repo);
      writeCandidateManifest(candidate, manifest);
      const result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
      assert.equal(result.violations.some((item) => item.includes('port parity unsafe candidate path bin/rust-producer')), true);
    }
  });
});

test('comparePortBundles rejects schema, behavior config, fixture, snapshot, CLI and fuzz corpus mismatches', () => {
  withCandidate(({ candidate, repo }) => {
    const schema = readCandidateJson(candidate, 'cpg-schema.json');
    schema.cpgVersion = '0.0.0';
    writeCandidateFile(candidate, 'cpg-schema.json', schema);
    const behavior = readCandidateJson(candidate, 'behavior/config.json');
    behavior.excluded[0].reason = 'Changed behavior exclusion reason text.';
    writeCandidateFile(candidate, 'behavior/config.json', behavior);
    writeCandidateFile(candidate, 'behavior/fixtures/c2cpg/c2cpg.json', `${readFileSync(join(candidate, 'behavior/fixtures/c2cpg/c2cpg.json'), 'utf8')}\n// extra line\n`);
    const snapshot = readCandidateJson(candidate, 'behavior/snapshots/c2cpg.json');
    snapshot.observables.reachableBy = [...snapshot.observables.reachableBy, 'zzz:zzz'];
    writeCandidateFile(candidate, 'behavior/snapshots/c2cpg.json', snapshot);
    const cli = readCandidateJson(candidate, 'cli.json');
    cli.entries[0].firstToken = 'changed';
    writeCandidateFile(candidate, 'cli.json', cli);
    const corpus = readCandidateJson(candidate, 'fuzz/corpus.json');
    corpus.version = 2;
    writeCandidateFile(candidate, 'fuzz/corpus.json', corpus);
    const manifest = buildCandidateManifest(ROOT, candidate, repo);
    writeCandidateManifest(candidate, manifest);
    const result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    for (const rel of ['cpg-schema.json', 'behavior/config.json', 'behavior/fixtures/c2cpg/c2cpg.json', 'behavior/snapshots/c2cpg.json', 'cli.json', 'fuzz/corpus.json']) {
      assert.equal(result.violations.includes(`port parity mismatch ${rel}`), true, `expected mismatch ${rel}`);
    }
    assert.equal(result.matched, 31);
    assert.equal(result.total, 37);
  });
});

test('comparePortBundles accepts only observed leaf divergences and rejects stale, malformed, multi-entry mismatch or unlisted snapshot differences', () => {
  withTemp((directory) => {
    const oracle = join(directory, 'oracle');
    const candidate = join(directory, 'candidate');
    const repo = join(directory, 'repo');
    mkdirSync(oracle, { recursive: true });
    mkdirSync(candidate, { recursive: true });
    mkdirSync(repo, { recursive: true });
    copyRel(oracle, portFixtureFiles());
    const oracleGit = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: oracle });
    assert.equal(oracleGit(['init']).status, 0);
    assert.equal(oracleGit(['add', '.']).status, 0);
    assert.equal(oracleGit(['commit', '-m', 'oracle']).status, 0);
    initCandidateRepo(repo);
    writeCandidateFixture(oracle, candidate);
    const oracleConfigPath = join(oracle, 'guardrails/contracts/behavior/config.json');
    const setDivergences = (entries) => {
      const config = JSON.parse(readFileSync(oracleConfigPath, 'utf8'));
      config.divergences = entries;
      writeFileSync(oracleConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    };
    const writeCandidateSnapshot = (mutate) => {
      const snapshot = readCandidateJson(candidate, 'behavior/snapshots/c2cpg.json');
      mutate(snapshot);
      writeCandidateFile(candidate, 'behavior/snapshots/c2cpg.json', snapshot);
    };
    const refreshManifest = () => {
      const manifest = buildCandidateManifest(oracle, candidate, repo);
      writeCandidateManifest(candidate, manifest);
      return manifest;
    };
    const baseSnapshot = readCandidateJson(candidate, 'behavior/snapshots/c2cpg.json');
    const callIndex = baseSnapshot.observables.resolvedCalls.length - 1;
    const baseCode = baseSnapshot.observables.resolvedCalls[callIndex].code;
    const expectedCode = `${typeof baseCode === 'string' ? baseCode : 'call'}Candidate`;
    const entry = {
      expected: expectedCode,
      fixture: 'c2cpg',
      id: 'RD-001',
      pointer: `/observables/resolvedCalls/${callIndex}/code`,
      reason: 'Approved candidate resolved-call difference for the oracle.'
    };
    setDivergences([entry]);
    writeCandidateSnapshot((snapshot) => {
      snapshot.observables.resolvedCalls[callIndex].code = expectedCode;
    });
    refreshManifest();
    let result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.deepEqual(result.violations, []);
    assert.equal(result.matched, 37);
    assert.equal(result.total, 37);
    assert.deepEqual(result.acceptedDivergences, ['RD-001']);
    writeCandidateSnapshot((snapshot) => {
      snapshot.observables.resolvedCalls[callIndex].code = 'zzzOtherCode';
    });
    refreshManifest();
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity divergence expected mismatch RD-001'), true);
    assert.equal(result.matched, 36);
    writeCandidateFixture(oracle, candidate);
    refreshManifest();
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity divergence not observed RD-001'), true);
    assert.equal(result.matched, 36);
    writeCandidateFixture(oracle, candidate);
    const reachIndex = baseSnapshot.observables.reachableBy.length - 1;
    const entryTwo = {
      expected: 'IDENTIFIER:zzzCandidate',
      fixture: 'c2cpg',
      id: 'RD-002',
      pointer: `/observables/reachableBy/${reachIndex}`,
      reason: 'Approved candidate reachable-by identity difference for the oracle.'
    };
    setDivergences([entry, entryTwo]);
    writeCandidateSnapshot((snapshot) => {
      snapshot.observables.resolvedCalls[callIndex].code = expectedCode;
      snapshot.observables.reachableBy[reachIndex] = 'IDENTIFIER:zzzCandidate';
    });
    refreshManifest();
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.deepEqual(result.violations, []);
    assert.deepEqual(result.acceptedDivergences, ['RD-001', 'RD-002']);
    assert.equal(result.matched, 37);
    setDivergences([]);
    writeCandidateSnapshot((snapshot) => {
      snapshot.observables.resolvedCalls[callIndex].code = 'zzzUnlistedCode';
    });
    refreshManifest();
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity mismatch behavior/snapshots/c2cpg.json'), true);
    assert.equal(result.matched, 36);
    setDivergences([]);
    writeCandidateSnapshot((snapshot) => {
      snapshot.extra = true;
    });
    refreshManifest();
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity invalid snapshot behavior/snapshots/c2cpg.json'), true);
    writeCandidateFixture(oracle, candidate);
    setDivergences([{ ...entry, pointer: '/nodes' }]);
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('behavior divergence RD-001 pointer invalid'), true);
    assert.equal(result.matched, 0);
    writeCandidateFixture(oracle, candidate);
    setDivergences([entry]);
    writeCandidateSnapshot((snapshot) => {
      snapshot.observables.resolvedCalls[callIndex].code = expectedCode;
    });
    const brokenManifest = refreshManifest();
    brokenManifest.artifacts['behavior/snapshots/c2cpg.json'] = '0'.repeat(64);
    writeCandidateManifest(candidate, brokenManifest);
    result = comparePortBundles(oracle, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity manifest hash mismatch behavior/snapshots/c2cpg.json'), true);
    assert.equal(result.matched, 36);
  });
});

test('comparePortBundles rejects invalid JSON, duplicate JSON keys, unsafe paths, invalid manifest hashes and stale export files', () => {
  withCandidate(({ candidate, repo }) => {
    const baseline = () => {
      writeCandidateFixture(ROOT, candidate);
      const manifest = buildCandidateManifest(ROOT, candidate, repo);
      writeCandidateManifest(candidate, manifest);
      return manifest;
    };
    baseline();
    writeCandidateFile(candidate, 'fuzz/corpus.json', '{"version":1,"version":1}');
    let manifest = buildCandidateManifest(ROOT, candidate, repo);
    writeCandidateManifest(candidate, manifest);
    let result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity invalid JSON fuzz/corpus.json'), true);
    assert.equal(result.matched, 36);
    baseline();
    manifest = buildCandidateManifest(ROOT, candidate, repo);
    manifest.producer.path = '../outside';
    writeCandidateManifest(candidate, manifest);
    result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity unsafe candidate path ../outside'), true);
    assert.equal(result.matched, 0);
    baseline();
    manifest = buildCandidateManifest(ROOT, candidate, repo);
    manifest.artifacts['cpg-schema.json'] = '0'.repeat(64);
    writeCandidateManifest(candidate, manifest);
    result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity manifest hash mismatch cpg-schema.json'), true);
    assert.equal(result.matched, 36);
    baseline();
    manifest = buildCandidateManifest(ROOT, candidate, repo);
    delete manifest.artifacts['cpg-schema.json'];
    writeCandidateManifest(candidate, manifest);
    result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity manifest artifacts invalid'), true);
    assert.equal(result.matched, 0);
    baseline();
    manifest = buildCandidateManifest(ROOT, candidate, repo);
    manifest.oracleExport = ['copied'];
    writeCandidateManifest(candidate, manifest);
    result = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
    assert.equal(result.violations.includes('port parity invalid manifest'), true);
    assert.equal(result.matched, 0);
    for (const raw of ['null', '[]', '"manifest"']) {
      baseline();
      writeFileSync(join(candidate, 'manifest.json'), `${raw}\n`, 'utf8');
      const invalid = comparePortBundles(ROOT, candidate, { candidateRepo: repo });
      assert.equal(invalid.violations.includes('port parity invalid manifest'), true);
      assert.equal(invalid.matched, 0);
      const cliResult = runProcess(
        process.execPath,
        ['guardrails/scripts/check-port-parity.mjs', '--candidate', candidate, '--candidate-repo', repo],
        { cwd: ROOT, timeoutMs: 120000 }
      );
      assert.equal(cliResult.status, 1);
      assert.equal(cliResult.stdout.includes('oracle artifacts matched'), false);
    }
  });
  withTemp((destination) => {
    writeFileSync(join(destination, 'stale.txt'), 'stale', 'utf8');
    const result = exportOracleBundle(ROOT, destination);
    assert.deepEqual(result.violations, ['port parity export destination not empty']);
    assert.deepEqual(result.artifacts, []);
  });
});
