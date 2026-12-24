import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runProcess, walkFiles } from '../lib.mjs';
import { checkInventory, closureCoverage, discoverCliBinaries, nodeTestCoverage, projectCoverage, querydbCoverage, testFileCoverage } from '../check-inventory.mjs';
import { copyRel, withTemp } from './helpers.mjs';

test('checkInventory passes against the repository floors', () => {
  assert.deepEqual(checkInventory(ROOT).violations, []);
});

test('checkInventory rejects missing project suites and test files in a sparse tree', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const result = checkInventory(directory);
    assert.equal(result.violations.some((item) => item.includes('project joerncli suites 0 below floor')), true);
    assert.equal(result.violations.some((item) => item.includes('thresholds.testFiles entry gone')), true);
    assert.equal(result.violations.some((item) => item.includes('missing governance file')), false);
    assert.equal(new Set(result.violations).size, result.violations.length);
  });
});

test('checkInventory rejects a missing test file entry in thresholds', () => {
  withTemp((directory) => {
    copyRel(directory, [
      'guardrails/inventory.json',
      'guardrails/thresholds.json',
      'guardrails/ontology.json',
      'project/Projects.scala',
      'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/OverlaysTests.scala'
    ]);
    const result = checkInventory(directory);
    assert.equal(result.violations.some((item) => item.includes('thresholds.testFiles entry gone:')), true);
  });
});

test('checkInventory base-ref ratchet rejects a lowered project floor', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.testProjects.joerncli.minSuites = 1;
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('thresholds.testProjects.joerncli.minSuites lowered from 7 to 1'), true);
  });
});

test('checkInventory ratchet rejects newly added debt and allows pruning', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.querydb.knownUntested.push({ scanner: 'querydb/src/main/scala/io/joern/scanners/c/NewScanner.scala', reason: 'Not yet covered by a scanner test.' });
    inventory.cliKnownUncovered.push({ binary: 'joern-unknown', reason: 'Temporary uncovered binary entry.' });
    inventory.querydb.knownUntested = inventory.querydb.knownUntested.filter((entry) => !entry.scanner.endsWith('/java/DangerousFunctions.scala'));
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('guardrails/inventory.json added querydb.querydb/src/main/scala/io/joern/scanners/c/NewScanner.scala against base'), true);
    assert.equal(result.violations.includes('guardrails/inventory.json added cliKnownUncovered.joern-unknown against base'), true);
    assert.equal(result.violations.some((item) => item.includes('removed cliKnownUncovered')), false);
  });
});

test('checkInventory debt ratchet allows an explicit one-for-one replacement', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    const replaced = 'querydb/src/main/scala/io/joern/scanners/php/TwigTemplateInjection.scala';
    const added = 'querydb/src/main/scala/io/joern/scanners/php/NewScanner.scala';
    inventory.querydb.knownUntested = inventory.querydb.knownUntested.map((entry) =>
      entry.scanner === replaced ? { scanner: added, reason: 'Explicit replacement debt entry with a written reason.', replaces: replaced } : entry
    );
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.some((item) => item.includes(`added querydb.querydb/${added} against base`)), false);
  });
});

test('checkInventory rejects missing coverage groups, missing reasons and unavailable base refs', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    delete thresholds.coverage.groups.c2cpg;
    delete thresholds.coverage.groups.other;
    thresholds.coverage.groups.integrationTests = { minLine: 0 };
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'missing-ref' });
    assert.equal(result.violations.includes('thresholds.coverage.groups missing project c2cpg'), true);
    assert.equal(result.violations.includes('thresholds.coverage.groups missing other'), true);
    assert.equal(result.violations.includes('coverage group integrationTests minLine 0 requires a written reason'), true);
    assert.equal(result.violations.includes('base ref missing-ref is not available'), true);
  });
});

test('checkInventory base-ref ratchet rejects removed frontends, closures and concepts', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.frontends = inventory.frontends.filter((frontend) => frontend.id !== 'x2cpg');
    inventory.closures = inventory.closures.filter((closure) => closure.artifact !== 'guardrails/evidence.json');
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const ontologyPath = join(directory, 'guardrails/ontology.json');
    const ontology = JSON.parse(readFileSync(ontologyPath, 'utf8'));
    ontology.concepts = ontology.concepts.filter((concept) => concept.id !== 'merge-gate');
    writeFileSync(ontologyPath, JSON.stringify(ontology, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('guardrails/inventory.json removed frontends.x2cpg against base'), true);
    assert.equal(result.violations.includes('guardrails/inventory.json removed closures.guardrails/evidence.json::guardrails/scripts/run-evidence.mjs against base'), true);
    assert.equal(result.violations.includes('guardrails/ontology.json removed concepts.merge-gate against base'), true);
  });
});

test('querydb coverage maps scanners by package and alias without basename false positives', () => {
  const inventory = JSON.parse(readFileSync(join(ROOT, 'guardrails/inventory.json'), 'utf8'));
  const thresholds = JSON.parse(readFileSync(join(ROOT, 'guardrails/thresholds.json'), 'utf8'));
  const allFiles = walkFiles(ROOT);
  const result = querydbCoverage(ROOT, allFiles, inventory, thresholds);
  assert.deepEqual(result.violations, []);
  assert.equal(result.covered, 28);
  assert.equal(result.total, 37);
  assert.equal(result.uncovered.includes('querydb/src/main/scala/io/joern/scanners/java/DangerousFunctions.scala'), true);
  assert.equal(result.uncovered.includes('querydb/src/main/scala/io/joern/scanners/php/PhpJoern.scala'), false);
  assert.equal(result.uncovered.includes('querydb/src/main/scala/io/joern/scanners/c/CopyLoops.scala'), false);
  assert.equal(result.uncovered.includes('querydb/src/main/scala/io/joern/scanners/android/ArbitraryFileWrites.scala'), false);
});

test('CLI launcher discovery normalizes platform suffixes and ignores helpers', () => {
  withTemp((directory) => {
    const files = [
      'joern-cli/src/universal/.installation_root',
      'joern-cli/src/universal/schema-extender.sh',
      'joern-cli/src/universal/c2cpg',
      'joern-cli/src/universal/c2cpg.bat',
      'joern-cli/src/universal/c2cpg.sh',
      'joern-cli/src/universal/newbin.sh',
      'joern-cli/src/universal/other.bat'
    ];
    for (const rel of files) {
      const path = join(directory, rel);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, 'launcher', 'utf8');
    }
    assert.deepEqual(discoverCliBinaries(files), ['c2cpg', 'newbin', 'other']);
  });
});

test('testFileCoverage counts ScalaTest it blocks and flags zero-case debt', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/thresholds.json']);
    const file = 'src/ExampleTests.scala';
    mkdirSync(join(directory, 'src'), { recursive: true });
    writeFileSync(join(directory, file), 'class ExampleTests { it("one") { } it("two") { } }\n', 'utf8');
    const thresholds = JSON.parse(readFileSync(join(directory, 'guardrails/thresholds.json'), 'utf8'));
    thresholds.testFiles = { [file]: { minCases: 2 } };
    const passing = testFileCoverage(directory, [file], thresholds);
    assert.deepEqual(passing.violations, []);
    assert.equal(passing.covered, 1);
    thresholds.testFiles[file] = { minCases: 0 };
    const missingReason = testFileCoverage(directory, [file], thresholds);
    assert.equal(missingReason.violations.some((item) => item.includes('requires a written reason')), true);
    thresholds.testFiles[file] = { minCases: 0, reason: 'Explicit ignored placeholder test file.' };
    const withReason = testFileCoverage(directory, [file], thresholds);
    assert.deepEqual(withReason.violations, []);
    assert.equal(withReason.covered, 1);
    const emptyFile = 'src/EmptyTests.scala';
    writeFileSync(join(directory, emptyFile), 'class EmptyTests { }\n', 'utf8');
    thresholds.testFiles[emptyFile] = { minCases: 0, reason: 'Explicit empty placeholder test file.' };
    const empty = testFileCoverage(directory, [file, emptyFile], thresholds);
    assert.deepEqual(empty.violations, []);
    assert.equal(empty.covered, 1);
    assert.deepEqual(empty.uncovered, [emptyFile]);
  });
});

test('projectCoverage reports a missing project floor as uncovered', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala', 'macros/src/test']);
    const inventory = JSON.parse(readFileSync(join(directory, 'guardrails/inventory.json'), 'utf8'));
    const thresholds = JSON.parse(readFileSync(join(directory, 'guardrails/thresholds.json'), 'utf8'));
    inventory.projects = inventory.projects.filter((entry) => entry.id === 'macros');
    delete thresholds.testProjects.macros;
    const result = projectCoverage(directory, walkFiles(directory), inventory, thresholds);
    assert.equal(result.violations.includes('thresholds missing testProjects.macros'), true);
    assert.equal(result.covered, 0);
    assert.equal(result.total, 1);
    assert.deepEqual(result.uncovered, ['macros']);
  });
});

test('checkInventory rejects a newly declared project missing from inventory', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const projectsPath = join(directory, 'project/Projects.scala');
    writeFileSync(projectsPath, `${readFileSync(projectsPath, 'utf8')}\nlazy val newproj = project.in(file("newproj"))\n`, 'utf8');
    const result = checkInventory(directory);
    assert.equal(result.violations.includes('inventory missing project newproj'), true);
  });
});

test('nodeTestCoverage enforces exact per-file counts and aggregate sum', () => {
  withTemp((directory) => {
    const files = {};
    const names = [];
    for (let index = 0; index < 18; index += 1) {
      const rel = `guardrails/scripts/test/sample-${index}.test.mjs`;
      const path = join(directory, rel);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, `${Array.from({ length: 6 }, (_, caseIndex) => `test('case ${caseIndex}', () => { assert.equal(1, 1); });`).join('\n')}\n`, 'utf8');
      files[rel] = { minCases: 6 };
      names.push(rel);
    }
    const thresholds = { guardrailTests: { minFiles: 18, minCases: 108, files } };
    const passing = nodeTestCoverage(directory, names, thresholds);
    assert.deepEqual(passing.violations, []);
    assert.equal(passing.covered, 18);
    writeFileSync(join(directory, names[0]), `${Array.from({ length: 7 }, (_, caseIndex) => `test('case ${caseIndex}', () => {});`).join('\n')}\n`, 'utf8');
    const changed = nodeTestCoverage(directory, names, thresholds);
    assert.equal(changed.violations.some((item) => item.includes('cases 7 differ from floor 6')), true);
    files[names[1]] = { minCases: 0 };
    const invalid = nodeTestCoverage(directory, names, thresholds);
    assert.equal(invalid.uncovered.includes(names[1]), true);
    const removed = nodeTestCoverage(directory, names.slice(1), thresholds);
    assert.equal(removed.violations.includes(`thresholds.guardrailTests.files entry gone: ${names[0]}`), true);
  });
});

test('closureCoverage rejects duplicate identities and missing checks', () => {
  withTemp((directory) => {
    writeFileSync(join(directory, 'artifact.txt'), 'artifact', 'utf8');
    writeFileSync(join(directory, 'check.mjs'), 'check', 'utf8');
    const closure = { artifact: 'artifact.txt', check: 'check.mjs' };
    const thresholds = { inventory: { minClosures: 17 } };
    const result = closureCoverage(directory, { closures: Array(17).fill(closure) }, thresholds);
    assert.equal(result.violations.includes('duplicate closure identity artifact.txt::check.mjs'), true);
    assert.equal(result.covered, 1);
  });
});

test('checkInventory base-ref ratchet rejects lowered model and coverageScore floors and new zero test files', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.model.minCoverage = 99;
    thresholds.coverageScore.categories.cliProbes = 50;
    thresholds.testFiles['src/NewEmptyTests.scala'] = { minCases: 0, reason: 'New zero case entry added without base ratchet.' };
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('thresholds.model.minCoverage lowered from 100 to 99'), true);
    assert.equal(result.violations.includes('thresholds.coverageScore.categories.cliProbes lowered from 95.4 to 50'), true);
    assert.equal(result.violations.includes('thresholds.testFiles added zero-case entry src/NewEmptyTests.scala against base'), true);
  });
});

test('checkInventory rejects frontend category downgrade against base and unknown category', () => {
  withTemp((directory) => {
    copyRel(directory, ['guardrails/inventory.json', 'guardrails/thresholds.json', 'guardrails/ontology.json', 'project/Projects.scala']);
    const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: directory });
    assert.equal(git(['init']).status, 0);
    assert.equal(git(['add', '.']).status, 0);
    assert.equal(git(['commit', '-m', 'base']).status, 0);
    const inventoryPath = join(directory, 'guardrails/inventory.json');
    const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
    inventory.frontends.find((entry) => entry.id === 'c2cpg').category = 'binary';
    inventory.frontends.find((entry) => entry.id === 'php2cpg').category = 'mystery';
    writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
    const result = checkInventory(directory, { baseRef: 'HEAD' });
    assert.equal(result.violations.includes('frontend c2cpg cannot use binary category'), true);
    assert.equal(result.violations.includes('frontend php2cpg unknown category mystery'), true);
    assert.equal(result.violations.includes('guardrails/inventory.json changed frontends.c2cpg.category from source to binary against base'), true);
  });
});
