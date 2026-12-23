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
  '.github/workflows/guardrails.yml',
  '.github/workflows/guardrails-deep.yml'
];

const JACOCO_VERSION = '0.8.16';
const TLC_VERSION = '1.7.4';

function parseWorkflowJobs(text) {
  const lines = text.split(/\r?\n/);
  const names = new Set();
  const lanes = new Set();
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
    } else if (current !== null) {
      block.push(line);
    }
  }
  flush();
  return { names: [...names], lanes: [...lanes] };
}

function permissionsAreContentsReadOnly(text) {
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

function checkWorkflowAndPortBar(root, config, portBar, violations) {
  const emitted = new Set();
  let guardrailsNames = [];
  let deepNames = [];
  for (const rel of ['.github/workflows/guardrails.yml', '.github/workflows/guardrails-deep.yml', '.github/workflows/pr.yml']) {
    if (!fileExists(root, rel)) {
      violations.push(`missing workflow ${rel}`);
      continue;
    }
    const text = readText(root, rel);
    const parsed = parseWorkflowJobs(text);
    for (const name of parsed.names) emitted.add(name);
    if (rel.endsWith('/guardrails.yml')) guardrailsNames = parsed.lanes;
    if (rel.endsWith('/guardrails-deep.yml')) deepNames = parsed.names;
    if (rel.includes('guardrails')) {
      if (/secrets\./.test(text)) violations.push(`${rel} references secrets`);
      if (!permissionsAreContentsReadOnly(text)) violations.push(`${rel} must grant only contents: read`);
      for (const match of text.matchAll(/uses:\s+([^\s#]+)/g)) {
        if (!/@[0-9a-f]{40}$/.test(match[1])) violations.push(`${rel} action is not pinned to 40-char SHA: ${match[1]}`);
      }
    }
  }
  if (config !== null) {
    for (const name of config.requiredChecks ?? []) {
      if (!emitted.has(name)) violations.push(`required check name not emitted by workflows: ${name}`);
    }
  }
  if (portBar === null) return;
  const neutral = Array.isArray(portBar.neutralChecks) ? portBar.neutralChecks : [];
  const deep = Array.isArray(portBar.deepLanes) ? portBar.deepLanes : [];
  if (neutral.length === 0 || new Set(neutral).size !== neutral.length) violations.push('port-bar neutralChecks must be unique non-empty names');
  if (deep.length === 0 || new Set(deep).size !== deep.length) violations.push('port-bar deepLanes must be unique non-empty names');
  const expectedNeutral = [...guardrailsNames].sort();
  const actualNeutral = [...neutral].sort();
  if (JSON.stringify(expectedNeutral) !== JSON.stringify(actualNeutral)) violations.push('port-bar neutralChecks must equal guardrails.yml job display names');
  for (const name of neutral) {
    if (!(config?.requiredChecks ?? []).includes(name)) violations.push(`port-bar neutral check missing from requiredChecks: ${name}`);
  }
  for (const name of deep) {
    if (!deepNames.includes(name)) violations.push(`port-bar deep lane not emitted by guardrails-deep.yml: ${name}`);
  }
  for (const name of deepNames) {
    if (!deep.includes(name)) violations.push(`guardrails-deep.yml job missing from port-bar deepLanes: ${name}`);
  }
}

function checkTriggers(root, violations) {
  for (const rel of ['.github/workflows/guardrails.yml', '.github/workflows/guardrails-deep.yml']) {
    if (!fileExists(root, rel)) continue;
    const text = readText(root, rel);
    if (!/on:\s*\n(?:\s+.*\n)*?\s+pull_request:/m.test(text) && rel.endsWith('guardrails.yml')) violations.push(`${rel} missing pull_request trigger`);
    if (!/workflow_dispatch:/.test(text)) violations.push(`${rel} missing workflow_dispatch trigger`);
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
  if (baseConfig !== null && config !== null) {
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
  if (baseBar !== null && portBar !== null) {
    if (JSON.stringify(baseBar.neutralChecks) !== JSON.stringify(portBar.neutralChecks)) violations.push('port-bar neutralChecks changed against base');
  }
  const baseBaseline = gitFileAt(root, baseRef, 'slopbuster.baseline.json');
  if (baseBaseline !== null && fileExists(root, 'slopbuster.baseline.json')) compareBaseline(root, baseBaseline, violations);
  const baseMutation = gitFileAtJson(root, baseRef, 'guardrails/mutation/config.json');
  if (baseMutation !== null && fileExists(root, 'guardrails/mutation/config.json')) compareMutation(root, baseMutation, violations);
}

export function checkTooling(root = ROOT, options = {}) {
  const violations = [];
  for (const rel of REQUIRED_FILES) {
    if (!fileExists(root, rel)) violations.push(`missing required tooling file ${rel}`);
  }
  checkPins(root, violations);
  const config = fileExists(root, 'slopbuster.config.json') ? readJson(root, 'slopbuster.config.json') : null;
  const portBar = fileExists(root, 'guardrails/port-bar.json') ? readJson(root, 'guardrails/port-bar.json') : null;
  if (config === null) violations.push('missing slopbuster.config.json');
  if (portBar === null) violations.push('missing guardrails/port-bar.json');
  if (config !== null && portBar !== null) {
    const expected = portBar.providers?.scala?.requiredChecks ?? [];
    if (JSON.stringify(config.requiredChecks ?? []) !== JSON.stringify(expected)) violations.push('slopbuster requiredChecks differ from port-bar providers.scala.requiredChecks');
  }
  checkWorkflowAndPortBar(root, config, portBar, violations);
  checkTriggers(root, violations);
  const baseRef = options.baseRef ?? process.env.GUARDRAILS_BASE_REF ?? '';
  checkBaseConfig(root, baseRef, config, portBar, violations);
  return { violations };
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
  const oldIds = new Set((previous.mutants ?? []).map((mutant) => mutant.id));
  const newIds = new Set((current.mutants ?? []).map((mutant) => mutant.id));
  for (const id of oldIds) if (!newIds.has(id)) violations.push(`mutation mutant removed against base: ${id}`);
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
