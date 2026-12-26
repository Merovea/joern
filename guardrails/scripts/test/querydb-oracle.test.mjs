import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import {
  ALLOWED_EMPTY_QUERY_NAMES,
  REQUIRED_QUERYDB_EXPECTED_PATHS,
  REQUIRED_QUERYDB_FIXTURE_PATHS,
  REQUIRED_QUERYDB_QUERIES,
  REQUIRED_QUERYDB_SCANNERS,
  REQUIRED_TRAVERSAL_OPERATIONS,
  compareQuerydbResults,
  validateQuerydbOracle
} from '../check-querydb-oracle.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const ORACLE_ROOT = 'guardrails/contracts/querydb';
const SCHEMA_PATH = 'guardrails/contracts/cpg-schema.json';

function writeText(root, rel, text) {
  const target = join(root, ...rel.split('/'));
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, text, 'utf8');
}

function writeJson(root, rel, value) {
  writeText(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

function readJsonFile(root, rel) {
  return JSON.parse(readFileSync(join(root, ...rel.split('/')), 'utf8'));
}

function withOracleTree(callback) {
  withTemp((directory) => {
    copyRel(directory, [
      'guardrails/contracts',
      'querydb/src/main/scala/io/joern/scanners',
      'querydb/src/test/scala/io/joern/querydb/guardrails'
    ]);
    callback(directory);
  });
}

function mutatedValidation(root, rel, mutate, textKind = false) {
  const path = join(root, ...rel.split('/'));
  const original = readFileSync(path);
  try {
    if (textKind) {
      writeFileSync(path, mutate(original.toString('utf8')), 'utf8');
    } else {
      const value = JSON.parse(original.toString('utf8'));
      mutate(value);
      writeText(root, rel, `${JSON.stringify(value, null, 2)}\n`);
    }
    return validateQuerydbOracle(root);
  } finally {
    writeFileSync(path, original);
  }
}

function scannerResult(expected) {
  return {
    queries: expected.queries.map((entry) => ({ evidence: entry.evidence, name: entry.name })),
    fixtures: expected.fixtures,
    language: expected.language,
    scanner: expected.scanner,
    version: expected.version
  };
}

function writeCandidateResults(root, resultsRoot) {
  mkdirSync(resultsRoot, { recursive: true });
  for (const id of REQUIRED_QUERYDB_SCANNERS) {
    const expected = readJsonFile(root, `${ORACLE_ROOT}/expected/${id}.json`);
    writeText(resultsRoot, `${id}.json`, `${JSON.stringify(scannerResult(expected), null, 4)}\n`);
  }
  const traversal = readJsonFile(root, `${ORACLE_ROOT}/traversal.json`);
  const candidateTraversal = {
    cases: traversal.cases.map((entry) => ({ id: entry.id, results: entry.expected })),
    version: 1
  };
  writeText(resultsRoot, 'traversal.json', `${JSON.stringify(candidateTraversal, null, 2)}\n`);
}

function withCandidateResults(callback) {
  withTemp((directory) => {
    const results = join(directory, 'results');
    writeCandidateResults(ROOT, results);
    callback(directory, results);
  });
}

function findQueryWithEvidence(root, minimumLength) {
  for (const id of REQUIRED_QUERYDB_SCANNERS) {
    const rel = `${ORACLE_ROOT}/expected/${id}.json`;
    const expected = readJsonFile(root, rel);
    const query = expected.queries.find((entry) => entry.evidence.length >= minimumLength);
    if (query !== undefined) return { rel, scanner: id, queryName: query.name };
  }
  throw new Error('no query with enough evidence');
}

test('validateQuerydbOracle passes on repository oracle and reports exact counts', () => {
  const result = validateQuerydbOracle(ROOT);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.coverage, { covered: 37, total: 37, uncovered: [] });
  assert.equal(result.scannerCount, 37);
  assert.equal(result.fixtureCount, 50);
  assert.equal(result.queryCount, 58);
  assert.equal(result.nonEmptyQueryCount, 56);
  assert.equal(result.traversalCaseCount, 8);
  assert.equal(REQUIRED_QUERYDB_SCANNERS.length, 37);
  assert.equal(REQUIRED_QUERYDB_FIXTURE_PATHS.length, 50);
  assert.equal(REQUIRED_QUERYDB_EXPECTED_PATHS.length, 37);
  assert.equal(REQUIRED_TRAVERSAL_OPERATIONS.length, 8);
  assert.deepEqual(ALLOWED_EMPTY_QUERY_NAMES, ['too-long', 'vuln-prng-android-v16_18']);
  assert.equal(Object.values(REQUIRED_QUERYDB_QUERIES).reduce((sum, queries) => sum + queries.length, 0), 58);
  withOracleTree((directory) => {
    assert.deepEqual(validateQuerydbOracle(directory).violations, []);
  });
});

test('validateQuerydbOracle rejects malformed config, scanner sets and query lists', () => {
  withOracleTree((directory) => {
    const configRel = `${ORACLE_ROOT}/config.json`;
    const version = mutatedValidation(directory, configRel, (config) => {
      config.version = 2;
    });

    assert.equal(version.violations.includes('querydb oracle config version must be 1'), true);
    assert.deepEqual(version.coverage, { covered: 0, total: 37, uncovered: [...REQUIRED_QUERYDB_SCANNERS].sort() });
    const missing = mutatedValidation(directory, configRel, (config) => {
      config.scanners = config.scanners.filter((entry) => entry.id !== 'c/CopyLoops');
    });

    assert.equal(missing.violations.includes('querydb oracle missing scanner c/CopyLoops'), true);
    assert.equal(missing.violations.includes('querydb oracle config keys invalid'), true);
    const duplicate = mutatedValidation(directory, configRel, (config) => {
      config.scanners[1].id = config.scanners[0].id;
    });

    assert.equal(duplicate.violations.includes(`querydb oracle duplicate scanner ${REQUIRED_QUERYDB_SCANNERS[0]}`), true);
    const queries = mutatedValidation(directory, configRel, (config) => {
      config.scanners[0].queries = ['zzz-unknown'];
    });
    assert.equal(queries.violations.includes(`querydb oracle scanner ${REQUIRED_QUERYDB_SCANNERS[0]} query set mismatch`), true);
    const invalidQueries = mutatedValidation(directory, configRel, (config) => {
      config.scanners[0].queries = ['broadcast-to-file-write', 'broadcast-to-file-write'];
    });
    assert.equal(invalidQueries.violations.includes(`querydb oracle scanner ${REQUIRED_QUERYDB_SCANNERS[0]} queries invalid`), true);
    const unknown = mutatedValidation(directory, configRel, (config) => {
      config.scanners.push({ ...config.scanners[0], id: 'c/Unknown' });
    });

    assert.equal(unknown.violations.includes('querydb oracle unknown scanner c/Unknown'), true);
  });
});

test('validateQuerydbOracle rejects unsafe fixture paths, missing fixtures, digest drift and expected drift', () => {
  withOracleTree((directory) => {
    const configRel = `${ORACLE_ROOT}/config.json`;
    const unsafe = mutatedValidation(directory, configRel, (config) => {
      config.scanners[0].fixtureFiles[0] = '../outside.xml';
    });

    assert.equal(unsafe.violations.includes(`querydb oracle scanner ${REQUIRED_QUERYDB_SCANNERS[0]} fixture unsafe path ../outside.xml`), true);
    const missingFixture = mutatedValidation(directory, configRel, (config) => {
      config.scanners[0].fixtureFiles = config.scanners[0].fixtureFiles.map((entry) => entry.replace('AndroidManifest.xml', 'Missing.xml'));
    });

    assert.equal(missingFixture.violations.includes(`querydb oracle scanner ${REQUIRED_QUERYDB_SCANNERS[0]} fixture missing fixtures/${REQUIRED_QUERYDB_SCANNERS[0]}/Missing.xml`), true);
    const fixtureRel = `${ORACLE_ROOT}/fixtures/c/CopyLoops/Fixture.c`;
    const digest = mutatedValidation(directory, fixtureRel, (text) => `${text}\nint extra = 1;\n`, true);

    assert.equal(digest.violations.includes('querydb oracle scanner c/CopyLoops fixture digest mismatch fixtures/c/CopyLoops/Fixture.c'), true);
    rmSync(join(directory, ...`${ORACLE_ROOT}/expected/c/CopyLoops.json`.split('/')));
    const missingExpected = validateQuerydbOracle(directory);
    assert.equal(missingExpected.violations.includes('querydb oracle scanner c/CopyLoops expected missing expected/c/CopyLoops.json'), true);
    const identity = mutatedValidation(directory, `${ORACLE_ROOT}/expected/c/CredentialDrop.json`, (value) => {
      value.scanner = 'c/Other';
    });

    assert.equal(identity.violations.includes('querydb oracle scanner c/CredentialDrop expected invalid'), true);
  });
});

test('validateQuerydbOracle rejects malformed evidence defaults, forbidden values, ordering and empty queries', () => {
  withOracleTree((directory) => {
    const evidence = findQueryWithEvidence(directory, 2);
    const schema = readJsonFile(directory, SCHEMA_PATH);
    const forbidden = mutatedValidation(directory, evidence.rel, (expected) => {
      const query = expected.queries.find((entry) => entry.name === evidence.queryName);
      const properties = query.evidence[0].properties;
      const key = Object.keys(properties).find((name) => typeof properties[name] === 'string');
      properties[key] = '/tmp/evil';
    });

    assert.equal(forbidden.violations.includes(`querydb oracle scanner ${evidence.scanner} query ${evidence.queryName} evidence invalid`), true);
    const unsorted = mutatedValidation(directory, evidence.rel, (expected) => {
      const query = expected.queries.find((entry) => entry.name === evidence.queryName);
      query.evidence.reverse();
    });

    assert.equal(unsorted.violations.includes(`querydb oracle scanner ${evidence.scanner} query ${evidence.queryName} evidence unsorted`), true);
    const invalid = mutatedValidation(directory, `${ORACLE_ROOT}/expected/c/CopyLoops.json`, (expected) => {
      const query = expected.queries[0];
      const record = query.evidence[0];
      const properties = record.properties;
      const defaults = schema.propertyDefaults;
      const key = Object.keys(properties).find((name) => Object.hasOwn(defaults, name) && typeof properties[name] === typeof defaults[name]);
      if (key === undefined) {
        record.label = 'UNKNOWN_LABEL';
      } else {
        properties[key] = defaults[key];
      }
    });

    assert.equal(invalid.violations.includes('querydb oracle scanner c/CopyLoops query copy-loop evidence invalid'), true);
    const empty = mutatedValidation(directory, `${ORACLE_ROOT}/expected/c/Metrics.json`, (expected) => {
      expected.queries.find((entry) => entry.name === 'too-many-params').evidence = [];
    });

    assert.equal(empty.violations.includes('querydb oracle scanner c/Metrics query too-many-params evidence empty'), true);
    writeText(directory, `${ORACLE_ROOT}/expected/c/CopyLoops.json`, '{"version":1,"version":1}');
    const duplicateKeys = validateQuerydbOracle(directory);
    assert.equal(duplicateKeys.violations.includes('querydb oracle scanner c/CopyLoops expected invalid'), true);
  });
});

test('validateQuerydbOracle rejects malformed traversal expectations and canonical vector', () => {
  withOracleTree((directory) => {
    const traversalRel = `${ORACLE_ROOT}/traversal.json`;
    const digest = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.fixture.sha256 = '0'.repeat(64);
    });

    assert.equal(digest.violations.includes('querydb oracle traversal fixture digest mismatch'), true);
    const unsafeFixture = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.fixture.path = '../outside.c';
    });
    assert.equal(unsafeFixture.violations.includes('querydb oracle traversal fixture unsafe path ../outside.c'), true);
    const unsorted = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.cases[0].expected = ['buffer', '1'];
    });

    assert.equal(unsorted.violations.includes('querydb oracle traversal expected invalid call-argument-codes'), true);
    const duplicate = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.cases[1].id = traversal.cases[0].id;
    });

    assert.equal(duplicate.violations.includes('querydb oracle traversal duplicate case call-argument-codes'), true);
    const unknown = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.cases[0].operation = 'unknown-operation';
    });

    assert.equal(unknown.violations.includes('querydb oracle traversal unknown operation unknown-operation'), true);
    assert.equal(unknown.violations.includes('querydb oracle traversal missing operation call_argument_codes'), true);
    const ordered = mutatedValidation(directory, traversalRel, (traversal) => {
      traversal.cases[0].ordered = true;
    });

    assert.equal(ordered.violations.includes('querydb oracle traversal case call-argument-codes invalid'), true);
    const canonical = mutatedValidation(directory, `${ORACLE_ROOT}/config.json`, (config) => {
      config.canonical.output.NAME = 'changed';
    });

    assert.equal(canonical.violations.includes('querydb oracle canonical vector mismatch'), true);
  });
});

test('validateQuerydbOracle rejects missing schema, Scala binding, scanner sources and private markers', () => {
  withOracleTree((directory) => {
    rmSync(join(directory, ...SCHEMA_PATH.split('/')));
    const schema = validateQuerydbOracle(directory);
    assert.equal(schema.violations.includes('querydb oracle schema invalid'), true);
  });
  withOracleTree((directory) => {
    rmSync(join(directory, ...'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractCTests.scala'.split('/')));
    const binding = validateQuerydbOracle(directory);
    assert.equal(binding.violations.includes('querydb oracle missing scala test querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractCTests.scala'), true);
  });
  withOracleTree((directory) => {
    rmSync(join(directory, ...'querydb/src/main/scala/io/joern/scanners/c/CopyLoops.scala'.split('/')));
    const source = validateQuerydbOracle(directory);
    assert.equal(source.violations.includes('querydb oracle scanner source missing querydb/src/main/scala/io/joern/scanners/c/CopyLoops.scala'), true);
  });
  withOracleTree((directory) => {
    const privateMarker = mutatedValidation(directory, `${ORACLE_ROOT}/fixtures/c/CopyLoops/Fixture.c`, (text) => `${text}\nint marker = guardrails/private/;\n`, true);

    assert.equal(privateMarker.violations.some((item) => item.startsWith('querydb oracle private marker ')), true);
  });
  withOracleTree((directory) => {
    const canonical = mutatedValidation(directory, `${ORACLE_ROOT}/config.json`, (config) => {
      config.canonical.input.FILENAME = 'C:\\demo\\Other.java';
    });

    assert.equal(canonical.violations.includes('querydb oracle canonical vector mismatch'), true);
  });
});

test('compareQuerydbResults accepts reordered candidate JSON with traversal results', () => {
  withCandidateResults((directory, results) => {
    const result = compareQuerydbResults(ROOT, results);
    assert.deepEqual(result.violations, []);
    assert.equal(result.matched, 38);
    assert.equal(result.total, 38);
  });
});

test('compareQuerydbResults rejects missing results, unexpected files, empty directories, expected-path directories and symlinks', () => {
  withTemp((directory) => {
    const missingRoot = join(directory, 'missing');
    const missing = compareQuerydbResults(ROOT, missingRoot);
    assert.deepEqual(missing.violations, ['querydb results directory missing']);
    assert.equal(missing.matched, 0);
    assert.equal(missing.total, 38);
  });
  withCandidateResults((directory, results) => {
    mkdirSync(join(results, 'empty-directory'), { recursive: true });
    const emptyDirectory = compareQuerydbResults(ROOT, results);
    assert.deepEqual(emptyDirectory.violations, []);
    assert.equal(emptyDirectory.matched, 38);
    rmSync(join(results, 'empty-directory'), { recursive: true });
    writeText(results, 'extra.txt', 'extra');
    const unexpected = compareQuerydbResults(ROOT, results);
    assert.equal(unexpected.violations.includes('querydb results unexpected extra.txt'), true);
    assert.equal(unexpected.matched, 38);
    rmSync(join(results, 'extra.txt'));
    const expectedPath = join(results, 'c', 'CopyLoops.json');
    const content = readFileSync(expectedPath);
    rmSync(expectedPath);
    mkdirSync(expectedPath);
    const directoryAtExpected = compareQuerydbResults(ROOT, results);
    assert.equal(directoryAtExpected.violations.includes('querydb results missing c/CopyLoops.json'), true);
    assert.equal(directoryAtExpected.matched, 37);
    rmSync(expectedPath, { recursive: true, force: true });
    writeFileSync(expectedPath, content);
    rmSync(join(results, 'c', 'DangerousFunctions.json'));
    const missingFile = compareQuerydbResults(ROOT, results);
    assert.equal(missingFile.violations.includes('querydb results missing c/DangerousFunctions.json'), true);
    assert.equal(missingFile.matched, 37);
  });
  withCandidateResults((directory, results) => {
    let created = false;
    try {
      symlinkSync(join(results, 'c', 'CopyLoops.json'), join(results, 'extra-link'));
      created = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) throw error;
    }
    if (created) {
      const linked = compareQuerydbResults(ROOT, results);
      assert.equal(linked.violations.includes('querydb results unexpected symlink extra-link'), true);
      assert.equal(linked.matched, 38);
    }
  });
  withCandidateResults((directory, results) => {
    writeText(results, 'c/COPYLOOPS.json', readFileSync(join(results, 'c', 'CopyLoops.json'), 'utf8'));
    if (readdirSync(join(results, 'c')).includes('COPYLOOPS.json')) {
      const collided = compareQuerydbResults(ROOT, results);
      assert.equal(collided.violations.includes('querydb results unexpected case-colliding c/COPYLOOPS.json'), true);
      assert.equal(collided.matched, 38);
    }
  });
});

test('compareQuerydbResults rejects invalid JSON, duplicate keys, shape and metadata mismatches', () => {
  const rel = 'c/CopyLoops.json';
  const mutations = [
    ['invalid JSON', (results) => writeText(results, rel, '{"version":1,}'), 'querydb results invalid JSON c/CopyLoops.json'],
    ['duplicate keys', (results) => writeText(results, rel, '{"version":1,"version":1}'), 'querydb results invalid JSON c/CopyLoops.json'],
    ['invalid result', (results) => {
      const value = JSON.parse(readFileSync(join(results, ...rel.split('/')), 'utf8'));
      value.version = 2;
      writeJson(results, rel, value);
    }, 'querydb results invalid result c/CopyLoops'],
    ['scanner mismatch', (results) => {
      const value = JSON.parse(readFileSync(join(results, ...rel.split('/')), 'utf8'));
      value.scanner = 'c/Other';
      writeJson(results, rel, value);
    }, 'querydb results scanner mismatch c/CopyLoops'],
    ['language mismatch', (results) => {
      const value = JSON.parse(readFileSync(join(results, ...rel.split('/')), 'utf8'));
      value.language = 'java';
      writeJson(results, rel, value);
    }, 'querydb results language mismatch c/CopyLoops'],
    ['fixtures mismatch', (results) => {
      const value = JSON.parse(readFileSync(join(results, ...rel.split('/')), 'utf8'));
      value.fixtures[0].sha256 = '0'.repeat(64);
      writeJson(results, rel, value);
    }, 'querydb results fixtures mismatch c/CopyLoops'],
    ['queries mismatch', (results) => {
      const value = JSON.parse(readFileSync(join(results, ...rel.split('/')), 'utf8'));
      value.queries.pop();
      writeJson(results, rel, value);
    }, 'querydb results queries mismatch c/CopyLoops'],
    ['traversal invalid', (results) => writeJson(results, 'traversal.json', { version: 1, cases: [] }), 'querydb results traversal cases mismatch'],
    ['traversal mismatch', (results) => {
      const value = JSON.parse(readFileSync(join(results, 'traversal.json'), 'utf8'));
      value.cases[0].results = ['wrong'];
      writeJson(results, 'traversal.json', value);
    }, 'querydb results traversal mismatch call-argument-codes']
  ];
  for (const [label, mutate, expected] of mutations) {
    withCandidateResults((directory, results) => {
      mutate(results);
      const result = compareQuerydbResults(ROOT, results);
      assert.equal(result.violations.includes(expected), true, `${label}: expected ${expected} in ${JSON.stringify(result.violations)}`);
      assert.equal(result.matched < 38, true);
      assert.equal(result.total, 38);
    });
  }
});

test('compareQuerydbResults rejects fixture hash, query set and evidence mismatches', () => {
  withCandidateResults((directory, results) => {
    const target = 'c/DangerousFunctions.json';
    const value = JSON.parse(readFileSync(join(results, ...target.split('/')), 'utf8'));
    const queryName = value.queries[0].name;
    value.queries[0].evidence = [{ label: 'CALL', properties: { CODE: 'changed' } }];
    writeJson(results, target, value);
    const result = compareQuerydbResults(ROOT, results);
    assert.equal(result.violations.includes(`querydb results mismatch c/DangerousFunctions/${queryName}`), true);
    assert.equal(result.matched, 37);
    assert.equal(result.total, 38);
  });
  withCandidateResults((directory, results) => {
    const target = 'c/CopyLoops.json';
    const value = JSON.parse(readFileSync(join(results, ...target.split('/')), 'utf8'));
    value.fixtures[0].path = 'fixtures/c/CopyLoops/Other.c';
    writeJson(results, target, value);
    const result = compareQuerydbResults(ROOT, results);
    assert.equal(result.violations.includes('querydb results fixtures mismatch c/CopyLoops'), true);
    assert.equal(result.matched, 37);
  });
});

test('querydb oracle deterministic mutations fail validation or differential comparison', () => {
  withOracleTree((directory) => {
    const fixtureMutation = mutatedValidation(directory, `${ORACLE_ROOT}/fixtures/c/CopyLoops/Fixture.c`, (text) => `${text}\nint extra = 1;\n`, true);

    assert.equal(fixtureMutation.violations.includes('querydb oracle scanner c/CopyLoops fixture digest mismatch fixtures/c/CopyLoops/Fixture.c'), true);
    const evidence = findQueryWithEvidence(directory, 2);
    const evidenceMutation = mutatedValidation(directory, evidence.rel, (expected) => {
      const query = expected.queries.find((entry) => entry.name === evidence.queryName);
      query.evidence.reverse();
    });

    assert.equal(evidenceMutation.violations.includes(`querydb oracle scanner ${evidence.scanner} query ${evidence.queryName} evidence unsorted`), true);
    const traversalMutation = mutatedValidation(directory, `${ORACLE_ROOT}/traversal.json`, (traversal) => {
      traversal.cases[0].expected = ['buffer', '1'];
    });

    assert.equal(traversalMutation.violations.includes('querydb oracle traversal expected invalid call-argument-codes'), true);
    const canonicalMutation = mutatedValidation(directory, `${ORACLE_ROOT}/config.json`, (config) => {
      config.canonical.canonicalJson = '{}';
    });

    assert.equal(canonicalMutation.violations.includes('querydb oracle canonical vector mismatch'), true);
  });
  withCandidateResults((directory, results) => {
    const target = 'c/CopyLoops.json';
    const value = JSON.parse(readFileSync(join(results, ...target.split('/')), 'utf8'));
    value.queries[0].evidence = [];
    writeJson(results, target, value);
    const result = compareQuerydbResults(ROOT, results);
    assert.equal(result.violations.includes(`querydb results mismatch c/CopyLoops/${value.queries[0].name}`), true);
    assert.equal(result.matched, 37);
  });
});

test('querydb oracle CLI validates the oracle, compares results and rejects usage errors', () => {
  const valid = runProcess(process.execPath, ['guardrails/scripts/check-querydb-oracle.mjs'], { cwd: ROOT, timeoutMs: 120000 });
  assert.equal(valid.status, 0);
  assert.equal(valid.stdout.includes('querydb oracle: 37 scanners, 50 fixtures, 58 queries, 8 traversal cases valid'), true);
  withCandidateResults((directory, results) => {
    const matched = runProcess(process.execPath, ['guardrails/scripts/check-querydb-oracle.mjs', '--candidate-results', results], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(matched.status, 0);
    assert.equal(matched.stdout.includes('querydb results: 38/38 result files matched'), true);
    const target = join(results, 'c', 'CopyLoops.json');
    const value = JSON.parse(readFileSync(target, 'utf8'));
    value.queries[0].evidence = [];
    writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    const mismatch = runProcess(process.execPath, ['guardrails/scripts/check-querydb-oracle.mjs', '--candidate-results', results], { cwd: ROOT, timeoutMs: 120000 });
    assert.equal(mismatch.status, 1);
    assert.equal(mismatch.stdout.includes('result files matched'), false);
    assert.equal(mismatch.stderr.includes('querydb results mismatch'), true);
  });
  const usage = runProcess(process.execPath, ['guardrails/scripts/check-querydb-oracle.mjs', '--unknown'], { cwd: ROOT, timeoutMs: 120000 });
  assert.equal(usage.status, 2);
  assert.equal(usage.stderr.includes('usage: check-querydb-oracle.mjs [--candidate-results <dir>]'), true);
});
