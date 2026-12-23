import { resolve } from 'node:path';
import process from 'node:process';
import {
  cliMain,
  compareNumericFloors,
  countTestCases,
  countTestsInFile,
  evaluateJUnit,
  fileExists,
  findJUnitReports,
  gitFileAt,
  gitRefExists,
  globToRegExp,
  matchesAny,
  readJson,
  readText,
  ROOT,
  violationsToError,
  walkFiles
} from './lib.mjs';

const FRAMEWORK_SCANNERS = new Set(['Crew.scala', 'QueryTags.scala', 'QueryLangExtensions.scala']);
const CLI_BINARIES = [
  'joern', 'joern-parse', 'joern-export', 'joern-flow', 'joern-slice', 'joern-vectors', 'joern-scan',
  'joern-cpg2scpg', 'c2cpg', 'abap2cpg', 'csharpsrc2cpg', 'ghidra2cpg', 'gosrc2cpg', 'javasrc2cpg',
  'jimple2cpg', 'jssrc2cpg', 'kotlin2cpg', 'php2cpg', 'pysrc2cpg', 'rubysrc2cpg', 'rust2cpg',
  'swiftsrc2cpg'
];

export function parseProjects(root) {
  const text = readText(root, 'project/Projects.scala');
  const projects = new Map();
  for (const match of text.matchAll(/lazy val (\w+)\s*=\s*project\.in\(file\("([^"]+)"\)\)/g)) {
    projects.set(match[1], match[2]);
  }
  for (const match of text.matchAll(/lazy val (\w+)\s*=\s*project\.in\(frontendsRoot\s*\/\s*"([^"]+)"\)/g)) {
    projects.set(match[1], `joern-cli/frontends/${match[2]}`);
  }
  return projects;
}

function testFilesForGlob(allFiles, glob) {
  const regex = globToRegExp(glob);
  return allFiles.filter((rel) => regex.test(rel));
}

function checkProjects(root, allFiles, inventory, thresholds, violations) {
  const parsed = parseProjects(root);
  if (parsed.size !== 24) violations.push(`project/Projects.scala declared ${parsed.size} projects, expected 24`);
  const entries = new Map((inventory.projects ?? []).map((project) => [project.id, project]));
  for (const [id, path] of parsed) {
    const entry = entries.get(id);
    if (entry === undefined) {
      violations.push(`inventory missing project ${id}`);
      continue;
    }
    const expectedKind = id === 'linterRulesInput' ? 'fixture' : 'sbt';
    if (entry.kind !== expectedKind) violations.push(`project ${id} kind must be ${expectedKind}`);
    const scala = entry.providers?.scala;
    if (scala === undefined) {
      violations.push(`project ${id} missing providers.scala`);
      continue;
    }
    if (scala.path !== path) violations.push(`project ${id} path ${scala.path} differs from Projects.scala ${path}`);
    if (typeof scala.testGlob !== 'string' || scala.testGlob === '') violations.push(`project ${id} testGlob missing`);
    if (entry.kind === 'sbt') {
      const files = testFilesForGlob(allFiles, scala.testGlob);
      const cases = files.reduce((sum, rel) => sum + countTestsInFile(root, rel), 0);
      const floor = thresholds.testProjects?.[id];
      if (floor === undefined) violations.push(`thresholds missing testProjects.${id}`);
      else {
        if (files.length < floor.minSuites) violations.push(`project ${id} suites ${files.length} below floor ${floor.minSuites}`);
        if (cases < floor.minCases) violations.push(`project ${id} cases ${cases} below floor ${floor.minCases}`);
      }
    }
  }
  for (const id of entries.keys()) if (!parsed.has(id)) violations.push(`inventory has unknown project ${id}`);
}

function checkTestFilesAndExecuted(root, allFiles, thresholds, options, violations) {
  const actualFiles = allFiles.filter((rel) => rel.endsWith('Tests.scala'));
  const registered = thresholds.testFiles ?? {};
  for (const rel of actualFiles) {
    const floor = registered[rel];
    if (floor === undefined) {
      violations.push(`thresholds.testFiles missing ${rel}`);
      continue;
    }
    const cases = countTestsInFile(root, rel);
    if (cases < floor.minCases) violations.push(`${rel} cases ${cases} below floor ${floor.minCases}`);
  }
  for (const rel of Object.keys(registered)) if (!actualFiles.includes(rel)) violations.push(`thresholds.testFiles entry gone: ${rel}`);
  const nodeFiles = allFiles.filter((rel) => /^guardrails\/scripts\/test\/.*\.test\.mjs$/.test(rel));
  const nodeCases = nodeFiles.reduce((sum, rel) => sum + ((readText(root, rel).match(/\btest\s*\(/g) ?? []).length), 0);
  const nodeFloor = thresholds.guardrailTests?.minCases ?? 0;
  if (nodeCases < nodeFloor) violations.push(`guardrail Node test cases ${nodeCases} below floor ${nodeFloor}`);
  if (options.results !== undefined) {
    const reportRoot = resolve(root, options.results === true ? '.' : options.results);
    const reports = findJUnitReports(reportRoot);
    if (reports.length === 0) violations.push('no JUnit reports found for --results');
    const result = evaluateJUnit(reports, thresholds.testExecuted ?? {});
    violations.push(...result.violations);
  }
}

function checkQuerydb(root, allFiles, inventory, thresholds, violations) {
  const querydb = inventory.querydb ?? {};
  const scanners = allFiles
    .filter((rel) => rel.startsWith('querydb/src/main/scala/io/joern/scanners/') && rel.endsWith('.scala'))
    .filter((rel) => !FRAMEWORK_SCANNERS.has(rel.split('/').pop()));
  if (scanners.length < (thresholds.querydb?.minScanners ?? 0)) violations.push(`querydb scanners ${scanners.length} below floor ${thresholds.querydb?.minScanners}`);
  const testFiles = allFiles.filter((rel) => rel.startsWith('querydb/src/test/scala/io/joern/scanners/') && rel.endsWith('.scala'));
  if (testFiles.length < (thresholds.querydb?.minTests ?? 0)) violations.push(`querydb test files ${testFiles.length} below floor ${thresholds.querydb?.minTests}`);
  const testNames = testFiles.map((rel) => rel.split('/').pop().replace(/Tests?\.scala$/, '').replace(/\.scala$/, ''));
  const untested = [];
  for (const scanner of scanners) {
    const base = scanner.split('/').pop().replace(/\.scala$/, '');
    const covered = testNames.some((name) => name.includes(base) || base.includes(name));
    if (!covered) untested.push(scanner);
  }
  const known = querydb.knownUntested ?? [];
  const knownSet = new Set(known.map((entry) => entry.scanner));
  for (const scanner of untested) {
    if (!knownSet.has(scanner)) violations.push(`querydb scanner has no test and no knownUntested entry: ${scanner}`);
  }
  for (const entry of known) {
    if (typeof entry.reason !== 'string' || entry.reason.length < 8) violations.push(`querydb knownUntested ${entry.scanner} reason missing`);
    if (!untested.includes(entry.scanner)) violations.push(`querydb knownUntested ${entry.scanner} now has a test; prune the entry`);
  }
}

function checkCli(root, allFiles, inventory, thresholds, violations) {
  const cli = inventory.cli ?? [];
  const knownUncovered = inventory.cliKnownUncovered ?? [];
  const binaries = new Set();
  let covered = 0;
  for (const entry of cli) {
    if (typeof entry.binary !== 'string' || entry.binary === '' || binaries.has(entry.binary)) violations.push(`invalid or duplicate cli entry ${JSON.stringify(entry.binary)}`);
    binaries.add(entry.binary);
    const files = allFiles.filter((rel) => matchesAny(rel, entry.evidenceGlobs ?? []));
    if (files.length < (thresholds.cli?.minEvidenceFilesPerBinary ?? 0)) violations.push(`cli binary ${entry.binary} evidence files ${files.length} below floor`);
    if (!files.some((rel) => readText(root, rel).includes(entry.evidenceToken))) violations.push(`cli binary ${entry.binary} evidence token ${entry.evidenceToken} not found`);
    covered += 1;
  }
  for (const entry of knownUncovered) {
    if (typeof entry.binary !== 'string' || typeof entry.reason !== 'string' || entry.reason.length < 8) violations.push('cliKnownUncovered entry missing binary/reason');
    if (binaries.has(entry.binary)) violations.push(`cli binary ${entry.binary} both covered and knownUncovered`);
  }
  for (const binary of CLI_BINARIES) {
    if (!binaries.has(binary) && !knownUncovered.some((entry) => entry.binary === binary)) violations.push(`cli inventory missing binary ${binary}`);
  }
  if (covered < (thresholds.cli?.minBinaries ?? 0)) violations.push(`covered CLI binaries ${covered} below floor ${thresholds.cli?.minBinaries}`);
}

function checkClosuresAndOntology(root, inventory, thresholds, violations) {
  const closures = inventory.closures ?? [];
  if (closures.length < (thresholds.inventory?.minClosures ?? 0)) violations.push(`inventory closures ${closures.length} below floor ${thresholds.inventory?.minClosures}`);
  for (const closure of closures) {
    if (!fileExists(root, closure.artifact)) violations.push(`closure artifact missing: ${closure.artifact}`);
    if (!fileExists(root, closure.check)) violations.push(`closure check missing: ${closure.check}`);
  }
  const ontology = readJson(root, 'guardrails/ontology.json');
  if ((ontology.concepts?.length ?? 0) < (thresholds.ontology?.minConcepts ?? 0)) violations.push('ontology concepts below floor');
}

function checkCoverageFloors(inventory, thresholds, violations) {
  const groups = thresholds.coverage?.groups ?? {};
  const projectIds = (inventory.projects ?? []).map((project) => project.id);
  for (const project of inventory.projects ?? []) {
    if (groups[project.id] === undefined) violations.push(`thresholds.coverage.groups missing project ${project.id}`);
  }
  if (groups.other === undefined) violations.push('thresholds.coverage.groups missing other');
  for (const [id, group] of Object.entries(groups)) {
    if (id !== 'other' && !projectIds.includes(id)) violations.push(`thresholds.coverage.groups unknown project ${id}`);
    if (group === null || typeof group !== 'object' || Array.isArray(group)) {
      violations.push(`coverage group ${id} invalid`);
      continue;
    }
    if (group.minLine === 0) {
      if (typeof group.reason !== 'string' || group.reason.trim().split(/\s+/).length < 4) {
        violations.push(`coverage group ${id} minLine 0 requires a written reason`);
      }
    } else if (typeof group.minLine !== 'number' || group.minLine < 0) {
      violations.push(`coverage group ${id} minLine invalid`);
    }
  }
}

function checkRatchet(root, baseRef, thresholds, violations) {
  if (baseRef === undefined || baseRef === null || baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`base ref ${baseRef} is not available`);
    return;
  }
  const baseText = gitFileAt(root, baseRef, 'guardrails/thresholds.json');
  if (baseText === null) return;
  let previous;
  try {
    previous = JSON.parse(baseText);
  } catch {
    violations.push('base thresholds.json is not valid JSON');
    return;
  }
  for (const key of ['testProjects', 'testFiles', 'guardrailTests', 'ontology', 'inventory', 'querydb', 'cli', 'coverage', 'fuzz', 'dst']) {
    if (previous[key] !== undefined && thresholds[key] !== undefined) compareNumericFloors(previous[key], thresholds[key], `thresholds.${key}`, violations);
  }
  compareExecutedSuites(previous.testExecuted?.suites ?? {}, thresholds.testExecuted?.suites ?? {}, violations);
  compareKnown(root, baseRef, 'guardrails/inventory.json', 'querydb', 'knownUntested', 'scanner', violations);
  compareKnown(root, baseRef, 'guardrails/inventory.json', 'cliKnownUncovered', null, 'binary', violations);
  compareRemoved(root, baseRef, 'guardrails/inventory.json', 'frontends', 'id', violations);
  compareRemoved(root, baseRef, 'guardrails/inventory.json', 'closures', 'artifact', violations);
  compareRemoved(root, baseRef, 'guardrails/ontology.json', 'concepts', 'id', violations);
}

function compareRemoved(root, baseRef, rel, key, field, violations) {
  const baseText = gitFileAt(root, baseRef, rel);
  if (baseText === null) return;
  let previous;
  let current;
  try {
    previous = JSON.parse(baseText);
    current = readJson(root, rel);
  } catch {
    return;
  }
  const currentValues = new Set((current[key] ?? []).map((entry) => (typeof entry === 'object' && entry !== null ? entry[field] : entry)));
  for (const entry of previous[key] ?? []) {
    const value = typeof entry === 'object' && entry !== null ? entry[field] : entry;
    if (!currentValues.has(value)) violations.push(`${rel} removed ${key}.${value} against base`);
  }
}

function compareExecutedSuites(previous, current, violations) {
  for (const [suite, floor] of Object.entries(previous)) {
    const next = current[suite];
    if (next === undefined) {
      violations.push(`thresholds.testExecuted suite removed: ${suite}`);
      continue;
    }
    if (next.minTests < floor.minTests) violations.push(`thresholds.testExecuted.${suite}.minTests lowered`);
    if (next.maxSkipped > floor.maxSkipped) violations.push(`thresholds.testExecuted.${suite}.maxSkipped loosened`);
  }
}

function compareKnown(root, baseRef, rel, key, nested, field, violations) {
  const baseText = gitFileAt(root, baseRef, rel);
  if (baseText === null) return;
  let previous;
  let current;
  try {
    previous = JSON.parse(baseText);
    current = readJson(root, rel);
  } catch {
    return;
  }
  const oldList = nested === null ? previous[key] ?? [] : previous[key]?.[nested] ?? [];
  const newList = nested === null ? current[key] ?? [] : current[key]?.[nested] ?? [];
  const oldSet = new Set(oldList.map((entry) => entry[field]));
  for (const entry of newList) {
    if (!oldSet.has(entry[field])) violations.push(`${rel} added ${key}.${entry[field]} against base`);
  }
}

export function checkInventory(root = ROOT, options = {}) {
  const violations = [];
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const allFiles = walkFiles(root);
  if (inventory.version !== 1) violations.push('inventory version must be 1');
  if (thresholds.version !== 1) violations.push('thresholds version must be 1');
  checkProjects(root, allFiles, inventory, thresholds, violations);
  checkTestFilesAndExecuted(root, allFiles, thresholds, options, violations);
  checkQuerydb(root, allFiles, inventory, thresholds, violations);
  checkCli(root, allFiles, inventory, thresholds, violations);
  checkClosuresAndOntology(root, inventory, thresholds, violations);
  checkCoverageFloors(inventory, thresholds, violations);
  checkRatchet(root, options.baseRef, thresholds, violations);
  return { violations };
}

cliMain(import.meta.url, (args) => {
  const options = {};
  if (args.includes('--results')) options.results = args[args.indexOf('--results') + 1] ?? '.';
  if (args.includes('--base-ref')) options.baseRef = args[args.indexOf('--base-ref') + 1];
  else if (process.env.GUARDRAILS_BASE_REF) options.baseRef = process.env.GUARDRAILS_BASE_REF;
  const result = checkInventory(ROOT, options);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-inventory', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('inventory: projects, test files, querydb, CLI, closures and floors valid\n');
  return 0;
});
