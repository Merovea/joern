import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { cliMain, findJUnitReports, parseJUnitXml, readJson, ROOT, violationsToError } from './lib.mjs';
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

export function runEvidence(root = ROOT) {
  const manifest = readJson(root, 'guardrails/evidence.json');
  const commands = (manifest.suites ?? []).map((suite) => `${suite.module}/testOnly ${suite.providers.scala.testOnly}`);
  const result = runSbtCommands(root, commands, { timeoutMs: 1800000 });
  const evidenceDir = join(root, 'guardrails', 'reports', 'evidence');
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, 'run.log'), `${result.stdout}\n${result.stderr}`, 'utf8');
  const violations = [];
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
  return { violations, status: result.status };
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
