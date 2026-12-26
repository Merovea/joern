import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { cliMain, readJson, sha256Bytes, ROOT, violationsToError } from './lib.mjs';
import { isSafeRelativePath } from './check-port-parity.mjs';
import { QUERY_KEYS } from './check-contract.mjs';
import { applyLedger, buildFixtures, buildReport, compareObservations, sanitizeText, writeDiff, writeReport } from './live-differential-lib.mjs';
import { validateConfigValues, validateLiveDifferentialContract } from './live-differential-config.mjs';
import { collectRole, prepareCandidate, prepareOracle, verifyCandidateAfter, verifyOracleAfter } from './live-differential-runtime.mjs';

export { validateConfigValues, validateLiveDifferentialContract };

const USAGE = 'usage: check-live-differential.mjs --contract [--base-ref <ref>] | --candidate-repo <dir> --candidate-command <path> --candidate-bin-dir <path> [--challenge-seed <int>] [--report <rel>]';
const CONFIG_REL = 'guardrails/contracts/live-differential/config.json';
const MAX_SEED = 2147483647;

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function sha256File(path) {
  return sha256Bytes(readFileSync(path));
}

function resetCandidateMetadata(metadata) {
  metadata.repoCommit = null;
  metadata.providerPath = null;
  metadata.providerSha256 = null;
  metadata.binDir = null;
  metadata.launchers = [];
}

function resetOracleMetadata(metadata) {
  metadata.repoCommit = null;
  metadata.scriptSha256 = null;
  metadata.launchers = [];
}

function preflightViolationFor(violations, role) {
  if (role === 'candidate') {
    return violations.some((item) => item.startsWith('live differential candidate') ||
      item.startsWith('live differential unsafe candidate') ||
      item.startsWith('live differential provider candidate'));
  }
  return violations.some((item) => item.startsWith('live differential oracle') ||
    item.startsWith('live differential unsafe oracle') ||
    item.startsWith('live differential provider oracle'));
}

function loadLiveInputs(root) {
  try {
    const config = readJson(root, CONFIG_REL);
    const ledger = readJson(root, config.files.ledger);
    const schema = readJson(root, config.inputs.schema);
    const behaviorConfig = readJson(root, config.inputs.behavior);
    const cliContract = readJson(root, config.inputs.cli);
    if (behaviorConfig === null || !Array.isArray(behaviorConfig.fixtures)) return null;
    return { config, ledger, schema, behaviorConfig, cliContract };
  } catch {
    return null;
  }
}

function initialMetadata(config) {
  return {
    oracleMeta: {
      id: config.providers.oracle.id,
      implementation: config.providers.oracle.implementation,
      repoCommit: null,
      scriptPath: config.providers.oracle.script,
      scriptSha256: null,
      binDir: config.providers.oracle.binDir,
      launchers: []
    },
    candidateMeta: {
      id: config.providers.candidate.id,
      repoCommit: null,
      providerPath: null,
      providerSha256: null,
      binDir: null,
      launchers: []
    }
  };
}

function preparePreflight(root, rootReal, inputs, options, metadata) {
  const preflightViolations = [];
  const oraclePrepared = prepareOracle(root, inputs.config, inputs.cliContract, metadata.oracleMeta, preflightViolations);
  const candidatePrepared = prepareCandidate(rootReal, options, inputs.config, inputs.cliContract, metadata.candidateMeta, preflightViolations);
  if (preflightViolationFor(preflightViolations, 'oracle')) resetOracleMetadata(metadata.oracleMeta);
  if (preflightViolationFor(preflightViolations, 'candidate')) resetCandidateMetadata(metadata.candidateMeta);
  return { oraclePrepared, candidatePrepared, preflightViolations };
}

function writeEarlyReport(state, violations) {
  const ledgerResult = { matched: 0, divergences: [], staleLedgerEntries: [], violations: [] };
  const report = buildReport({
    challengeSeed: state.challengeSeed,
    configSha256: state.configSha,
    ledgerSha256: state.ledgerSha,
    oracle: state.oracleMeta,
    candidate: state.candidateMeta,
    comparisons: [],
    ledgerResult,
    surfaces: [],
    violations: sortedUnique(violations)
  });
  const writeViolations = writeReport(state.root, state.config, report, state.reportPath);
  return { violations: sortedUnique([...violations, ...writeViolations]), report, reportPath: state.reportPath };
}

function expectedSubjectKeys(fixtures, config, cliContract) {
  const keys = new Set();
  for (const fixture of fixtures) {
    keys.add(`cpg|${fixture.id}|graph`);
    for (const subject of QUERY_KEYS) keys.add(`queryResults|${fixture.id}|${subject}`);
    keys.add(`dataflowFlows|${fixture.id}|flows`);
  }
  for (const entry of cliContract.entries) {
    for (const subject of ['exitCode', 'stdout', 'stderr']) keys.add(`cli|${entry.binary}|${subject}`);
  }
  for (const scenario of config.serializationScenarios) keys.add(`serialization|${scenario.id}|files`);
  return keys;
}

function writeComparisonsAndReport(state, comparisons, ledger, violations) {
  const ledgerResult = applyLedger(comparisons, ledger, { expectedKeys: state.expectedKeys });
  const comparisonByKey = new Map(comparisons.map((entry) => [`${entry.surface}|${entry.scenario}|${entry.subject}`, entry]));
  try {
    for (const divergence of ledgerResult.divergences) {
      const comparison = comparisonByKey.get(`${divergence.surface}|${divergence.scenario}|${divergence.subject}`);
      divergence.diffPath = writeDiff(state.root, state.config, divergence, {
        oracleValue: comparison.oracleValue,
        candidateValue: comparison.candidateValue
      });
    }
  } catch {
    violations.push(`live differential report write failed ${state.config.files.diffs}`);
  }
  const totalViolations = sortedUnique([...violations, ...ledgerResult.violations]);
  const report = buildReport({
    challengeSeed: state.challengeSeed,
    configSha256: state.configSha,
    ledgerSha256: state.ledgerSha,
    oracle: state.oracleMeta,
    candidate: state.candidateMeta,
    comparisons,
    ledgerResult,
    surfaces: [],
    violations: totalViolations
  });
  const writeViolations = writeReport(state.root, state.config, report, state.reportPath);
  return { violations: sortedUnique([...totalViolations, ...writeViolations]), report, reportPath: state.reportPath };
}

async function runCollection(state, inputs, fixtures, options, violations) {
  const { config, schema, cliContract, ledger } = inputs;
  const workspace = mkdtempSync(join(tmpdir(), 'live-differential-'));
  try {
    const baseContext = {
      workspace,
      challengeSeed: state.challengeSeed,
      operationTimeoutMs: options.operationTimeoutMs ?? config.protocol.operationTimeoutMs,
      probeTimeoutMs: options.probeTimeoutMs ?? config.protocol.probeTimeoutMs,
      maxOutputBytes: config.protocol.maxOutputBytes,
      environmentKeys: config.providers.candidate.environmentKeys
    };
    const oraclePrepared = state.oraclePrepared;
    const candidatePrepared = state.candidatePrepared;
    const oracleObs = await collectRole({
      ...baseContext,
      command: oraclePrepared.command,
      binReal: oraclePrepared.binReal,
      launchers: oraclePrepared.launchers
    }, 'oracle', fixtures, config, schema, cliContract, violations);
    const candidateObs = await collectRole({
      ...baseContext,
      command: candidatePrepared.command,
      binReal: candidatePrepared.binReal,
      launchers: candidatePrepared.launchers
    }, 'candidate', fixtures, config, schema, cliContract, violations);
    verifyOracleAfter(oraclePrepared, state.oracleMeta, violations);
    verifyCandidateAfter(candidatePrepared, state.candidateMeta, violations);
    const comparisonResult = compareObservations(fixtures, config, { oracle: oracleObs, candidate: candidateObs });
    return writeComparisonsAndReport(state, comparisonResult.comparisons, ledger, violations);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

async function runLive(root, options) {
  const initial = validateLiveDifferentialContract(root);
  if (initial.violations.length > 0) return { violations: initial.violations, report: null, reportPath: null };
  const inputs = loadLiveInputs(root);
  if (inputs === null) return { violations: ['live differential config input paths invalid'], report: null, reportPath: null };
  const config = inputs.config;
  const reportPath = options.reportPath ?? config.files.report;
  if (!isSafeRelativePath(reportPath) || !reportPath.startsWith('guardrails/reports/live-differential/') || !reportPath.endsWith('.json')) {
    return { violations: [`live differential report path unsafe ${String(reportPath)}`], report: null, reportPath: null };
  }
  const challengeSeed = options.challengeSeed ?? 1;
  if (!Number.isInteger(challengeSeed) || challengeSeed < 0 || challengeSeed > MAX_SEED) {
    return { violations: [`live differential challenge seed invalid ${String(options.challengeSeed)}`], report: null, reportPath: null };
  }
  try {
    rmSync(resolve(root, ...config.files.diffs.split('/')), { recursive: true, force: true });
  } catch {
    return { violations: [`live differential report write failed ${config.files.diffs}`], report: null, reportPath: null };
  }
  let fixtures;
  try {
    fixtures = buildFixtures(root, config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { violations: [message.startsWith('live differential fixture ') ? message : `live differential fixture invalid ${sanitizeText(message)}`], report: null, reportPath: null };
  }
  const rootReal = realpathSync(root);
  const metadata = initialMetadata(config);
  const preflight = preparePreflight(root, rootReal, inputs, options, metadata);
  const state = {
    root,
    config,
    reportPath,
    challengeSeed,
    configSha: sha256File(resolve(root, ...CONFIG_REL.split('/'))),
    ledgerSha: sha256File(resolve(root, ...config.files.ledger.split('/'))),
    expectedKeys: expectedSubjectKeys(fixtures, config, inputs.cliContract),
    oracleMeta: metadata.oracleMeta,
    candidateMeta: metadata.candidateMeta,
    oraclePrepared: preflight.oraclePrepared,
    candidatePrepared: preflight.candidatePrepared
  };
  if (preflight.preflightViolations.length > 0 || preflight.oraclePrepared.command === null || preflight.candidatePrepared === null) {
    return writeEarlyReport(state, preflight.preflightViolations);
  }
  return runCollection(state, inputs, fixtures, options, []);
}

export async function runLiveDifferential(root = ROOT, options = {}) {
  try {
    return await runLive(root, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { violations: [`live differential internal failure ${sanitizeText(message)}`], report: null, reportPath: null };
  }
}

function parseLiveArguments(args) {
  const options = {};
  const flags = new Map([
    ['--candidate-repo', 'candidateRepo'],
    ['--candidate-command', 'candidateCommand'],
    ['--candidate-bin-dir', 'candidateBinDir'],
    ['--challenge-seed', 'challengeSeed'],
    ['--report', 'reportPath']
  ]);
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flags.has(flag) || value === undefined || value.startsWith('--')) return null;
    const key = flags.get(flag);
    if (Object.hasOwn(options, key)) return null;
    if (key === 'challengeSeed') {
      if (!/^\d+$/.test(value)) return null;
      const seed = Number(value);
      if (!Number.isSafeInteger(seed) || seed > MAX_SEED) return null;
      options[key] = seed;
    } else options[key] = value;
  }
  return options;
}

function parseContractArguments(args) {
  if (args[0] !== '--contract') return null;
  if (args.length === 1) return { baseRef: '' };
  if (args.length === 3 && args[1] === '--base-ref' && args[2] !== '' && !args[2].startsWith('--')) return { baseRef: args[2] };
  return null;
}

cliMain(import.meta.url, async (args) => {
  if (args.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const contractArgs = parseContractArguments(args);
  if (contractArgs !== null) {
    const result = validateLiveDifferentialContract(ROOT, contractArgs);
    if (result.violations.length > 0) {
      process.stderr.write(`${violationsToError('check-live-differential', result.violations).message}\n`);
      return 1;
    }
    process.stdout.write('live differential: contract valid\n');
    return 0;
  }
  const liveArgs = parseLiveArguments(args);
  if (liveArgs === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = await runLiveDifferential(ROOT, liveArgs);
  if (result.violations.length > 0 || result.report === null || result.report.status !== 'passed') {
    const reported = result.violations.length > 0 ? result.violations : ['live differential status failed'];
    process.stderr.write(`${violationsToError('check-live-differential', reported).message}\n`);
    return 1;
  }
  const summary = result.report.summary;
  process.stdout.write(`live differential: ${summary.matched}/${summary.comparisons} matched, ${summary.known} known, ${summary.unexpected} unexpected\n`);
  return 0;
});
