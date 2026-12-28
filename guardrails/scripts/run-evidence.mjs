import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { cliMain, findJUnitReports, parseJUnitXml, readJson, ROOT, runProcess, violationsToError } from './lib.mjs';
import { runSbtCommands } from './sbt-test.mjs';

export function evaluateEvidence(reports, expected) {
  const violations = [];
  const suites = new Map();
  for (const report of reports) {
    for (const suite of parseJUnitXml(report.xml)) {
      const previous = suites.get(suite.name) ?? { tests: 0, failures: 0, errors: 0, files: [] };
      previous.tests += suite.tests;
      previous.failures += suite.failures;
      previous.errors += suite.errors;
      previous.files.push(report.rel);
      suites.set(suite.name, previous);
    }
  }
  for (const entry of expected) {
    const actual = suites.get(entry.class);
    if (actual === undefined) {
      violations.push(`missing JUnit XML for evidence suite ${entry.class}`);
      continue;
    }
    if (actual.tests <= 0) violations.push(`evidence suite ${entry.class} executed zero tests`);
    if (actual.failures > 0 || actual.errors > 0) violations.push(`evidence suite ${entry.class} failures=${actual.failures} errors=${actual.errors}`);
  }
  return { violations, suites };
}

export function evidenceCommands(manifest) {
  return (manifest.suites ?? []).map((suite) => `${suite.module}/testOnly ${suite.class}`);
}

export function targetJUnitReports(root, manifest) {
  const targetClasses = new Set((manifest.suites ?? []).map((suite) => suite.class));
  return findJUnitReports(root).filter((report) =>
    parseJUnitXml(report.xml).some((suite) => targetClasses.has(suite.name))
  );
}

export function clearEvidenceTargets(root, manifest) {
  const targetClasses = new Set((manifest.suites ?? []).map((suite) => suite.class));
  const removed = [];
  for (const report of findJUnitReports(root)) {
    if (parseJUnitXml(report.xml).some((suite) => targetClasses.has(suite.name))) {
      rmSync(join(root, report.rel), { force: true });
      removed.push(report.rel);
    }
  }
  const observationDirectory = join(root, 'guardrails/reports/lean/observations/scala-oracle');
  rmSync(observationDirectory, { recursive: true, force: true });
  return removed;
}

export function resolveEvidenceCommit(root, options = {}) {
  if (typeof options.commit === 'string') return /^[0-9a-f]{40}$/.test(options.commit) ? options.commit : '';
  const runner = options.runProcess ?? runProcess;
  const result = runner('git', ['rev-parse', 'HEAD'], { cwd: root, timeoutMs: options.timeoutMs ?? 30000 });
  if (result.missing || result.timedOut || result.status !== 0) return '';
  const commit = (result.stdout ?? '').trim();
  return /^[0-9a-f]{40}$/.test(commit) ? commit : '';
}

export function runEvidence(root = ROOT, options = {}) {
  const manifest = readJson(root, 'guardrails/evidence.json');
  const violations = [];
  const evidenceDir = join(root, 'guardrails/reports/evidence');
  mkdirSync(evidenceDir, { recursive: true });
  const commit = resolveEvidenceCommit(root, options);
  if (commit === '') violations.push('evidence implementation commit unavailable');
  clearEvidenceTargets(root, manifest);
  const commands = evidenceCommands(manifest);
  const env = {
    ...(options.env ?? process.env),
    GUARDRAILS_LEAN_OBSERVE: '1',
    GUARDRAILS_IMPLEMENTATION_COMMIT: commit
  };
  const runner = options.runSbtCommands ?? runSbtCommands;
  const result = runner(root, commands, {
    uncached: true,
    timeoutMs: options.timeoutMs ?? 900000,
    env
  });
  writeFileSync(join(evidenceDir, 'run.log'), `${result.stdout ?? ''}\n${result.stderr ?? ''}`, 'utf8');
  if (result.missing) violations.push('sbt command not found');
  else if (result.timedOut) violations.push('sbt evidence run timed out');
  else if (result.status !== 0) violations.push(`sbt evidence run exited ${result.status}`);
  const reports = findJUnitReports(root);
  const evaluated = evaluateEvidence(reports, manifest.suites ?? []);
  violations.push(...evaluated.violations);
  for (const suite of evaluated.suites.values()) {
    for (const rel of suite.files) {
      const xml = reports.find((report) => report.rel === rel);
      if (xml !== undefined) writeFileSync(join(evidenceDir, basename(rel)), xml.xml, 'utf8');
    }
  }
  return { violations: [...new Set(violations)].sort(), status: result.status, commit };
}

cliMain(import.meta.url, () => {
  const result = runEvidence(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('evidence', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('evidence: targeted suites executed with JUnit coverage\n');
  return 0;
});
