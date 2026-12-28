import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CONFORMANCE_BASE_PATHS,
  CONFORMANCE_CANONICAL_MUTATIONS,
  CONFORMANCE_MUTATIONS,
  canonicalJson,
  fileExists,
  materializeConformanceCase,
  normalizeLf,
  parseStrictJson,
  readText
} from './lib.mjs';
import { callProcess, processFailure, timeoutFor } from './lean-toolchain.mjs';
import { evaluateSharedNodeAgreement } from './lean-observations.mjs';

function checkReportShape(report) {
  if (report === null || typeof report !== 'object' || Array.isArray(report)) return false;
  if (report.version !== 1 || report.lane !== 'lean') return false;
  if (report.status !== 'passed' && report.status !== 'failed') return false;
  if (!Array.isArray(report.invariants) || !Array.isArray(report.observations) || !Array.isArray(report.violations)) return false;
  if (report.observations.some((row) => row === null || typeof row !== 'object' || typeof row.status !== 'string' || !Array.isArray(row.violations))) return false;
  return report.invariants.every((row) => row !== null && typeof row === 'object' && typeof row.id === 'string' && typeof row.status === 'string');
}

export async function writeCheckInput(reportPath, manifests) {
  const checkInputPath = join(dirname(reportPath), 'check-input.json');
  mkdirSync(dirname(checkInputPath), { recursive: true });
  const payload = {
    version: 1,
    manifests: manifests.map((manifest) => ({
      implementation: manifest.implementation,
      invariant: manifest.invariant,
      subject: manifest.subject,
      mode: manifest.mode,
      data: manifest.data
    }))
  };
  writeFileSync(checkInputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return checkInputPath;
}

export async function runCheckExecutable(root, checkerPath, checkInputPath, manifests, options, runner, violations) {
  if (!existsSync(checkerPath)) {
    violations.push('lean checker executable missing');
    return { observations: [], passed: false };
  }
  const result = await callProcess(runner, checkerPath, ['check', '--input', checkInputPath], {
    cwd: root,
    timeoutMs: timeoutFor(options, 'check')
  });
  const failure = processFailure(result);
  if (failure !== null && !(failure.kind === 'exited' && failure.status === 1)) {
    if (failure.kind === 'missing') violations.push('lean checker command not found');
    else if (failure.kind === 'timedOut') violations.push('lean checker timed out');
    else violations.push(`lean checker exited ${failure.status}`);
    return { observations: [], passed: false };
  }
  let report;
  try {
    report = parseStrictJson(result.stdout.trim(), 'lean check report', { errorLabel: 'lean check report invalid JSON' });
  } catch {
    violations.push('lean checker report invalid');
    return { observations: [], passed: false };
  }
  if (!checkReportShape(report)) {
    violations.push('lean checker report schema invalid');
    return { observations: [], passed: false };
  }
  if (report.violations.length > 0) {
    for (const violation of report.violations) violations.push(`lean checker: ${String(violation)}`);
  }
  const invariantIds = report.invariants.map((row) => row.id);
  if (JSON.stringify(invariantIds) !== JSON.stringify(['graph-schema', 'behavior-snapshot', 'serialization-graph'])) {
    violations.push('lean checker report invariants mismatch');
  }
  const rowKey = (row) => `${row.implementation}\u0000${row.invariant}\u0000${row.subject}\u0000${row.mode}`;
  const expectedRows = new Map(manifests.map((manifest) => [rowKey(manifest), manifest]));
  const reportRows = new Map();
  for (const row of report.observations) {
    if (typeof row.implementation !== 'string' || typeof row.invariant !== 'string' ||
      typeof row.subject !== 'string' || typeof row.mode !== 'string' ||
      (row.status !== 'passed' && row.status !== 'failed') ||
      !Array.isArray(row.violations) || row.violations.some((code) => typeof code !== 'string')) {
      violations.push('lean checker report observation schema invalid');
      continue;
    }
    if (row.status === 'passed' && row.violations.length > 0) violations.push('lean checker report observation status inconsistent');
    if (row.status === 'failed' && row.violations.length === 0) violations.push('lean checker report observation status inconsistent');
    reportRows.set(rowKey(row), row);
  }
  for (const key of expectedRows.keys()) {
    if (!reportRows.has(key)) violations.push('lean checker report observation missing');
  }
  for (const key of reportRows.keys()) {
    if (!expectedRows.has(key)) violations.push('lean checker report observation unexpected');
  }
  const everyRowPassed = report.status === 'passed' &&
    report.invariants.every((row) => row.status === 'passed' && Array.isArray(row.theorems) && row.theorems.length > 0) &&
    report.observations.every((row) => row.status === 'passed') &&
    report.observations.length === manifests.length;
  if (result.status === 0 && !everyRowPassed) violations.push('lean checker report status inconsistent');
  if (result.status === 1 && everyRowPassed) violations.push('lean checker exited 1 with passed report');
  if (result.status !== 0 && result.status !== 1) violations.push(`lean checker exited ${result.status}`);
  if (!everyRowPassed && report.violations.length === 0) violations.push('lean checker failed');
  return { observations: report.observations, report, passed: everyRowPassed && result.status === 0 };
}

function validateConformanceEntry(root, caseEntry, ids, baseCache, violations) {
  if (caseEntry === null || typeof caseEntry !== 'object' || typeof caseEntry.id !== 'string') {
    violations.push('lean conformance case invalid');
    return null;
  }
  if (ids.has(caseEntry.id)) {
    violations.push(`lean conformance duplicate id ${caseEntry.id}`);
    return null;
  }
  ids.add(caseEntry.id);
  if (!['schema', 'snapshot', 'serialization-contract', 'serialization-runtime', 'canonical-json'].includes(caseEntry.kind) ||
    (caseEntry.agreement !== 'shared' && caseEntry.agreement !== 'lean-only') ||
    typeof caseEntry.family !== 'string' ||
    typeof caseEntry.inputText !== 'string' ||
    (caseEntry.expected !== 'accept' && caseEntry.expected !== 'reject') ||
    !(caseEntry.expectedCode === null || typeof caseEntry.expectedCode === 'string')) {
    violations.push(`lean conformance case ${caseEntry.id} schema invalid`);
    return null;
  }
  const validBase = caseEntry.kind === 'canonical-json'
    ? caseEntry.base === null && typeof caseEntry.mutation === 'string' && Object.hasOwn(CONFORMANCE_CANONICAL_MUTATIONS, caseEntry.mutation)
    : typeof caseEntry.base === 'string' && CONFORMANCE_BASE_PATHS.includes(caseEntry.base) &&
      (caseEntry.mutation === null || (typeof caseEntry.mutation === 'string' && Object.hasOwn(CONFORMANCE_MUTATIONS, caseEntry.mutation)));
  if (!validBase) {
    violations.push(`lean conformance case ${caseEntry.id} mutation or base invalid`);
    return null;
  }
  let materialized;
  try {
    materialized = materializeConformanceCase(caseEntry.base, caseEntry.mutation, root, baseCache);
  } catch {
    violations.push(`lean conformance case ${caseEntry.id} materialization failed`);
    return null;
  }
  if (materialized !== caseEntry.inputText) {
    violations.push(`lean conformance case ${caseEntry.id} inputText materialization mismatch`);
    return null;
  }
  return { entry: caseEntry, materialized };
}

function appendConformanceInputCase(root, parsed, casesById, inputCases, violations) {
  const entry = parsed.entry;
  casesById.set(entry.id, entry);
  const common = {
    id: entry.id,
    kind: entry.kind,
    family: entry.family,
    agreement: entry.agreement,
    expected: entry.expected,
    expectedCode: entry.expectedCode
  };
  if (entry.kind === 'canonical-json') {
    inputCases.push({ ...common, inputText: entry.inputText });
    return true;
  }
  try {
    inputCases.push({
      ...common,
      data: parseStrictJson(parsed.materialized, entry.id, { errorLabel: 'lean conformance input invalid JSON' })
    });
    return true;
  } catch {
    violations.push(`lean conformance case ${entry.id} input materialization JSON invalid`);
    return false;
  }
}

export function materializeConformanceInput(root, conformanceRelative, violations) {
  if (!fileExists(root, conformanceRelative)) {
    violations.push('lean conformance missing');
    return null;
  }
  let conformance;
  try {
    conformance = parseStrictJson(normalizeLf(readText(root, conformanceRelative)), conformanceRelative, {
      errorLabel: 'lean conformance invalid JSON'
    });
  } catch {
    violations.push('lean conformance invalid JSON');
    return null;
  }
  if (conformance === null || typeof conformance !== 'object' || conformance.version !== 1 || !Array.isArray(conformance.cases)) {
    violations.push('lean conformance schema invalid');
    return null;
  }
  const ids = new Set();
  const inputCases = [];
  const casesById = new Map();
  const baseCache = new Map();
  let mismatch = false;
  for (const caseEntry of conformance.cases) {
    const parsed = validateConformanceEntry(root, caseEntry, ids, baseCache, violations);
    if (parsed === null || !appendConformanceInputCase(root, parsed, casesById, inputCases, violations)) {
      mismatch = true;
    }
  }
  if (mismatch) return null;
  inputCases.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return { conformance, inputCases, casesById };
}

async function invokeConformanceChecker(root, checkerPath, inputCases, options, runner, violations) {
  const resultPath = join(dirname(options.reportPath), 'conformance-input.json');
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, `${JSON.stringify({ version: 1, cases: inputCases }, null, 2)}\n`, 'utf8');
  const result = await callProcess(runner, checkerPath, ['conformance', '--input', resultPath], {
    cwd: root,
    timeoutMs: timeoutFor(options, 'conformance')
  });
  const failure = processFailure(result);
  if (failure !== null && !(failure.kind === 'exited' && failure.status === 1)) {
    if (failure.kind === 'missing') violations.push('lean checker command not found');
    else if (failure.kind === 'timedOut') violations.push('lean checker conformance timed out');
    else violations.push(`lean checker conformance exited ${failure.status}`);
    return null;
  }
  let report;
  try {
    report = parseStrictJson(result.stdout.trim(), 'lean conformance report', { errorLabel: 'lean conformance report invalid JSON' });
  } catch {
    violations.push('lean conformance report invalid');
    return null;
  }
  if (report === null || typeof report !== 'object' || report.version !== 1 || !Array.isArray(report.cases) ||
    !Array.isArray(report.violations) || (report.status !== 'passed' && report.status !== 'failed')) {
    violations.push('lean conformance report schema invalid');
    return null;
  }
  return { result, report };
}

function conformanceRowsById(report, violations) {
  const rowsById = new Map();
  for (const row of report.cases) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string' ||
      typeof row.family !== 'string' || typeof row.agreement !== 'string' ||
      (row.status !== 'accept' && row.status !== 'reject') || typeof row.code !== 'string' ||
      (row.canonical !== undefined && typeof row.canonical !== 'string') ||
      rowsById.has(row.id)) {
      violations.push('lean conformance report case schema invalid');
      continue;
    }
    rowsById.set(row.id, row);
  }
  return rowsById;
}

function conformanceCaseMatched(root, inputCase, row, casesById, violations) {
  const expectedCode = inputCase.expected === 'accept' ? '' : inputCase.expectedCode;
  let matched = row !== undefined && row.status === inputCase.expected && row.code === expectedCode &&
    row.family === inputCase.family && row.agreement === inputCase.agreement;
  if (matched && inputCase.kind === 'canonical-json' && inputCase.expected === 'accept') {
    try {
      const parsedValue = parseStrictJson(inputCase.inputText, inputCase.id, { errorLabel: 'node canonical invalid JSON' });
      matched = row.canonical === canonicalJson(parsedValue);
    } catch {
      matched = false;
    }
  }
  if (!matched) {
    violations.push(`lean conformance case ${inputCase.id} report mismatch`);
    return false;
  }
  if (inputCase.agreement !== 'shared') return true;
  const nodeResult = evaluateSharedNodeAgreement(root, casesById.get(inputCase.id) ?? inputCase);
  if (nodeResult === null) {
    violations.push(`lean conformance case ${inputCase.id} shared node validator missing`);
    return false;
  }
  if ((nodeResult.accepted === true) !== (inputCase.expected === 'accept')) {
    violations.push(`lean conformance case ${inputCase.id} node agreement mismatch`);
    return false;
  }
  if (inputCase.kind === 'canonical-json' && inputCase.expected === 'accept' && row.canonical !== nodeResult.canonical) {
    violations.push(`lean conformance case ${inputCase.id} node canonical mismatch`);
    return false;
  }
  return true;
}

function finishConformanceReport(report, result, inputCases, passedCount, violations) {
  let allMatched = passedCount === inputCases.length;
  const reportPassed = report.status === 'passed' && report.violations.length === 0 && result.status === 0;
  if (!reportPassed) {
    allMatched = false;
    for (const violation of report.violations) violations.push(`lean conformance: ${String(violation)}`);
    if (report.violations.length === 0) violations.push('lean conformance failed');
  }
  if (result.status !== 0 && result.status !== 1) violations.push(`lean checker conformance exited ${result.status}`);
  if (result.status === 1 && report.status === 'passed' && report.violations.length === 0) {
    violations.push('lean conformance status inconsistent');
  }
  return { cases: inputCases.length, passed: passedCount, allMatched };
}

export async function runConformanceExecutable(root, checkerPath, inputCases, casesById, options, runner, violations) {
  if (!existsSync(checkerPath)) {
    violations.push('lean checker executable missing');
    return { cases: 0, passed: 0, allMatched: false };
  }
  const outcome = await invokeConformanceChecker(root, checkerPath, inputCases, options, runner, violations);
  if (outcome === null) return { cases: inputCases.length, passed: 0, allMatched: false };
  const report = outcome.report;
  if (report.cases.length !== inputCases.length) violations.push('lean conformance report cases mismatch');
  const rowsById = conformanceRowsById(report, violations);
  let passedCount = 0;
  for (const inputCase of inputCases) {
    if (conformanceCaseMatched(root, inputCase, rowsById.get(inputCase.id), casesById, violations)) passedCount += 1;
  }
  return finishConformanceReport(report, outcome.result, inputCases, passedCount, violations);
}
