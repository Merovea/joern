import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { cliMain, parseStrictJson, readJson, readText, ROOT, runProcess, sha256Bytes, violationsToError, writeJson } from '../../guardrails/scripts/lib.mjs';
import { walkArtifactTree } from '../../guardrails/scripts/artifact-provenance.mjs';
import { bundleArtifacts } from '../../guardrails/scripts/check-port-oracle.mjs';
import { renderOracleArtifact } from '../../guardrails/scripts/check-port-parity.mjs';
import { isPlainObject, lanePath } from './provider-lib.mjs';

const TOTAL_ARTIFACTS = 134;

function observedTests(stdout) {
  const observed = new Map();
  for (const match of stdout.matchAll(/^test\s+(\S+)\s+\.\.\.\s+(ok|ignored|FAILED)$/gm)) {
    observed.set(match[1], match[2]);
  }
  return observed;
}

function runEvidenceSuites(suites, violations) {
  const results = [];
  for (const suite of suites) {
    const result = runProcess(
      'cargo',
      ['test', '--release', '--locked', '--manifest-path', 'rust-provider/Cargo.toml', '--test', suite.testTarget],
      { cwd: ROOT, timeoutMs: 600000 }
    );
    const observed = observedTests(result.stdout);
    let suiteStatus = 'passed';
    if (result.missing) {
      violations.push(`evidence suite ${suite.id} cargo missing`);
      suiteStatus = 'failed';
    } else if (result.timedOut) {
      violations.push(`evidence suite ${suite.id} timed out`);
      suiteStatus = 'failed';
    } else if (result.status !== 0) {
      violations.push(`evidence suite ${suite.id} exited ${result.status}`);
      suiteStatus = 'failed';
    }
    for (const testName of suite.requiredTests) {
      if (observed.get(testName) !== 'ok') {
        violations.push(`evidence suite ${suite.id} required test missing ${testName}`);
        suiteStatus = 'failed';
      }
    }
    results.push({ id: suite.id, status: suiteStatus, tests: observed.size });
  }
  return results;
}

function renderedHash(entry) {
  const rendered = renderOracleArtifact(ROOT, entry);
  return sha256Bytes(Buffer.from(rendered.content, 'utf8'));
}

function expectedConformance(config, byPath, violations) {
  const cliRunner = byPath.get('cli/check_cli_contract.py');
  const cliContract = byPath.get('cli.json');
  const serializationRunner = byPath.get('serialization/check-cli-serialization.mjs');
  const serializationContract = byPath.get('serialization/formats.json');
  if (cliRunner === undefined || cliContract === undefined || serializationRunner === undefined || serializationContract === undefined) {
    violations.push('evidence oracle conformance artifacts missing');
    return null;
  }
  return {
    cli: {
      runnerSha256: renderedHash(cliRunner),
      contractSha256: renderedHash(cliContract),
      probes: config.conformance.cli.counts.probes,
      commands: config.conformance.cli.counts.commands,
      workflows: config.conformance.cli.counts.workflows
    },
    serialization: {
      runnerSha256: renderedHash(serializationRunner),
      contractSha256: renderedHash(serializationContract),
      formats: config.conformance.serialization.counts.formats,
      interchangeFormats: config.conformance.serialization.counts.interchangeFormats,
      roundTrips: config.conformance.serialization.counts.roundTrips
    }
  };
}

function validateCandidateFiles(output, expectedPaths, violations) {
  let tree;
  try {
    tree = walkArtifactTree(output);
  } catch {
    violations.push('candidate output tree unreadable');
    return;
  }
  const expected = new Set([...expectedPaths, 'manifest.json']);
  const expectedLower = new Map([...expected].map((entry) => [entry.toLowerCase(), entry]));
  const actual = new Set(tree.files);
  for (const rel of tree.files) {
    if (expected.has(rel)) continue;
    const matched = expectedLower.get(rel.toLowerCase());
    violations.push(matched !== undefined ? `candidate artifact case-colliding ${rel}` : `candidate artifact unexpected ${rel}`);
  }
  for (const rel of [...expected].sort()) {
    if (!actual.has(rel)) violations.push(`candidate artifact missing ${rel}`);
  }
}

export function validateCandidateManifest(output, entries, config, violations) {
  let manifest;
  try {
    manifest = parseStrictJson(readText(output, 'manifest.json'), 'manifest.json', 'candidate manifest');
  } catch {
    violations.push('candidate manifest invalid');
    return null;
  }
  if (!isPlainObject(manifest) || !isPlainObject(manifest.artifacts) || !isPlainObject(manifest.conformance)) {
    violations.push('candidate manifest invalid');
    return null;
  }
  const expectedPaths = entries.map((entry) => entry.candidatePath).sort();
  const actualPaths = Object.keys(manifest.artifacts).sort();
  if (actualPaths.length !== TOTAL_ARTIFACTS) {
    violations.push(`candidate manifest artifact count ${actualPaths.length} expected ${TOTAL_ARTIFACTS}`);
  }
  for (const expectedPath of expectedPaths) {
    if (!Object.hasOwn(manifest.artifacts, expectedPath)) violations.push(`candidate manifest artifact missing ${expectedPath}`);
  }
  for (const actualPath of actualPaths) {
    if (!expectedPaths.includes(actualPath)) violations.push(`candidate manifest artifact unexpected ${actualPath}`);
  }
  const byPath = new Map(entries.map((entry) => [entry.candidatePath, entry]));
  const expected = expectedConformance(config, byPath, violations);
  if (expected !== null && !isDeepStrictEqual(manifest.conformance, expected)) {
    violations.push('candidate manifest conformance mismatch');
  }
  validateCandidateFiles(output, expectedPaths, violations);
  return manifest;
}

function runCandidateParity(config, producerPath, violations) {
  const candidate = { artifacts: 0, matched: 0, total: TOTAL_ARTIFACTS, implementationCommit: '', oracleCommit: '' };
  if (!existsSync(producerPath)) {
    violations.push('producer binary missing');
    return candidate;
  }
  const portConfig = readJson(ROOT, lanePath(config, 'parity', 'oracleContract'));
  const repoHead = runProcess('git', ['rev-parse', 'HEAD'], { cwd: ROOT, timeoutMs: 60000 });
  if (repoHead.missing || repoHead.status !== 0) {
    violations.push('candidate repo unavailable');
    return candidate;
  }
  const commit = repoHead.stdout.trim();
  candidate.implementationCommit = commit;
  candidate.oracleCommit = commit;
  const output = mkdtempSync(join(tmpdir(), 'rust-provider-candidate-'));
  try {
    const before = violations.length;
    const exportResult = runProcess(
      producerPath,
      ['export', '--source-root', ROOT, '--output', output, '--candidate-repo', ROOT, '--oracle-commit', commit],
      { cwd: ROOT, timeoutMs: 120000 }
    );
    if (exportResult.missing) {
      violations.push('candidate export binary missing');
      return candidate;
    }
    if (exportResult.timedOut) {
      violations.push('candidate export timed out');
      return candidate;
    }
    if (exportResult.status !== 0) {
      violations.push(`candidate export exited ${exportResult.status}`);
      return candidate;
    }
    const entries = bundleArtifacts(ROOT);
    if (entries.length !== TOTAL_ARTIFACTS) {
      violations.push(`evidence oracle artifact count ${entries.length} expected ${TOTAL_ARTIFACTS}`);
      return candidate;
    }
    const manifest = validateCandidateManifest(output, entries, portConfig, violations);
    if (manifest !== null) candidate.artifacts = Object.keys(manifest.artifacts).length;
    const comparer = lanePath(config, 'parity', 'comparator');
    const compareResult = runProcess(
      process.execPath,
      [comparer, '--candidate', output, '--candidate-repo', ROOT],
      { cwd: ROOT, timeoutMs: 120000 }
    );
    if (compareResult.missing) {
      violations.push('parity comparator runner missing');
      return candidate;
    }
    if (compareResult.timedOut) {
      violations.push('parity comparator timed out');
      return candidate;
    }
    const expectedLine = `port parity: ${TOTAL_ARTIFACTS}/${TOTAL_ARTIFACTS} oracle artifacts matched`;
    const matched = compareResult.status === 0 && compareResult.stdout.includes(expectedLine);
    if (!matched) {
      violations.push(compareResult.status === 0 ? 'parity comparator did not match 134/134' : `parity comparator exited ${compareResult.status}`);
      return candidate;
    }
    if (violations.length === before && candidate.artifacts === TOTAL_ARTIFACTS) candidate.matched = TOTAL_ARTIFACTS;
    return candidate;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

cliMain(import.meta.url, () => {
  let reportPath = 'rust-provider/target/reports/evidence/summary.json';
  const violations = [];
  let suites = [];
  let candidate = { artifacts: 0, matched: 0, total: TOTAL_ARTIFACTS, implementationCommit: '', oracleCommit: '' };
  try {
    const config = readJson(ROOT, 'rust-provider/guardrails/provider.json');
    reportPath = lanePath(config, 'evidence', 'report');
    const evidence = readJson(ROOT, lanePath(config, 'evidence', 'config'));
    if (!isPlainObject(evidence) || !Array.isArray(evidence.suites)) throw new Error('evidence config invalid');
    const build = runProcess(
      'cargo',
      ['build', '--release', '--locked', '--manifest-path', 'rust-provider/Cargo.toml', '--bin', 'joern-provider'],
      { cwd: ROOT, timeoutMs: 600000 }
    );
    if (build.missing) violations.push('cargo command not found');
    else if (build.timedOut) violations.push('cargo build timed out');
    else if (build.status !== 0) violations.push(`cargo build exited ${build.status}`);
    if (violations.length === 0) {
      suites = runEvidenceSuites(evidence.suites, violations);
      const producerName = process.platform === 'win32' ? 'joern-provider.exe' : 'joern-provider';
      const producerPath = join(ROOT, 'rust-provider', 'target', 'release', producerName);
      candidate = runCandidateParity(config, producerPath, violations);
    }
  } catch (error) {
    violations.push(error instanceof Error ? error.message : String(error));
  }
  const summary = {
    version: 1,
    lane: 'evidence',
    status: violations.length === 0 ? 'passed' : 'failed',
    suites,
    candidate,
    violations: [...new Set(violations)].sort()
  };
  try {
    writeJson(ROOT, reportPath, summary);
  } catch {
    writeJson(ROOT, 'rust-provider/target/reports/evidence/summary.json', summary);
  }
  if (summary.violations.length > 0) {
    process.stderr.write(`${violationsToError('rust-provider-evidence', summary.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`rust provider evidence: ${candidate.matched}/${candidate.total} oracle artifacts matched, ${suites.length} suites passed\n`);
  return 0;
});
