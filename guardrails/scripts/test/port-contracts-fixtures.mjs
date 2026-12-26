import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ROOT, normalizeLf, readJson, readText, runProcess, sha256Bytes, walkFiles } from '../lib.mjs';

export const EXPECTED_BUNDLE_PATHS = [
  'behavior/config.json',
  'behavior/fixtures/abap2cpg/abap2cpg.clas.abap',
  'behavior/fixtures/c2cpg/c2cpg.c',
  'behavior/fixtures/csharpsrc2cpg/csharpsrc2cpg.cs',
  'behavior/fixtures/gosrc2cpg/gosrc2cpg.go',
  'behavior/fixtures/javasrc2cpg/javasrc2cpg.java',
  'behavior/fixtures/jimple2cpg/jimple2cpg.java',
  'behavior/fixtures/jssrc2cpg/jssrc2cpg.js',
  'behavior/fixtures/kotlin2cpg/kotlin2cpg.kt',
  'behavior/fixtures/php2cpg/php2cpg.php',
  'behavior/fixtures/pysrc2cpg/pysrc2cpg.py',
  'behavior/fixtures/rubysrc2cpg/rubysrc2cpg.rb',
  'behavior/fixtures/rust2cpg/rust2cpg.rs',
  'behavior/fixtures/swiftsrc2cpg/swiftsrc2cpg.swift',
  'behavior/snapshots/abap2cpg.json',
  'behavior/snapshots/c2cpg.json',
  'behavior/snapshots/csharpsrc2cpg.json',
  'behavior/snapshots/gosrc2cpg.json',
  'behavior/snapshots/javasrc2cpg.json',
  'behavior/snapshots/jimple2cpg.json',
  'behavior/snapshots/jssrc2cpg.json',
  'behavior/snapshots/kotlin2cpg.json',
  'behavior/snapshots/php2cpg.json',
  'behavior/snapshots/pysrc2cpg.json',
  'behavior/snapshots/rubysrc2cpg.json',
  'behavior/snapshots/rust2cpg.json',
  'behavior/snapshots/swiftsrc2cpg.json',
  'cli.json',
  'cpg-schema.json',
  'fuzz/config.json',
  'fuzz/corpus.json',
  'model/WorkspaceLifecycle.cfg',
  'model/WorkspaceLifecycle.tla',
  'ontology.json',
  'port-bar.json',
  'port/config.json',
  'querydb/config.json',
  'querydb/expected/android/ArbitraryFileWrites.json',
  'querydb/expected/android/ExternalStorage.json',
  'querydb/expected/android/Intents.json',
  'querydb/expected/android/JavaScriptInterface.json',
  'querydb/expected/android/Misconfigurations.json',
  'querydb/expected/android/RootDetection.json',
  'querydb/expected/android/UnprotectedAppParts.json',
  'querydb/expected/android/UnsafeReflection.json',
  'querydb/expected/c/CopyLoops.json',
  'querydb/expected/c/CredentialDrop.json',
  'querydb/expected/c/DangerousFunctions.json',
  'querydb/expected/c/FileOpRace.json',
  'querydb/expected/c/HeapBasedOverflow.json',
  'querydb/expected/c/IntegerTruncations.json',
  'querydb/expected/c/Metrics.json',
  'querydb/expected/c/MissingLengthCheck.json',
  'querydb/expected/c/NullTermination.json',
  'querydb/expected/c/RetvalChecks.json',
  'querydb/expected/c/SignedLeftShift.json',
  'querydb/expected/c/SocketApi.json',
  'querydb/expected/c/UseAfterFree.json',
  'querydb/expected/ghidra/DangerousFunctions.json',
  'querydb/expected/ghidra/UserInputIntoDangerousFunctions.json',
  'querydb/expected/java/CertificateChecks.json',
  'querydb/expected/java/CrossSiteScripting.json',
  'querydb/expected/java/CryptographyMisuse.json',
  'querydb/expected/java/DangerousFunctions.json',
  'querydb/expected/java/SQLInjection.json',
  'querydb/expected/java/SpringExpressionLanguageInjection.json',
  'querydb/expected/kotlin/NetworkCommunication.json',
  'querydb/expected/kotlin/NetworkProtocols.json',
  'querydb/expected/kotlin/PathTraversals.json',
  'querydb/expected/php/MagicHash.json',
  'querydb/expected/php/PhpJoern.json',
  'querydb/expected/php/SQLInjection.json',
  'querydb/expected/php/ShellExec.json',
  'querydb/expected/php/TwigTemplateInjection.json',
  'querydb/fixtures/android/ArbitraryFileWrites/AndroidManifest.xml',
  'querydb/fixtures/android/ArbitraryFileWrites/MainActivity.java',
  'querydb/fixtures/android/ArbitraryFileWrites/WriteFileBroadcastReceiver.java',
  'querydb/fixtures/android/ExternalStorage/AndroidManifest.xml',
  'querydb/fixtures/android/ExternalStorage/DexClassLoaderActivity.java',
  'querydb/fixtures/android/Intents/AndroidManifest.xml',
  'querydb/fixtures/android/Intents/DeepLinkActivity.java',
  'querydb/fixtures/android/JavaScriptInterface/AndroidManifest.xml',
  'querydb/fixtures/android/JavaScriptInterface/JavaScriptBridge.java',
  'querydb/fixtures/android/JavaScriptInterface/MainActivity.java',
  'querydb/fixtures/android/Misconfigurations/AndroidManifest.xml',
  'querydb/fixtures/android/Misconfigurations/SomeActivity.kt',
  'querydb/fixtures/android/Misconfigurations/build.gradle',
  'querydb/fixtures/android/RootDetection/RootDetectionActivity.kt',
  'querydb/fixtures/android/UnprotectedAppParts/UnprotectedAppParts.kt',
  'querydb/fixtures/android/UnsafeReflection/SomeActivity.kt',
  'querydb/fixtures/android/UnsafeReflection/build.gradle',
  'querydb/fixtures/c/CopyLoops/Fixture.c',
  'querydb/fixtures/c/CredentialDrop/Fixture.c',
  'querydb/fixtures/c/DangerousFunctions/Fixture.c',
  'querydb/fixtures/c/FileOpRace/Fixture.c',
  'querydb/fixtures/c/HeapBasedOverflow/Fixture.c',
  'querydb/fixtures/c/IntegerTruncations/Fixture.c',
  'querydb/fixtures/c/Metrics/Fixture.c',
  'querydb/fixtures/c/MissingLengthCheck/Fixture.c',
  'querydb/fixtures/c/NullTermination/Fixture.c',
  'querydb/fixtures/c/RetvalChecks/Fixture.c',
  'querydb/fixtures/c/SignedLeftShift/Fixture.c',
  'querydb/fixtures/c/SocketApi/Fixture.c',
  'querydb/fixtures/c/UseAfterFree/Fixture.c',
  'querydb/fixtures/ghidra/DangerousFunctions/Fixture.c',
  'querydb/fixtures/ghidra/UserInputIntoDangerousFunctions/Fixture.c',
  'querydb/fixtures/java/CertificateChecks/Fixture.java',
  'querydb/fixtures/java/CrossSiteScripting/HttpServletRequest.java',
  'querydb/fixtures/java/CrossSiteScripting/HttpServletResponse.java',
  'querydb/fixtures/java/CrossSiteScripting/Servlet.java',
  'querydb/fixtures/java/CryptographyMisuse/Fixture.java',
  'querydb/fixtures/java/DangerousFunctions/Fixture.java',
  'querydb/fixtures/java/SQLInjection/Controller.java',
  'querydb/fixtures/java/SQLInjection/ModelAndView.java',
  'querydb/fixtures/java/SpringExpressionLanguageInjection/Fixture.java',
  'querydb/fixtures/kotlin/NetworkCommunication/Fixture.kt',
  'querydb/fixtures/kotlin/NetworkProtocols/Fixture.kt',
  'querydb/fixtures/kotlin/PathTraversals/Fixture.kt',
  'querydb/fixtures/php/MagicHash/Fixture.php',
  'querydb/fixtures/php/PhpJoern/Fixture.php',
  'querydb/fixtures/php/SQLInjection/Fixture.php',
  'querydb/fixtures/php/ShellExec/Fixture.php',
  'querydb/fixtures/php/TwigTemplateInjection/Fixture.php',
  'querydb/fixtures/traversal/Fixture.c',
  'querydb/traversal.json',
  'statecharts/workspace-project.json'
].sort();

export function portFixtureFiles() {
  const behavior = readJson(ROOT, 'guardrails/contracts/behavior/config.json');
  const fuzz = readJson(ROOT, 'guardrails/fuzz/config.json');
  const mutation = readJson(ROOT, 'guardrails/mutation/config.json');
  const mutationTestPaths = [];
  const classPattern = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$/;
  const wildcardPattern = /^\*[A-Za-z_]\w*$/;
  for (const mutant of mutation.mutants.filter((entry) => entry.language === 'scala')) {
    const command = mutant.providers?.scala?.testCommand ?? [];
    if (command[0] !== 'node' || command[1] !== 'guardrails/scripts/sbt-test.mjs' || typeof command[2] !== 'string' || typeof command[3] !== 'string') continue;
    if (classPattern.exec(command[3]) !== null) {
      mutationTestPaths.push(`${command[2]}/src/test/scala/${command[3].replaceAll('.', '/')}.scala`);
    } else if (wildcardPattern.exec(command[3]) !== null) {
      const prefix = `${command[2]}/src/test/scala/`;
      const suffix = `${command[3].slice(1)}.scala`;
      mutationTestPaths.push(...walkFiles(ROOT).filter((rel) => rel.startsWith(prefix) && rel.endsWith(`/${suffix}`)));
    }
  }
  const fuzzPaths = fuzz.targets.flatMap((target) => [target.providers?.scala?.testPath, ...(target.providers?.scala?.validBaseline ?? [])]).filter(Boolean);
  return [
    'build.sbt',
    'testDistro.py',
    'guardrails/contracts',
    'guardrails/inventory.json',
    'guardrails/thresholds.json',
    'guardrails/port-bar.json',
    'guardrails/scripts/check_cli_contract.py',
    'guardrails/scripts/mutation.mjs',
    'guardrails/scripts/sbt-test.mjs',
    'guardrails/fuzz',
    'guardrails/mutation',
    'guardrails/dst',
    'guardrails/chaos',
    'guardrails/model',
    'guardrails/statecharts',
    'querydb/src/main/scala/io/joern/scanners',
    'querydb/src/test/scala/io/joern/scanners',
    'querydb/src/test/scala/io/joern/querydb/guardrails',
    'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala',
    'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/GuardrailFuzzSupport.scala',
    'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala',
    'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala',
    'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala',
    'console/src/test/scala/io/joern/console/FaultInjectionTests.scala',
    ...behavior.fixtures.map((fixture) => fixture.providers.scala.testPath),
    ...fuzzPaths,
    ...mutation.mutants.map((mutant) => mutant.file),
    ...new Set(mutationTestPaths)
  ];
}

function normalizedCandidateText(text) {
  return normalizeLf(text).replaceAll('\r', '\n').replace(/\n*$/, '\n');
}

function candidateBehavior(value) {
  const sortedFixtures = [...value.fixtures].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return {
    version: value.version,
    fixtures: sortedFixtures.map((fixture) => ({
      id: fixture.id,
      frontend: fixture.frontend,
      language: fixture.language,
      sourceFile: `behavior/fixtures/${fixture.id}/${basename(fixture.sourceFile)}`,
      snapshot: `behavior/snapshots/${fixture.id}.json`,
      dataflow: fixture.dataflow
    })),
    excluded: value.excluded,
    dataflowGapFrontends: [...value.dataflowGapFrontends].sort()
  };
}

function candidateFuzz(value) {
  const sortedTargets = [...value.targets].sort((left, right) => (left.frontend < right.frontend ? -1 : left.frontend > right.frontend ? 1 : 0));
  return {
    version: value.version,
    seeds: value.seeds,
    casesPerSeed: value.casesPerSeed,
    nightlySeeds: value.nightlySeeds,
    nightlyCasesPerSeed: value.nightlyCasesPerSeed,
    maxInputBytes: value.maxInputBytes,
    corpus: 'fuzz/corpus.json',
    targets: sortedTargets.map((target) => ({
      frontend: target.frontend,
      kind: target.kind,
      language: target.language,
      corpusKeys: target.corpusKeys,
      validKeys: target.validKeys,
      minCpgInputs: target.minCpgInputs
    })),
    excluded: value.excluded
  };
}

export function writeCandidateFile(candidateDir, rel, content) {
  const target = join(candidateDir, ...rel.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`, 'utf8');
}

export function writeCandidateFixture(root, candidateDir) {
  const behavior = readJson(root, 'guardrails/contracts/behavior/config.json');
  const fuzz = readJson(root, 'guardrails/fuzz/config.json');
  const querydbConfig = readJson(root, 'guardrails/contracts/querydb/config.json');
  const querydbTraversal = readJson(root, 'guardrails/contracts/querydb/traversal.json');
  writeCandidateFile(candidateDir, 'behavior/config.json', candidateBehavior(behavior));
  for (const fixture of behavior.fixtures) {
    const fixtureRel = `behavior/fixtures/${fixture.id}/${basename(fixture.sourceFile)}`;
    writeCandidateFile(candidateDir, fixtureRel, normalizedCandidateText(readText(root, fixture.sourceFile)));
    writeCandidateFile(candidateDir, `behavior/snapshots/${fixture.id}.json`, readJson(root, fixture.snapshot));
  }
  writeCandidateFile(candidateDir, 'querydb/config.json', querydbConfig);
  writeCandidateFile(candidateDir, 'querydb/traversal.json', querydbTraversal);
  writeCandidateFile(candidateDir, `querydb/${querydbTraversal.fixture.path}`, normalizedCandidateText(readText(root, `guardrails/contracts/querydb/${querydbTraversal.fixture.path}`)));
  for (const scanner of querydbConfig.scanners) {
    for (const fixture of scanner.fixtureFiles) {
      writeCandidateFile(candidateDir, `querydb/${fixture}`, normalizedCandidateText(readText(root, `guardrails/contracts/querydb/${fixture}`)));
    }
    writeCandidateFile(candidateDir, `querydb/${scanner.expected}`, readJson(root, `guardrails/contracts/querydb/${scanner.expected}`));
  }
  writeCandidateFile(candidateDir, 'cpg-schema.json', readJson(root, 'guardrails/contracts/cpg-schema.json'));
  writeCandidateFile(candidateDir, 'cli.json', readJson(root, 'guardrails/contracts/behavior/cli.json'));
  writeCandidateFile(candidateDir, 'fuzz/config.json', candidateFuzz(fuzz));
  writeCandidateFile(candidateDir, 'fuzz/corpus.json', readJson(root, 'guardrails/fuzz/corpus.json'));
  writeCandidateFile(candidateDir, 'port/config.json', readJson(root, 'guardrails/contracts/port/config.json'));
  writeCandidateFile(candidateDir, 'port-bar.json', readJson(root, 'guardrails/port-bar.json'));
  writeCandidateFile(candidateDir, 'ontology.json', readJson(root, 'guardrails/ontology.json'));
  writeCandidateFile(candidateDir, 'statecharts/workspace-project.json', readJson(root, 'guardrails/statecharts/workspace-project.json'));
  writeCandidateFile(candidateDir, 'model/WorkspaceLifecycle.tla', normalizedCandidateText(readText(root, 'guardrails/model/WorkspaceLifecycle.tla')));
  writeCandidateFile(candidateDir, 'model/WorkspaceLifecycle.cfg', normalizedCandidateText(readText(root, 'guardrails/model/WorkspaceLifecycle.cfg')));
}

export function initCandidateRepo(repoDir) {
  const binDir = join(repoDir, 'bin');
  if (!existsSync(binDir)) mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'rust-producer'), 'candidate-producer-binary\n', 'utf8');
  const git = (args) => runProcess('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: repoDir });
  if (git(['init']).status !== 0) throw new Error('git init failed');
  if (git(['add', '.']).status !== 0) throw new Error('git add failed');
  if (git(['commit', '-m', 'candidate']).status !== 0) throw new Error('git commit failed');
}

export function buildCandidateManifest(root, candidateDir, repoDir) {
  const artifacts = {};
  for (const rel of EXPECTED_BUNDLE_PATHS) {
    artifacts[rel] = sha256Bytes(readFileSync(join(candidateDir, ...rel.split('/'))));
  }
  const implementationCommit = runProcess('git', ['rev-parse', 'HEAD'], { cwd: repoDir }).stdout.trim();
  const oracleCommit = runProcess('git', ['rev-parse', 'HEAD'], { cwd: root }).stdout.trim();
  const producerSha = sha256Bytes(readFileSync(join(repoDir, 'bin', 'rust-producer')));
  return {
    version: 1,
    provider: 'rust',
    implementationCommit,
    cleanTree: true,
    producer: { path: 'bin/rust-producer', sha256: producerSha },
    generatorCommand: ['bin/rust-producer', 'export'],
    oracleCommit,
    artifacts
  };
}

export function writeCandidateManifest(candidateDir, manifest) {
  writeFileSync(join(candidateDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

export function readCandidateJson(candidateDir, rel) {
  return JSON.parse(readFileSync(join(candidateDir, ...rel.split('/')), 'utf8'));
}
