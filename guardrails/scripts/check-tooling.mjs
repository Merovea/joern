import process from 'node:process';
import { cliMain, fileExists, gitFileAt, gitRefExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const REQUIRED_FILES = [
  'build.sbt',
  'project/build.properties',
  'project/Projects.scala',
  'project/GuardrailCoveragePlugin.scala',
  '.scalafmt.conf',
  'package.json',
  'package-lock.json',
  'guardrails/scripts/coverage/jacoco.json',
  'guardrails/scripts/tlc.json',
  'guardrails/scripts/check-coverage-score.mjs',
  'guardrails/scripts/check-lean.mjs',
  'guardrails/scripts/run-lean.mjs',
  'guardrails/scripts/run-chaos.mjs',
  'guardrails/contracts/lean/invariants.json',
  'guardrails/contracts/lean/conformance.json',
  'guardrails/lean/lean-toolchain',
  'guardrails/lean/pin.json',
  'guardrails/lean/lakefile.lean',
  'guardrails/lean/JoernGuardrails.lean',
  'rust-provider/guardrails/chaos/scenarios.json',
  'rust-provider/scripts/run-provider-chaos.mjs',
  '.github/workflows/guardrails.yml',
  '.github/workflows/guardrails-deep.yml',
  '.github/workflows/guardrails-nightly.yml',
  '.github/CODEOWNERS'
];

const JACOCO_VERSION = '0.8.16';
const TLC_VERSION = '1.7.4';
const ASSURANCE_LANE = 'guardrails assurance nightly';

const PACKAGE_SCRIPTS = {
  slop: 'slopbuster check --no-color',
  'slop:markdown': 'slopbuster check --format=markdown --no-color',
  'slop:brief': 'slopbuster brief --no-color',
  'slop:pipeline': 'slopbuster pipeline --no-color',
  'slop:assurance': 'slopbuster assurance --no-color',
  'slop:doctor': 'slopbuster doctor --no-color',
  'guardrails:test': 'node --test "guardrails/scripts/test/*.test.mjs"',
  'guardrails:check': 'node guardrails/scripts/check-all.mjs',
  'guardrails:mutation': 'node guardrails/scripts/mutation.mjs',
  'guardrails:model': 'node guardrails/scripts/check-model.mjs',
  'guardrails:coverage-score': 'node guardrails/scripts/check-coverage-score.mjs',
  'guardrails:coverage': 'node guardrails/scripts/coverage.mjs --run',
  'guardrails:chaos': 'node guardrails/scripts/run-chaos.mjs',
  'guardrails:lean': 'node guardrails/scripts/run-lean.mjs',
  'merge:check': 'node guardrails/scripts/merge-gate.mjs'
};

export function parseWorkflowJobs(text) {
  const lines = text.split(/\r?\n/);
  const names = new Set();
  const lanes = new Set();
  const jobs = [];
  let inJobs = false;
  let current = null;
  let block = [];
  const flush = () => {
    if (current === null) return;
    const body = block.join('\n');
    const nameMatch = body.match(/^\s{4}name:\s*(.+?)\s*$/m);
    const display = nameMatch === null ? current : nameMatch[1].replace(/^['"]|['"]$/g, '');
    const matrixMatch = body.match(/os:\s*\[([^\]]+)\]/);
    const matrix = matrixMatch === null ? [] : matrixMatch[1].split(',').map((entry) => entry.trim());
    lanes.add(display);
    if (matrix.length === 0) names.add(display);
    else matrix.forEach((entry) => names.add(`${display} (${entry})`));
    jobs.push({ key: current, display, body, matrix });
  };
  for (const line of lines) {
    if (/^\S/.test(line) && line.trim() === 'jobs:') {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    if (/^\S/.test(line) && line.trim() !== '') {
      flush();
      current = null;
      block = [];
      inJobs = false;
      continue;
    }
    const jobMatch = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (jobMatch !== null) {
      flush();
      current = jobMatch[1];
      block = [];
    } else if (current !== null) block.push(line);
  }
  flush();
  return { names: [...names], lanes: [...lanes], jobs };
}

export function permissionsAreContentsReadOnly(text) {
  const lines = text.split(/\r?\n/);
  let found = false;
  let index = 0;
  while (index < lines.length) {
    const match = /^(\s*)permissions:\s*(.*)$/.exec(lines[index]);
    if (match === null) {
      index += 1;
      continue;
    }
    if (match[2].trim() !== '') return false;
    found = true;
    const indent = match[1].length;
    let entries = 0;
    index += 1;
    while (index < lines.length) {
      const line = lines[index];
      if (line.trim() === '') {
        index += 1;
        continue;
      }
      const lineIndent = line.length - line.trimStart().length;
      if (lineIndent <= indent) break;
      if (line.trim() !== 'contents: read') return false;
      entries += 1;
      index += 1;
    }
    if (entries === 0) return false;
  }
  return found;
}

export function validateWorkflowPins(text, rel, violations) {
  for (const match of text.matchAll(/uses:\s+([^\s#]+)/g)) {
    if (!/@[0-9a-f]{40}$/.test(match[1])) violations.push(`${rel} action is not pinned to 40-char SHA: ${match[1]}`);
  }
}

function checkPins(root, violations) {
  if (fileExists(root, 'build.sbt')) {
    const build = readText(root, 'build.sbt');
    if (!/val cpgVersion\s*=\s*"\d+\.\d+\.\d+"/.test(build)) violations.push('build.sbt missing cpgVersion pin');
    if (!/ThisBuild \/ scalaVersion := "3\.\d+\.\d+"/.test(build)) violations.push('build.sbt missing Scala 3 pin');
  }
  if (fileExists(root, 'project/build.properties')) {
    if (!/^sbt\.version=2\.1\.2$/m.test(readText(root, 'project/build.properties'))) violations.push('sbt.version is not pinned to 2.1.2');
  }
  if (fileExists(root, 'package.json')) {
    const pkg = readJson(root, 'package.json');
    if (pkg.devDependencies?.slopbuster !== '0.2.0') violations.push('slopbuster devDependency must be exact 0.2.0');
    if (pkg.engines?.node !== '>=22.18') violations.push('package.json node engine must be >=22.18');
  }
  if (fileExists(root, 'guardrails/scripts/coverage/jacoco.json')) {
    const pin = readJson(root, 'guardrails/scripts/coverage/jacoco.json');
    if (
      pin.version !== JACOCO_VERSION ||
      !new RegExp(`org\\.jacoco\\.agent-${JACOCO_VERSION}-runtime\\.jar$`).test(pin.agent?.url ?? '') ||
      !new RegExp(`org\\.jacoco\\.cli-${JACOCO_VERSION}-nodeps\\.jar$`).test(pin.cli?.url ?? '')
    ) violations.push('jacoco pin file incomplete');
    if (!/^[0-9a-f]{64}$/.test(pin.agent?.sha256 ?? '') || !/^[0-9a-f]{64}$/.test(pin.cli?.sha256 ?? '')) violations.push('jacoco sha256 pins must be 64 hex chars');
  }
  if (fileExists(root, 'guardrails/scripts/tlc.json')) {
    const pin = readJson(root, 'guardrails/scripts/tlc.json');
    if (pin.version !== TLC_VERSION || !/^[0-9a-f]{64}$/.test(pin.sha256 ?? '') || !String(pin.url ?? '').includes(`v${TLC_VERSION}`)) violations.push('tlc pin file incomplete');
  }
}

function checkPackageScripts(root, violations) {
  if (!fileExists(root, 'package.json')) return;
  const scripts = readJson(root, 'package.json').scripts ?? {};
  for (const [name, expected] of Object.entries(PACKAGE_SCRIPTS)) {
    if (scripts[name] !== expected) violations.push(`package.json script ${name} must be ${expected}`);
  }
}

function validateNames(value, label, violations) {
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length) {
    violations.push(`${label} must be unique non-empty names`);
    return [];
  }
  return value;
}

function validatePartitions(portBar, violations) {
  const neutral = validateNames(portBar.neutralChecks, 'port-bar neutralChecks', violations);
  const deep = validateNames(portBar.deepLanes, 'port-bar deepLanes', violations);
  const required = validateNames(portBar.requiredDeepLanes, 'port-bar requiredDeepLanes', violations);
  const nightlyOnly = validateNames(portBar.nightlyOnlyLanes, 'port-bar nightlyOnlyLanes', violations);
  if (nightlyOnly.length !== 1 || nightlyOnly[0] !== ASSURANCE_LANE) violations.push(`port-bar nightlyOnlyLanes must be only ${ASSURANCE_LANE}`);
  const expectedDeep = [...required, ...nightlyOnly].sort();
  if (JSON.stringify([...deep].sort()) !== JSON.stringify(expectedDeep)) violations.push('port-bar deepLanes must equal requiredDeepLanes plus nightlyOnlyLanes');
  for (const name of required) if (nightlyOnly.includes(name)) violations.push(`port-bar lane cannot be both required and nightly-only: ${name}`);
  return { neutral, deep, required, nightlyOnly };
}

function validateCheckLists(portBar, config, partitions, parsedMap, violations) {
  const emitted = new Set(Object.values(parsedMap).flatMap((parsed) => parsed.names));
  const requiredChecks = config?.requiredChecks ?? [];
  if (config !== null) {
    for (const name of requiredChecks) if (!emitted.has(name)) violations.push(`required check name not emitted by workflows: ${name}`);
  }
  const expectedNeutral = [...parsedMap.guardrails.lanes].sort();
  if (JSON.stringify(expectedNeutral) !== JSON.stringify([...partitions.neutral].sort())) violations.push('port-bar neutralChecks must equal guardrails.yml job display names');
  for (const name of partitions.neutral) if (!requiredChecks.includes(name)) violations.push(`port-bar neutral check missing from requiredChecks: ${name}`);
  for (const name of partitions.required) if (!requiredChecks.includes(name)) violations.push(`port-bar required deep check missing from requiredChecks: ${name}`);
  for (const name of partitions.nightlyOnly) if (requiredChecks.includes(name)) violations.push(`nightly-only lane must not be required: ${name}`);
  const deepNames = parsedMap.deep.names;
  if (JSON.stringify([...deepNames].sort()) !== JSON.stringify([...partitions.required].sort())) violations.push('guardrails-deep.yml check names must equal port-bar requiredDeepLanes');
  if (JSON.stringify([...parsedMap.nightly.names].sort()) !== JSON.stringify([...partitions.nightlyOnly].sort())) violations.push('guardrails-nightly.yml check names must equal port-bar nightlyOnlyLanes');
  const allDeep = [...deepNames, ...parsedMap.nightly.names];
  for (const name of partitions.deep) if (!allDeep.includes(name)) violations.push(`port-bar deep lane not emitted by workflows: ${name}`);
  const scalaRequired = portBar.providers?.scala?.requiredChecks ?? [];
  const rustRequired = portBar.providers?.rust?.exampleRequiredChecks ?? [];
  for (const name of [...partitions.neutral, ...partitions.required]) {
    if (!scalaRequired.includes(name)) violations.push(`port-bar required lane missing from providers.scala.requiredChecks: ${name}`);
    if (!rustRequired.includes(name)) violations.push(`port-bar required lane missing from providers.rust.exampleRequiredChecks: ${name}`);
  }
  if (config !== null && JSON.stringify(requiredChecks) !== JSON.stringify(scalaRequired)) violations.push('slopbuster requiredChecks differ from port-bar providers.scala.requiredChecks');
}

function readWorkflows(root, violations) {
  const files = {
    guardrails: '.github/workflows/guardrails.yml',
    deep: '.github/workflows/guardrails-deep.yml',
    nightly: '.github/workflows/guardrails-nightly.yml',
    pr: '.github/workflows/pr.yml'
  };
  const texts = {};
  const parsedMap = {};
  for (const [key, rel] of Object.entries(files)) {
    if (!fileExists(root, rel)) {
      violations.push(`missing workflow ${rel}`);
      continue;
    }
    const text = readText(root, rel);
    texts[key] = text;
    parsedMap[key] = parseWorkflowJobs(text);
    if (rel.includes('guardrails')) {
      if (/secrets\./.test(text)) violations.push(`${rel} references secrets`);
      if (!permissionsAreContentsReadOnly(text)) violations.push(`${rel} must grant only contents: read`);
      validateWorkflowPins(text, rel, violations);
    }
  }
  return { texts, parsedMap };
}

function checkTriggers(texts, violations) {
  if (texts.guardrails !== undefined) {
    if (!/^\s*pull_request:/m.test(texts.guardrails)) violations.push('.github/workflows/guardrails.yml missing pull_request trigger');
    if (!/^\s*workflow_dispatch:/m.test(texts.guardrails)) violations.push('.github/workflows/guardrails.yml missing workflow_dispatch trigger');
  }
  if (texts.deep !== undefined) {
    if (!/^\s*pull_request:/m.test(texts.deep)) violations.push('.github/workflows/guardrails-deep.yml missing pull_request trigger');
    if (!/^\s*schedule:/m.test(texts.deep)) violations.push('.github/workflows/guardrails-deep.yml missing schedule trigger');
    if (!/^\s*workflow_dispatch:/m.test(texts.deep)) violations.push('.github/workflows/guardrails-deep.yml missing workflow_dispatch trigger');
    if (!texts.deep.includes('cancel-in-progress: ${{ github.event_name == \'pull_request\' }}')) violations.push('.github/workflows/guardrails-deep.yml missing PR-only cancel-in-progress expression');
    if (!texts.deep.includes('group: guardrails-deep-${{ github.ref }}')) violations.push('.github/workflows/guardrails-deep.yml missing concurrency group');
    if (!texts.deep.includes('cron: "17 3 * * *"')) violations.push('.github/workflows/guardrails-deep.yml missing nightly cron');
  }
  if (texts.nightly !== undefined) {
    if (/^\s*pull_request:/m.test(texts.nightly)) violations.push('.github/workflows/guardrails-nightly.yml must not have pull_request trigger');
    if (!/^\s*schedule:/m.test(texts.nightly)) violations.push('.github/workflows/guardrails-nightly.yml missing schedule trigger');
    if (!/^\s*workflow_dispatch:/m.test(texts.nightly)) violations.push('.github/workflows/guardrails-nightly.yml missing workflow_dispatch trigger');
    if (!texts.nightly.includes('cancel-in-progress: false')) violations.push('.github/workflows/guardrails-nightly.yml must set cancel-in-progress: false');
    if (!texts.nightly.includes('group: guardrails-nightly-${{ github.ref }}')) violations.push('.github/workflows/guardrails-nightly.yml missing concurrency group');
    if (!texts.nightly.includes('cron: "17 3 * * *"')) violations.push('.github/workflows/guardrails-nightly.yml missing nightly cron');
  }
}

function requireSnippet(job, snippet, label, violations) {
  if (job === undefined) violations.push(`missing workflow job ${label}`);
  else if (!job.body.includes(snippet)) violations.push(`workflow job ${label} missing snippet: ${snippet}`);
}

function findJob(parsed, key) {
  return parsed.jobs.find((job) => job.key === key);
}

function checkDeepJobContracts(parsedMap, violations) {
  const evidenceJob = findJob(parsedMap.guardrails, 'guardrails-evidence');
  for (const snippet of [
    'timeout-minutes: 120',
    'uses: dtolnay/rust-toolchain@d915a31d3cb64096b97269d1c7dd6373c82e7d31',
    'toolchain: 1.96.0',
    'run: node guardrails/scripts/run-evidence.mjs',
    'run: node guardrails/scripts/run-chaos.mjs',
    'run: node rust-provider/scripts/run-provider-chaos.mjs',
    'run: node guardrails/scripts/run-lean.mjs --scope monorepo --observe-rust-provider',
    'name: guardrails-evidence-report',
    'path: guardrails/reports/evidence/',
    'name: guardrails-chaos-report',
    'path: |',
    'guardrails/reports/chaos/summary.json',
    'guardrails/reports/chaos/junit/',
    'name: provider-chaos-report',
    'path: rust-provider/target/reports/chaos/summary.json',
    'name: guardrails-lean-report',
    'path: guardrails/reports/lean/summary.json',
    'if-no-files-found: error',
    'if: always()'
  ]) requireSnippet(evidenceJob, snippet, 'guardrails-evidence', violations);
  if (evidenceJob !== undefined) {
    const body = evidenceJob.body;
    for (const step of [
      'run: node guardrails/scripts/run-chaos.mjs',
      'run: node rust-provider/scripts/run-provider-chaos.mjs',
      'run: node guardrails/scripts/run-lean.mjs --scope monorepo --observe-rust-provider'
    ]) {
      const index = body.indexOf(step);
      if (index >= 0 && !body.slice(0, index).endsWith('if: always()\n        ')) {
        violations.push(`workflow job guardrails-evidence step missing always condition: ${step}`);
      }
    }
    if (body.includes('if: always()\n        run: node guardrails/scripts/run-evidence.mjs')) {
      violations.push('workflow job guardrails-evidence run-evidence must not be conditional');
    }
    const lines = body.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index].includes('uses: actions/upload-artifact@')) continue;
      if (index === 0 || lines[index - 1].trim() !== '- if: always()') {
        violations.push(`workflow job guardrails-evidence upload missing always condition at step ${index}`);
      }
      const uploadBlock = lines.slice(index, Math.min(lines.length, index + 10)).join('\n');
      if (!uploadBlock.includes('if-no-files-found: error')) {
        violations.push(`workflow job guardrails-evidence upload may be skipped at step ${index}`);
      }
    }
  }
  const deep = parsedMap.deep;
  const mutationJob = findJob(deep, 'mutation-full');
  for (const snippet of ['npm run guardrails:mutation -- --full', 'name: mutation-full-report', 'path: guardrails/reports/mutation.json', 'if-no-files-found: error']) requireSnippet(mutationJob, snippet, 'mutation-full', violations);
  const fuzzJob = findJob(deep, 'fuzz-nightly');
  for (const snippet of ['GUARDRAILS_FUZZ_NIGHTLY: "1"', 'node guardrails/scripts/run-fuzz-nightly.mjs', 'name: fuzz-nightly-${{ matrix.os }}', 'path: guardrails/reports/fuzz/summary.json', 'if-no-files-found: error']) requireSnippet(fuzzJob, snippet, 'fuzz-nightly', violations);
  const dstJob = findJob(deep, 'dst-nightly');
  for (const snippet of ['GUARDRAILS_DST_NIGHTLY: "1"', 'node guardrails/scripts/run-dst-nightly.mjs', 'name: dst-nightly-report', 'path: guardrails/reports/dst/summary.json', 'if-no-files-found: error']) requireSnippet(dstJob, snippet, 'dst-nightly', violations);
  const modelJob = findJob(deep, 'model-nightly');
  for (const snippet of ['npm run guardrails:model', 'name: model-nightly-report', 'guardrails/reports/model/summary.json', 'guardrails/reports/model/tlc.log', 'if-no-files-found: error']) requireSnippet(modelJob, snippet, 'model-nightly', violations);
  const fastJob = findJob(parsedMap.guardrails, 'guardrails-fast');
  for (const snippet of ['name: guardrails-fast-report', 'path: guardrails/reports/coverage-score/summary.json', 'if-no-files-found: error']) requireSnippet(fastJob, snippet, 'guardrails-fast', violations);
  const assurance = findJob(parsedMap.nightly, 'assurance-nightly');
  for (const snippet of ['name: guardrails assurance nightly', 'npm run slop:assurance', 'npm run slop:pipeline', 'run-evidence.mjs', 'if-no-files-found: ignore']) requireSnippet(assurance, snippet, 'assurance-nightly', violations);
}

export function evaluateRequiredDeepChecks(root = ROOT, configInput = null, portBarInput = null) {
  const config = configInput ?? readJson(root, 'slopbuster.config.json');
  const portBar = portBarInput ?? readJson(root, 'guardrails/port-bar.json');
  const required = portBar.requiredDeepLanes ?? [];
  const requiredChecks = config.requiredChecks ?? [];
  const parsed = fileExists(root, '.github/workflows/guardrails-deep.yml') ? parseWorkflowJobs(readText(root, '.github/workflows/guardrails-deep.yml')) : { names: [] };
  const covered = required.filter((name) => parsed.names.includes(name) && requiredChecks.includes(name));
  return { covered: covered.length, total: required.length, uncovered: required.filter((name) => !covered.includes(name)).sort() };
}

function checkWorkflowAndPortBar(root, config, portBar, violations) {
  const { texts, parsedMap } = readWorkflows(root, violations);
  if (parsedMap.deep !== undefined && parsedMap.nightly !== undefined && parsedMap.guardrails !== undefined && parsedMap.pr !== undefined) {
    const partitions = validatePartitions(portBar, violations);
    validateCheckLists(portBar, config, partitions, parsedMap, violations);
    checkTriggers(texts, violations);
    checkDeepJobContracts(parsedMap, violations);
  }
}

function checkBaseConfig(root, baseRef, config, portBar, violations) {
  if (baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`base ref ${baseRef} is not available`);
    return;
  }
  const baseConfig = gitFileAtJson(root, baseRef, 'slopbuster.config.json');
  const baseBar = gitFileAtJson(root, baseRef, 'guardrails/port-bar.json');
  if (baseConfig !== null && config !== null) compareConfigAgainstBase(baseConfig, config, violations);
  if (baseBar !== null && portBar !== null) comparePortBarAgainstBase(baseBar, portBar, violations);
  const baseBaseline = gitFileAt(root, baseRef, 'slopbuster.baseline.json');
  if (baseBaseline !== null && fileExists(root, 'slopbuster.baseline.json')) compareBaseline(root, baseBaseline, violations);
  const baseMutation = gitFileAtJson(root, baseRef, 'guardrails/mutation/config.json');
  if (baseMutation !== null && fileExists(root, 'guardrails/mutation/config.json')) compareMutation(root, baseMutation, violations);
}

function compareConfigAgainstBase(baseConfig, config, violations) {
  if (Number(config.minScore) < Number(baseConfig.minScore)) violations.push('slopbuster minScore lowered against base');
  for (const name of baseConfig.requiredChecks ?? []) {
    if (!(config.requiredChecks ?? []).includes(name)) violations.push(`required check removed against base: ${name}`);
  }
  for (const cap of baseConfig.pipeline?.required ?? []) {
    if (!(config.pipeline?.required ?? []).includes(cap)) violations.push(`pipeline required capability removed: ${cap}`);
  }
  for (const lane of Object.keys(baseConfig.assurance ?? {})) {
    const next = config.assurance?.[lane];
    if (next === undefined || next.waived !== undefined || next.debt !== undefined) {
      violations.push(`assurance lane removed or weakened: ${lane}`);
      continue;
    }
    for (const entry of baseConfig.assurance?.[lane]?.evidence ?? []) {
      if (!(next.evidence ?? []).includes(entry)) violations.push(`assurance lane ${lane} evidence removed against base: ${entry}`);
    }
  }
  for (const [capability, capabilityConfig] of Object.entries(baseConfig.pipeline ?? {})) {
    if (capability === 'required' || capabilityConfig === null || typeof capabilityConfig !== 'object' || Array.isArray(capabilityConfig)) continue;
    const next = config.pipeline?.[capability];
    if (next === undefined) {
      violations.push(`pipeline capability removed against base: ${capability}`);
      continue;
    }
    for (const entry of capabilityConfig.evidence ?? []) {
      if (!(next.evidence ?? []).includes(entry)) violations.push(`pipeline capability ${capability} evidence removed against base: ${entry}`);
    }
    for (const argument of capabilityConfig.check ?? []) {
      if (!(next.check ?? []).includes(argument)) violations.push(`pipeline capability ${capability} check argv removed against base: ${argument}`);
    }
  }
}

function comparePortBarAgainstBase(baseBar, portBar, violations) {
  if (JSON.stringify(baseBar.neutralChecks) !== JSON.stringify(portBar.neutralChecks)) violations.push('port-bar neutralChecks changed against base');
  if (JSON.stringify(baseBar.deepLanes ?? []) !== JSON.stringify(portBar.deepLanes ?? [])) violations.push('port-bar deepLanes changed against base');
  for (const name of baseBar.providers?.scala?.requiredChecks ?? []) {
    if (!(portBar.providers?.scala?.requiredChecks ?? []).includes(name)) violations.push(`port-bar provider required check removed against base: ${name}`);
  }
}

function gitFileAtJson(root, ref, rel) {
  const result = gitFileAt(root, ref, rel);
  if (result === null) return null;
  try {
    return JSON.parse(result);
  } catch {
    return null;
  }
}

function compareBaseline(root, baseText, violations) {
  const current = readJson(root, 'slopbuster.baseline.json');
  let previous;
  try {
    previous = JSON.parse(baseText);
  } catch {
    return;
  }
  if (Number(current.score) < Number(previous.score)) violations.push('slopbuster baseline score lowered');
  for (const [rule, files] of Object.entries(previous.ledger ?? {})) {
    for (const [file, entry] of Object.entries(files ?? {})) {
      const count = current.ledger?.[rule]?.[file]?.count ?? 0;
      if (count > (entry.count ?? 0)) violations.push(`slopbuster baseline ledger grew: ${rule} ${file}`);
    }
  }
  for (const [rule, files] of Object.entries(current.ledger ?? {})) {
    for (const [file, entry] of Object.entries(files ?? {})) {
      if (previous.ledger?.[rule]?.[file] === undefined) violations.push(`slopbuster baseline ledger added: ${rule} ${file}`);
      else if ((entry.count ?? 0) > (previous.ledger[rule][file].count ?? 0)) violations.push(`slopbuster baseline ledger count grew: ${rule} ${file}`);
    }
  }
  for (const rule of Object.keys(current.exemptions ?? {})) {
    if (previous.exemptions?.[rule] === undefined) violations.push(`slopbuster baseline exemption added: ${rule}`);
  }
}

function compareMutation(root, previous, violations) {
  const current = readJson(root, 'guardrails/mutation/config.json');
  if (Number(current.floor) < Number(previous.floor)) violations.push('mutation floor lowered against base');
  if (previous.coverageFloor !== undefined) {
    if (!Number.isInteger(current.coverageFloor) || current.coverageFloor !== 100) violations.push('mutation coverageFloor invalid against base');
  }
  const oldById = new Map((previous.mutants ?? []).map((mutant) => [mutant.id, mutant]));
  const newById = new Map((current.mutants ?? []).map((mutant) => [mutant.id, mutant]));
  for (const [id, oldMutant] of oldById.entries()) {
    const newMutant = newById.get(id);
    if (newMutant === undefined) {
      violations.push(`mutation mutant removed against base: ${id}`);
      continue;
    }
    for (const field of ['tier', 'language', 'file', 'find', 'replace', 'reason', 'providers']) {
      if (JSON.stringify(oldMutant[field]) !== JSON.stringify(newMutant[field])) violations.push(`mutation mutant ${id} changed against base: ${field}`);
    }
  }
}

export function checkTooling(root = ROOT, options = {}) {
  const violations = [];
  for (const rel of REQUIRED_FILES) if (!fileExists(root, rel)) violations.push(`missing required tooling file ${rel}`);
  checkPins(root, violations);
  checkPackageScripts(root, violations);
  const config = fileExists(root, 'slopbuster.config.json') ? readJson(root, 'slopbuster.config.json') : null;
  const portBar = fileExists(root, 'guardrails/port-bar.json') ? readJson(root, 'guardrails/port-bar.json') : null;
  if (config === null) violations.push('missing slopbuster.config.json');
  if (portBar === null) violations.push('missing guardrails/port-bar.json');
  if (config !== null && portBar !== null) checkWorkflowAndPortBar(root, config, portBar, violations);
  const baseRef = options.baseRef ?? process.env.GUARDRAILS_BASE_REF ?? '';
  checkBaseConfig(root, baseRef, config, portBar, violations);
  return { violations };
}

cliMain(import.meta.url, (args) => {
  const baseRef = args.includes('--base-ref')
    ? args[args.indexOf('--base-ref') + 1]
    : (process.env.GUARDRAILS_BASE_REF ?? '');
  const result = checkTooling(ROOT, { baseRef });
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-tooling', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('tooling: pins, workflow emitters and action SHAs valid\n');
  return 0;
});
