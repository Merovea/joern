import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import {
  cliMain,
  evaluateJUnit,
  fetchPinned,
  findJUnitReports,
  readJson,
  ROOT,
  runProcess,
  violationsToError
} from './lib.mjs';
import { checkInventory } from './check-inventory.mjs';
import { runSbtCommands } from './sbt-test.mjs';

function attrNumber(attrs, name) {
  const match = new RegExp(`${name}="(\\d+)"`).exec(attrs);
  return match === null ? 0 : Number(match[1]);
}

export function parseJacocoXml(xml) {
  const stack = [];
  const totals = {};
  const packages = [];
  const tagPattern = /<(\/?)([A-Za-z0-9_:-]+)([^>]*?)(\/?)>/g;
  let match = tagPattern.exec(xml);
  while (match !== null) {
    const closing = match[1] === '/';
    const tag = match[2];
    const attrs = match[3];
    const selfClosing = match[4] === '/';
    if (closing) {
      stack.pop();
    } else {
      if (tag === 'package') {
        const nameMatch = /name="([^"]*)"/.exec(attrs);
        packages.push({ name: nameMatch === null ? '' : nameMatch[1], counters: {} });
      }
      if (tag === 'counter') {
        const typeMatch = /type="([^"]*)"/.exec(attrs);
        if (typeMatch !== null) {
          const entry = { missed: attrNumber(attrs, 'missed'), covered: attrNumber(attrs, 'covered') };
          if (stack.length === 1) totals[typeMatch[1]] = entry;
          else if (stack.length === 2 && stack[1] === 'package' && packages.length > 0) packages[packages.length - 1].counters[typeMatch[1]] = entry;
        }
      }
      if (!selfClosing) stack.push(tag);
    }
    match = tagPattern.exec(xml);
  }
  if (totals.LINE === undefined && packages.length > 0) totals.LINE = sumCounter(packages, 'LINE');
  if (totals.BRANCH === undefined && packages.length > 0) totals.BRANCH = sumCounter(packages, 'BRANCH');
  return { totals, packages };
}

function sumCounter(packages, type) {
  let missed = 0;
  let covered = 0;
  for (const entry of packages) {
    const counter = entry.counters[type];
    if (counter === undefined) continue;
    missed += counter.missed;
    covered += counter.covered;
  }
  return { missed, covered };
}

function percentOf(counter) {
  if (counter === undefined) return null;
  const total = counter.missed + counter.covered;
  return total === 0 ? 100 : (counter.covered / total) * 100;
}

export function evaluateCoverage(overallXml, projectXmls, thresholds) {
  const violations = [];
  const coverage = thresholds.coverage ?? {};
  const overall = parseJacocoXml(overallXml);
  const line = percentOf(overall.totals.LINE);
  const branch = percentOf(overall.totals.BRANCH);
  if (line === null) violations.push('JaCoCo report missing LINE counter');
  else if (line < coverage.line) violations.push(`overall line coverage ${line.toFixed(1)} below floor ${coverage.line}`);
  if (branch === null) violations.push('JaCoCo report missing BRANCH counter');
  else if (branch < coverage.branch) violations.push(`overall branch coverage ${branch.toFixed(1)} below floor ${coverage.branch}`);
  const groups = {};
  for (const [id, floor] of Object.entries(coverage.groups ?? {})) {
    if (floor.minLine === 0) {
      if (typeof floor.reason !== 'string' || floor.reason.trim().split(/\s+/).length < 4) violations.push(`coverage group ${id} minLine 0 requires a written reason`);
      const xml = projectXmls?.[id];
      if (xml === undefined) {
        groups[id] = { line: null, floor: floor.minLine, reason: floor.reason ?? null };
        continue;
      }
      const parsed = parseJacocoXml(xml);
      const groupLine = percentOf(parsed.totals.LINE);
      groups[id] = { line: groupLine, floor: floor.minLine, reason: floor.reason ?? null };
      continue;
    }
    const xml = projectXmls?.[id];
    if (xml === undefined) {
      violations.push(`missing JaCoCo project report for ${id}`);
      groups[id] = { line: null, floor: floor.minLine, missing: true };
      continue;
    }
    const parsed = parseJacocoXml(xml);
    const groupLine = percentOf(parsed.totals.LINE);
    if (groupLine === null) violations.push(`JaCoCo project report for ${id} missing LINE counter`);
    else if (groupLine < floor.minLine) violations.push(`project ${id} line coverage ${groupLine.toFixed(1)} below floor ${floor.minLine}`);
    groups[id] = { line: groupLine, floor: floor.minLine };
  }
  return {
    violations,
    summary: {
      overall: { line, branch },
      floors: { line: coverage.line, branch: coverage.branch },
      groups
    }
  };
}

function hasClassFiles(target) {
  const stats = statSync(target);
  if (stats.isFile()) return zipContainsClassFile(target);
  const entries = readdirSync(target, { withFileTypes: true });
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.class')) return true;
    if (entry.isDirectory() && hasClassFiles(join(target, entry.name))) return true;
  }
  return false;
}

export function zipContainsClassFile(path) {
  const buffer = readFileSync(path);
  if (buffer.length < 22) return false;
  let end = buffer.length - 22;
  const minimum = Math.max(0, buffer.length - 65557);
  while (end >= minimum && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < minimum) return false;
  const totalEntries = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < totalEntries && offset + 46 <= buffer.length; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) return false;
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    if (offset + 46 + nameLength > buffer.length) return false;
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (name.endsWith('.class')) return true;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return false;
}

function outputNameMap(inventory) {
  const map = new Map();
  for (const project of inventory.projects ?? []) {
    if (project.kind !== 'sbt') continue;
    const path = project.providers?.scala?.path ?? '';
    const output = path.split('/').pop();
    if (output !== undefined && output !== '') map.set(output, project.id);
    map.set(project.id, project.id);
  }
  return map;
}

export function findProjectClassDirs(root, inventory) {
  const map = outputNameMap(inventory);
  const candidates = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isFile() && entry.name === 'classes.sbtdir.zip' && !full.includes('joern-build')) {
        candidates.push(full);
      } else if (stats.isDirectory()) {
        if (entry.name === 'classes' && !full.includes('joern-build')) {
          candidates.push(full);
        } else if (!['test-classes', 'joern-build', 'node_modules', '.git'].includes(entry.name)) {
          visit(full);
        }
      }
    }
  };
  const outJvm = join(root, 'target', 'out', 'jvm');
  if (existsSync(outJvm)) visit(outJvm);
  const grouped = new Map();
  for (const candidate of candidates) {
    if (!hasClassFiles(candidate)) continue;
    const relative = candidate.slice(root.length + 1).split(/[\\/]/);
    const scalaIndex = relative.findIndex((segment) => segment.startsWith('scala-'));
    const name = scalaIndex >= 0 ? relative[scalaIndex + 1] : relative[relative.length - 2];
    const projectId = map.get(name) ?? 'other';
    if (!grouped.has(projectId)) grouped.set(projectId, { directories: [], archives: [] });
    const entry = grouped.get(projectId);
    if (candidate.endsWith('.sbtdir.zip')) entry.archives.push(candidate);
    else entry.directories.push(candidate);
  }
  const found = new Map();
  for (const [projectId, entry] of grouped.entries()) {
    found.set(projectId, entry.directories.length > 0 ? entry.directories : entry.archives);
  }
  return found;
}

function jacocoReport(root, cliJar, execPath, classDirs, outputXml) {
  mkdirSync(dirname(outputXml), { recursive: true });
  const args = ['-jar', cliJar, 'report', execPath];
  for (const dir of classDirs) args.push('--classfiles', dir);
  args.push('--xml', outputXml);
  return runProcess('java', args, { cwd: root, timeoutMs: 300000 });
}

function collectSuiteStats(root) {
  const reports = findJUnitReports(root);
  const evaluated = evaluateJUnit(reports, { suites: {} });
  return Object.fromEntries([...evaluated.found.entries()].sort((left, right) => (left[0] < right[0] ? -1 : 1)));
}

export async function runCoverage(root = ROOT, options = {}) {
  const violations = [];
  const pin = readJson(root, 'guardrails/scripts/coverage/jacoco.json');
  const agentJar = await fetchPinned(pin.agent.url, pin.agent.sha256, join(root, 'guardrails', '.cache', 'jacoco', `agent-${pin.version}.jar`));
  const cliJar = await fetchPinned(pin.cli.url, pin.cli.sha256, join(root, 'guardrails', '.cache', 'jacoco', `cli-${pin.version}.jar`));
  const execPath = join(root, 'guardrails', '.cache', 'jacoco', 'jacoco.exec');
  if (existsSync(execPath)) rmSync(execPath);
  const env = { ...process.env, JOERN_JACOCO_AGENT: agentJar, JOERN_JACOCO_EXEC: execPath, CI: '1' };
  const tests = options.skipTests
    ? { status: 0, missing: false, timedOut: false, stdout: '', stderr: '' }
    : runSbtCommands(root, ['testFull'], { env, timeoutMs: 3600000 });
  const coverageDir = join(root, 'guardrails', 'reports', 'coverage');
  mkdirSync(coverageDir, { recursive: true });
  writeFileSync(join(coverageDir, 'sbt-testFull.log'), `${tests.stdout}\n${tests.stderr}`, 'utf8');
  if (tests.missing) violations.push('sbt command not found');
  else if (tests.timedOut) violations.push('sbt testFull timed out');
  else if (tests.status !== 0) {
    violations.push(`sbt testFull exited ${tests.status}`);
    process.stderr.write(`${tests.stdout}\n${tests.stderr}\n`);
  }
  if (!existsSync(execPath)) violations.push('missing JaCoCo exec file after testFull');
  if (violations.length > 0 && !options.measure) return { violations, summary: null };
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const projectDirs = findProjectClassDirs(root, inventory);
  const allDirs = [...projectDirs.values()].flat();
  const overallXmlPath = join(coverageDir, 'coverage.xml');
  const overallResult = jacocoReport(root, cliJar, execPath, allDirs, overallXmlPath);
  if (overallResult.status !== 0) violations.push(`jacoco overall report failed: ${overallResult.stderr.trim()}`);
  const overallXml = existsSync(overallXmlPath) ? readFileSync(overallXmlPath, 'utf8') : '';
  const projectXmls = {};
  for (const [projectId, dirs] of [...projectDirs.entries()].sort((left, right) => (left[0] < right[0] ? -1 : 1))) {
    const xmlPath = join(coverageDir, 'projects', `${projectId}.xml`);
    const result = jacocoReport(root, cliJar, execPath, dirs, xmlPath);
    if (result.status !== 0) {
      violations.push(`jacoco report for ${projectId} failed: ${result.stderr.trim()}`);
      continue;
    }
    projectXmls[projectId] = readFileSync(xmlPath, 'utf8');
  }
  const suiteStats = collectSuiteStats(root);
  if (options.measure) {
    const coverage = evaluateCoverage(overallXml, projectXmls, thresholds);
    const measure = {
      version: 1,
      measured: coverage.summary,
      thresholdsSuggestion: suggestFloors(coverage.summary),
      suites: suiteStats
    };
    mkdirSync(coverageDir, { recursive: true });
    writeFileSync(join(coverageDir, 'measure.json'), `${JSON.stringify(measure, null, 2)}\n`, 'utf8');
    return { violations, summary: measure };
  }
  const coverageResult = evaluateCoverage(overallXml, projectXmls, thresholds);
  violations.push(...coverageResult.violations);
  const results = checkInventory(root, { results: root });
  violations.push(...results.violations.map((entry) => `results: ${entry}`));
  const summary = {
    version: 1,
    overall: coverageResult.summary.overall,
    floors: coverageResult.summary.floors,
    groups: coverageResult.summary.groups
  };
  mkdirSync(coverageDir, { recursive: true });
  writeFileSync(join(coverageDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return { violations, summary };
}

function suggestFloors(summary) {
  const floorOf = (value) => (value === null ? null : Math.max(0, Math.floor(value * 10) / 10 - 2));
  const groups = {};
  for (const [id, group] of Object.entries(summary?.groups ?? {})) groups[id] = floorOf(group.line);
  return { overall: { line: floorOf(summary?.overall.line), branch: floorOf(summary?.overall.branch) }, groups };
}

cliMain(import.meta.url, async (args) => {
  if (args.includes('--check')) {
    const xmlPath = args[args.indexOf('--check') + 1];
    if (xmlPath === undefined) {
      process.stderr.write('usage: coverage.mjs --check <coverage.xml>\n');
      return 2;
    }
    const thresholds = readJson(ROOT, 'guardrails/thresholds.json');
    const result = evaluateCoverage(readFileSync(resolve(ROOT, xmlPath), 'utf8'), {}, { ...thresholds, coverage: { ...thresholds.coverage, groups: {} } });
    if (result.violations.length > 0) {
      process.stderr.write(`${violationsToError('coverage', result.violations).message}\n`);
      return 1;
    }
    process.stdout.write(`coverage: line ${result.summary.overall.line.toFixed(1)} branch ${result.summary.overall.branch.toFixed(1)}\n`);
    return 0;
  }
  const measure = args.includes('--measure');
  const result = await runCoverage(ROOT, { measure });
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('coverage', result.violations).message}\n`);
    return 1;
  }
  if (measure) {
    process.stdout.write(`coverage measured: overall line ${result.summary.measured.overall.line?.toFixed(1) ?? 'n/a'} branch ${result.summary.measured.overall.branch?.toFixed(1) ?? 'n/a'} suites ${Object.keys(result.summary.suites).length}\n`);
    return 0;
  }
  process.stdout.write(`coverage: overall line ${result.summary.overall.line.toFixed(1)} branch ${result.summary.overall.branch.toFixed(1)} groups ${Object.keys(result.summary.groups).length}\n`);
  return 0;
});
