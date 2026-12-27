import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readJson, ROOT, runProcess, sha256Bytes } from '../lib.mjs';
import { copyRel } from './helpers.mjs';
import { exhaustiveModelCheck } from '../differential-model.mjs';
import {
  DIFFERENTIAL_LANE_FILES,
  MANIFEST_FILE,
  dstProjection,
  expectedFuzzInputs,
  runPropertySuite
} from '../differential-support.mjs';

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function git(cwd, args) {
  const result = runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result;
}

export function gitHead(root) {
  const result = runProcess('git', ['rev-parse', 'HEAD'], { cwd: root });
  if (result.status !== 0) throw new Error(`git head failed: ${result.stderr}`);
  return result.stdout.trim();
}

export function gitCommit(directory, message) {
  git(directory, ['add', '.']);
  git(directory, ['commit', '-m', message]);
  return gitHead(directory);
}

export function copyContractTree(directory) {
  copyRel(directory, [
    'guardrails/contracts/differential',
    'guardrails/fuzz',
    'guardrails/dst',
    'guardrails/mutation',
    'guardrails/statecharts',
    'guardrails/model'
  ]);
}

export function initCandidateRepo(directory, producerContent = '#!/usr/bin/env node\nprocess.stdout.write("ok\\n");\n') {
  mkdirSync(resolve(directory, 'bin'), { recursive: true });
  const producerPath = 'bin/differential-producer';
  writeFileSync(resolve(directory, producerPath), producerContent, 'utf8');
  git(directory, ['init']);
  git(directory, ['add', '.']);
  git(directory, ['commit', '-m', 'base']);
  return {
    repo: directory,
    commit: gitHead(directory),
    producerPath,
    producerSha: sha256Bytes(Buffer.from(producerContent, 'utf8'))
  };
}

function buildFuzzArtifact(root, provider, mode) {
  const expected = expectedFuzzInputs(root, mode);
  const targets = expected.targets.map((target) => ({
    frontend: target.frontend,
    kind: target.kind,
    cases: target.cases.map((entry) => ({ bucket: entry.bucket, digest: entry.digest, outcome: 'cpg', cpgNodes: 5 }))
  }));
  return {
    version: 1,
    lane: 'fuzz',
    provider,
    mode,
    corpusDigest: '',
    targets,
    metrics: { wallMs: 1000, peakRssBytes: 1048576 }
  };
}

function buildDstArtifact(root, provider, mode) {
  const projection = dstProjection(root);
  const seeds = [...(mode === 'nightly' ? projection.nightlySeeds : projection.seeds)].sort((left, right) => left - right);
  const scenarios = projection.scenarios.map((scenario) => {
    if (!scenario.usesSeeds) {
      return {
        id: scenario.id,
        seeds: [],
        rules: scenario.rules,
        faults: scenario.faults,
        cases: [{ variant: 'fault-suite', seed: 0, flowDigest: null, tasksSubmitted: 0, tasksCompleted: 0, tasksHeld: 0, cpgClosed: true }]
      };
    }
    const cases = [];
    for (const seed of seeds) {
      cases.push({ variant: 'clock-jump', seed, flowDigest: 'a'.repeat(64), tasksSubmitted: 2, tasksCompleted: 2, tasksHeld: 0, cpgClosed: true });
      cases.push({ variant: 'no-jump', seed, flowDigest: 'a'.repeat(64), tasksSubmitted: 2, tasksCompleted: 2, tasksHeld: 0, cpgClosed: true });
    }
    return { id: scenario.id, seeds, rules: scenario.rules, faults: scenario.faults, cases };
  });
  return {
    version: 1,
    lane: 'dst',
    provider,
    mode,
    corpusDigest: '',
    scenarios,
    metrics: { wallMs: 1000, peakRssBytes: 1048576 }
  };
}

function buildPropertyArtifact(root, provider) {
  const suite = runPropertySuite(root);
  return {
    version: 1,
    lane: 'property',
    provider,
    mode: 'full',
    corpusDigest: '',
    properties: suite.properties.map((entry) => ({
      id: entry.id,
      passed: entry.passed,
      checked: entry.checked,
      counterexample: entry.counterexample,
      evidenceDigest: entry.evidenceDigest
    })),
    metrics: { wallMs: 1000, peakRssBytes: 1048576 }
  };
}

function buildMutationArtifact(root, provider, mode) {
  const config = readJson(root, 'guardrails/mutation/config.json');
  const ids = (mode === 'full' ? config.mutants : config.mutants.filter((mutant) => mutant.tier === 'smoke')).map((mutant) => mutant.id).sort(ascending);
  return {
    version: 1,
    lane: 'mutation',
    provider,
    mode,
    corpusDigest: '',
    floor: config.floor,
    coverageFloor: config.coverageFloor,
    requiredKilled: config.requiredKilled,
    mutants: ids.map((id) => ({ id, status: 'killed' })),
    metrics: { wallMs: 1000, peakRssBytes: 1048576 }
  };
}

function buildModelArtifact(root, provider) {
  const reference = exhaustiveModelCheck(root);
  return {
    version: 1,
    lane: 'model',
    provider,
    mode: 'full',
    corpusDigest: '',
    statesGenerated: reference.statesGenerated,
    distinctStates: reference.distinctStates,
    statesDigest: reference.statesDigest,
    invariants: reference.invariants.map((entry) => ({ name: entry.name, checkedStates: entry.checkedStates, passed: entry.passed })),
    operators: reference.operators.map((entry) => ({ name: entry.name, evaluated: entry.evaluated })),
    invariantFailures: [],
    metrics: { wallMs: 1000, peakRssBytes: 1048576 }
  };
}

export function buildArtifacts(options = {}) {
  const root = options.root ?? ROOT;
  const provider = options.provider ?? 'rust';
  const digests = options.digests;
  const artifacts = {
    fuzz: buildFuzzArtifact(root, provider, options.fuzzMode ?? 'smoke'),
    dst: buildDstArtifact(root, provider, options.dstMode ?? 'smoke'),
    property: buildPropertyArtifact(root, provider),
    mutation: buildMutationArtifact(root, provider, options.mutationMode ?? 'full'),
    model: buildModelArtifact(root, provider)
  };
  for (const lane of Object.keys(artifacts)) artifacts[lane].corpusDigest = digests[lane];
  return artifacts;
}

export function writeArtifacts(root, directory, artifacts, options = {}) {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const provider = options.provider ?? artifacts.fuzz.provider;
  const repo = options.repo;
  const producerPath = options.producerPath ?? 'bin/differential-producer';
  const producerSha = options.producerSha ?? sha256Bytes(readFileSync(resolve(repo, producerPath)));
  const implementationCommit = options.implementationCommit ?? gitHead(repo);
  const oracleCommit = options.oracleCommit ?? gitHead(root);
  const hashes = {};
  for (const lane of Object.keys(DIFFERENTIAL_LANE_FILES)) {
    const rel = DIFFERENTIAL_LANE_FILES[lane];
    const text = `${JSON.stringify(artifacts[lane], null, 2)}\n`;
    writeFileSync(resolve(directory, rel), text, 'utf8');
    hashes[rel] = sha256Bytes(Buffer.from(text, 'utf8'));
  }
  const manifest = {
    version: 1,
    provider,
    implementationCommit,
    cleanTree: true,
    producer: { path: producerPath, sha256: producerSha },
    generatorCommand: options.generatorCommand ?? [producerPath, 'emit'],
    oracleCommit,
    artifacts: hashes
  };
  writeFileSync(resolve(directory, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}
