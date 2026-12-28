import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import {
  ROOT,
  cliMain,
  fileExists,
  parseStrictJson,
  readText,
  runProcess as defaultRunProcess,
  sha256Bytes,
  violationsToError
} from './lib.mjs';
import {
  DEFAULT_TIMEOUTS,
  callProcess,
  ensureToolchain,
  executableName,
  extractZipArchive,
  processFailure,
  timeoutFor
} from './lean-toolchain.mjs';
import {
  evaluateSharedNodeAgreement,
  expectedObservationCount,
  fileLfSha256,
  validateObservations
} from './lean-observations.mjs';
import {
  materializeConformanceInput,
  runCheckExecutable,
  runConformanceExecutable,
  writeCheckInput
} from './lean-checker.mjs';
import { ABSOLUTE_THRESHOLDS, REQUIRED_FAMILIES, THRESHOLD_KEYS } from './lean-schema.mjs';

export { DEFAULT_TIMEOUTS, evaluateSharedNodeAgreement, extractZipArchive };

const ALLOWED_AXIOMS = new Set(['propext', 'Quot.sound', 'Classical.choice']);
const THEOREM_NAMES = [
  'JoernGuardrails.Schema.checkSchema_iff',
  'JoernGuardrails.Snapshot.checkSnapshot_iff',
  'JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph',
  'JoernGuardrails.Serialization.projection_preserves_endpoints'
];

function implementationList(scope) {
  return scope === 'rust-provider' ? ['rust-provider'] : ['rust-provider', 'scala-oracle'];
}

function defaultReportRelative(scope) {
  return scope === 'rust-provider' ? 'rust-provider/target/reports/lean/summary.json' : 'guardrails/reports/lean/summary.json';
}

function defaultObservationsRelative(scope) {
  return scope === 'rust-provider' ? 'rust-provider/target/reports/lean/observations' : 'guardrails/reports/lean/observations';
}

function computeSpecSha256(root, violations) {
  const invariantsRelative = 'guardrails/contracts/lean/invariants.json';
  const conformanceRelative = 'guardrails/contracts/lean/conformance.json';
  if (!fileExists(root, invariantsRelative) || !fileExists(root, conformanceRelative)) {
    violations.push('lean spec unreadable');
    return { specSha256: '', invariants: null };
  }
  let invariants;
  try {
    invariants = parseStrictJson(readText(root, invariantsRelative), invariantsRelative, { errorLabel: 'lean spec invalid JSON' });
  } catch {
    violations.push('lean spec unreadable');
    return { specSha256: '', invariants: null };
  }
  if (!Array.isArray(invariants.sources)) {
    violations.push('lean spec unreadable');
    return { specSha256: '', invariants: null };
  }
  const paths = [
    invariantsRelative,
    conformanceRelative,
    ...invariants.sources.map((entry) => entry?.path).filter((entry) => typeof entry === 'string')
  ];
  if (paths.length !== 13) {
    violations.push('lean spec unreadable');
    return { specSha256: '', invariants: null };
  }
  const lines = [];
  for (const relativePath of paths) {
    if (!fileExists(root, relativePath)) {
      violations.push(`lean spec file unreadable ${relativePath}`);
      return { specSha256: '', invariants: null };
    }
    try {
      lines.push(`${fileLfSha256(root, relativePath)} ${relativePath}`);
    } catch {
      violations.push(`lean spec file unreadable ${relativePath}`);
      return { specSha256: '', invariants: null };
    }
  }
  lines.sort();
  return { specSha256: sha256Bytes(Buffer.from(`${lines.join('\n')}\n`, 'utf8')), invariants };
}

function readLeanThresholds(root, violations) {
  const relativePath = 'guardrails/thresholds.json';
  if (!fileExists(root, relativePath)) {
    violations.push('lean thresholds missing');
    return null;
  }
  let parsed;
  try {
    parsed = parseStrictJson(readText(root, relativePath), relativePath, {
      allowFloats: true,
      errorLabel: 'lean thresholds invalid JSON'
    });
  } catch {
    violations.push('lean thresholds invalid JSON');
    return null;
  }
  const leanThresholds = parsed?.lean;
  if (leanThresholds === null || typeof leanThresholds !== 'object' || Array.isArray(leanThresholds)) {
    violations.push('lean thresholds invalid');
    return null;
  }
  const keys = Object.keys(leanThresholds).sort();
  if (JSON.stringify(keys) !== JSON.stringify([...THRESHOLD_KEYS].sort()) ||
    THRESHOLD_KEYS.some((key) => !Number.isInteger(leanThresholds[key]) || leanThresholds[key] < ABSOLUTE_THRESHOLDS[key])) {
    violations.push('lean thresholds invalid');
    return null;
  }
  return leanThresholds;
}

function contractCounts(invariants) {
  const entries = Array.isArray(invariants?.invariants) ? invariants.invariants : [];
  const theoremNames = new Set(entries.flatMap((entry) => (Array.isArray(entry.theorems) ? entry.theorems : [])));
  return { invariants: entries.length, theorems: theoremNames.size };
}

function enforceLeanFloors(scope, thresholds, invariants, manifests, materialized, violations) {
  if (thresholds === null) return;
  const counts = contractCounts(invariants);
  if (counts.invariants < thresholds.minInvariants) violations.push(`lean invariants ${counts.invariants} below floor ${thresholds.minInvariants}`);
  if (counts.theorems < thresholds.minTheorems) violations.push(`lean theorems ${counts.theorems} below floor ${thresholds.minTheorems}`);
  const observationFloor = scope === 'rust-provider' ? thresholds.minProviderObservations : thresholds.minObservations;
  if (manifests.length < observationFloor) violations.push(`lean observations ${manifests.length} below floor ${observationFloor}`);
  if (materialized === null) return;
  const cases = Array.isArray(materialized.conformance?.cases) ? materialized.conformance.cases : [];
  const families = new Set(cases.map((entry) => entry.family).filter((family) => typeof family === 'string'));
  if (cases.length < thresholds.minConformanceCases) violations.push(`lean conformance cases ${cases.length} below floor ${thresholds.minConformanceCases}`);
  if (families.size < thresholds.minConformanceFamilies) violations.push(`lean conformance families ${families.size} below floor ${thresholds.minConformanceFamilies}`);
  for (const family of REQUIRED_FAMILIES) {
    if (!families.has(family)) violations.push(`lean conformance missing required family ${family}`);
  }
}

async function resolveCommit(root, options, runner, violations) {
  if (typeof options.commit === 'string') {
    if (/^[0-9a-f]{40}$/.test(options.commit)) return options.commit;
    violations.push('lean implementation commit invalid');
    return '';
  }
  const result = await callProcess(runner, 'git', ['rev-parse', 'HEAD'], { cwd: root, timeoutMs: timeoutFor(options, 'versionCheck') });
  if (processFailure(result) !== null) {
    violations.push('lean implementation commit unavailable');
    return '';
  }
  const commit = result.stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    violations.push('lean implementation commit unavailable');
    return '';
  }
  return commit;
}

function parseAxiomOutput(output, violations) {
  const found = new Map();
  const recordTheorem = (theoremName, axioms) => {
    if (found.has(theoremName)) {
      violations.push(`lean theorem axiom check duplicate ${theoremName}`);
      return;
    }
    found.set(theoremName, axioms);
  };
  const blockPattern = /'([^']+)'\s+depends on axioms:\s*\[([\s\S]*?)\]/g;
  let match = blockPattern.exec(output);
  while (match !== null) {
    const axioms = match[2].split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
    recordTheorem(match[1], axioms);
    match = blockPattern.exec(output);
  }
  const noAxiomPattern = /'([^']+)'\s+does not depend on any axioms/g;
  let noAxiomMatch = noAxiomPattern.exec(output);
  while (noAxiomMatch !== null) {
    recordTheorem(noAxiomMatch[1], []);
    noAxiomMatch = noAxiomPattern.exec(output);
  }
  for (const [theoremName, axioms] of found) {
    if (!THEOREM_NAMES.includes(theoremName)) violations.push(`lean theorem axiom check unexpected ${theoremName}`);
    for (const axiomName of axioms) {
      if (!ALLOWED_AXIOMS.has(axiomName)) violations.push(`lean theorem axiom disallowed ${theoremName} ${axiomName}`);
    }
  }
  for (const theoremName of THEOREM_NAMES) {
    if (!found.has(theoremName)) violations.push(`lean theorem axiom check missing ${theoremName}`);
  }
  if (output.includes('sorryAx') || output.includes('Lean.ofReduceBool') || output.includes('trustCompiler')) {
    violations.push('lean theorem axioms contain forbidden trust axiom');
  }
}

function writeSummaryMaybe(reportPath, summary) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

async function runBuildSteps(root, toolchain, options, runner, violations) {
  const leanDir = resolve(root, 'guardrails/lean');
  const lakeBinary = toolchain.lakeBinary ?? join(toolchain.binDir, executableName('lake', toolchain.platformName));
  const environment = toolchain.env ?? {
    ...(options.env ?? process.env),
    PATH: `${toolchain.binDir}${process.platform === 'win32' ? ';' : ':'}${(options.env ?? process.env).PATH ?? ''}`
  };
  const buildResult = await callProcess(runner, lakeBinary, ['build', 'JoernGuardrails', 'joern-guardrails-lean'], {
    cwd: leanDir,
    env: environment,
    timeoutMs: timeoutFor(options, 'lakeBuild')
  });
  const buildFailure = processFailure(buildResult);
  if (buildFailure !== null) {
    if (buildFailure.kind === 'missing') violations.push('lake command not found');
    else if (buildFailure.kind === 'timedOut') violations.push('lake build timed out');
    else violations.push(`lake build exited ${buildFailure.status}`);
    return false;
  }
  const buildOutput = `${buildResult.stdout}\n${buildResult.stderr}`;
  if (/warning:/i.test(buildOutput) || /\bsorry\b/.test(buildOutput)) {
    violations.push('lake build produced warnings or sorry');
    return false;
  }
  const checkResult = await callProcess(runner, lakeBinary, ['env', 'lean', 'JoernGuardrails/CheckTheorems.lean'], {
    cwd: leanDir,
    env: environment,
    timeoutMs: timeoutFor(options, 'checkTheorems')
  });
  const checkFailure = processFailure(checkResult);
  if (checkFailure !== null) {
    if (checkFailure.kind === 'missing') violations.push('lake command not found');
    else if (checkFailure.kind === 'timedOut') violations.push('lake check theorems timed out');
    else violations.push(`lake check theorems exited ${checkFailure.status}`);
    return false;
  }
  const checkOutput = `${checkResult.stdout}\n${checkResult.stderr}`;
  if (/warning:/i.test(checkOutput)) {
    violations.push('lake check theorems produced warnings');
    return false;
  }
  const beforeAxioms = violations.length;
  parseAxiomOutput(checkOutput, violations);
  return violations.length === beforeAxioms;
}

async function runProviderObserver(root, observationsRoot, commit, options, runner, violations) {
  const rustProducerDir = join(observationsRoot, 'rust-provider');
  rmSync(rustProducerDir, { recursive: true, force: true });
  const observerResult = await callProcess(
    runner,
    'cargo',
    [
      'run',
      '--release',
      '--manifest-path',
      'rust-provider/Cargo.toml',
      '--locked',
      '--bin',
      'joern-provider',
      '--',
      'lean-observe',
      '--source-root',
      root,
      '--output',
      rustProducerDir,
      '--implementation-commit',
      commit
    ],
    { cwd: root, timeoutMs: timeoutFor(options, 'rustObserver') }
  );
  const observerFailure = processFailure(observerResult);
  if (observerFailure !== null) {
    if (observerFailure.kind === 'missing') violations.push('rust provider lean observation failed');
    else if (observerFailure.kind === 'timedOut') violations.push('rust provider lean observation timed out');
    else violations.push(`rust provider lean observation exited ${observerFailure.status}`);
  } else if (!existsSync(rustProducerDir)) {
    violations.push('rust provider lean observation missing');
  }
}

export async function runLean(root = ROOT, options = {}) {
  const scope = options.scope ?? 'monorepo';
  const violations = [];
  const reportPath = resolve(root, options.report ?? defaultReportRelative(scope));
  const runner = options.runProcess ?? defaultRunProcess;
  const observationsRoot = resolve(root, options.observations ?? defaultObservationsRelative(scope));
  const thresholds = readLeanThresholds(root, violations);
  const spec = computeSpecSha256(root, violations);
  const specSha256 = spec.specSha256;
  const commit = await resolveCommit(root, options, runner, violations);
  const counters = { observationsChecked: 0, conformanceCases: 0, conformancePassed: 0 };
  const buildSummary = () => {
    const uniqueViolations = [...new Set(violations)].sort();
    const summary = {
      version: 1,
      lane: 'lean',
      scope,
      status: uniqueViolations.length === 0 ? 'passed' : 'failed',
      toolchain: 'leanprover/lean4:v4.37.1',
      specSha256,
      commit,
      invariants: 3,
      theorems: 4,
      observationsExpected: expectedObservationCount(scope),
      observationsChecked: counters.observationsChecked,
      conformanceCases: counters.conformanceCases,
      conformancePassed: counters.conformancePassed,
      implementations: implementationList(scope),
      violations: uniqueViolations
    };
    writeSummaryMaybe(reportPath, summary);
    return { summary, reportPath, observationsRoot, violations: uniqueViolations };
  };
  if (specSha256 === '') return buildSummary();
  const toolchain = await ensureToolchain(root, options, runner, violations);
  if (toolchain === null) return buildSummary();
  const theoremsOk = await runBuildSteps(root, toolchain, options, runner, violations);
  if (!theoremsOk) return buildSummary();
  if (options.observeRustProvider === true) {
    await runProviderObserver(root, observationsRoot, commit, options, runner, violations);
  }
  const defaultCheckerPath = resolve(root, 'guardrails/lean/.lake/build/bin', executableName('joern-guardrails-lean', toolchain.platformName));
  const checkerPath = typeof options.checkerPath === 'string' && options.checkerPath !== ''
    ? resolve(root, options.checkerPath)
    : defaultCheckerPath;
  const manifests = validateObservations(root, scope, observationsRoot, commit, violations);
  if (manifests.length > 0) {
    const checkInputPath = await writeCheckInput(reportPath, manifests);
    counters.observationsChecked = manifests.length;
    await runCheckExecutable(root, checkerPath, checkInputPath, manifests, options, runner, violations);
  }
  const materialized = materializeConformanceInput(root, 'guardrails/contracts/lean/conformance.json', violations);
  if (materialized !== null) {
    const conformanceResult = await runConformanceExecutable(
      root,
      checkerPath,
      materialized.inputCases,
      materialized.casesById,
      { ...options, reportPath },
      runner,
      violations
    );
    counters.conformanceCases = conformanceResult.cases;
    counters.conformancePassed = conformanceResult.passed;
  }
  enforceLeanFloors(scope, thresholds, spec.invariants, manifests, materialized, violations);
  return buildSummary();
}

function parseCliOptions(args) {
  const options = {};
  let index = 0;
  while (index < args.length) {
    const argument = args[index];
    if (argument === '--scope') {
      const value = args[index + 1];
      if (value !== 'monorepo' && value !== 'rust-provider') return null;
      options.scope = value;
      index += 2;
      continue;
    }
    if (argument === '--observations' || argument === '--report') {
      const value = args[index + 1];
      if (typeof value !== 'string' || value === '') return null;
      if (argument === '--observations') options.observations = value;
      else options.report = value;
      index += 2;
      continue;
    }
    if (argument === '--observe-rust-provider') {
      options.observeRustProvider = true;
      index += 1;
      continue;
    }
    return null;
  }
  return options;
}

cliMain(import.meta.url, async (args) => {
  const options = parseCliOptions(args);
  if (options === null) {
    process.stderr.write('usage: run-lean.mjs [--scope monorepo|rust-provider] [--observe-rust-provider] [--observations <dir>] [--report <path>]\n');
    return 2;
  }
  const result = await runLean(ROOT, options);
  if (result.summary.violations.length > 0) {
    process.stderr.write(`${violationsToError('lean', result.summary.violations).message}\n`);
    return 1;
  }
  process.stdout.write(
    `lean: ${result.summary.observationsChecked}/${result.summary.observationsExpected} observations, conformance ${result.summary.conformancePassed}/${result.summary.conformanceCases}\n`
  );
  return 0;
});
