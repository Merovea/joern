import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { cliMain, readJson, ROOT, runProcess, violationsToError, writeJson } from '../../guardrails/scripts/lib.mjs';
import { isPlainObject, lanePath } from './provider-lib.mjs';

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

function runCandidateParity(config, producerPath, violations) {
  const candidate = { artifacts: 0, matched: 0, total: 37, implementationCommit: '', oracleCommit: '' };
  if (!existsSync(producerPath)) {
    violations.push('producer binary missing');
    return candidate;
  }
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
    const matched = compareResult.status === 0 && compareResult.stdout.includes('port parity: 37/37 oracle artifacts matched');
    if (!matched) {
      violations.push(compareResult.status === 0 ? 'parity comparator did not match 37/37' : `parity comparator exited ${compareResult.status}`);
      return candidate;
    }
    candidate.artifacts = 37;
    candidate.matched = 37;
    return candidate;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

cliMain(import.meta.url, () => {
  let reportPath = 'rust-provider/target/reports/evidence/summary.json';
  const violations = [];
  let suites = [];
  let candidate = { artifacts: 0, matched: 0, total: 37, implementationCommit: '', oracleCommit: '' };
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
    violations: [...violations].sort()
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
