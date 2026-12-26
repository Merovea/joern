import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT, runProcess } from '../lib.mjs';
import { copyRel } from './helpers.mjs';
import { runLiveDifferential, validateLiveDifferentialContract } from '../check-live-differential.mjs';
export const OVERLAY_PREFIX = ['base', 'controlflow', 'typerel', 'callgraph', 'dataflowOss'];
export function writeJsonFile(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
export function cliEntries() {
  return JSON.parse(readFileSync(join(ROOT, 'guardrails/contracts/behavior/cli.json'), 'utf8')).entries;
}
const PROVIDER_SOURCE = String.raw`import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const MUTED = { silent: true };
const MUTATION = existsSync(join(HERE, 'mutation.json')) ? JSON.parse(readFileSync(join(HERE, 'mutation.json'), 'utf8')) : MUTED;
const ORACLE = existsSync(join(HERE, 'oracle-behavior.json')) ? JSON.parse(readFileSync(join(HERE, 'oracle-behavior.json'), 'utf8')) : {};
function activeFor(target) {
  if (MUTATION.byTarget) return MUTATION.byTarget[target];
  if (MUTATION.target !== undefined && MUTATION.target !== target) return undefined;
  return MUTATION;
}
if (process.env.LIVE_DIFFERENTIAL_SECRET !== undefined) process.exit(9);
function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) out[args[i]] = args[i + 1];
  return out;
}
function fixtureId(path) {
  return basename(dirname(resolve(path)));
}
function applyFailure(kind) {
  if (kind === 'exit1') process.exit(1);
  if (kind === 'overflow') {
    process.stdout.write('x'.repeat(2 * 1024 * 1024), () => process.exit(0));
  }
  if (kind === 'hang') {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', detached: false });
    if (MUTATION.pidFile) writeFileSync(MUTATION.pidFile, String(child.pid));
    setTimeout(() => {}, 60000);
  }
}
function haltForFailure(kind) {
  if (kind === 'noOutput') return true;
  applyFailure(kind);
  return true;
}
function typedLong(value) {
  return { '@type': 'g:Int64', '@value': value };
}
function typedValue(value) {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return { '@type': Number.isInteger(value) ? 'g:Int32' : 'g:Double', '@value': value };
  if (Array.isArray(value)) return { '@type': 'g:List', '@value': value.map((item) => typeof item === 'string' ? item : typedValue(item)) };
  throw new Error('unsupported');
}
function makeGraph(target, useGraphson) {
  const active = activeFor(target);
  const kind = useGraphson ? active?.graphson?.kind : undefined;
  const meta = { LANGUAGE: 'NEWC', OVERLAYS: kind === 'overlay' ? ['base'] : PREFIX_JSON };
  const sink = { CODE: 'sink(x)', NAME: 'sink', ORDER: 1 };
  const sourceA = {
    CODE: kind === 'forbidden' ? 'C:/tmp/bad' : kind === 'node' ? 'sourceAChanged()' : 'sourceA()',
    NAME: kind === 'default' ? '<empty>' : 'sourceA',
    ORDER: kind === 'float' ? 1.5 : 2
  };
  const sourceB = { CODE: 'sourceB()', NAME: 'sourceB', ORDER: 3 };
  const vertices = [
    { id: 1, label: 'META_DATA', properties: meta },
    { id: 2, label: 'CALL', properties: sink },
    { id: 3, label: 'CALL', properties: sink },
    { id: 4, label: 'CALL', properties: sourceA },
    { id: 5, label: 'CALL', properties: sourceB }
  ];
  const edges = kind === 'rewire'
    ? [{ srcId: 4, dstId: 2, label: 'AST', property: null }, { srcId: 5, dstId: 3, label: 'CFG', property: null }, { srcId: 4, dstId: 2, label: 'CFG', property: null }]
    : [{ srcId: 4, dstId: 2, label: 'AST', property: null }, { srcId: 5, dstId: 2, label: 'CFG', property: null }, { srcId: 4, dstId: 3, label: 'CFG', property: null }];
  if (kind === 'missingEndpoint') edges.push({ srcId: 1, dstId: 999, label: 'CFG', property: null });
  if (kind === 'duplicateId') vertices[2].id = 2;
  return { vertices, edges, kind };
}
function graphsonText(graph) {
  if (graph.kind === 'duplicateJson') return '{"@value":{"vertices":[],"vertices":[],"edges":[]},"@type":"tinker:graph"}\n';
  const vertices = graph.vertices.map((vertex, vertexIndex) => ({
    id: typedLong(vertex.id),
    label: vertex.label,
    properties: Object.fromEntries(Object.keys(vertex.properties).sort().map((name) => {
      const raw = vertex.properties[name];
      const wrapper = graph.kind === 'type' && vertex.id === 4 && name === 'ORDER'
        ? { '@value': 'x', '@type': 'g:Unknown' }
        : { id: typedLong(vertexIndex), '@value': typedValue(raw), '@type': 'g:VertexProperty' };
      return [name, wrapper];
    })),
    '@type': 'g:Vertex'
  }));
  const edges = graph.edges.map((edge, edgeIndex) => ({
    id: typedLong(edgeIndex + 1),
    label: edge.label,
    inV: typedLong(edge.dstId),
    outV: typedLong(edge.srcId),
    properties: {},
    '@type': 'g:Edge'
  }));
  return JSON.stringify({ '@value': { vertices, edges }, '@type': 'tinker:graph' });
}
function xmlEscape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function graphmlText(graph, malformed) {
  if (malformed) return '<graphml><key id="labelV" for="node"';
  const propertyNames = new Set();
  for (const vertex of graph.vertices) {
    for (const name of Object.keys(vertex.properties)) {
      if (!Array.isArray(vertex.properties[name])) propertyNames.add(name);
    }
  }
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
    '<key id="labelV" for="node" attr.name="labelV" attr.type="string"></key>',
    '<key id="labelE" for="edge" attr.name="labelE" attr.type="string"></key>'];
  for (const name of [...propertyNames].sort()) {
    lines.push('<key id="prop_' + name + '" for="node" attr.name="' + name + '" attr.type="' + (name === 'ORDER' ? 'int' : 'string') + '"></key>');
  }
  lines.push('<graph id="G" edgedefault="directed">');
  for (const vertex of graph.vertices) {
    lines.push('<node id="n' + vertex.id + '"><data key="labelV">' + xmlEscape(vertex.label) + '</data>');
    for (const name of Object.keys(vertex.properties).sort()) {
      if (Array.isArray(vertex.properties[name])) continue;
      lines.push('<data key="prop_' + name + '">' + xmlEscape(vertex.properties[name]) + '</data>');
    }
    lines.push('</node>');
  }
  for (const edge of graph.edges) {
    lines.push('<edge id="e' + edge.srcId + '_' + edge.dstId + '" source="n' + edge.srcId + '" target="n' + edge.dstId + '"><data key="labelE">' + edge.label + '</data></edge>');
  }
  lines.push('</graph></graphml>');
  return lines.join('\n') + '\n';
}
function csvCell(value) {
  const text = String(value);
  return /[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}
function writeCsvFiles(directory, graph, malformed) {
  mkdirSync(directory, { recursive: true });
  if (malformed) {
    writeFileSync(join(directory, 'nodes_CALL_header.csv'), ':ID,:LABEL,NAME:string\n', 'utf8');
    writeFileSync(join(directory, 'nodes_CALL_data.csv'), '2,CALL\n', 'utf8');
    return;
  }
  const labels = [...new Set(graph.vertices.map((vertex) => vertex.label))].sort();
  for (const label of labels) {
    const group = graph.vertices.filter((vertex) => vertex.label === label);
    const propertyNames = [...new Set(group.flatMap((vertex) => Object.keys(vertex.properties)))].sort();
    const header = ':ID,:LABEL,' + propertyNames.map((name) => name + ':' + (name === 'ORDER' ? 'int' : name === 'OVERLAYS' ? 'string[]' : 'string')).join(',');
    const rows = group.map((vertex) => [String(vertex.id), label, ...propertyNames.map((name) => {
      const value = vertex.properties[name];
      if (Array.isArray(value)) return value.join(';');
      if (value === undefined) return '';
      return String(value);
    })].map(csvCell).join(','));
    writeFileSync(join(directory, 'nodes_' + label + '_header.csv'), header + '\n', 'utf8');
    writeFileSync(join(directory, 'nodes_' + label + '_data.csv'), rows.join('\n') + '\n', 'utf8');
    writeFileSync(join(directory, 'nodes_' + label + '_cypher.csv'), 'create nodes\n', 'utf8');
  }
  const edgeLabels = [...new Set(graph.edges.map((edge) => edge.label))].sort();
  for (const label of edgeLabels) {
    const group = graph.edges.filter((edge) => edge.label === label);
    writeFileSync(join(directory, 'edges_' + label + '_header.csv'), ':START_ID,:END_ID,:TYPE\n', 'utf8');
    writeFileSync(join(directory, 'edges_' + label + '_data.csv'), group.map((edge) => [String(edge.srcId), String(edge.dstId), label].map(csvCell).join(',')).join('\n') + '\n', 'utf8');
    writeFileSync(join(directory, 'edges_' + label + '_cypher.csv'), 'create edges\n', 'utf8');
  }
}
function queryObject(flow, target) {
  const active = activeFor(target);
  const kind = active?.query?.kind;
  const queries = {
    calls: ['sink'],
    files: [],
    identifiers: ['source', 'value'],
    literals: ['1'],
    locals: ['value'],
    methods: ['main'],
    overlays: ${JSON.stringify([...OVERLAY_PREFIX].sort())},
    parameters: ['value'],
    typeDecls: ['main'],
    typeFullNames: []
  };
  if (kind === 'queryChange' || kind === 'all') queries.calls = ['other'];
  if (kind === 'unsorted') queries.calls = ['sink', 'other'];
  if (kind === 'extra') queries.extra = ['x'];
  if (kind === 'malformed') delete queries.typeDecls;
  const flowOn = flow === 'true';
  let flows = flowOn ? [['source', 'sink']] : [];
  if ((kind === 'flowChange' || kind === 'all') && flowOn) flows = [['sink', 'source']];
  if (kind === 'gapFlow' && !flowOn) flows = [['source', 'sink']];
  if (kind === 'noFlows') flows = [];
  return { version: 1, queries, flows };
}
function tapMutation() {
  if (ORACLE.modifyTracked === true) appendFileSync(resolve(HERE, '..', ORACLE.appendTrackedPath ?? 'tracked.txt'), 'changed\n', 'utf8');
  if (MUTATION.modifyProvider === true) appendFileSync(fileURLToPath(import.meta.url), '\n', 'utf8');
  if (MUTATION.modifyLauncher === true) {
    const leaf = process.platform === 'win32' ? 'c2cpg.bat' : 'c2cpg';
    const launcher = join(HERE, 'cli', leaf);
    if (existsSync(launcher)) appendFileSync(launcher, '\n', 'utf8');
  }
}
async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];
  const rest = args.slice(1);
  const parsed = flags(rest);
  if (subcommand === 'parse') {
    const target = fixtureId(parsed['--output']);
    const active = activeFor(target);
    if (active?.fail?.parse !== undefined) {
      if (active.fail.parse === 'hang') {
        applyFailure('hang');
        return;
      }
      if (haltForFailure(active.fail.parse)) return;
    }
    tapMutation();
    mkdirSync(dirname(resolve(parsed['--output'])), { recursive: true });
    writeFileSync(parsed['--output'], JSON.stringify({ language: parsed['--language'], preparation: parsed['--preparation'], input: parsed['--input'] }) + '\n', 'utf8');
  } else if (subcommand === 'export') {
    const target = fixtureId(parsed['--cpg']);
    const active = activeFor(target);
    const format = parsed['--format'];
    const failKind = format === 'graphson' ? active?.fail?.export : active?.fail?.serialization;
    if (failKind !== undefined) {
      if (failKind === 'hang') {
        applyFailure('hang');
        return;
      }
      if (haltForFailure(failKind)) return;
    }
    tapMutation();
    const output = resolve(parsed['--output']);
    mkdirSync(output, { recursive: true });
    const serializationKind = active?.serializationByFormat?.[format]?.kind ?? active?.serialization?.kind;
    if (format === 'graphson') {
      writeFileSync(join(output, 'export.json'), graphsonText(makeGraph(target, true)) + '\n', 'utf8');
    } else if (format === 'graphml') {
      const graph = makeGraph(target, false);
      if (serializationKind === 'graphmlChange') graph.vertices.find((vertex) => vertex.id === 4).properties.CODE = 'sourceAChanged()';
      writeFileSync(join(output, 'export.xml'), graphmlText(graph, serializationKind === 'graphmlMalformed'), 'utf8');
    } else if (format === 'neo4jcsv') {
      const graph = makeGraph(target, false);
      if (serializationKind === 'neo4jChange') graph.vertices.find((vertex) => vertex.id === 4).properties.CODE = 'sourceAChanged()';
      writeCsvFiles(output, graph, serializationKind === 'neo4jMalformed');
    } else {
      process.exit(1);
    }
  } else if (subcommand === 'query') {
    const target = fixtureId(parsed['--cpg']);
    const active = activeFor(target);
    if (active?.fail?.query !== undefined) {
      if (active.fail.query === 'hang') {
        applyFailure('hang');
        return;
      }
      if (haltForFailure(active.fail.query)) return;
    }
    tapMutation();
    const result = queryObject(parsed['--flow'], target);
    const kind = active?.query?.kind;
    mkdirSync(dirname(resolve(parsed['--output'])), { recursive: true });
    if (kind === 'duplicateJson') {
      writeFileSync(parsed['--output'], '{"version":1,"queries":' + JSON.stringify(result.queries) + ',"flows":' + JSON.stringify(result.flows) + ',"version":1}\n', 'utf8');
    } else if (kind === 'extraTop') {
      writeFileSync(parsed['--output'], JSON.stringify({ ...result, extra: true }) + '\n', 'utf8');
    } else {
      writeFileSync(parsed['--output'], JSON.stringify(result) + '\n', 'utf8');
    }
  } else {
    process.exit(2);
  }
}
void main();
`.replace('PREFIX_JSON', JSON.stringify(OVERLAY_PREFIX));
function launcherContent(binary, cliMutation) {
  const selected = cliMutation !== undefined && cliMutation.binary === binary;
  const exitCode = selected && cliMutation.exitCode !== undefined ? cliMutation.exitCode : 0;
  const stdout = selected && cliMutation.stdout !== undefined ? cliMutation.stdout : 'joern 4.0';
  const stderr = selected && cliMutation.stderr !== undefined ? cliMutation.stderr : '';
  if (process.platform === 'win32') {
    const lines = ['@echo off'];
    if (stdout !== '') lines.push(`echo ${stdout}`);
    if (stderr !== '') lines.push(`echo ${stderr} 1>&2`);
    lines.push(`exit /b ${exitCode}`);
    return `${lines.join('\r\n')}\r\n`;
  }
  return `#!/bin/sh\nprintf '%s\\n' '${stdout}'\n${stderr === '' ? '' : `printf '%s\\n' '${stderr}' 1>&2\n`}exit ${exitCode}\n`;
}
function writeLaunchers(directory, cliMutation) {
  mkdirSync(directory, { recursive: true });
  for (const entry of cliEntries()) {
    const name = process.platform === 'win32' ? `${entry.binary}.bat` : entry.binary;
    const path = join(directory, name);
    writeFileSync(path, launcherContent(entry.binary, cliMutation), 'utf8');
    if (process.platform !== 'win32') chmodSync(path, 0o755);
  }
}
function gitCommand(directory, args) {
  return runProcess('git', ['-c', 'core.autocrlf=false', '-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], {
    cwd: directory,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z'
    }
  });
}
function commitRepository(directory, message) {
  if (gitCommand(directory, ['init', '-q']).status !== 0) throw new Error('git init failed');
  if (gitCommand(directory, ['add', '-A']).status !== 0) throw new Error('git add failed');
  if (gitCommand(directory, ['commit', '-q', '-m', message]).status !== 0) throw new Error('git commit failed');
}
export function writeLiveRoot(directory) {
  copyRel(directory, [
    'guardrails/contracts/cpg-schema.json',
    'guardrails/contracts/behavior/config.json',
    'guardrails/contracts/behavior/cli.json',
    'guardrails/contracts/behavior/fixtures',
    'guardrails/contracts/behavior/snapshots',
    'guardrails/contracts/port/config.json',
    'guardrails/contracts/live-differential/config.json',
    'guardrails/contracts/live-differential/divergences.json'
  ]);
  const scriptPath = join(directory, 'guardrails/scripts/live-differential-scala-provider.mjs');
  mkdirSync(dirname(scriptPath), { recursive: true });
  writeFileSync(scriptPath, PROVIDER_SOURCE, 'utf8');
  const stageRoot = join(directory, 'joern-cli/target/universal/stage');
  writeLaunchers(join(stageRoot, 'bin'), undefined);
  writeFileSync(join(directory, 'tracked.txt'), 'base\n', 'utf8');
  return directory;
}
export function writeCandidateRepo(directory, mutation = {}, oracleBehavior = undefined) {
  mkdirSync(join(directory, 'bin/cli'), { recursive: true });
  writeFileSync(join(directory, 'bin/provider.mjs'), PROVIDER_SOURCE, 'utf8');
  writeJsonFile(join(directory, 'bin/mutation.json'), mutation);
  if (oracleBehavior !== undefined) writeJsonFile(join(directory, 'bin/oracle-behavior.json'), oracleBehavior);
  writeLaunchers(join(directory, 'bin/cli'), mutation.cli);
  commitRepository(directory, 'candidate');
  return directory;
}
export function initGitRoot(directory) {
  commitRepository(directory, 'base');
  return directory;
}
export function recordCandidateCommit(directory) {
  commitRepository(directory, 'change');
  return directory;
}
export function readJsonFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
const CONFIG_REL = 'guardrails/contracts/live-differential/config.json';
export function withTempDir(callback, prefix = 'live-differential-test-') {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  return Promise.resolve().then(() => callback(directory)).finally(() => rmSync(directory, { recursive: true, force: true }));
}
export function runOptions(candidateRepo, extra = {}) {
  return { candidateRepo, candidateCommand: 'bin/provider.mjs', candidateBinDir: 'bin/cli', ...extra };
}
export function makeRoot(base, name, fixtures, binaries) {
  const root = writeLiveRoot(join(base, name, 'oracle'));
  if (fixtures !== undefined) restrictFixtures(root, fixtures);
  if (binaries !== undefined) restrictCli(root, binaries);
  return root;
}
export async function runPair(base, fixtures, binaries, mutation, extra = {}, oracleBehavior = undefined) {
  const oracleRoot = makeRoot(base, 'run', fixtures, binaries);
  const candidateRepo = writeCandidateRepo(join(base, 'run', 'candidate'), mutation, oracleBehavior);
  const result = await runLiveDifferential(oracleRoot, runOptions(candidateRepo, extra));
  return { oracleRoot, candidateRepo, result };
}
export function mutateConfig(root, mutate) {
  const path = join(root, CONFIG_REL);
  const config = readJsonFile(path);
  mutate(config);
  writeJsonFile(path, config);
}
export function expectConfigViolation(root, baseline, mutate, expected, options = {}) {
  mutateConfig(root, mutate);
  const result = validateLiveDifferentialContract(root, options);
  assert.equal(result.violations.includes(expected), true, JSON.stringify(result.violations));
  writeFileSync(join(root, CONFIG_REL), baseline, 'utf8');
}
export function queryValue(calls = ['sink']) {
  return {
    version: 1,
    queries: {
      calls,
      files: [],
      identifiers: ['source', 'value'],
      literals: ['1'],
      locals: ['value'],
      methods: ['main'],
      overlays: [...OVERLAY_PREFIX].sort(),
      parameters: ['value'],
      typeDecls: ['main'],
      typeFullNames: []
    },
    flows: []
  };
}
export function writeFakeScalaTools(base) {
  const stageRoot = join(base, 'stage');
  const binDir = join(stageRoot, 'bin');
  mkdirSync(binDir, { recursive: true });
  const tool = [
    "import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
    "import { dirname, join } from 'node:path';",
    "const mode = process.argv[2]; const args = process.argv.slice(3);",
    "if (mode === 'parse') {",
    "  const output = args[args.indexOf('-o') + 1]; const language = args[args.indexOf('--language') + 1];",
    "  mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, JSON.stringify({ language, input: args[0], args }) + '\\n');",
    "} else if (mode === 'export') {",
    "  const output = args[args.indexOf('-o') + 1]; const format = args[args.indexOf('--format') + 1]; const repr = args[args.indexOf('--repr') + 1];",
    "  mkdirSync(output, { recursive: true });",
    "  writeFileSync(join(output, format === 'graphml' ? 'export.xml' : format === 'neo4jcsv' ? 'nodes_CALL_header.csv' : 'export.json'), JSON.stringify({ format, repr, args }) + '\\n');",
    "} else if (mode === 'joern') {",
    "  const script = args[args.indexOf('--script') + 1]; if (!existsSync(script) || !readFileSync(script, 'utf8').includes('DefaultSemantics')) process.exit(1);",
    "  const params = {}; for (let i = 0; i < args.length; i += 1) { if (args[i] === '--param') { const pair = args[i + 1]; const index = pair.indexOf('='); params[pair.slice(0, index)] = pair.slice(index + 1); i += 1; } }",
    "  const result = { version: 1, queries: { calls: ['sink'], files: [], identifiers: ['source', 'value'], literals: ['1'], locals: ['value'], methods: ['main'], overlays: " + JSON.stringify([...OVERLAY_PREFIX].sort()) + ", parameters: ['value'], typeDecls: ['main'], typeFullNames: [] }, flows: params.flow === 'true' ? [['source', 'sink']] : [], params };",
    "  writeFileSync(params.outFile, JSON.stringify(result) + '\\n');",
    "} else process.exit(2);"
  ].join('\n');
  writeFileSync(join(binDir, 'tool.mjs'), tool + '\n', 'utf8');
  const writeLauncher = (directory, nodeMode, name) => {
    mkdirSync(directory, { recursive: true });
    const launcherPath = join(directory, process.platform === 'win32' ? name + '.bat' : name);
    const content = process.platform === 'win32'
      ? '@echo off\r\nnode "%~dp0tool.mjs" ' + nodeMode + ' %*\r\n'
      : '#!/bin/sh\nexec node "$(dirname "$0")/tool.mjs" ' + nodeMode + ' "$@"\n';
    writeFileSync(launcherPath, content, 'utf8');
    if (process.platform !== 'win32') chmodSync(launcherPath, 0o755);
    return launcherPath;
  };
  writeLauncher(binDir, 'parse', 'joern-parse');
  writeLauncher(binDir, 'export', 'joern-export');
  writeLauncher(binDir, 'joern', 'joern');
  writeLauncher(binDir, 'parse', 'shadow');
  writeLauncher(stageRoot, 'parse', 'shadow');
  writeLauncher(stageRoot, 'parse', 'rootonly');
  writeLauncher(join(stageRoot, 'frontends', 'frontendonly', 'bin'), 'parse', 'frontendonly');
  return { stageRoot, binDir };
}
export async function runMissingLauncherCase(base) {
  const oracleRoot = makeRoot(base, 'missing-launcher-run', ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg']);
  const repo = writeCandidateRepo(join(base, 'missing-launcher'));
  unlinkSync(join(repo, 'bin/cli', process.platform === 'win32' ? 'c2cpg.bat' : 'c2cpg'));
  return runLiveDifferential(oracleRoot, runOptions(repo));
}

export async function runSpawnFailureCase(base) {
  const oracleRoot = makeRoot(base, 'spawn-run', ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg']);
  const repo = writeCandidateRepo(join(base, 'spawn'));
  writeFileSync(join(repo, 'bin/plain-provider'), 'not executable\n', 'utf8');
  recordCandidateCommit(repo);
  return runLiveDifferential(oracleRoot, runOptions(repo, { candidateCommand: 'bin/plain-provider' }));
}

export function writeLedger(root, entries) {
  writeJsonFile(join(root, 'guardrails/contracts/live-differential/divergences.json'), { version: 1, entries });
}
function encodeSampleValue(value) {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return { '@type': Number.isInteger(value) ? 'g:Int32' : 'g:Double', '@value': value };
  if (Array.isArray(value)) return { '@type': 'g:List', '@value': value.map((item) => encodeSampleValue(item)) };
  return value;
}
export function graphsonSample(options = {}) {
  const meta = { LANGUAGE: 'NEWC', OVERLAYS: options.overlay ? ['base'] : [...OVERLAY_PREFIX] };
  const sink = { CODE: 'sink(x)', NAME: 'sink', ORDER: 1 };
  const sourceA = {
    CODE: options.forbidden ? 'C:/tmp/bad' : 'sourceA()',
    NAME: options.defaultName ? '<empty>' : 'sourceA',
    ORDER: options.floatOrder ? 1.5 : 2
  };
  const sourceB = { CODE: 'sourceB()', NAME: 'sourceB', ORDER: 3 };
  const vertices = [
    { id: 1, label: 'META_DATA', properties: meta },
    { id: 2, label: 'CALL', properties: sink },
    { id: 3, label: 'CALL', properties: sink },
    { id: 4, label: 'CALL', properties: sourceA },
    { id: 5, label: 'CALL', properties: sourceB }
  ];
  if (options.duplicateId) vertices[2].id = 2;
  const edges = options.rewire
    ? [{ srcId: 4, dstId: 2, label: 'AST', property: null }, { srcId: 5, dstId: 3, label: 'CFG', property: null }, { srcId: 4, dstId: 2, label: 'CFG', property: null }]
    : [{ srcId: 4, dstId: 2, label: 'AST', property: null }, { srcId: 5, dstId: 2, label: 'CFG', property: null }, { srcId: 4, dstId: 3, label: 'CFG', property: null }];
  if (options.missingEndpoint) edges.push({ srcId: 1, dstId: 999, label: 'CFG', property: null });
  return {
    '@value': {
      vertices: vertices.map((vertex, vertexIndex) => ({
        id: { '@type': 'g:Int64', '@value': vertex.id },
        label: vertex.label,
        properties: Object.fromEntries(Object.keys(vertex.properties).sort().map((name) => [name, {
          id: { '@type': 'g:Int64', '@value': vertexIndex },
          '@value': options.unsupportedType && vertex.id === 4 && name === 'ORDER'
            ? { '@type': 'g:Unknown', '@value': 'x' }
            : options.listProperties && !Array.isArray(vertex.properties[name])
              ? { '@type': 'g:List', '@value': [encodeSampleValue(vertex.properties[name])] }
              : encodeSampleValue(vertex.properties[name]),
          '@type': 'g:VertexProperty'
        }])),
        '@type': 'g:Vertex'
      })),
      edges: edges.map((edge, edgeIndex) => ({
        id: { '@type': 'g:Int64', '@value': edgeIndex + 1 },
        label: edge.label,
        inV: { '@type': 'g:Int64', '@value': edge.dstId },
        outV: { '@type': 'g:Int64', '@value': edge.srcId },
        properties: {},
        '@type': 'g:Edge'
      }))
    },
    '@type': 'tinker:graph'
  };
}
export function graphmlSampleFiles() {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
    '<key id="labelV" for="node" attr.name="labelV" attr.type="string"></key>',
    '<key id="labelE" for="edge" attr.name="labelE" attr.type="string"></key>',
    '<key id="prop_LANGUAGE" for="node" attr.name="LANGUAGE" attr.type="string"></key>',
    '<key id="prop_CODE" for="node" attr.name="CODE" attr.type="string"></key>',
    '<key id="prop_NAME" for="node" attr.name="NAME" attr.type="string"></key>',
    '<key id="prop_ORDER" for="node" attr.name="ORDER" attr.type="int"></key>',
    '<key id="edge__REACHING_DEF__property" for="edge" attr.name="property" attr.type="string"></key>',
    '<graph id="G" edgedefault="directed">',
    '<node id="n1"><data key="labelV">META_DATA</data><data key="prop_LANGUAGE">NEWC</data></node>',
    '<node id="n2"><data key="labelV">CALL</data><data key="prop_CODE">sink(x)</data><data key="prop_NAME">sink</data><data key="prop_ORDER">1</data></node>',
    '<node id="n3"><data key="labelV">CALL</data><data key="prop_CODE">sink(x)</data><data key="prop_NAME">sink</data><data key="prop_ORDER">1</data></node>',
    '<node id="n4"><data key="labelV">CALL</data><data key="prop_CODE">sourceA()</data><data key="prop_NAME">&lt;empty&gt;</data><data key="prop_ORDER">2</data></node>',
    '<node id="n5"><data key="labelV">CALL</data><data key="prop_CODE">sourceB()</data><data key="prop_NAME">sourceB</data><data key="prop_ORDER">3</data></node>',
    '<edge id="e1" source="n4" target="n2"><data key="labelE">AST</data></edge>',
    '<edge id="e2" source="n4" target="n2"><data key="labelE">CFG</data></edge>',
    '<edge id="e3" source="n5" target="n3"><data key="labelE">CFG</data></edge>',
    '<edge id="e4" source="n4" target="n5"><data key="labelE">REACHING_DEF</data><data key="edge__REACHING_DEF__property"></data></edge>',
    '</graph></graphml>'
  ].join('\n') + '\n';
  return [{ path: 'export.xml', content: xml }];
}
export function neo4jSampleFiles() {
  return [
    { path: 'edges_AST_cypher.csv', content: 'create edges\n' },
    { path: 'edges_AST_data.csv', content: '4,2,AST\n' },
    { path: 'edges_AST_header.csv', content: ':START_ID,:END_ID,:TYPE\n' },
    { path: 'edges_CFG_cypher.csv', content: 'create edges\n' },
    { path: 'edges_CFG_data.csv', content: '4,2,CFG\n5,3,CFG\n' },
    { path: 'edges_CFG_header.csv', content: ':START_ID,:END_ID,:TYPE\n' },
    { path: 'edges_REACHING_DEF_cypher.csv', content: 'create edges\n' },
    { path: 'edges_REACHING_DEF_data.csv', content: '4,5,REACHING_DEF,\n' },
    { path: 'edges_REACHING_DEF_header.csv', content: ':START_ID,:END_ID,:TYPE,VARIABLE:string\n' },
    { path: 'nodes_CALL_cypher.csv', content: 'create nodes\n' },
    { path: 'nodes_CALL_data.csv', content: '2,CALL,,sink(x),sink,1\n3,CALL,,sink(x),sink,1\n4,CALL,,sourceA(),sourceA,2\n5,CALL,,sourceB(),sourceB,3\n' },
    { path: 'nodes_CALL_header.csv', content: ':ID,:LABEL,HASH,CODE:string,NAME:string,ORDER:int\n' },
    { path: 'nodes_META_DATA_cypher.csv', content: 'create nodes\n' },
    { path: 'nodes_META_DATA_data.csv', content: '1,META_DATA,NEWC,base;controlflow;typerel;callgraph;dataflowOss\n' },
    { path: 'nodes_META_DATA_header.csv', content: ':ID,:LABEL,LANGUAGE:string,OVERLAYS:string[]\n' }
  ];
}
export function writeProviderStub(root) {
  const scriptPath = join(root, 'guardrails/scripts/live-differential-scala-provider.mjs');
  mkdirSync(dirname(scriptPath), { recursive: true });
  writeFileSync(scriptPath, PROVIDER_SOURCE, 'utf8');
}
export function copyHarnessForCli(root) {
  copyRel(root, ['guardrails/scripts']);
  writeProviderStub(root);
}
export function restrictFixtures(root, ids) {
  const path = join(root, 'guardrails/contracts/behavior/config.json');
  const config = JSON.parse(readFileSync(path, 'utf8'));
  config.fixtures = config.fixtures.filter((fixture) => ids.includes(fixture.id));
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', 'utf8');
}
export function restrictCli(root, binaries) {
  const path = join(root, 'guardrails/contracts/behavior/cli.json');
  const contract = JSON.parse(readFileSync(path, 'utf8'));
  contract.entries = contract.entries.filter((entry) => binaries.includes(entry.binary));
  writeFileSync(path, JSON.stringify(contract, null, 2) + '\n', 'utf8');
}
