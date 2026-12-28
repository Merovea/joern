import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import process from 'node:process';
import {
  ROOT,
  canonicalJson,
  materializeConformanceCase,
  normalizeLf,
  parseStrictJson,
  runProcess,
  sha256Bytes
} from '../lib.mjs';
import { checkLean } from '../check-lean.mjs';
import { executableName } from '../lean-toolchain.mjs';
import {
  DEFAULT_TIMEOUTS,
  evaluateSharedNodeAgreement,
  extractZipArchive,
  runLean
} from '../run-lean.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const SNAPSHOT_IDS = [
  'abap2cpg',
  'c2cpg',
  'csharpsrc2cpg',
  'gosrc2cpg',
  'javasrc2cpg',
  'jimple2cpg',
  'jssrc2cpg',
  'kotlin2cpg',
  'php2cpg',
  'pysrc2cpg',
  'rubysrc2cpg',
  'rust2cpg',
  'swiftsrc2cpg'
];
const LEAN_FIXTURES = [
  'guardrails/lean',
  'guardrails/contracts',
  'guardrails/thresholds.json',
  'guardrails/scripts/check-lean.mjs',
  'guardrails/scripts/run-lean.mjs',
  'build.sbt',
  'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala'
];
const COMMIT = 'a'.repeat(40);
const ALLOWED_AXIOMS_OUTPUT = [
  "'JoernGuardrails.Schema.checkSchema_iff' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'JoernGuardrails.Snapshot.checkSnapshot_iff' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph' depends on axioms: [propext, Classical.choice, Quot.sound]",
  "'JoernGuardrails.Serialization.projection_preserves_endpoints' depends on axioms: [propext, Classical.choice, Quot.sound]"
].join('\n');

function lfSha(text) {
  return sha256Bytes(Buffer.from(normalizeLf(text), 'utf8'));
}

function mutateJson(directory, relative, mutate) {
  const path = join(directory, ...relative.split('/'));
  const value = JSON.parse(readFileSync(path, 'utf8'));
  mutate(value);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function initBaseRepo(directory) {
  const run = (args) => {
    const result = runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(result.status, 0);
  };
  run(['init']);
  run(['add', '.']);
  run(['commit', '-m', 'base']);
}

function withLeanTree(callback) {
  withTemp((directory) => {
    copyRel(directory, LEAN_FIXTURES);
    callback(directory);
  });
}

function writeFixtureChecker(directory) {
  const checker = join(
    directory,
    'guardrails/lean/.lake/build/bin',
    executableName('joern-guardrails-lean', process.platform)
  );
  mkdirSync(dirname(checker), { recursive: true });
  writeFileSync(checker, '', 'utf8');
  return checker;
}

function writeManifest(target, manifest) {
  mkdirSync(target, { recursive: true });
  const payload = {
    version: 1,
    implementation: manifest.implementation,
    invariant: manifest.invariant,
    subject: manifest.subject,
    mode: manifest.mode,
    implementationCommit: manifest.implementationCommit,
    inputPath: manifest.inputPath,
    inputSha256: manifest.inputSha256,
    data: manifest.data
  };
  writeFileSync(join(target, manifest.fileName), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function writeProducerObservations(root, observationsRoot, producer, commit) {
  const target = join(observationsRoot, producer);
  rmSync(target, { recursive: true, force: true });
  const schemaPath = 'guardrails/contracts/cpg-schema.json';
  writeManifest(target, {
    fileName: 'graph-schema.json',
    implementation: producer,
    invariant: 'graph-schema',
    subject: 'schema',
    mode: 'contract',
    implementationCommit: commit,
    inputPath: schemaPath,
    inputSha256: lfSha(readFileSync(join(root, schemaPath), 'utf8')),
    data: parseStrictJson(readFileSync(join(root, schemaPath), 'utf8'))
  });
  for (const id of [...SNAPSHOT_IDS].sort()) {
    const relative = `guardrails/contracts/behavior/snapshots/${id}.json`;
    writeManifest(target, {
      fileName: `behavior-snapshot-${id}.json`,
      implementation: producer,
      invariant: 'behavior-snapshot',
      subject: `behavior-snapshot/${id}`,
      mode: 'contract',
      implementationCommit: commit,
      inputPath: relative,
      inputSha256: lfSha(readFileSync(join(root, relative), 'utf8')),
      data: parseStrictJson(readFileSync(join(root, relative), 'utf8'))
    });
  }
  const serializationPath = 'guardrails/contracts/serialization/roundtrips.json';
  const roundtripsText = readFileSync(join(root, serializationPath), 'utf8');
  writeManifest(target, {
    fileName: 'serialization-graph-contract.json',
    implementation: producer,
    invariant: 'serialization-graph',
    subject: 'serialization',
    mode: 'contract',
    implementationCommit: commit,
    inputPath: serializationPath,
    inputSha256: lfSha(roundtripsText),
    data: parseStrictJson(roundtripsText)
  });
  if (producer === 'scala-oracle') {
    const roundtrips = parseStrictJson(roundtripsText);
    const sourceGraph = { nodes: roundtrips.graph.nodes, edges: roundtrips.graph.edges };
    const fixturePath = 'guardrails/contracts/cli/fixtures/flow/flow.c';
    const runtime = {
      version: 1,
      fixturePath,
      fixtureSha256: lfSha(readFileSync(join(root, fixturePath), 'utf8')),
      sourceGraph,
      formats: [
        { id: 'cpg-binary', collapseWhitespace: false, dropOverlays: false, dropEmptyStrings: false, observedGraph: sourceGraph },
        { id: 'graphml', collapseWhitespace: true, dropOverlays: true, dropEmptyStrings: false, observedGraph: sourceGraph },
        { id: 'graphson', collapseWhitespace: false, dropOverlays: false, dropEmptyStrings: false, observedGraph: sourceGraph },
        { id: 'neo4jcsv', collapseWhitespace: false, dropOverlays: false, dropEmptyStrings: true, observedGraph: sourceGraph }
      ]
    };
    writeManifest(target, {
      fileName: 'serialization-graph-runtime.json',
      implementation: producer,
      invariant: 'serialization-graph',
      subject: 'serialization',
      mode: 'runtime',
      implementationCommit: commit,
      inputPath: serializationPath,
      inputSha256: lfSha(roundtripsText),
      data: runtime
    });
  }
}

function fakeCheckReport(input) {
  return {
    version: 1,
    lane: 'lean',
    status: 'passed',
    invariants: [
      { id: 'graph-schema', theorems: ['JoernGuardrails.Schema.checkSchema_iff'], producers: ['scala-oracle', 'rust-provider'], runtimeProducers: [], status: 'passed' },
      { id: 'behavior-snapshot', theorems: ['JoernGuardrails.Snapshot.checkSnapshot_iff'], producers: ['scala-oracle', 'rust-provider'], runtimeProducers: [], status: 'passed' },
      {
        id: 'serialization-graph',
        theorems: ['JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph', 'JoernGuardrails.Serialization.projection_preserves_endpoints'],
        producers: ['scala-oracle', 'rust-provider'],
        runtimeProducers: ['scala-oracle'],
        status: 'passed'
      }
    ],
    observations: input.manifests.map((manifest) => ({
      implementation: manifest.implementation,
      invariant: manifest.invariant,
      subject: manifest.subject,
      mode: manifest.mode,
      status: 'passed',
      violations: []
    })),
    violations: []
  };
}

function fakeConformanceReport(input) {
  const rows = input.cases.map((caseEntry) => {
    if (caseEntry.kind === 'canonical-json' && caseEntry.expected === 'accept') {
      const canonical = canonicalJson(parseStrictJson(caseEntry.inputText));
      return { id: caseEntry.id, family: caseEntry.family, agreement: caseEntry.agreement, status: 'accept', code: '', canonical };
    }
    if (caseEntry.kind === 'canonical-json') {
      return { id: caseEntry.id, family: caseEntry.family, agreement: caseEntry.agreement, status: 'reject', code: 'canonical-json-invalid' };
    }
    return {
      id: caseEntry.id,
      family: caseEntry.family,
      agreement: caseEntry.agreement,
      status: caseEntry.expected,
      code: caseEntry.expected === 'accept' ? '' : caseEntry.expectedCode
    };
  });
  return { version: 1, status: 'passed', cases: rows, violations: [] };
}

function fakeLeanChecker(options, args) {
  if (args[0] === 'check') {
    if (options.checkFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
    if (options.checkFailure === 'exit') return { status: 1, stdout: '{"bad":true}', stderr: '' };
    if (options.checkRaw !== undefined) return { status: options.checkStatus ?? 0, stdout: options.checkRaw, stderr: '' };
    const input = JSON.parse(readFileSync(args[args.indexOf('--input') + 1], 'utf8'));
    const report = fakeCheckReport(input);
    if (options.mutateCheckReport !== undefined) options.mutateCheckReport(report);
    return { status: 0, stdout: JSON.stringify(report), stderr: '' };
  }
  if (options.conformanceFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
  if (options.conformanceRaw !== undefined) return { status: options.conformanceStatus ?? 0, stdout: options.conformanceRaw, stderr: '' };
  const input = JSON.parse(readFileSync(args[args.indexOf('--input') + 1], 'utf8'));
  const conformanceReport = fakeConformanceReport(input);
  if (options.mutateConformanceReport !== undefined) options.mutateConformanceReport(conformanceReport);
  return { status: 0, stdout: JSON.stringify(conformanceReport), stderr: '' };
}

function fakeCargo(options, args) {
  if (options.cargoFailure === 'missing') return { status: null, missing: true, stdout: '', stderr: '' };
  if (options.cargoFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
  if (options.cargoFailure === 'exited') return { status: 1, stdout: '', stderr: '' };
  if (options.writeProviderObservations === true) {
    const output = args[args.indexOf('--output') + 1];
    writeProducerObservations(args[args.indexOf('--source-root') + 1], join(output, '..'), 'rust-provider', args[args.indexOf('--implementation-commit') + 1]);
  }
  return { status: 0, stdout: '', stderr: '' };
}

function fakeLeanProcess(options = {}) {
  return (command, args) => {
    const executable = basename(command).replace(/\.exe$/i, '');
    if (args[0] === '--version') {
      if (executable === 'lean') {
        return { status: 0, stdout: 'Lean (version 4.37.1, x86_64-w64-windows-gnu, commit 6be762c4573d467cf3159beda61a8e74cc269a36, Release)\n', stderr: '' };
      }
      return { status: 0, stdout: 'Lake version 5.0.0-src+6be762c (Lean version 4.37.1)\n', stderr: '' };
    }
    if (args[0] === 'build') {
      if (options.buildFailure === 'timedOut') return { status: null, timedOut: true, stdout: '', stderr: '' };
      if (options.buildFailure === 'exited') return { status: 1, stdout: '', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'env' && args[1] === 'lean') {
      if (options.theoremsOutput !== undefined) return { status: options.theoremsStatus ?? 0, stdout: options.theoremsOutput, stderr: '' };
      return { status: 0, stdout: `${ALLOWED_AXIOMS_OUTPUT}\n`, stderr: '' };
    }
    if (executable.startsWith('joern-guardrails-lean')) return fakeLeanChecker(options, args);
    if (command === 'cargo') return fakeCargo(options, args);
    if (command === 'git') return { status: 0, stdout: `${COMMIT}\n`, stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const content = Buffer.from(entry.content, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(entry.crcOverride ?? crc32(content), 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, content);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(entry.crcOverride ?? crc32(content), 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(entry.externalAttributes ?? 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + content.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

test('checkLean passes repository and validates thresholds pin and registry schemas', () => {
  const result = checkLean(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.invariants, 3);
  assert.equal(result.theorems, 4);
  assert.equal(DEFAULT_TIMEOUTS.extraction, 120000);
  assert.equal(DEFAULT_TIMEOUTS.lakeBuild, 600000);
  assert.equal(DEFAULT_TIMEOUTS.checkTheorems, 120000);
  assert.equal(DEFAULT_TIMEOUTS.check, 120000);
  assert.equal(DEFAULT_TIMEOUTS.conformance, 120000);
  assert.equal(DEFAULT_TIMEOUTS.rustObserver, 600000);
  assert.equal(DEFAULT_TIMEOUTS.providerChaosList, 600000);
  assert.equal(DEFAULT_TIMEOUTS.providerChaosTest, 480000);
  assert.equal(DEFAULT_TIMEOUTS.evidenceSbt, 900000);
  assert.equal(DEFAULT_TIMEOUTS.chaosSbt, 900000);
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/thresholds.json', (value) => {
      value.lean.minTheorems = 3;
      value.lean.extra = 1;
    });
    mutateJson(directory, 'guardrails/lean/pin.json', (value) => {
      value.archives['linux-x86_64'].sha256 = '0'.repeat(64);
    });
    mutateJson(directory, 'guardrails/contracts/lean/invariants.json', (value) => {
      value.toolchain = 'wrong';
      value.theoremSignatures[0].type = 'weakened';
    });
    const violations = checkLean(directory).violations;
    assert.equal(violations.includes('thresholds.lean must contain exactly six keys'), true);
    assert.equal(violations.includes('lean pin mismatch'), true);
    assert.equal(violations.includes('lean invariants toolchain mismatch'), true);
    assert.equal(violations.includes('lean theoremSignature JoernGuardrails.Schema.checkSchema_iff mismatch'), true);
  });
  withLeanTree((directory) => {
    writeFileSync(join(directory, 'guardrails/lean/lake-manifest.json'), '{}\n', 'utf8');
    assert.deepEqual(checkLean(directory).violations, []);
  });
});

test('checkLean lexer allows #print axioms and rejects comments and forbidden Lean tokens', () => {
  withLeanTree((directory) => {
    assert.deepEqual(checkLean(directory).violations, []);
    const schemaPath = join(directory, 'guardrails/lean/JoernGuardrails/Schema.lean');
    const original = readFileSync(schemaPath, 'utf8');
    for (const token of [
      '-- line comment',
      '/- block comment -/',
      'sorry',
      'Lean.sorryAx',
      'axiom fakeTheorem : True',
      'native_decide',
      'Lean.ofReduceBool',
      'Lean.trustCompiler',
      '_root_.Lean.ofReduceBool',
      'partial def fake',
      'unsafe def fake'
    ]) {
      writeFileSync(schemaPath, `${original}\n${token}\n`, 'utf8');
      const violations = checkLean(directory).violations;
      assert.equal(violations.some((item) => item.includes('comment') || item.includes('forbidden Lean token')), true, token);
    }
    writeFileSync(schemaPath, original, 'utf8');
    assert.deepEqual(checkLean(directory).violations, []);
    const checkPath = join(directory, 'guardrails/lean/JoernGuardrails/CheckTheorems.lean');
    const checkOriginal = readFileSync(checkPath, 'utf8');
    assert.equal(checkOriginal.includes('#print axioms JoernGuardrails.Schema.checkSchema_iff'), true);
    writeFileSync(checkPath, checkOriginal.replace('GraphRecordCanonical graphRecord -> decodeGraph', 'True -> decodeGraph'), 'utf8');
    assert.equal(checkLean(directory).violations.some((item) => item.includes('CheckTheorems missing type assertion')), true);
  });
});

test('checkLean verifies theorem declarations and source allowlist hashes', () => {
  withLeanTree((directory) => {
    const schemaPath = join(directory, 'guardrails/lean/JoernGuardrails/Schema.lean');
    writeFileSync(schemaPath, readFileSync(schemaPath, 'utf8').replace('theorem checkSchema_iff', 'theorem renamed_iff'), 'utf8');
    writeFileSync(join(directory, 'guardrails/lean/Extra.lean'), 'def extra : Nat := 1\n', 'utf8');
    const violations = checkLean(directory).violations;
    assert.equal(violations.includes('missing theorem checkSchema_iff in guardrails/lean/JoernGuardrails/Schema.lean'), true);
    assert.equal(violations.includes('lean source guardrails/lean/JoernGuardrails/Schema.lean sha256 mismatch'), true);
    assert.equal(violations.includes('unexpected lean file guardrails/lean/Extra.lean'), true);
  });
  withLeanTree((directory) => {
    const schemaPath = join(directory, 'guardrails/lean/JoernGuardrails/Schema.lean');
    writeFileSync(schemaPath, readFileSync(schemaPath, 'utf8').replace('namespace Schema', 'namespace Wrong'), 'utf8');
    const namespaceViolations = checkLean(directory).violations;
    assert.equal(namespaceViolations.includes('theorem checkSchema_iff in guardrails/lean/JoernGuardrails/Schema.lean namespace mismatch'), true);
  });
  withLeanTree((directory) => {
    const rootPath = join(directory, 'guardrails/lean/JoernGuardrails.lean');
    writeFileSync(rootPath, readFileSync(rootPath, 'utf8').replace('import JoernGuardrails.CheckTheorems\n', ''), 'utf8');
    const importViolations = checkLean(directory).violations;
    assert.equal(importViolations.includes('root module missing import JoernGuardrails.CheckTheorems'), true);
    assert.equal(importViolations.includes('root module imports mismatch'), true);
  });
});

test('checkLean base-ratchets weakened theorem signatures and source hashes', async () => {
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    await initBaseRepo(directory);
    mutateJson(directory, 'guardrails/contracts/lean/invariants.json', (value) => {
      value.theoremSignatures[0].type = '(graphSchema : GraphSchema) -> True';
    });
    const schemaPath = join(directory, 'guardrails/lean/JoernGuardrails/Schema.lean');
    const schemaText = readFileSync(schemaPath, 'utf8');
    const changedText = schemaText.replace('graphSchema.version == 3', 'graphSchema.version >= 0');
    writeFileSync(schemaPath, changedText, 'utf8');
    mutateJson(directory, 'guardrails/contracts/lean/invariants.json', (value) => {
      const source = value.sources.find((entry) => entry.path === 'guardrails/lean/JoernGuardrails/Schema.lean');
      source.sha256 = lfSha(changedText);
    });
    const violations = checkLean(directory, { baseRef: 'HEAD' }).violations;
    assert.equal(violations.some((item) => item.includes('theoremSignature JoernGuardrails.Schema.checkSchema_iff changed against base')), true);
    assert.equal(violations.some((item) => item.includes('lean source guardrails/lean/JoernGuardrails/Schema.lean hash changed against base')), true);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    await initBaseRepo(directory);
    rmSync(join(directory, 'guardrails/contracts/lean/invariants.json'));
    const missingViolations = checkLean(directory, { baseRef: 'HEAD' }).violations;
    assert.equal(missingViolations.includes('missing guardrails/contracts/lean/invariants.json'), true);
    assert.equal(missingViolations.some((item) => item.includes('removed against base')), false);
    writeFileSync(join(directory, 'guardrails/contracts/lean/invariants.json'), '{broken', 'utf8');
    const invalidViolations = checkLean(directory, { baseRef: 'HEAD' }).violations;
    assert.equal(invalidViolations.some((item) => item.includes('invalid JSON guardrails/contracts/lean/invariants.json')), true);
    assert.equal(invalidViolations.some((item) => item.includes('removed against base')), false);
  });
});

test('checkLean rejects pruned empty and duplicate conformance corpora', () => {
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases = value.cases.filter((entry) => entry.family !== 'canonical-json').slice(0, 10);
    });
    const pruned = checkLean(directory).violations;
    assert.equal(pruned.includes('conformance missing required family canonical-json'), true);
    assert.equal(pruned.some((item) => item.includes('below floor 24')), true);
  });
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases = [];
    });
    const empty = checkLean(directory).violations;
    assert.equal(empty.some((item) => item.includes('below floor 24')), true);
    assert.equal(empty.some((item) => item.includes('below floor 18')), true);
  });
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases.push({ ...value.cases[0] });
    });
    assert.equal(checkLean(directory).violations.some((item) => item.includes('conformance duplicate id')), true);
  });
});

test('checkLean rejects shared agreement on lean-only node-only and normalization clauses', () => {
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases.find((entry) => entry.id === 'normalization-whitespace-valid').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'normalization-overlays-valid').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'normalization-empty-strings-valid').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'duplicate-multiplicity-valid').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'canonical-json-duplicate-key').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'canonical-json-trailing-text').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'schema-vocabulary-extra-key').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'serialization-contract-version').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'serialization-runtime-version').agreement = 'shared';
      value.cases.find((entry) => entry.id === 'schema-base-valid').agreement = 'node-only';
      value.cases.find((entry) => entry.id === 'schema-vocabulary-version').agreement = 'lean-only';
    });
    const violations = checkLean(directory).violations;
    assert.equal(violations.filter((item) => item.includes('lean-only clause marked shared')).length, 9);
    assert.equal(violations.includes('conformance case schema-vocabulary-version shared clause marked lean-only'), true);
    assert.equal(violations.some((item) => item.includes('invalid agreement node-only')), true);
  });
});

test('checkLean base-ratchets conformance base paths and inputText hashes', async () => {
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    await initBaseRepo(directory);
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      const entry = value.cases.find((item) => item.id === 'snapshot-c2cpg-valid');
      const targetBase = 'guardrails/contracts/behavior/snapshots/abap2cpg.json';
      entry.base = targetBase;
      entry.inputText = materializeConformanceCase(targetBase, null, directory);
    });
    const violations = checkLean(directory, { baseRef: 'HEAD' }).violations;
    assert.equal(violations.includes('conformance case snapshot-c2cpg-valid changed base against base'), true);
    assert.equal(violations.includes('conformance case snapshot-c2cpg-valid changed inputText against base'), true);
  });
  withLeanTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases.find((item) => item.id === 'canonical-json-sorted-keys').inputText = '{"c":3}';
    });
    assert.equal(checkLean(directory).violations.includes('conformance case canonical-json-sorted-keys inputText does not match materialization'), true);
  });
});

test('runLean rejects unsupported platforms with deterministic failed summaries', async () => {
  await withTemp(async (directory) => {
    const reportPath = join(directory, 'summary.json');
    const result = await runLean(ROOT, {
      report: reportPath,
      platform: 'win32',
      arch: 'arm64',
      commit: COMMIT,
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean toolchain unsupported platform win32-arm64'), true);
    assert.equal(result.summary.observationsChecked, 0);
    assert.equal(result.summary.conformanceCases, 0);
    assert.equal(result.summary.conformancePassed, 0);
    assert.equal(JSON.parse(readFileSync(reportPath, 'utf8')).violations.includes('lean toolchain unsupported platform win32-arm64'), true);
  });
});

test('runLean extracts safe ZIP archives and rejects unsafe CRC and symlink entries', () => {
  withTemp((directory) => {
    const archivePath = join(directory, 'safe.zip');
    writeFileSync(archivePath, buildStoredZip([{ name: 'lean/bin/tool.txt', content: 'hello\n' }]), 'utf8');
    const destination = join(directory, 'out');
    extractZipArchive(archivePath, destination);
    assert.equal(readFileSync(join(destination, 'lean/bin/tool.txt'), 'utf8'), 'hello\n');
    for (const entry of [
      { name: '../escape.txt', content: 'bad' },
      { name: 'a\\b.txt', content: 'bad' },
      { name: '/abs.txt', content: 'bad' },
      { name: 'C:/drive.txt', content: 'bad' }
    ]) {
      const unsafePath = join(directory, 'unsafe.zip');
      writeFileSync(unsafePath, buildStoredZip([entry]), 'utf8');
      assert.throws(() => extractZipArchive(unsafePath, join(directory, 'unsafe-out')));
    }
    const badCrcPath = join(directory, 'bad-crc.zip');
    writeFileSync(badCrcPath, buildStoredZip([{ name: 'file.txt', content: 'content', crcOverride: 1 }]), 'utf8');
    assert.throws(() => extractZipArchive(badCrcPath, join(directory, 'crc-out')));
    const symlinkPath = join(directory, 'symlink.zip');
    writeFileSync(symlinkPath, buildStoredZip([{ name: 'link', content: 'target', externalAttributes: (0o120777 << 16) >>> 0 }]), 'utf8');
    assert.throws(() => extractZipArchive(symlinkPath, join(directory, 'symlink-out')));
    const posixPath = join(directory, 'posix.zip');
    writeFileSync(posixPath, buildStoredZip([
      { name: 'lean/bin/lean', content: 'lean\n', externalAttributes: (0o100644 << 16) >>> 0 },
      { name: 'lean/bin/lake', content: 'lake\n' },
      { name: 'lean/bin/helper.sh', content: 'script\n', externalAttributes: (0o100755 << 16) >>> 0 },
      { name: 'lean/lib/data.txt', content: 'data\n' }
    ]), 'utf8');
    const modes = new Map();
    const posixOut = join(directory, 'posix-out');
    extractZipArchive(posixPath, posixOut, { platform: 'linux', chmod: (target, mode) => modes.set(target, mode) });
    assert.equal(modes.get(join(posixOut, 'lean/bin/lean')), 0o755);
    assert.equal(modes.get(join(posixOut, 'lean/bin/lake')), 0o755);
    assert.equal(modes.get(join(posixOut, 'lean/bin/helper.sh')), 0o755);
    assert.equal(modes.get(join(posixOut, 'lean/lib/data.txt')), 0o644);
    let clockCalls = 0;
    assert.throws(() => extractZipArchive(archivePath, join(directory, 'timeout-out'), {
      timeoutMs: 1,
      now: () => {
        clockCalls += 1;
        return clockCalls === 1 ? 0 : 10;
      }
    }), /timed out/);
  });
});

test('runLean acquires cached toolchain downloads retries and reports checksum mismatches', async () => {
  const zipBytes = buildStoredZip([
    { name: 'lean-4.37.1-windows/bin/lean.exe', content: 'lean\n' },
    { name: 'lean-4.37.1-windows/bin/lake.exe', content: 'lake\n' }
  ]);
  const archiveSha = createHash('sha256').update(zipBytes).digest('hex');
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    mutateJson(directory, 'guardrails/lean/pin.json', (value) => {
      value.archives['windows-x86_64'].sha256 = archiveSha;
    });
    const reportPath = join(directory, 'summary.json');
    const fetchCalls = [];
    const result = await runLean(directory, {
      report: reportPath,
      platform: 'win32',
      arch: 'x64',
      commit: COMMIT,
      sleep: async () => {},
      fetchImpl: async (url) => {
        fetchCalls.push(url);
        if (fetchCalls.length < 3) throw new Error('network down');
        return { ok: true, arrayBuffer: async () => zipBytes };
      },
      runProcess: (command, args, processOptions) => {
        if (args[0] === '--version') {
          return basename(command).toLowerCase().includes('lean') && !basename(command).toLowerCase().includes('lake')
            ? { status: 0, stdout: 'Lean (version 4.37.1, commit 6be762c4573d467cf3159beda61a8e74cc269a36)\n', stderr: '' }
            : { status: 0, stdout: 'Lake version (Lean version 4.37.1)\n', stderr: '' };
        }
        return fakeLeanProcess({ buildFailure: 'exited' })(command, args, processOptions);
      }
    });
    assert.equal(fetchCalls.length, 3);
    assert.equal(result.summary.violations.includes('lake build exited 1'), true);
    assert.equal(result.summary.observationsChecked, 0);
    assert.equal(result.summary.conformanceCases, 0);
    assert.equal(JSON.parse(readFileSync(reportPath, 'utf8')).status, 'failed');
    const cacheDirectory = join(directory, 'guardrails/.cache/lean/4.37.1/windows-x86_64');
    assert.equal(readdirSync(cacheDirectory).some((name) => name.startsWith('.staging-')), false);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    const reportPath = join(directory, 'summary.json');
    const result = await runLean(directory, {
      report: reportPath,
      platform: 'win32',
      arch: 'x64',
      commit: COMMIT,
      sleep: async () => {},
      fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('wrong bytes') }),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.violations.some((item) => item.startsWith('lean toolchain archive sha256 mismatch windows-x86_64')), true);
  });
  await withTemp(async (directory) => {
    const partialZip = buildStoredZip([
      { name: 'lean-4.37.1-windows/bin/lean.exe', content: 'lean\n' },
      { name: 'lean-4.37.1-windows/bin/lake.exe', content: 'lake\n', crcOverride: 1 }
    ]);
    const partialSha = createHash('sha256').update(partialZip).digest('hex');
    copyRel(directory, LEAN_FIXTURES);
    mutateJson(directory, 'guardrails/lean/pin.json', (value) => {
      value.archives['windows-x86_64'].sha256 = partialSha;
    });
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      platform: 'win32',
      arch: 'x64',
      commit: COMMIT,
      sleep: async () => {},
      fetchImpl: async () => ({ ok: true, arrayBuffer: async () => partialZip }),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean toolchain extraction failed windows-x86_64'), true);
    const cacheDirectory = join(directory, 'guardrails/.cache/lean/4.37.1/windows-x86_64');
    const cacheEntries = readdirSync(cacheDirectory);
    assert.equal(cacheEntries.some((name) => name.startsWith('.staging-')), false);
    assert.equal(cacheEntries.includes('lean-4.37.1-windows'), false);
  });
});

test('runLean validates both producers observations with provenance and sorted check input', async () => {
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    writeProducerObservations(ROOT, observations, 'rust-provider', COMMIT);
    const reportPath = join(directory, 'summary.json');
    let observedCommands = [];
    const runner = fakeLeanProcess();
    const result = await runLean(ROOT, {
      report: reportPath,
      observations,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: (command, args, processOptions) => {
        observedCommands.push({ command: basename(command), args });
        return runner(command, args, processOptions);
      }
    });
    assert.equal(result.summary.status, 'passed');
    assert.equal(result.summary.observationsExpected, 31);
    assert.equal(result.summary.observationsChecked, 31);
    assert.equal(result.summary.conformanceCases, 81);
    assert.equal(result.summary.conformancePassed, 81);
    assert.deepEqual(result.summary.implementations, ['rust-provider', 'scala-oracle']);
    const checkInput = JSON.parse(readFileSync(join(directory, 'check-input.json'), 'utf8'));
    assert.equal(checkInput.version, 1);
    assert.equal(checkInput.manifests.length, 31);
    const keys = checkInput.manifests.map((entry) => `${entry.implementation}\u0000${entry.invariant}\u0000${entry.subject}\u0000${entry.mode}`);
    assert.deepEqual(keys, [...keys].sort());
    assert.equal(observedCommands.some((entry) => entry.args[0] === 'check' && entry.args[1] === '--input' && entry.args[2].startsWith(directory)), true);
  });
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    writeProducerObservations(ROOT, observations, 'rust-provider', COMMIT);
    mutateJson(join(observations, 'rust-provider'), 'graph-schema.json', (value) => {
      value.inputSha256 = '0'.repeat(64);
    });
    const reportPath = join(directory, 'summary.json');
    const result = await runLean(ROOT, {
      report: reportPath,
      observations,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.some((item) => item.includes('inputSha256 mismatch')), true);
  });
});

test('runLean rejects missing extra symlink and malformed observation manifests', async () => {
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    writeProducerObservations(ROOT, observations, 'rust-provider', COMMIT);
    rmSync(join(observations, 'rust-provider/behavior-snapshot-c2cpg.json'));
    writeFileSync(join(observations, 'rust-provider/extra.json'), '{}', 'utf8');
    writeFileSync(join(observations, 'extra.txt'), 'x', 'utf8');
    const reportPath = join(directory, 'summary.json');
    let runnerCalled = false;
    const result = await runLean(ROOT, {
      report: reportPath,
      observations,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: (command, args, processOptions) => {
        if (basename(command).startsWith('joern-guardrails-lean')) runnerCalled = true;
        return fakeLeanProcess()(command, args, processOptions);
      }
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.some((item) => item.includes('missing lean observation file rust-provider/behavior-snapshot-c2cpg.json')), true);
    assert.equal(result.summary.violations.some((item) => item.includes('unexpected lean observation file rust-provider/extra.json')), true);
    assert.equal(result.summary.violations.some((item) => item.includes('unexpected lean observation entry extra.txt')), true);
    assert.equal(runnerCalled, true);
  });
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    writeProducerObservations(ROOT, observations, 'rust-provider', COMMIT);
    const manifestPath = join(observations, 'scala-oracle/graph-schema.json');
    const text = readFileSync(manifestPath, 'utf8').replace('"version": 1', '"version": 1, "version": 1');
    writeFileSync(manifestPath, text, 'utf8');
    let targetPath = join(observations, 'scala-oracle/graph-schema.json');
    try {
      rmSync(targetPath, { force: true });
      symlinkSync(join(observations, 'rust-provider/graph-schema.json'), targetPath);
    } catch {
      writeFileSync(targetPath, text, 'utf8');
    }
    const result = await runLean(ROOT, {
      report: join(directory, 'summary.json'),
      observations,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.some((item) => item.includes('invalid') || item.includes('symlink') || item.includes('manifest')), true);
  });
});

test('runLean supports provider-only scope and preserves and validates observer output', async () => {
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    const scalaFilesBefore = readdirSync(join(observations, 'scala-oracle')).sort();
    const reportPath = join(directory, 'summary.json');
    const monorepoResult = await runLean(ROOT, {
      report: reportPath,
      observations,
      scope: 'monorepo',
      observeRustProvider: true,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ writeProviderObservations: true })
    });
    assert.equal(monorepoResult.summary.status, 'passed');
    assert.equal(monorepoResult.summary.observationsExpected, 31);
    assert.equal(monorepoResult.summary.observationsChecked, 31);
    assert.deepEqual(readdirSync(join(observations, 'scala-oracle')).sort(), scalaFilesBefore);
    rmSync(join(observations, 'scala-oracle'), { recursive: true, force: true });
    const providerReport = join(directory, 'rust-provider/target/reports/lean/summary.json');
    const result = await runLean(ROOT, {
      report: providerReport,
      observations,
      scope: 'rust-provider',
      observeRustProvider: true,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ writeProviderObservations: true })
    });
    assert.equal(result.summary.status, 'passed');
    assert.equal(result.summary.scope, 'rust-provider');
    assert.equal(result.summary.observationsExpected, 15);
    assert.equal(result.summary.observationsChecked, 15);
    assert.deepEqual(result.summary.implementations, ['rust-provider']);
    assert.deepEqual(readdirSync(join(observations, 'rust-provider')).sort(), [
      'behavior-snapshot-abap2cpg.json',
      'behavior-snapshot-c2cpg.json',
      'behavior-snapshot-csharpsrc2cpg.json',
      'behavior-snapshot-gosrc2cpg.json',
      'behavior-snapshot-javasrc2cpg.json',
      'behavior-snapshot-jimple2cpg.json',
      'behavior-snapshot-jssrc2cpg.json',
      'behavior-snapshot-kotlin2cpg.json',
      'behavior-snapshot-php2cpg.json',
      'behavior-snapshot-pysrc2cpg.json',
      'behavior-snapshot-rubysrc2cpg.json',
      'behavior-snapshot-rust2cpg.json',
      'behavior-snapshot-swiftsrc2cpg.json',
      'graph-schema.json',
      'serialization-graph-contract.json'
    ]);
  });
  await withTemp(async (directory) => {
    const reportPath = join(directory, 'summary.json');
    for (const [cargoFailure, expected] of [
      ['missing', 'rust provider lean observation failed'],
      ['timedOut', 'rust provider lean observation timed out'],
      ['exited', 'rust provider lean observation exited 1']
    ]) {
      const result = await runLean(ROOT, {
        report: reportPath,
        observations: join(directory, 'observations'),
        scope: 'rust-provider',
        observeRustProvider: true,
        commit: COMMIT,
        toolchainRoot: join(directory, 'fake-toolchain'),
        checkerPath: writeFixtureChecker(directory),
        runProcess: fakeLeanProcess({ cargoFailure })
      });
      assert.equal(result.summary.status, 'failed');
      assert.equal(result.summary.violations.includes(expected), true);
    }
  });
});

test('runLean reports build theorem axiom checker and conformance failures in failed summaries', async () => {
  await withTemp(async (directory) => {
    const reportPath = join(directory, 'summary.json');
    const baseOptions = {
      report: reportPath,
      platform: 'win32',
      arch: 'x64',
      commit: COMMIT,
      observations: join(directory, 'observations')
    };
    const buildTimeout = await runLean(ROOT, {
      ...baseOptions,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ buildFailure: 'timedOut' })
    });
    assert.equal(buildTimeout.summary.violations.includes('lake build timed out'), true);
    assert.equal(buildTimeout.summary.conformanceCases, 0);
    const badAxioms = await runLean(ROOT, {
      ...baseOptions,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({
        theoremsOutput: "'JoernGuardrails.Schema.checkSchema_iff' depends on axioms: [sorryAx]\n"
      })
    });
    assert.equal(badAxioms.summary.violations.some((item) => item.includes('lean theorem axiom disallowed') || item.includes('forbidden trust axiom') || item.includes('missing')), true);
    assert.equal(badAxioms.summary.observationsChecked, 0);
    const missingTheorems = await runLean(ROOT, {
      ...baseOptions,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ theoremsOutput: 'no axioms printed\n' })
    });
    assert.equal(missingTheorems.summary.violations.some((item) => item.includes('lean theorem axiom check missing')), true);
    const conformanceTimeout = await runLean(ROOT, {
      ...baseOptions,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ conformanceFailure: 'timedOut' })
    });
    assert.equal(conformanceTimeout.summary.violations.includes('lean checker conformance timed out'), true);
    const malformedReport = await runLean(ROOT, {
      ...baseOptions,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ conformanceRaw: 'not json', conformanceStatus: 0 })
    });
    assert.equal(malformedReport.summary.violations.includes('lean conformance report invalid'), true);
  });
});

test('runLean fails on malformed or pruned conformance materialization and checker mismatch', async () => {
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases.find((entry) => entry.id === 'canonical-json-sorted-keys').inputText = '{"c":3}';
    });
    const reportPath = join(directory, 'summary.json');
    const result = await runLean(directory, {
      report: reportPath,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean conformance case canonical-json-sorted-keys inputText materialization mismatch'), true);
    assert.equal(result.summary.conformanceCases, 0);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    const reportPath = join(directory, 'summary.json');
    const result = await runLean(directory, {
      report: reportPath,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({ conformanceRaw: '{"version":1,"status":"passed","cases":[],"violations":[]}', conformanceStatus: 0 })
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean conformance report cases mismatch'), true);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    mutateJson(directory, 'guardrails/contracts/lean/conformance.json', (value) => {
      value.cases = [];
    });
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean conformance cases 0 below floor 24'), true);
    assert.equal(result.summary.violations.includes('lean conformance families 0 below floor 18'), true);
    assert.equal(result.summary.violations.includes('lean conformance missing required family canonical-json'), true);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    mutateJson(directory, 'guardrails/thresholds.json', (value) => {
      value.lean.minInvariants = 9;
      value.lean.minTheorems = 9;
      value.lean.minObservations = 99;
      value.lean.minConformanceCases = 999;
      value.lean.minConformanceFamilies = 99;
    });
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean invariants 3 below floor 9'), true);
    assert.equal(result.summary.violations.includes('lean theorems 4 below floor 9'), true);
    assert.equal(result.summary.violations.includes('lean observations 0 below floor 99'), true);
    assert.equal(result.summary.violations.includes('lean conformance cases 81 below floor 999'), true);
    assert.equal(result.summary.violations.includes('lean conformance families 18 below floor 99'), true);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    rmSync(join(directory, 'guardrails/thresholds.json'));
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess()
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean thresholds missing'), true);
  });
  await withTemp(async (directory) => {
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({
        mutateConformanceReport: (report) => {
          report.cases.reverse();
          report.cases[0].code = 'bogus-code';
        }
      })
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean conformance report cases unsorted'), true);
    assert.equal(result.summary.violations.includes('lean conformance report case code invalid'), true);
  });
  await withTemp(async (directory) => {
    const observations = join(directory, 'observations');
    writeProducerObservations(ROOT, observations, 'scala-oracle', COMMIT);
    writeProducerObservations(ROOT, observations, 'rust-provider', COMMIT);
    copyRel(directory, LEAN_FIXTURES);
    writeFixtureChecker(directory);
    const result = await runLean(directory, {
      report: join(directory, 'summary.json'),
      observations,
      commit: COMMIT,
      toolchainRoot: join(directory, 'fake-toolchain'),
      checkerPath: writeFixtureChecker(directory),
      runProcess: fakeLeanProcess({
        mutateCheckReport: (report) => {
          report.invariants[0].status = 'failed';
          report.observations[0].violations = ['schema-invariant', 'invalid-data'];
        }
      })
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('lean checker report invariant status inconsistent'), true);
    assert.equal(result.summary.violations.includes('lean checker report observation violations invalid'), true);
    assert.equal(result.summary.violations.includes('lean checker report observation status inconsistent'), true);
  });
});

test('shared Node agreement applies only to shared rows and digest fixtures stay aligned', () => {
  const conformance = JSON.parse(readFileSync(join(ROOT, 'guardrails/contracts/lean/conformance.json'), 'utf8'));
  const byId = new Map(conformance.cases.map((entry) => [entry.id, entry]));
  const normalizationCase = byId.get('normalization-whitespace-valid');
  assert.equal(normalizationCase.agreement, 'lean-only');
  assert.equal(evaluateSharedNodeAgreement(ROOT, normalizationCase), null);
  for (const id of ['schema-base-valid', 'snapshot-c2cpg-valid', 'serialization-base-valid']) {
    const result = evaluateSharedNodeAgreement(ROOT, byId.get(id));
    assert.equal(result.accepted, true, id);
  }
  const canonicalCase = byId.get('canonical-json-sorted-keys');
  const canonicalResult = evaluateSharedNodeAgreement(ROOT, canonicalCase);
  assert.equal(canonicalResult.accepted, true);
  assert.equal(canonicalResult.canonical, '{"a":1,"b":2}');
  for (const id of [
    'schema-vocabulary-languages-unsorted',
    'schema-endpoints-malformed',
    'snapshot-nodes-unsorted',
    'serialization-graph-unsorted-nodes',
    'serialization-graph-unsorted-edges',
    'serialization-graph-disallowed-endpoint-pair',
    'canonical-json-trailing-comma',
    'canonical-json-lone-surrogate',
    'canonical-json-lone-low-surrogate'
  ]) {
    assert.equal(evaluateSharedNodeAgreement(ROOT, byId.get(id)).accepted, false, id);
  }
  assert.equal(evaluateSharedNodeAgreement(ROOT, byId.get('serialization-graph-empty-node-label')).accepted, true);
  const fixtures = [
    ['a\r\nb\r\n', 'a\nb\n'],
    ['a\rb\r', 'a\nb\n'],
    ['a\nb', 'a\nb'],
    ['a\n\n\n', 'a\n\n\n']
  ];
  for (const [input, expected] of fixtures) {
    assert.equal(normalizeLf(input), expected);
    assert.equal(lfSha(input), lfSha(expected));
  }
  const canonicalMutations = [
    ['canonical-sorted-keys', '{"a":1,"b":2}'],
    ['canonical-escapes', '{"s":"\\u00e9\\u000a\\"\\\\\\u0001"}'],
    ['canonical-surrogate-pair', '{"emoji":"\\ud83d\\ude00"}'],
    ['canonical-nested-order', '{"a":[1,true,null],"z":{"a":1,"b":2}}']
  ];
  for (const [mutation, expected] of canonicalMutations) {
    const text = materializeConformanceCase(null, mutation);
    assert.equal(canonicalJson(parseStrictJson(text)), expected, mutation);
  }
  for (const mutation of ['canonical-trailing-comma', 'canonical-lone-surrogate', 'canonical-lone-low-surrogate']) {
    assert.throws(() => parseStrictJson(materializeConformanceCase(null, mutation)), mutation);
  }
});
