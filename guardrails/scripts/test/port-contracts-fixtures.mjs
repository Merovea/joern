import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ROOT, normalizeLf, readJson, readText, runProcess, sha256Bytes, walkFiles } from '../lib.mjs';

export const EXPECTED_BUNDLE_PATHS = [
  'behavior/config.json',
  'behavior/fixtures/abap2cpg/abap2cpg.json',
  'behavior/fixtures/c2cpg/c2cpg.json',
  'behavior/fixtures/csharpsrc2cpg/csharpsrc2cpg.json',
  'behavior/fixtures/gosrc2cpg/gosrc2cpg.json',
  'behavior/fixtures/javasrc2cpg/javasrc2cpg.json',
  'behavior/fixtures/jimple2cpg/jimple2cpg.json',
  'behavior/fixtures/jssrc2cpg/jssrc2cpg.json',
  'behavior/fixtures/kotlin2cpg/kotlin2cpg.json',
  'behavior/fixtures/php2cpg/php2cpg.json',
  'behavior/fixtures/pysrc2cpg/pysrc2cpg.json',
  'behavior/fixtures/rubysrc2cpg/rubysrc2cpg.json',
  'behavior/fixtures/rust2cpg/rust2cpg.json',
  'behavior/fixtures/swiftsrc2cpg/swiftsrc2cpg.json',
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
  'cli/check_cli_contract.py',
  'cli/fixtures/flow/flow.c',
  'console/contracts.json',
  'cpg-schema.json',
  'differential/config.json',
  'differential/fuzz-vectors.json',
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
  'serialization/check-cli-serialization.mjs',
  'serialization/formats.json',
  'serialization/roundtrips.json',
  'statecharts/workspace-project.json'
].sort();


export const ORACLE_MARKER_FILES = [
  'joern-cli/src/main/scala/io/joern/joerncli/CpgBasedTool.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernFlow.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernSlice.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernVectors.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernParse.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/JoernScan.scala',
  'joern-cli/src/main/scala/io/joern/joerncli/console/ReplBridge.scala',
  'console/src/main/scala/io/joern/console/BridgeBase.scala',
  'console/src/main/scala/io/joern/console/Console.scala',
  'console/src/main/scala/io/joern/console/ConsoleConfig.scala',
  'console/src/main/scala/io/joern/console/PluginManager.scala',
  'console/src/main/scala/io/joern/console/Help.scala',
  'console/src/main/scala/io/joern/console/workspacehandling/Project.scala',
  'console/src/main/scala/io/joern/console/workspacehandling/WorkspaceManager.scala',
  'joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala',
  'joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/server/FrontendHTTPServer.scala',
  'joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/server/FrontendHTTPClient.scala',
  'joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/CpgFormat.scala',
  'semanticcpg/src/main/scala/io/shiftleft/semanticcpg/language/SarifExtension.scala',
  'semanticcpg/src/main/scala/io/shiftleft/semanticcpg/sarif/SarifSchema.scala',
  'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/slicing/package.scala',
  'macros/src/main/scala/io/joern/console/QueryJsonSerialization.scala',
  'joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala',
  'joern-cli/src/test/scala/io/joern/joerncli/JoernParseTests.scala',
  'joern-cli/src/test/scala/io/joern/joerncli/JoernFlowTests.scala',
  'joern-cli/src/test/scala/io/joern/joerncli/JoernVectorsTests.scala',
  'console/src/test/scala/io/joern/console/HelpTests.scala',
  'console/src/test/scala/io/joern/console/PluginManagerTests.scala',
  'console/src/test/scala/io/joern/console/ServerConfigTests.scala',
  'console/src/test/scala/io/joern/console/workspacehandling/WorkspaceManagerTests.scala',
  'console/src/test/scala/io/joern/console/ConsoleConfigTest.scala',
  'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/server/FrontendHTTPServerTests.scala',
  'macros/src/test/scala/io/joern/console/QueryJsonSerializationTests.scala',
  'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/SarifTests.scala',
  'guardrails/scripts/check_cli_contract.py',
  'guardrails/scripts/check-cli-serialization.mjs',
  'guardrails/scripts/test/cli-contract.test.mjs',
  'guardrails/scripts/test/cli-serialization.test.mjs',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleSupport.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractCTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractJavaTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractKotlinTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleContractPHPTests.scala',
  'querydb/src/test/scala/io/joern/querydb/guardrails/QuerydbOracleTraversalTests.scala'
];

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
    'guardrails/lean',
    'guardrails/inventory.json',
    'guardrails/thresholds.json',
    'guardrails/port-bar.json',
    'guardrails/ontology.json',
    'guardrails/scripts/check_cli_contract.py',
    'guardrails/scripts/check-lean.mjs',
    'guardrails/scripts/run-lean.mjs',
    'guardrails/scripts/run-chaos.mjs',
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
    'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala',
    'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/GuardrailFuzzSupport.scala',
    'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala',
    'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala',
    'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala',
    'console/src/test/scala/io/joern/console/FaultInjectionTests.scala',
    ...behavior.fixtures.map((fixture) => fixture.providers.scala.testPath),
    ...fuzzPaths,
    ...mutation.mutants.map((mutant) => mutant.file),
    ...new Set(mutationTestPaths),
    ...ORACLE_MARKER_FILES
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
  writeCandidateFile(candidateDir, 'behavior/config.json', candidateBehavior(behavior));
  for (const fixture of behavior.fixtures) {
    const fixtureRel = `behavior/fixtures/${fixture.id}/${basename(fixture.sourceFile)}`;
    writeCandidateFile(candidateDir, fixtureRel, normalizedCandidateText(readText(root, fixture.sourceFile)));
    writeCandidateFile(candidateDir, `behavior/snapshots/${fixture.id}.json`, readJson(root, fixture.snapshot));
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
  writeCandidateFile(candidateDir, 'serialization/formats.json', readJson(root, 'guardrails/contracts/serialization/formats.json'));
  writeCandidateFile(candidateDir, 'serialization/roundtrips.json', readJson(root, 'guardrails/contracts/serialization/roundtrips.json'));
  writeCandidateFile(candidateDir, 'console/contracts.json', readJson(root, 'guardrails/contracts/console/contracts.json'));
  writeCandidateFile(candidateDir, 'cli/check_cli_contract.py', normalizedCandidateText(readText(root, 'guardrails/scripts/check_cli_contract.py')));
  writeCandidateFile(candidateDir, 'serialization/check-cli-serialization.mjs', normalizedCandidateText(readText(root, 'guardrails/scripts/check-cli-serialization.mjs')));
  writeCandidateFile(candidateDir, 'cli/fixtures/flow/flow.c', normalizedCandidateText(readText(root, 'guardrails/contracts/cli/fixtures/flow/flow.c')));
  const querydb = readJson(root, 'guardrails/contracts/querydb/config.json');
  const traversal = readJson(root, 'guardrails/contracts/querydb/traversal.json');
  writeCandidateFile(candidateDir, 'querydb/config.json', querydb);
  writeCandidateFile(candidateDir, 'querydb/traversal.json', traversal);
  for (const scanner of querydb.scanners) {
    for (const rel of scanner.fixtureFiles) {
      writeCandidateFile(candidateDir, `querydb/${rel}`, normalizedCandidateText(readText(root, `guardrails/contracts/querydb/${rel}`)));
    }
    writeCandidateFile(candidateDir, `querydb/${scanner.expected}`, readJson(root, `guardrails/contracts/querydb/${scanner.expected}`));
  }
  writeCandidateFile(candidateDir, `querydb/${traversal.fixture.path}`, normalizedCandidateText(readText(root, `guardrails/contracts/querydb/${traversal.fixture.path}`)));
  writeCandidateFile(candidateDir, 'differential/config.json', readJson(root, 'guardrails/contracts/differential/config.json'));
  writeCandidateFile(candidateDir, 'differential/fuzz-vectors.json', readJson(root, 'guardrails/contracts/differential/fuzz-vectors.json'));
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
  const config = readJson(root, 'guardrails/contracts/port/config.json');
  const candidateSha = (rel) => sha256Bytes(readFileSync(join(candidateDir, ...rel.split('/'))));
  return {
    version: 1,
    provider: 'rust',
    implementationCommit,
    cleanTree: true,
    producer: { path: 'bin/rust-producer', sha256: producerSha },
    generatorCommand: ['bin/rust-producer', 'export'],
    oracleCommit,
    artifacts,
    conformance: {
      cli: {
        runnerSha256: candidateSha('cli/check_cli_contract.py'),
        contractSha256: candidateSha('cli.json'),
        probes: config.conformance.cli.counts.probes,
        commands: config.conformance.cli.counts.commands,
        workflows: config.conformance.cli.counts.workflows
      },
      serialization: {
        runnerSha256: candidateSha('serialization/check-cli-serialization.mjs'),
        contractSha256: candidateSha('serialization/formats.json'),
        formats: config.conformance.serialization.counts.formats,
        interchangeFormats: config.conformance.serialization.counts.interchangeFormats,
        roundTrips: config.conformance.serialization.counts.roundTrips
      }
    }
  };
}

export function writeCandidateManifest(candidateDir, manifest) {
  writeFileSync(join(candidateDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

export function readCandidateJson(candidateDir, rel) {
  return JSON.parse(readFileSync(join(candidateDir, ...rel.split('/')), 'utf8'));
}
