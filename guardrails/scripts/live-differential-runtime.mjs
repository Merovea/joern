import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { runProcess, sha256Bytes, toPosix } from './lib.mjs';
import { isSafeRelativePath, parseStrictJson } from './check-port-parity.mjs';
import { runBoundedProcess, sanitizedEnvironment } from './live-differential-process.mjs';
import {
  buildGraphObservation,
  decodeGraphson,
  firstToken,
  normalizeCliResult,
  normalizeGraphml,
  normalizeNeo4jCsv,
  normalizeQueryFiles,
  prepareFixtureInput,
  resolveCliLauncher,
  sanitizeText,
  validateLiveSnapshot,
  validateQueryResult
} from './live-differential-lib.mjs';

function sha256File(path) {
  return sha256Bytes(readFileSync(path));
}

function reportedValue(value) {
  const text = sanitizeText(value);
  return text === '' ? '<PATH>' : text;
}

export function containedRelative(rootReal, targetReal) {
  const rel = relative(rootReal, targetReal);
  if (rel === '' || isAbsolute(rel)) return null;
  const posix = toPosix(rel);
  if (!isSafeRelativePath(posix)) return null;
  const rebuilt = resolve(rootReal, ...posix.split('/'));
  const left = process.platform === 'win32' ? rebuilt.toLowerCase() : rebuilt;
  const right = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
  return left === right ? posix : null;
}

function gitSnapshot(directory) {
  const inside = runProcess('git', ['rev-parse', '--is-inside-work-tree'], { cwd: directory });
  if (inside.missing || inside.status !== 0 || inside.stdout.trim() !== 'true') return null;
  const head = runProcess('git', ['rev-parse', 'HEAD'], { cwd: directory });
  if (head.missing || head.status !== 0) return null;
  const status = runProcess('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: directory });
  if (status.missing || status.status !== 0) return null;
  return { commit: head.stdout.trim(), status: status.stdout.trim() };
}

function gitTracked(repo, rel) {
  const result = runProcess('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: repo });
  return !result.missing && result.status === 0;
}

function readOutputFiles(directory) {
  if (!existsSync(directory)) return [];
  const rootStat = lstatSync(directory);
  if (rootStat.isSymbolicLink()) throw new Error('output symlink');
  if (!rootStat.isDirectory()) return [];
  const files = [];
  const visit = (relDir) => {
    const absolute = relDir === '' ? directory : join(directory, ...relDir.split('/'));
    const entries = readdirSync(absolute, { withFileTypes: true })
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const full = join(directory, ...rel.split('/'));
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error('output symlink');
      if (stat.isDirectory()) visit(rel);
      else if (stat.isFile()) files.push({ path: rel, content: readFileSync(full, 'utf8') });
    }
  };
  visit('');
  return files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function extensionCommand(commandPath) {
  if (/\.(?:js|mjs|cjs)$/.test(commandPath)) return [process.execPath, commandPath];
  return [commandPath];
}

export function prepareOracle(root, config, cliContract, metadata, violations) {
  const rootReal = realpathSync(root);
  const snapshot = gitSnapshot(rootReal);
  metadata.repoCommit = snapshot?.commit ?? null;
  const scriptRel = config.providers.oracle.script;
  const scriptAbs = resolve(rootReal, ...scriptRel.split('/'));
  let scriptReal = null;
  try {
    scriptReal = realpathSync(scriptAbs);
  } catch {
    violations.push(`live differential oracle provider missing ${scriptRel}`);
  }
  if (scriptReal !== null) {
    if (containedRelative(rootReal, scriptReal) === null) violations.push(`live differential oracle provider missing ${scriptRel}`);
    else metadata.scriptSha256 = sha256File(scriptReal);
  }
  const binRel = config.providers.oracle.binDir;
  const binAbs = resolve(rootReal, ...binRel.split('/'));
  let binReal = null;
  try {
    binReal = realpathSync(binAbs);
  } catch {
    violations.push(`live differential oracle bin dir missing ${binRel}`);
  }
  if (binReal !== null) {
    if (!lstatSync(binReal).isDirectory() || containedRelative(rootReal, binReal) === null) {
      violations.push(`live differential oracle bin dir missing ${binRel}`);
      binReal = null;
    } else metadata.binDir = binRel;
  }
  const launchers = {};
  if (binReal !== null) {
    for (const entry of cliContract.entries) {
      const binary = entry.binary;
      const launcher = resolveCliLauncher(binReal, binary);
      if (launcher === null) {
        violations.push(`live differential provider oracle cli launcher missing ${binary}`);
        continue;
      }
      let real = null;
      try {
        real = realpathSync(launcher);
      } catch {
        violations.push(`live differential provider oracle cli launcher missing ${binary}`);
        continue;
      }
      const rel = containedRelative(rootReal, real);
      if (rel === null) {
        violations.push(`live differential unsafe oracle path ${binary}`);
        continue;
      }
      const sha256 = sha256File(real);
      launchers[binary] = { path: real, rel, sha256 };
      metadata.launchers.push({ binary, path: rel, sha256 });
    }
  }
  metadata.launchers.sort((left, right) => (left.binary < right.binary ? -1 : left.binary > right.binary ? 1 : 0));
  return {
    rootReal,
    snapshot,
    binReal,
    launchers,
    command: scriptReal === null || metadata.scriptSha256 === null ? null : [process.execPath, scriptReal]
  };
}

function validateCandidateArguments(options, violations) {
  const required = [
    ['candidateRepo', 'live differential candidate repo required'],
    ['candidateCommand', 'live differential candidate command required'],
    ['candidateBinDir', 'live differential candidate bin dir required']
  ];
  let valid = true;
  for (const [key, message] of required) {
    if (typeof options[key] !== 'string' || options[key] === '') {
      violations.push(message);
      valid = false;
    }
  }
  return valid;
}

function prepareCandidateRepo(rootReal, options, metadata, violations) {
  let repoReal = null;
  try {
    repoReal = realpathSync(resolve(options.candidateRepo));
  } catch {
    violations.push('live differential candidate repo unavailable');
    return null;
  }
  if (repoReal === rootReal) violations.push('live differential candidate repo is oracle repository');
  const snapshot = gitSnapshot(repoReal);
  if (snapshot === null) {
    violations.push('live differential candidate repo unavailable');
    return null;
  }
  metadata.repoCommit = snapshot.commit;
  if (snapshot.status !== '') violations.push('live differential candidate tree dirty');
  return { repoReal, snapshot };
}

function resolveCandidateProvider(options, repoReal, metadata, violations) {
  const reportedCommand = reportedValue(options.candidateCommand);
  const commandRaw = isAbsolute(options.candidateCommand) ? options.candidateCommand : resolve(repoReal, options.candidateCommand);
  let commandReal = null;
  try {
    commandReal = realpathSync(commandRaw);
  } catch {
    violations.push(`live differential candidate provider missing ${reportedCommand}`);
    return null;
  }
  const commandRel = containedRelative(repoReal, commandReal);
  if (commandRel === null) {
    violations.push(`live differential unsafe candidate path ${reportedCommand}`);
    return null;
  }
  if (!lstatSync(commandReal).isFile()) {
    violations.push(`live differential candidate provider missing ${commandRel}`);
    return null;
  }
  if (!gitTracked(repoReal, commandRel)) violations.push(`live differential candidate provider untracked ${commandRel}`);
  metadata.providerPath = commandRel;
  metadata.providerSha256 = sha256File(commandReal);
  return { commandReal, commandRel };
}

function resolveCandidateBinDir(options, repoReal, metadata, violations) {
  const reportedBin = reportedValue(options.candidateBinDir);
  const binRaw = isAbsolute(options.candidateBinDir) ? options.candidateBinDir : resolve(repoReal, options.candidateBinDir);
  let binReal = null;
  try {
    binReal = realpathSync(binRaw);
  } catch {
    violations.push(`live differential candidate bin dir missing ${reportedBin}`);
    return null;
  }
  const binRel = containedRelative(repoReal, binReal);
  if (binRel === null) {
    violations.push(`live differential unsafe candidate path ${reportedBin}`);
    return null;
  }
  if (!lstatSync(binReal).isDirectory()) {
    violations.push(`live differential candidate bin dir missing ${reportedBin}`);
    return null;
  }
  metadata.binDir = binRel;
  return binReal;
}

function resolveCandidateLaunchers(repoReal, binReal, cliContract, metadata, violations) {
  const launchers = {};
  for (const entry of cliContract.entries) {
    const binary = entry.binary;
    const launcher = resolveCliLauncher(binReal, binary);
    if (launcher === null) {
      violations.push(`live differential provider candidate cli launcher missing ${binary}`);
      continue;
    }
    let real = null;
    try {
      real = realpathSync(launcher);
    } catch {
      violations.push(`live differential provider candidate cli launcher missing ${binary}`);
      continue;
    }
    const rel = containedRelative(repoReal, real);
    if (rel === null) {
      violations.push(`live differential unsafe candidate path ${binary}`);
      continue;
    }
    const sha256 = sha256File(real);
    launchers[binary] = { path: real, rel, sha256 };
    metadata.launchers.push({ binary, path: rel, sha256 });
  }
  metadata.launchers.sort((left, right) => (left.binary < right.binary ? -1 : left.binary > right.binary ? 1 : 0));
  return launchers;
}

export function prepareCandidate(rootReal, options, config, cliContract, metadata, violations) {
  if (!validateCandidateArguments(options, violations)) return null;
  const repository = prepareCandidateRepo(rootReal, options, metadata, violations);
  if (repository === null) return null;
  const { repoReal, snapshot } = repository;
  const provider = resolveCandidateProvider(options, repoReal, metadata, violations);
  if (provider === null) return null;
  const binReal = resolveCandidateBinDir(options, repoReal, metadata, violations);
  if (binReal === null) return null;
  const launchers = resolveCandidateLaunchers(repoReal, binReal, cliContract, metadata, violations);
  return {
    repoReal,
    snapshot,
    binReal,
    launchers,
    command: extensionCommand(provider.commandReal),
    providerReal: provider.commandReal,
    providerHash: metadata.providerSha256
  };
}

function providerCommandFailure(role, kind, id, result) {
  const step = kind === 'serialization' ? `serialization ${id}` : `${kind} ${id}`;
  if (result.missing || result.error?.code === 'ENOENT') return `live differential provider ${role} ${step} spawn failed`;
  if (result.timedOut) return `live differential provider ${role} ${step} timed out`;
  if (result.overflowed) return `live differential provider ${role} ${step} output overflow`;
  if (result.error !== undefined) return `live differential provider ${role} ${step} spawn failed`;
  if (result.status !== 0) {
    const failureKind = kind === 'serialization' ? 'export' : kind;
    return `live differential provider ${role} ${failureKind} ${id} failed: exit ${result.status}`;
  }
  return null;
}

async function runProviderCommand(context, role, args, kind, id, timeoutMs) {
  if (context.command === null) {
    return { failed: true, violation: `live differential provider ${role} ${kind} ${id} spawn failed`, result: { status: null, missing: true } };
  }
  mkdirSync(context.workDir, { recursive: true });
  const command = context.command;
  const env = sanitizedEnvironment(role === 'candidate' ? context.environmentKeys : [], process.env,
    role === 'oracle' ? { JOERN_LIVE_DIFFERENTIAL_BIN_DIR: context.binReal } : {});
  const result = await runBoundedProcess(command[0], [...command.slice(1), ...args], {
    cwd: context.workDir,
    env,
    timeoutMs,
    maxOutputBytes: context.maxOutputBytes,
    detached: true
  });
  const failure = providerCommandFailure(role, kind, id, result);
  return { failed: failure !== null, violation: failure, result };
}

async function collectFixtureQuery(context, role, fixture, config, violations) {
  const cpgPath = join(context.tempDir, 'cpg.bin');
  const queryPath = join(context.tempDir, 'query.json');
  const query = await runProviderCommand(context, role,
    ['query', '--cpg', cpgPath, '--flow', fixture.dataflow ? 'true' : 'false', '--output', queryPath],
    'query', fixture.id, context.operationTimeoutMs);
  if (query.failed) {
    if (query.violation !== undefined) violations.push(query.violation);
    return null;
  }
  if (!existsSync(queryPath) || !lstatSync(queryPath).isFile()) {
    violations.push(`live differential provider ${role} query result invalid ${fixture.id}`);
    return null;
  }
  try {
    const parsed = parseStrictJson(readFileSync(queryPath, 'utf8'), 'query.json');
    const normalized = normalizeQueryFiles(fixture, parsed);
    if (validateQueryResult(normalized, config, fixture.dataflow).length > 0) {
      violations.push(`live differential provider ${role} query result invalid ${fixture.id}`);
      return null;
    }
    return normalized;
  } catch {
    violations.push(`live differential provider ${role} query result invalid ${fixture.id}`);
    return null;
  }
}

function decodeGraphDirectory(exportDir) {
  const files = readOutputFiles(exportDir);
  if (files.length === 0) throw new Error('graphson invalid');
  const vertices = [];
  const edges = [];
  const ids = new Set();
  for (const file of files) {
    const decoded = decodeGraphson(file.content, file.path);
    for (const vertex of decoded.vertices) {
      if (ids.has(vertex.id)) throw new Error('graphson duplicate vertex id');
      ids.add(vertex.id);
      vertices.push(vertex);
    }
    edges.push(...decoded.edges);
  }
  for (const edge of edges) {
    if (!ids.has(edge.srcId) || !ids.has(edge.dstId)) throw new Error('graphson edge endpoint missing');
  }
  return { vertices, edges };
}

async function collectFixtureGraph(context, role, fixture, schema, config, violations) {
  const cpgPath = join(context.tempDir, 'cpg.bin');
  const exportDir = join(context.tempDir, 'graphson');
  mkdirSync(context.tempDir, { recursive: true });
  const exported = await runProviderCommand(context, role,
    ['export', '--cpg', cpgPath, '--representation', 'all', '--format', 'graphson', '--output', exportDir],
    'export', fixture.id, context.operationTimeoutMs);
  if (exported.failed) {
    if (exported.violation !== undefined) violations.push(exported.violation);
    return null;
  }
  let decoded = null;
  try {
    decoded = decodeGraphDirectory(exportDir);
  } catch {
    violations.push(`live differential provider ${role} graphson invalid ${fixture.id}`);
    return null;
  }
  const observation = buildGraphObservation(fixture, decoded, schema, config, role);
  if (observation.violations.length > 0) {
    const overlay = observation.violations.some((entry) => String(entry).includes('overlay'));
    if (overlay) violations.push(`live differential overlay mismatch ${role} ${fixture.id}`);
    else violations.push(`live differential provider ${role} graph records invalid ${fixture.id}`);
    return null;
  }
  return observation;
}

async function collectFixtureBehavior(context, role, fixture, schema, config, violations) {
  const inputDir = join(context.tempDir, 'input');
  const prepared = prepareFixtureInput(fixture, {}, inputDir, context.challengeSeed);
  const cpgPath = join(context.tempDir, 'cpg.bin');
  const parse = await runProviderCommand(context, role,
    ['parse', '--input', prepared.inputDir, '--language', prepared.language, '--preparation', prepared.preparation, '--output', cpgPath],
    'parse', fixture.id, context.operationTimeoutMs);
  if (parse.failed) {
    if (parse.violation !== undefined) violations.push(parse.violation);
    return {};
  }
  if (!existsSync(cpgPath) || !lstatSync(cpgPath).isFile() || lstatSync(cpgPath).size === 0) {
    violations.push(`live differential provider ${role} parse ${fixture.id} missing output`);
    return {};
  }
  const queryResult = await collectFixtureQuery(context, role, fixture, config, violations);
  if (queryResult === null) return { cpgPath };
  const observation = await collectFixtureGraph(context, role, fixture, schema, config, violations);
  if (observation === null) return { cpgPath };
  const snapshotViolations = validateLiveSnapshot(fixture, observation, queryResult, schema, role);
  if (snapshotViolations.length > 0) {
    for (const violation of snapshotViolations) {
      violations.push(`live differential provider ${role} snapshot invalid ${fixture.id}: ${sanitizeText(violation)}`);
    }
    return { cpgPath };
  }
  return {
    cpgPath,
    behavior: {
      snapshotGraph: observation.snapshotGraph,
      topology: observation.topology,
      queries: queryResult.queries,
      flows: queryResult.flows
    }
  };
}

function launcherInvocation(launcherPath, args) {
  if (process.platform !== 'win32') {
    try {
      if ((lstatSync(launcherPath).mode & 0o111) === 0) return ['sh', [launcherPath, ...args]];
    } catch {
      return [launcherPath, args];
    }
  }
  return [launcherPath, args];
}

function validCliShape(raw) {
  return Number.isInteger(raw.exitCode) && typeof raw.stdout === 'string' && typeof raw.stderr === 'string';
}

async function collectCli(context, role, cliContract, violations) {
  const results = new Map();
  const cwd = join(context.tempDir, 'cli');
  mkdirSync(cwd, { recursive: true });
  for (const entry of cliContract.entries) {
    const binary = entry.binary;
    const launcher = context.launchers[binary];
    if (launcher === undefined) continue;
    const [command, args] = launcherInvocation(launcher.path, entry.args);
    const env = sanitizedEnvironment(role === 'candidate' ? context.environmentKeys : [], process.env,
      role === 'oracle' ? { JOERN_LIVE_DIFFERENTIAL_BIN_DIR: context.binReal } : {});
    const result = await runBoundedProcess(command, args, {
      cwd,
      env,
      timeoutMs: context.probeTimeoutMs,
      maxOutputBytes: context.maxOutputBytes,
      detached: true
    });
    if (result.missing || result.error?.code === 'ENOENT') {
      violations.push(`live differential provider ${role} cli probe ${binary} spawn failed`);
      continue;
    }
    if (result.timedOut) {
      violations.push(`live differential provider ${role} cli probe ${binary} timed out`);
      continue;
    }
    if (result.overflowed) {
      violations.push(`live differential provider ${role} cli probe ${binary} output overflow`);
      continue;
    }
    if (result.error !== undefined) {
      violations.push(`live differential provider ${role} cli probe ${binary} spawn failed`);
      continue;
    }
    const raw = { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    if (!validCliShape(raw)) {
      violations.push(`live differential provider ${role} cli result invalid ${binary}`);
      continue;
    }
    const normalized = normalizeCliResult(raw);
    if (role === 'oracle' && (normalized.exitCode !== entry.exitCode || firstToken(raw) !== entry.firstToken)) {
      violations.push(`live differential provider oracle cli contract mismatch ${binary}`);
    }
    results.set(binary, normalized);
  }
  return results;
}

async function collectSerialization(context, role, config, schema, cpgPaths, violations) {
  const results = new Map();
  for (const scenario of config.serializationScenarios) {
    const cpgPath = cpgPaths.get(scenario.behaviorScenario);
    if (cpgPath === undefined) continue;
    const outputDir = join(context.tempDir, 'serialization', scenario.id);
    mkdirSync(join(context.tempDir, 'serialization'), { recursive: true });
    const exported = await runProviderCommand(context, role,
      ['export', '--cpg', cpgPath, '--representation', scenario.representation, '--format', scenario.format, '--output', outputDir],
      'serialization', scenario.id, context.operationTimeoutMs);
    if (exported.failed) {
      if (exported.violation !== undefined) violations.push(exported.violation);
      continue;
    }
    try {
      const files = readOutputFiles(outputDir);
      if (files.length === 0) {
        violations.push(`live differential provider ${role} serialization output missing ${scenario.id}`);
        continue;
      }
      const normalized = scenario.format === 'graphml' ? normalizeGraphml(files, schema) : normalizeNeo4jCsv(files, schema);
      results.set(scenario.id, normalized);
    } catch {
      violations.push(`live differential provider ${role} serialization invalid ${scenario.id}`);
    }
  }
  return results;
}

export async function collectRole(context, role, fixtures, config, schema, cliContract, violations) {
  const workRoot = join(context.workspace, role);
  mkdirSync(workRoot, { recursive: true });
  const behavior = {};
  const cpgPaths = new Map();
  for (const fixture of fixtures) {
    const fixtureDir = join(workRoot, fixture.id);
    mkdirSync(fixtureDir, { recursive: true });
    const fixtureContext = { ...context, workDir: join(workRoot, 'work'), tempDir: fixtureDir };
    const result = await collectFixtureBehavior(fixtureContext, role, fixture, schema, config, violations);
    if (result.behavior !== undefined) behavior[fixture.id] = result.behavior;
    if (result.cpgPath !== undefined) cpgPaths.set(fixture.id, result.cpgPath);
  }
  const cli = await collectCli({ ...context, tempDir: join(workRoot, 'cli-probes'), workDir: join(workRoot, 'work-cli') }, role, cliContract, violations);
  const serialization = await collectSerialization(
    { ...context, tempDir: join(workRoot, 'serialization-work'), workDir: join(workRoot, 'work-serialization') },
    role, config, schema, cpgPaths, violations);
  return { behavior, cli, serialization };
}

export function verifyOracleAfter(oraclePrepared, metadata, violations) {
  let mismatch = false;
  if (oraclePrepared.snapshot !== null) {
    const after = gitSnapshot(oraclePrepared.rootReal);
    if (after === null || after.commit !== oraclePrepared.snapshot.commit || after.status !== oraclePrepared.snapshot.status) mismatch = true;
  }
  try {
    if (sha256File(resolve(oraclePrepared.rootReal, ...metadata.scriptPath.split('/'))) !== metadata.scriptSha256) mismatch = true;
  } catch {
    mismatch = true;
  }
  for (const entry of metadata.launchers) {
    try {
      if (sha256File(resolve(oraclePrepared.rootReal, ...entry.path.split('/'))) !== entry.sha256) mismatch = true;
    } catch {
      mismatch = true;
    }
  }
  if (mismatch) violations.push('live differential oracle tree modified');
}

export function verifyCandidateAfter(prepared, metadata, violations) {
  if (prepared === null) return;
  const after = gitSnapshot(prepared.repoReal);
  if (after === null || after.commit !== prepared.snapshot.commit || after.status !== '') {
    violations.push('live differential candidate tree modified after run');
  }
  let providerHash = null;
  try {
    providerHash = sha256File(prepared.providerReal);
  } catch {
    providerHash = null;
  }
  if (providerHash !== prepared.providerHash) {
    violations.push('live differential candidate provider hash changed after run');
  }
  let launcherChanged = false;
  for (const entry of metadata.launchers) {
    try {
      if (sha256File(resolve(prepared.repoReal, ...entry.path.split('/'))) !== entry.sha256) launcherChanged = true;
    } catch {
      launcherChanged = true;
    }
  }
  if (launcherChanged) violations.push('live differential candidate launcher hash changed after run');
}
