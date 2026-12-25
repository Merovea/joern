import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { cliMain, readJson, ROOT, runProcess, violationsToError } from './lib.mjs';

const active = new Map();

function restoreActive() {
  for (const [file, original] of active.entries()) writeFileSync(file, original);
  active.clear();
}

process.on('SIGINT', () => {
  restoreActive();
  process.exit(130);
});

export function selectMutants(config, tier) {
  const mutants = config.mutants ?? [];
  return tier === 'full' ? mutants : mutants.filter((mutant) => mutant.tier === 'smoke');
}

export function commandFor(mutant) {
  if (mutant.language === 'scala') return mutant.providers?.scala?.testCommand;
  return mutant.providers?.default?.testCommand;
}

export function scoreResults(results) {
  const killed = results.filter((entry) => entry.status === 'killed').length;
  const survived = results.filter((entry) => entry.status === 'survived').length;
  if (killed + survived === 0) return 0;
  return (killed / (killed + survived)) * 100;
}

export function coverageResults(results) {
  const valid = results.filter((entry) => entry.status === 'killed' || entry.status === 'survived').length;
  if (results.length === 0) return 0;
  return (valid / results.length) * 100;
}

export function classifyOutcome(status, timedOut, missing) {
  if (missing || timedOut) return 'invalid';
  if (status === 0) return 'survived';
  if (status === 1) return 'killed';
  return 'invalid';
}

function findOffsets(buffer, needle) {
  if (needle.length === 0) return [];
  const offsets = [];
  let index = buffer.indexOf(needle);
  while (index !== -1) {
    offsets.push(index);
    index = buffer.indexOf(needle, index + needle.length);
  }
  return offsets;
}

function executeCommand(root, argv, timeoutMs) {
  if (!Array.isArray(argv) || argv.length === 0) throw new Error('missing testCommand argv');
  const [head, ...rest] = argv;
  const command = head === 'node' ? process.execPath : resolve(root, head);
  if (head !== 'node' && !existsSync(command)) {
    return { missing: true, timedOut: false, status: null, stdout: '', stderr: `command missing: ${head}` };
  }
  return runProcess(command, rest, { cwd: root, timeoutMs });
}

function prepareMutant(root, mutant, timeoutMs, baselineCache, violations, results) {
  const filePath = resolve(root, mutant.file);
  if (!existsSync(filePath)) {
    violations.push(`mutant ${mutant.id} file missing: ${mutant.file}`);
    results.push({ id: mutant.id, status: 'invalid', detail: 'file missing' });
    return null;
  }
  const original = readFileSync(filePath);
  const findBytes = Buffer.from(mutant.find, 'utf8');
  const replaceBytes = Buffer.from(mutant.replace, 'utf8');
  const offsets = findOffsets(original, findBytes);
  if (offsets.length !== 1) {
    violations.push(`mutant ${mutant.id} find occurrence count ${offsets.length}`);
    results.push({ id: mutant.id, status: 'invalid', detail: 'find count not one' });
    return null;
  }
  const argv = commandFor(mutant);
  if (!Array.isArray(argv) || argv.length === 0) {
    violations.push(`mutant ${mutant.id} missing testCommand`);
    results.push({ id: mutant.id, status: 'invalid', detail: 'missing testCommand' });
    return null;
  }
  const cacheKey = JSON.stringify(argv);
  let baseline = baselineCache.get(cacheKey);
  if (baseline === undefined) {
    baseline = executeCommand(root, argv, timeoutMs);
    baselineCache.set(cacheKey, baseline);
  }
  if (baseline.missing || baseline.timedOut || baseline.status !== 0) {
    violations.push(`mutant ${mutant.id} baseline precheck failed: ${baseline.stderr.trim() || baseline.stdout.trim() || baseline.status}`);
    results.push({ id: mutant.id, status: 'invalid', detail: 'baseline precheck failed' });
    return null;
  }
  return { filePath, original, findBytes, replaceBytes, offsets, argv };
}

function executePreparedMutant(root, mutant, prepared, timeoutMs, violations, results) {
  const { filePath, original, findBytes, replaceBytes, offsets, argv } = prepared;
  let outcome = { missing: false, timedOut: false, status: null, stdout: '', stderr: '' };
  try {
    active.set(filePath, original);
    const mutation = Buffer.concat([original.subarray(0, offsets[0]), replaceBytes, original.subarray(offsets[0] + findBytes.length)]);
    writeFileSync(filePath, mutation);
    outcome = executeCommand(root, argv, timeoutMs);
  } finally {
    writeFileSync(filePath, original);
    active.delete(filePath);
  }
  if (!readFileSync(filePath).equals(original)) {
    violations.push(`mutant ${mutant.id} file restore mismatch for ${mutant.file}`);
    results.push({ id: mutant.id, status: 'invalid', detail: 'restore mismatch' });
    return;
  }
  const status = classifyOutcome(outcome.status, outcome.timedOut, outcome.missing);
  results.push({ id: mutant.id, status, detail: outcome.timedOut ? 'timed out' : `exit ${outcome.status}` });
  if (status === 'invalid') violations.push(`mutant ${mutant.id} invalid gate: ${outcome.timedOut ? 'timeout' : outcome.stderr.trim() || outcome.stdout.trim() || `exit ${outcome.status}`}`);
}

export function runMutationSuite(root = ROOT, tier = 'smoke') {
  const config = readJson(root, 'guardrails/mutation/config.json');
  const selected = selectMutants(config, tier);
  const violations = [];
  const results = [];
  const baselineCache = new Map();
  const timeoutMs = config.timeoutMs ?? 180000;
  for (const mutant of selected) {
    const prepared = prepareMutant(root, mutant, timeoutMs, baselineCache, violations, results);
    if (prepared !== null) executePreparedMutant(root, mutant, prepared, timeoutMs, violations, results);
  }
  const score = scoreResults(results);
  const coverage = coverageResults(results);
  const coverageFloor = config.coverageFloor;
  if (!Number.isInteger(coverageFloor) || coverageFloor !== 100) violations.push('mutation coverageFloor must be 100');
  if (score < config.floor) violations.push(`mutation score ${score.toFixed(1)} below floor ${config.floor}`);
  if (!Number.isInteger(coverageFloor) || coverage < coverageFloor) violations.push(`mutation coverage ${coverage.toFixed(1)} below floor ${coverageFloor}`);
  const requiredKilled = Array.isArray(config.requiredKilled) ? [...config.requiredKilled] : [];
  const resultsById = new Map(results.map((entry) => [entry.id, entry]));
  for (const id of requiredKilled) {
    const result = resultsById.get(id);
    if (result !== undefined && result.status !== 'killed') violations.push(`mutation required mutant ${id} was ${result.status}`);
  }
  const report = {
    version: 1,
    tier,
    floor: config.floor,
    coverageFloor: Number.isInteger(coverageFloor) ? coverageFloor : null,
    requiredKilled,
    score: Number(score.toFixed(1)),
    coverage: Number(coverage.toFixed(1)),
    selected: results.length,
    configured: config.mutants?.length ?? 0,
    mutants: results
  };
  const reportPath = resolve(root, 'guardrails/reports/mutation.json');
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return { violations, report };
}

cliMain(import.meta.url, (args) => {
  const tier = args.includes('--full') ? 'full' : 'smoke';
  const result = runMutationSuite(ROOT, tier);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('mutation', result.violations).message}\n`);
    return 1;
  }
  const valid = result.report.mutants.filter((entry) => entry.status === 'killed' || entry.status === 'survived').length;
  process.stdout.write(`mutation ${tier}: score ${result.report.score} / floor ${result.report.floor}, coverage ${result.report.coverage} / floor ${result.report.coverageFloor} (${valid}/${result.report.selected} selected, ${result.report.configured} configured)\n`);
  return 0;
});
