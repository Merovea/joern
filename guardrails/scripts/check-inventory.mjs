import { resolve } from 'node:path';
import process from 'node:process';
import {
  cliMain,
  compareNumericFloors,
  countTestsInFile,
  escapeRegExp,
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
const FRONTEND_CATEGORIES = new Set(['source', 'bytecode', 'binary', 'framework']);
const BINARY_FRONTENDS = new Set(['ghidra2cpg']);
const FRAMEWORK_FRONTENDS = new Set(['x2cpg']);
const ABSOLUTE_INVENTORY_FLOORS = { minProjects: 24, minClosures: 20, minConcepts: 19, minBinaries: 21 };
const NODE_TEST_FILES_MIN = 19;
const NODE_TEST_CASES_ABSOLUTE_MIN = 102;
const NODE_TEST_PATTERN = /^\s*test\s*\(/gm;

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

function words(text) {
  return typeof text === 'string' ? text.trim().split(/\s+/).filter(Boolean).length : 0;
}

function stripViolations(entry) {
  return { covered: entry.covered, total: entry.total, uncovered: entry.uncovered };
}

export function projectCoverage(root, allFiles, inventory, thresholds) {
  const violations = [];
  const parsed = parseProjects(root);
  const projects = inventory.projects ?? [];
  const entries = new Map(projects.map((project) => [project.id, project]));
  const floorProjects = thresholds.inventory?.minProjects;
  if (!Number.isInteger(floorProjects) || floorProjects < ABSOLUTE_INVENTORY_FLOORS.minProjects) {
    violations.push(`thresholds.inventory.minProjects must be integer >= ${ABSOLUTE_INVENTORY_FLOORS.minProjects}`);
  } else if (parsed.size < floorProjects) {
    violations.push(`project/Projects.scala declared ${parsed.size} projects below floor ${floorProjects}`);
  }
  const uncovered = [];
  let covered = 0;
  for (const [id, path] of parsed) if (!entries.has(id)) violations.push(`inventory missing project ${id}`);
  for (const project of projects) {
    const id = project.id;
    if (!parsed.has(id)) {
      violations.push(`inventory has unknown project ${id}`);
      uncovered.push(id);
      continue;
    }
    const expectedKind = id === 'linterRulesInput' ? 'fixture' : 'sbt';
    let valid = project.kind === expectedKind;
    if (!valid) violations.push(`project ${id} kind must be ${expectedKind}`);
    const scala = project.providers?.scala;
    if (scala === undefined) {
      violations.push(`project ${id} missing providers.scala`);
      uncovered.push(id);
      continue;
    }
    if (scala.path !== parsed.get(id)) {
      violations.push(`project ${id} path ${scala.path} differs from Projects.scala ${parsed.get(id)}`);
      valid = false;
    }
    if (typeof scala.testGlob !== 'string' || scala.testGlob === '') {
      violations.push(`project ${id} testGlob missing`);
      valid = false;
    }
    if (project.kind === 'sbt') {
      const files = typeof scala.testGlob === 'string' ? testFilesForGlob(allFiles, scala.testGlob) : [];
      const cases = files.reduce((sum, rel) => sum + countTestsInFile(root, rel), 0);
      const floor = thresholds.testProjects?.[id];
      if (floor === undefined) {
        violations.push(`thresholds missing testProjects.${id}`);
        valid = false;
      }
      if (floor !== undefined) {
        if (!Number.isInteger(floor.minSuites) || floor.minSuites < 1 || !Number.isInteger(floor.minCases) || floor.minCases < 1) {
          violations.push(`thresholds.testProjects.${id} floors must be positive integers`);
          valid = false;
        }
        if (files.length < floor.minSuites) violations.push(`project ${id} suites ${files.length} below floor ${floor.minSuites}`);
        if (cases < floor.minCases) violations.push(`project ${id} cases ${cases} below floor ${floor.minCases}`);
        valid = valid && floor.minSuites >= 1 && floor.minCases >= 1 && files.length >= floor.minSuites && cases >= floor.minCases;
      }
    } else {
      const reason = thresholds.coverage?.groups?.[id]?.reason;
      if (words(reason) < 4) {
        violations.push(`fixture project ${id} requires a coverage group reason`);
        valid = false;
      }
    }
    if (valid) covered += 1;
    else uncovered.push(id);
  }
  return { violations, covered, total: projects.length, uncovered: uncovered.sort() };
}

export function testFileCoverage(root, allFiles, thresholds) {
  const violations = [];
  const actualFiles = allFiles.filter((rel) => rel.endsWith('Tests.scala'));
  const registered = thresholds.testFiles ?? {};
  let covered = 0;
  const uncovered = [];
  for (const rel of actualFiles) {
    const floor = registered[rel];
    const cases = countTestsInFile(root, rel);
    if (floor === undefined) {
      violations.push(`thresholds.testFiles missing ${rel}`);
      uncovered.push(rel);
      continue;
    }
    if (!Number.isInteger(floor.minCases) || floor.minCases < 0) violations.push(`${rel} floor minCases invalid`);
    if (floor.minCases === 0 && words(floor.reason) < 4) violations.push(`${rel} minCases 0 requires a written reason`);
    if (Number.isInteger(floor.minCases) && cases < floor.minCases) violations.push(`${rel} cases ${cases} below floor ${floor.minCases}`);
    const valid = Number.isInteger(floor.minCases) && floor.minCases >= 0 && cases >= floor.minCases && (floor.minCases > 0 || words(floor.reason) >= 4);
    if (valid && cases > 0) covered += 1;
    else uncovered.push(rel);
  }
  for (const rel of Object.keys(registered)) if (!actualFiles.includes(rel)) violations.push(`thresholds.testFiles entry gone: ${rel}`);
  return { violations, covered, total: actualFiles.length, uncovered: uncovered.sort() };
}

export function nodeTestCoverage(root, allFiles, thresholds) {
  const violations = [];
  const nodeFiles = allFiles.filter((rel) => /^guardrails\/scripts\/test\/.*\.test\.mjs$/.test(rel));
  const config = thresholds.guardrailTests ?? {};
  const files = config.files ?? {};
  if (!Number.isInteger(config.minFiles) || config.minFiles < NODE_TEST_FILES_MIN) violations.push(`guardrailTests.minFiles must be integer >= ${NODE_TEST_FILES_MIN}`);
  if (!Number.isInteger(config.minCases) || config.minCases < NODE_TEST_CASES_ABSOLUTE_MIN) violations.push(`guardrailTests.minCases must be integer >= ${NODE_TEST_CASES_ABSOLUTE_MIN}`);
  if (nodeFiles.length !== config.minFiles) violations.push(`guardrailTests.minFiles ${config.minFiles} differs from Node test files ${nodeFiles.length}`);
  let floorSum = 0;
  let covered = 0;
  const uncovered = [];
  for (const rel of nodeFiles) {
    const floor = files[rel];
    const cases = (readText(root, rel).match(NODE_TEST_PATTERN) ?? []).length;
    if (floor === undefined) {
      violations.push(`thresholds.guardrailTests.files missing ${rel}`);
      uncovered.push(rel);
      continue;
    }
    if (!Number.isInteger(floor.minCases) || floor.minCases < 1) {
      violations.push(`guardrailTests file ${rel} minCases must be positive integer`);
      uncovered.push(rel);
      continue;
    }
    floorSum += floor.minCases;
    if (cases !== floor.minCases) violations.push(`${rel} cases ${cases} differ from floor ${floor.minCases}`);
    if (cases === floor.minCases) covered += 1;
    else uncovered.push(rel);
  }
  for (const rel of Object.keys(files)) if (!nodeFiles.includes(rel)) violations.push(`thresholds.guardrailTests.files entry gone: ${rel}`);
  if (Number.isInteger(config.minCases) && config.minCases !== floorSum) violations.push(`guardrailTests.minCases ${config.minCases} must equal per-file floor sum ${floorSum}`);
  return { violations, covered, total: nodeFiles.length, uncovered: uncovered.sort() };
}

function splitScannerPath(rel, prefix) {
  const parts = rel.slice(prefix.length).split('/');
  const file = parts.pop().replace(/\.scala$/, '');
  return { packagePath: parts.join('/'), name: file };
}

const QUERY_TEST_ASSERTION = /\b(?:shouldBe|shouldEqual|should|assert)\b/;

function isQueryTestForScanner(root, testPath, scannerName) {
  if (countTestsInFile(root, testPath) === 0) return false;
  const source = readText(root, testPath);
  if (!QUERY_TEST_ASSERTION.test(source)) return false;
  const pattern = new RegExp(`extends\\s+[A-Za-z0-9_]*QueryTestSuite\\s*\\(\\s*${escapeRegExp(scannerName)}\\s*\\)`);
  return pattern.test(source);
}

function validateAliases(root, scanners, testFiles, aliases, violations) {
  const aliasMap = new Map();
  if (!Array.isArray(aliases)) {
    violations.push('querydb.aliases must be an array');
    return aliasMap;
  }
  for (const entry of aliases) {
    if (entry === null || typeof entry !== 'object' || typeof entry.scanner !== 'string' || !Array.isArray(entry.tests) || entry.tests.length === 0) {
      violations.push('invalid querydb alias entry');
      continue;
    }
    if (!scanners.includes(entry.scanner) || aliasMap.has(entry.scanner)) {
      violations.push(`querydb alias scanner invalid or duplicate: ${entry.scanner}`);
      continue;
    }
    const scanner = splitScannerPath(entry.scanner, 'querydb/src/main/scala/io/joern/scanners/');
    const validTests = [];
    for (const testPath of entry.tests) {
      if (!testFiles.includes(testPath)) {
        violations.push(`querydb alias test missing: ${testPath}`);
        continue;
      }
      const test = splitScannerPath(testPath, 'querydb/src/test/scala/io/joern/scanners/');
      if (test.packagePath !== scanner.packagePath) violations.push(`querydb alias test package mismatch: ${testPath}`);
      else if (countTestsInFile(root, testPath) === 0) violations.push(`querydb alias test has no cases: ${testPath}`);
      else if (!isQueryTestForScanner(root, testPath, scanner.name)) violations.push(`querydb alias test not wired to scanner ${scanner.name}: ${testPath}`);
      else validTests.push(testPath);
    }
    if (validTests.length > 0) aliasMap.set(entry.scanner, validTests);
  }
  return aliasMap;
}

export function querydbCoverage(root, allFiles, inventory, thresholds, options = {}) {
  const violations = [];
  const querydb = inventory.querydb ?? {};
  const scanners = allFiles
    .filter((rel) => rel.startsWith('querydb/src/main/scala/io/joern/scanners/') && rel.endsWith('.scala'))
    .filter((rel) => !FRAMEWORK_SCANNERS.has(rel.split('/').pop()))
    .sort();
  if (scanners.length < (thresholds.querydb?.minScanners ?? 0)) violations.push(`querydb scanners ${scanners.length} below floor ${thresholds.querydb?.minScanners}`);
  const testFiles = allFiles.filter((rel) => rel.startsWith('querydb/src/test/scala/io/joern/scanners/') && rel.endsWith('.scala'));
  if (testFiles.length < (thresholds.querydb?.minTests ?? 0)) violations.push(`querydb test files ${testFiles.length} below floor ${thresholds.querydb?.minTests}`);
  const testMap = new Map();
  for (const testPath of testFiles.filter((rel) => /Tests?\.scala$/.test(rel))) {
    const test = splitScannerPath(testPath, 'querydb/src/test/scala/io/joern/scanners/');
    const baseName = test.name.replace(/Tests?$/, '').toLowerCase();
    const key = `${test.packagePath}/${baseName}`;
    if (!testMap.has(key)) testMap.set(key, []);
    testMap.get(key).push(testPath);
  }
  const aliasMap = validateAliases(root, scanners, testFiles, querydb.aliases ?? [], violations);
  const untested = [];
  const matchedTests = new Set();
  for (const scanner of scanners) {
    const parts = splitScannerPath(scanner, 'querydb/src/main/scala/io/joern/scanners/');
    const shifts = testMap.get(`${parts.packagePath}/${parts.name.toLowerCase()}`) ?? [];
    const candidates = [...new Set([...shifts, ...(aliasMap.get(scanner) ?? [])])].filter((testPath) =>
      isQueryTestForScanner(root, testPath, parts.name)
    );
    for (const testPath of candidates) matchedTests.add(testPath);
    if (candidates.length === 0) untested.push(scanner);
  }
  if (options.results !== undefined) {
    for (const testPath of [...matchedTests].sort()) {
      const test = splitScannerPath(testPath, 'querydb/src/test/scala/io/joern/scanners/');
      const fqcn = `io.joern.scanners.${test.packagePath.replaceAll('/', '.')}.${test.name}`;
      const floor = thresholds.testExecuted?.suites?.[fqcn];
      if (floor === undefined) {
        violations.push(`querydb suite ${fqcn} missing testExecuted floor`);
        continue;
      }
      if (!Number.isInteger(floor.minTests) || floor.minTests <= 0) violations.push(`querydb suite ${fqcn} minTests must be positive`);
      if (!Number.isInteger(floor.maxSkipped) || floor.maxSkipped < 0) violations.push(`querydb suite ${fqcn} maxSkipped must be non-negative integer`);
    }
  }
  const known = querydb.knownUntested ?? [];
  const knownSet = new Set(known.map((entry) => entry.scanner));
  for (const scanner of untested) if (!knownSet.has(scanner)) violations.push(`querydb scanner has no test and no knownUntested entry: ${scanner}`);
  for (const entry of known) {
    if (typeof entry.reason !== 'string' || entry.reason.length < 8) violations.push(`querydb knownUntested ${entry.scanner} reason missing`);
    if (!untested.includes(entry.scanner)) violations.push(`querydb knownUntested ${entry.scanner} now has a test; prune the entry`);
  }
  return { violations, covered: scanners.length - untested.length, total: scanners.length, uncovered: untested.sort() };
}

export function discoverCliBinaries(allFiles) {
  const names = new Set();
  for (const rel of allFiles) {
    const match = /^joern-cli\/src\/universal\/([^/]+)$/.exec(rel);
    if (match === null || match[1].startsWith('.')) continue;
    const base = match[1].replace(/\.(?:bat|sh)$/, '');
    if (base === 'schema-extender') continue;
    names.add(base);
  }
  return [...names].sort();
}

function checkCliEvidence(root, allFiles, entry, thresholds, violations) {
  const files = allFiles.filter((rel) => matchesAny(rel, entry.evidenceGlobs ?? []));
  if (files.length < (thresholds.cli?.minEvidenceFilesPerBinary ?? 0)) violations.push(`cli binary ${entry.binary} evidence files ${files.length} below floor`);
  if (!files.some((rel) => readText(root, rel).includes(entry.evidenceToken))) violations.push(`cli binary ${entry.binary} evidence token ${entry.evidenceToken} not found`);
  return files.length >= (thresholds.cli?.minEvidenceFilesPerBinary ?? 0) && files.some((rel) => readText(root, rel).includes(entry.evidenceToken));
}

function checkCli(root, allFiles, inventory, thresholds, violations) {
  const cli = inventory.cli ?? [];
  const knownUncovered = inventory.cliKnownUncovered ?? [];
  const discovered = discoverCliBinaries(allFiles);
  const binaries = new Set();
  let covered = 0;
  for (const entry of cli) {
    if (typeof entry.binary !== 'string' || entry.binary === '' || binaries.has(entry.binary)) violations.push(`invalid or duplicate cli entry ${JSON.stringify(entry.binary)}`);
    binaries.add(entry.binary);
    if (checkCliEvidence(root, allFiles, entry, thresholds, violations)) covered += 1;
  }
  for (const entry of knownUncovered) {
    if (typeof entry.binary !== 'string' || typeof entry.reason !== 'string' || entry.reason.length < 8) violations.push('cliKnownUncovered entry missing binary/reason');
    if (binaries.has(entry.binary)) violations.push(`cli binary ${entry.binary} both covered and knownUncovered`);
    binaries.add(entry.binary);
  }
  for (const binary of discovered) if (!binaries.has(binary)) violations.push(`cli inventory missing binary ${binary}`);
  for (const binary of binaries) if (!discovered.includes(binary)) violations.push(`cli inventory has unknown binary ${binary}`);
  if (!Number.isInteger(thresholds.cli?.minBinaries) || thresholds.cli.minBinaries < ABSOLUTE_INVENTORY_FLOORS.minBinaries) {
    violations.push(`thresholds.cli.minBinaries must be integer >= ${ABSOLUTE_INVENTORY_FLOORS.minBinaries}`);
  } else if (covered < thresholds.cli.minBinaries) {
    violations.push(`covered CLI binaries ${covered} below floor ${thresholds.cli.minBinaries}`);
  }
}

export function closureCoverage(root, inventory, thresholds) {
  const violations = [];
  const closures = inventory.closures ?? [];
  const floor = thresholds.inventory?.minClosures;
  if (!Number.isInteger(floor) || floor < ABSOLUTE_INVENTORY_FLOORS.minClosures) {
    violations.push(`thresholds.inventory.minClosures must be integer >= ${ABSOLUTE_INVENTORY_FLOORS.minClosures}`);
  } else if (closures.length < floor) violations.push(`inventory closures ${closures.length} below floor ${floor}`);
  const identities = new Set();
  const uncovered = [];
  let covered = 0;
  for (const closure of closures) {
    const identity = `${closure.artifact}::${closure.check}`;
    let valid = true;
    if (identities.has(identity)) {
      violations.push(`duplicate closure identity ${identity}`);
      valid = false;
    }
    identities.add(identity);
    if (!fileExists(root, closure.artifact)) {
      violations.push(`closure ${identity} artifact missing: ${closure.artifact}`);
      valid = false;
    }
    if (!fileExists(root, closure.check)) {
      violations.push(`closure ${identity} check missing: ${closure.check}`);
      valid = false;
    }
    if (valid) covered += 1;
    else uncovered.push(identity);
  }
  return { violations, covered, total: closures.length, uncovered: uncovered.sort() };
}

function validateFrontends(root, parsed, inventory, violations) {
  const frontends = inventory.frontends ?? [];
  const ids = new Set();
  const expectedIds = [...parsed.keys()].filter((id) => parsed.get(id).startsWith('joern-cli/frontends/'));
  for (const frontend of frontends) {
    const id = frontend.id;
    if (typeof id !== 'string' || id === '' || ids.has(id)) violations.push(`invalid or duplicate frontend ${JSON.stringify(id)}`);
    ids.add(id);
    if (!FRONTEND_CATEGORIES.has(frontend.category)) violations.push(`frontend ${id} unknown category ${frontend.category}`);
    if (frontend.category === 'binary' && !BINARY_FRONTENDS.has(id)) violations.push(`frontend ${id} cannot use binary category`);
    if (frontend.category === 'framework' && !FRAMEWORK_FRONTENDS.has(id)) violations.push(`frontend ${id} cannot use framework category`);
    if (['source', 'bytecode'].includes(frontend.category) && (BINARY_FRONTENDS.has(id) || FRAMEWORK_FRONTENDS.has(id))) {
      violations.push(`frontend ${id} category must remain binary or framework`);
    }
  }
  for (const id of expectedIds) if (!ids.has(id)) violations.push(`inventory missing frontend ${id}`);
  for (const id of ids) if (!expectedIds.includes(id)) violations.push(`inventory has unknown frontend ${id}`);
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
      if (typeof group.reason !== 'string' || words(group.reason) < 4) violations.push(`coverage group ${id} minLine 0 requires a written reason`);
    } else if (typeof group.minLine !== 'number' || group.minLine < 0) violations.push(`coverage group ${id} minLine invalid`);
  }
}

function closureIdentity(entry) {
  return typeof entry === 'object' && entry !== null ? `${entry.artifact}::${entry.check}` : entry;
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
  const currentValues = new Set((current[key] ?? []).map((entry) => (key === 'closures' ? closureIdentity(entry) : typeof entry === 'object' && entry !== null ? entry[field] : entry)));
  for (const entry of previous[key] ?? []) {
    const value = key === 'closures' ? closureIdentity(entry) : typeof entry === 'object' && entry !== null ? entry[field] : entry;
    if (!currentValues.has(value)) violations.push(`${rel} removed ${key}.${value} against base`);
  }
}

function comparePortManifest(root, baseRef, violations) {
  const prefix = 'guardrails/contracts/port/config.json';
  const baseText = gitFileAt(root, baseRef, prefix); if (baseText === null) return;
  let previous, current;
  try { previous = JSON.parse(baseText); current = readJson(root, prefix); } catch { return; }
  const currentLayers = new Map((current.layers ?? []).map((layer) => [layer.id, layer]));
  for (const [id, oldLayer] of new Map((previous.layers ?? []).map((layer) => [layer.id, layer])).entries()) {
    const newLayer = currentLayers.get(id);
    if (newLayer === undefined) { violations.push(`${prefix} layer ${id} removed against base`); continue; }
    if (newLayer.validator !== oldLayer.validator) violations.push(`${prefix} layer ${id} validator changed against base`);
    if (JSON.stringify(newLayer.files ?? []) !== JSON.stringify(oldLayer.files ?? [])) violations.push(`${prefix} layer ${id} files changed against base`);
    for (const [key, oldFloor] of Object.entries(oldLayer.floors ?? {})) {
      if (!Object.hasOwn(newLayer.floors ?? {}, key)) violations.push(`${prefix} layer ${id} floor ${key} removed against base`);
      else if (typeof newLayer.floors[key] !== 'number' || typeof oldFloor !== 'number' || newLayer.floors[key] < oldFloor) violations.push(`${prefix} layer ${id} floor ${key} lowered from ${oldFloor} to ${newLayer.floors[key]}`);
    }
  }
  const newArtifacts = new Map((current.bundle?.artifacts ?? []).map((artifact) => [artifact.id, artifact]));
  for (const [id, oldArtifact] of new Map((previous.bundle?.artifacts ?? []).map((artifact) => [artifact.id, artifact])).entries()) {
    const newArtifact = newArtifacts.get(id);
    if (newArtifact === undefined) { violations.push(`${prefix} bundle artifact ${id} removed against base`); continue; }
    const fields = ['oracle', 'oracleKind', 'candidate', 'candidatePattern', 'media', 'transform'];
    if (fields.some((field) => JSON.stringify(oldArtifact[field] ?? null) !== JSON.stringify(newArtifact[field] ?? null))) violations.push(`${prefix} bundle artifact ${id} mapping changed against base`);
  }
  for (const key of ['neutralChecks', 'requiredDeepChecks', 'producerChecks']) {
    for (const value of previous.rustProvider?.[key] ?? []) if (!(current.rustProvider?.[key] ?? []).includes(value)) violations.push(`${prefix} rustProvider.${key} removed entry ${value} against base`);
  }
}

function compareDivergences(root, baseRef, violations) {
  const rel = 'guardrails/contracts/behavior/config.json';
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
  const oldEntries = new Map((previous.divergences ?? []).map((entry) => [entry.id, entry]));
  for (const entry of current.divergences ?? []) {
    const oldEntry = oldEntries.get(entry.id);
    if (oldEntry === undefined) {
      violations.push(`${rel} added divergence ${entry.id} against base`);
      continue;
    }
    const fields = ['expected', 'fixture', 'pointer', 'reason'];
    if (fields.some((field) => JSON.stringify(oldEntry[field] ?? null) !== JSON.stringify(entry[field] ?? null))) {
      violations.push(`${rel} changed divergence ${entry.id} against base`);
    }
  }
}

function compareFrontendCategories(root, baseRef, inventory, violations) {
  const baseText = gitFileAt(root, baseRef, 'guardrails/inventory.json');
  if (baseText === null) return;
  let previous;
  try {
    previous = JSON.parse(baseText);
  } catch {
    return;
  }
  const current = new Map((inventory.frontends ?? []).map((entry) => [entry.id, entry.category]));
  for (const frontend of previous.frontends ?? []) {
    if (current.has(frontend.id) && current.get(frontend.id) !== frontend.category) {
      violations.push(`guardrails/inventory.json changed frontends.${frontend.id}.category from ${frontend.category} to ${current.get(frontend.id)} against base`);
    }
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

function compareZeroTestFiles(previous, current, violations) {
  const previousZero = new Set(Object.entries(previous.testFiles ?? {}).filter(([, floor]) => floor.minCases === 0).map(([rel]) => rel));
  for (const [rel, floor] of Object.entries(current.testFiles ?? {})) {
    if (floor.minCases === 0 && !previousZero.has(rel)) violations.push(`thresholds.testFiles added zero-case entry ${rel} against base`);
  }
}

function checkRatchet(root, baseRef, thresholds, inventory, violations) {
  if (baseRef === undefined || baseRef === null || baseRef === '') return;
  if (!gitRefExists(root, baseRef)) {
    violations.push(`base ref ${baseRef} is not available`);
    return;
  }
  const baseText = gitFileAt(root, baseRef, 'guardrails/thresholds.json');
  if (baseText !== null) {
    let previous;
    try {
      previous = JSON.parse(baseText);
    } catch {
      violations.push('base thresholds.json is not valid JSON');
    }
    if (previous !== undefined) {
      for (const key of ['testProjects', 'testFiles', 'guardrailTests', 'ontology', 'inventory', 'querydb', 'cli', 'coverage', 'fuzz', 'dst', 'model', 'coverageScore']) {
        if (previous[key] !== undefined && thresholds[key] !== undefined) compareNumericFloors(previous[key], thresholds[key], `thresholds.${key}`, violations);
      }
      compareExecutedSuites(previous.testExecuted?.suites ?? {}, thresholds.testExecuted?.suites ?? {}, violations);
      compareZeroTestFiles(previous, thresholds, violations);
    }
  }
  compareFrontendCategories(root, baseRef, inventory, violations);
  compareKnown(root, baseRef, 'guardrails/inventory.json', 'querydb', 'knownUntested', 'scanner', violations);
  compareKnown(root, baseRef, 'guardrails/inventory.json', 'cliKnownUncovered', null, 'binary', violations);
  compareRemoved(root, baseRef, 'guardrails/inventory.json', 'frontends', 'id', violations);
  compareRemoved(root, baseRef, 'guardrails/inventory.json', 'closures', 'artifact', violations);
  compareRemoved(root, baseRef, 'guardrails/ontology.json', 'concepts', 'id', violations);
  compareRemoved(root, baseRef, 'guardrails/policy.json', 'privatePathPrefixes', null, violations);
  compareRemoved(root, baseRef, 'slopbuster.config.json', 'ignore', null, violations);
  comparePortManifest(root, baseRef, violations);
  compareDivergences(root, baseRef, violations);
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
  const newSet = new Set(newList.map((entry) => entry[field]));
  for (const entry of newList) {
    if (oldSet.has(entry[field])) continue;
    const replaces = typeof entry === 'object' && entry !== null ? entry.replaces : undefined;
    if (newList.length > oldList.length || typeof replaces !== 'string' || !oldSet.has(replaces) || newSet.has(replaces)) {
      violations.push(`${rel} added ${key}.${entry[field]} against base`);
    }
  }
}

function checkTestFilesAndExecuted(root, thresholds, options, violations) {
  if (options.results !== undefined) {
    const reportRoot = resolve(root, options.results === true ? '.' : options.results);
    const reports = findJUnitReports(reportRoot);
    if (reports.length === 0) violations.push('no JUnit reports found for --results');
    violations.push(...evaluateJUnit(reports, thresholds.testExecuted ?? {}).violations);
  }
}

export function checkInventory(root = ROOT, options = {}) {
  const violations = [];
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const allFiles = walkFiles(root);
  if (inventory.version !== 1) violations.push('inventory version must be 1');
  if (thresholds.version !== 1) violations.push('thresholds version must be 1');
  const parsed = parseProjects(root);
  const projects = projectCoverage(root, allFiles, inventory, thresholds);
  const testFiles = testFileCoverage(root, allFiles, thresholds);
  const guardrailTests = nodeTestCoverage(root, allFiles, thresholds);
  const querydbScanners = querydbCoverage(root, allFiles, inventory, thresholds, options);
  const closures = closureCoverage(root, inventory, thresholds);
  violations.push(...projects.violations, ...testFiles.violations, ...guardrailTests.violations, ...querydbScanners.violations, ...closures.violations);
  validateFrontends(root, parsed, inventory, violations);
  checkCli(root, allFiles, inventory, thresholds, violations);
  checkTestFilesAndExecuted(root, thresholds, options, violations);
  const ontology = readJson(root, 'guardrails/ontology.json');
  if (!Number.isInteger(thresholds.ontology?.minConcepts) || thresholds.ontology.minConcepts < ABSOLUTE_INVENTORY_FLOORS.minConcepts) {
    violations.push(`thresholds.ontology.minConcepts must be integer >= ${ABSOLUTE_INVENTORY_FLOORS.minConcepts}`);
  }
  if ((ontology.concepts?.length ?? 0) < (thresholds.ontology?.minConcepts ?? 0)) violations.push('ontology concepts below floor');
  checkCoverageFloors(inventory, thresholds, violations);
  checkRatchet(root, options.baseRef, thresholds, inventory, violations);
  return {
    violations,
    coverage: {
      projects: stripViolations(projects),
      testFiles: stripViolations(testFiles),
      guardrailTests: stripViolations(guardrailTests),
      querydbScanners: stripViolations(querydbScanners),
      closures: stripViolations(closures)
    }
  };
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
