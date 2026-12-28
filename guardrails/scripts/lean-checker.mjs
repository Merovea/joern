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
import { EXPECTED_INVARIANTS, REQUIRED_CODES } from './lean-schema.mjs';

const CHECK_REPORT_KEYS = ['version', 'lane', 'status', 'invariants', 'observations', 'violations'];
const CHECK_INVARIANT_ROW_KEYS = ['id', 'theorems', 'producers', 'runtimeProducers', 'status'];
const CHECK_OBSERVATION_KEYS = ['implementation', 'invariant', 'subject', 'mode', 'status', 'violations'];
const CONFORMANCE_REPORT_KEYS = ['version', 'status', 'cases', 'violations'];
const CONFORMANCE_ROW_KEYS = ['id', 'family', 'agreement', 'status', 'code'];
const CHECK_REPORT_CODES = new Set([...REQUIRED_CODES].filter((code) => code !== 'canonical-json-invalid'));

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keysExact(value, expected) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function isSortedUniqueStrings(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '') &&
    value.every((item, index) => index === 0 || value[index - 1] < item);
}

function checkReportShape(report) {
  if (!keysExact(report, CHECK_REPORT_KEYS)) return false;
  if (report.version !== 1 || report.lane !== 'lean' || (report.status !== 'passed' && report.status !== 'failed')) return false;
  if (!Array.isArray(report.invariants) || report.invariants.length !== EXPECTED_INVARIANTS.length) return false;
  for (let index = 0; index < EXPECTED_INVARIANTS.length; index += 1) {
    const row = report.invariants[index];
    const expected = EXPECTED_INVARIANTS[index];
    if (!keysExact(row, CHECK_INVARIANT_ROW_KEYS) || row.id !== expected.id ||
      JSON.stringify(row.theorems) !== JSON.stringify(expected.theorems) ||
      JSON.stringify(row.producers) !== JSON.stringify(expected.producers) ||
      JSON.stringify(row.runtimeProducers) !== JSON.stringify(expected.runtimeProducers) ||
      (row.status !== 'passed' && row.status !== 'failed')) {
      return false;
    }
  }
  if (!Array.isArray(report.observations) || !isSortedUniqueStrings(report.violations)) return false;
  if (report.violations.some((code) => !CHECK_REPORT_CODES.has(code))) return false;
  return report.observations.every((row) =>
    keysExact(row, CHECK_OBSERVATION_KEYS) &&
    typeof row.implementation === 'string' && typeof row.invariant === 'string' &&
    typeof row.subject === 'string' && typeof row.mode === 'string' &&
    (row.status === 'passed' || row.status === 'failed') &&
    Array.isArray(row.violations));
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
  if (report.status === 'passed' && report.violations.length > 0) violations.push('lean checker report violations inconsistent');
  if (report.status === 'failed' && report.violations.length === 0) violations.push('lean checker report violations inconsistent');
  if (report.violations.length > 0) {
    for (const violation of report.violations) violations.push(`lean checker: ${String(violation)}`);
  }
  const rowKey = (row) => `${row.implementation}\u0000${row.invariant}\u0000${row.subject}\u0000${row.mode}`;
  const expectedRows = new Map(manifests.map((manifest) => [rowKey(manifest), manifest]));
  const reportRows = new Map();
  let previousRowKey = null;
  for (const row of report.observations) {
    if (!isSortedUniqueStrings(row.violations) || row.violations.some((code) => !CHECK_REPORT_CODES.has(code))) {
      violations.push('lean checker report observation violations invalid');
    }
    if (row.status === 'passed' && row.violations.length > 0) violations.push('lean checker report observation status inconsistent');
    if (row.status === 'failed' && row.violations.length === 0) violations.push('lean checker report observation status inconsistent');
    const key = rowKey(row);
    if (reportRows.has(key)) violations.push('lean checker report observation duplicate');
    if (previousRowKey !== null && previousRowKey >= key) violations.push('lean checker report observations unsorted');
    previousRowKey = key;
    reportRows.set(key, row);
  }
  for (const [index, expected] of EXPECTED_INVARIANTS.entries()) {
    const matching = [...reportRows.values()].filter((row) => row.invariant === expected.id);
    const expectedStatus = matching.length > 0 && matching.every((row) => row.status === 'passed') ? 'passed' : 'failed';
    if (report.invariants[index].status !== expectedStatus) violations.push('lean checker report invariant status inconsistent');
  }
  for (const key of expectedRows.keys()) {
    if (!reportRows.has(key)) violations.push('lean checker report observation missing');
  }
  for (const key of reportRows.keys()) {
    if (!expectedRows.has(key)) violations.push('lean checker report observation unexpected');
  }
  const everyRowPassed = report.status === 'passed' &&
    report.violations.length === 0 &&
    report.invariants.every((row) => row.status === 'passed') &&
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
  if (!keysExact(report, CONFORMANCE_REPORT_KEYS) || report.version !== 1 || !Array.isArray(report.cases) ||
    !isSortedUniqueStrings(report.violations) || (report.status !== 'passed' && report.status !== 'failed')) {
    violations.push('lean conformance report schema invalid');
    return null;
  }
  if ((report.status === 'passed' && report.violations.length > 0) ||
    (report.status === 'failed' && report.violations.length === 0)) {
    violations.push('lean conformance report violations inconsistent');
    return null;
  }
  return { result, report };
}

function conformanceRowsById(report, inputCases, violations) {
  const rowsById = new Map();
  const expectedById = new Map(inputCases.map((inputCase) => [inputCase.id, inputCase]));
  let previousId = null;
  for (const row of report.cases) {
    const inputCase = typeof row?.id === 'string' ? expectedById.get(row.id) : undefined;
    const canonicalExpected = inputCase?.kind === 'canonical-json' && inputCase.expected === 'accept';
    const expectedKeys = canonicalExpected ? [...CONFORMANCE_ROW_KEYS, 'canonical'] : CONFORMANCE_ROW_KEYS;
    const schemaValid = keysExact(row, expectedKeys) && typeof row.id === 'string' && row.id !== '' &&
      typeof row.family === 'string' && typeof row.agreement === 'string' &&
      (row.status === 'accept' || row.status === 'reject') && typeof row.code === 'string' &&
      (!canonicalExpected || typeof row.canonical === 'string') && !rowsById.has(row.id);
    if (!schemaValid) {
      violations.push('lean conformance report case schema invalid');
      continue;
    }
    if (row.status === 'accept' && row.code !== '') violations.push('lean conformance report case code invalid');
    if (row.status === 'reject' && (row.code === '' || !REQUIRED_CODES.has(row.code))) {
      violations.push('lean conformance report case code invalid');
    }
    if (previousId !== null && previousId >= row.id) violations.push('lean conformance report cases unsorted');
    previousId = row.id;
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
  const rowsById = conformanceRowsById(report, inputCases, violations);
  let passedCount = 0;
  for (const inputCase of inputCases) {
    if (conformanceCaseMatched(root, inputCase, rowsById.get(inputCase.id), casesById, violations)) passedCount += 1;
  }
  return finishConformanceReport(report, outcome.result, inputCases, passedCount, violations);
}
