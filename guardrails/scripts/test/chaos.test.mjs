import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson } from '../lib.mjs';
import { checkChaos } from '../check-chaos.mjs';
import { chaosCommands, evaluateChaos, runChaos } from '../run-chaos.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const files = [
  'guardrails/chaos/scenarios.json',
  'guardrails/thresholds.json',
  'console/src/test/scala/io/joern/console/FaultInjectionTests.scala',
  'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/utils/ArtifactFetcherFaultTests.scala'
];

function suiteXml(name, tests, failures = 0, errors = 0, skipped = 0) {
  return `<testsuite name="${name}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}"></testsuite>`;
}

function writeChaosArtifacts(root, config, options = {}) {
  if (options.writeMarkers !== false) {
    const runtimeDir = join(root, 'guardrails/reports/chaos/runtime');
    mkdirSync(runtimeDir, { recursive: true });
    for (const scenario of config.scenarios) {
      const scala = scenario.providers.scala;
      const marker = {
        version: 1,
        lane: 'chaos',
        scenario: scenario.id,
        dependency: scenario.dependency,
        handler: scenario.handler,
        testClass: scala.testClass,
        testName: scala.testName
      };
      writeFileSync(join(runtimeDir, `${scenario.id}.json`), `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    }
  }
  if (options.writeSuites !== false) {
    const suites = [
      ['console', 'io.joern.console.FaultInjectionTests', 2, 0, 0, 0],
      ['x2cpg', 'io.joern.x2cpg.utils.ArtifactFetcherFaultTests', 1, 0, 0, 0]
    ];
    for (const [moduleName, suiteClass, tests, failures, errors, skipped] of suites) {
      const directory = join(root, 'target/out/jvm', moduleName, 'test-reports');
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, `TEST-${suiteClass}.xml`),
        suiteXml(suiteClass, tests, failures, errors, skipped),
        'utf8'
      );
    }
  }
}

test('checkChaos passes on repository scenarios and handlers', () => {
  assert.deepEqual(checkChaos(ROOT).violations, []);
});

test('checkChaos rejects unknown handlers and dependencies', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].handler = 'missing-handler';
    config.scenarios[1].dependency = 'filesystem';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.some((item) => item.includes('references unknown handler missing-handler')), true);
    assert.equal(result.violations.some((item) => item.includes('dependency invalid')), true);
  });
});

test('checkChaos rejects missing dependency coverage and unused handlers', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.handlers.push({ id: 'unused-handler', description: 'never referenced by a scenario.' });
    config.scenarios = config.scenarios.filter((scenario) => scenario.dependency !== 'network');
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.includes('chaos scenarios missing dependency kind network'), true);
    assert.equal(result.violations.includes('chaos handler unused-handler unused by scenarios'), true);
  });
});

test('checkChaos requires module and valid suiteClass', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.scenarios[0].providers.scala.module;
    config.scenarios[1].providers.scala.suiteClass = 'not-qualified';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.includes('chaos scenario missing-input missing module'), true);
    assert.equal(result.violations.includes('chaos scenario delete-absent invalid suiteClass'), true);
  });
});

test('checkChaos requires testPath suffix and derived suiteClass only', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.scenarios[0].providers.scala.testPath = 'console/src/test/scala/io/joern/console/OtherTests.scala';
    config.scenarios[1].providers.scala.testOnly = 'io.joern.console.FaultInjectionTests';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.some((item) => item.includes('testPath does not match suiteClass')), true);
    assert.equal(result.violations.some((item) => item.includes('testOnly must not be configured')), true);
  });
});

test('checkChaos requires runtime marker writer in both suites', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const sourcePath = join(directory, 'console/src/test/scala/io/joern/console/FaultInjectionTests.scala');
    const source = readFileSync(sourcePath, 'utf8').replaceAll('GuardrailRuntimeReport.writeChaos', 'ignoredMarkerWriter');
    writeFileSync(sourcePath, source, 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.some((item) => item.includes('missing runtime marker writer')), true);
  });
});

test('checkChaos enforces thresholds and suite floors', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.chaos.minCoverage = 90;
    thresholds.testExecuted.suites['io.joern.console.FaultInjectionTests'].maxSkipped = 1;
    delete thresholds.testExecuted.suites['io.joern.x2cpg.utils.ArtifactFetcherFaultTests'];
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    const result = checkChaos(directory);
    assert.equal(result.violations.includes('thresholds.chaos.minCoverage must be integer >= 100'), true);
    assert.equal(result.violations.includes('chaos suite floor io.joern.console.FaultInjectionTests maxSkipped must be 0'), true);
    assert.equal(result.violations.includes('chaos suite floor missing io.joern.x2cpg.utils.ArtifactFetcherFaultTests'), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    delete thresholds.chaos;
    writeFileSync(thresholdsPath, JSON.stringify(thresholds, null, 2) + '\n', 'utf8');
    assert.equal(checkChaos(directory).violations.includes('chaos thresholds missing'), true);
  });
});

test('chaosCommands derives exact sorted uncached testOnly commands', () => {
  const config = readJson(ROOT, 'guardrails/chaos/scenarios.json');
  const commands = chaosCommands(config);
  assert.deepEqual(commands, [
    { module: 'console', testOnly: 'io.joern.console.FaultInjectionTests' },
    { module: 'x2cpg', testOnly: 'io.joern.x2cpg.utils.ArtifactFetcherFaultTests' }
  ]);
  assert.equal(commands.every((command) => !command.testOnly.includes('*')), true);
});

test('evaluateChaos passes with fresh markers, suites and JUnit copies', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const config = readJson(directory, 'guardrails/chaos/scenarios.json');
    const thresholds = readJson(directory, 'guardrails/thresholds.json');
    const staleDirectory = join(directory, 'target/out/jvm/console/test-reports');
    mkdirSync(staleDirectory, { recursive: true });
    writeFileSync(join(staleDirectory, 'TEST-io.joern.console.FaultInjectionTests.xml'), suiteXml('io.joern.console.FaultInjectionTests', 0, 1), 'utf8');
    const staleCopyDirectory = join(directory, 'guardrails/reports/chaos/junit');
    mkdirSync(staleCopyDirectory, { recursive: true });
    writeFileSync(join(staleCopyDirectory, 'stale.xml'), '<testsuite name="stale" tests="0"></testsuite>', 'utf8');
    let observedOptions = null;
    const result = evaluateChaos(directory, config, thresholds, {
      runSbtCommands: (root, commands, options) => {
        observedOptions = options;
        assert.equal(commands.length, 2);
        writeChaosArtifacts(root, config);
        return { status: 0, missing: false, timedOut: false, stdout: '', stderr: '' };
      }
    });
    assert.equal(observedOptions.uncached, true);
    assert.equal(observedOptions.timeoutMs, 900000);
    assert.equal(result.summary.status, 'passed');
    assert.equal(result.summary.coverage, 100);
    assert.equal(result.summary.coveredScenarios, 14);
    assert.equal(result.summary.suites.length, 2);
    assert.equal(result.summary.scenarios.length, 14);
    assert.equal(result.summary.junit.length, 2);
    assert.equal(result.summary.junit.some((path) => path.includes('FaultInjectionTests')), true);
    assert.equal(existsSync(join(staleCopyDirectory, 'stale.xml')), false);
    const summaryFile = join(directory, 'guardrails/reports/chaos/summary.json');
    assert.deepEqual(JSON.parse(readFileSync(summaryFile, 'utf8')), result.summary);
    assert.equal(readdirSync(join(directory, 'guardrails/reports/chaos/runtime')).length, 14);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    let observedOptions = null;
    const result = runChaos(directory, {
      runSbtCommands: (root, commands, options) => {
        observedOptions = options;
        assert.equal(commands.length, 2);
        const config = readJson(root, 'guardrails/chaos/scenarios.json');
        writeChaosArtifacts(root, config);
        return { status: 0, missing: false, timedOut: false, stdout: '', stderr: '' };
      }
    });
    assert.equal(result.summary.status, 'passed');
    assert.deepEqual(result.summary.violations, []);
    assert.equal(result.summary.coverage, 100);
    assert.equal(result.summary.coveredScenarios, 14);
    assert.equal(result.summary.suites.length, 2);
    assert.equal(result.summary.scenarios.length, 14);
    assert.equal(observedOptions.uncached, true);
    assert.equal(observedOptions.timeoutMs, 900000);
    const summaryFile = join(directory, 'guardrails/reports/chaos/summary.json');
    assert.deepEqual(JSON.parse(readFileSync(summaryFile, 'utf8')), result.summary);
    assert.equal(readdirSync(join(directory, 'guardrails/reports/chaos/runtime')).length, 14);
  });
});

test('evaluateChaos writes failed summary for missing markers and failed suites', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const config = readJson(directory, 'guardrails/chaos/scenarios.json');
    const thresholds = readJson(directory, 'guardrails/thresholds.json');
    const result = evaluateChaos(directory, config, thresholds, {
      runSbtCommands: (root) => {
        const consoleDirectory = join(root, 'target/out/jvm/console/test-reports');
        mkdirSync(consoleDirectory, { recursive: true });
        writeFileSync(join(consoleDirectory, 'TEST-io.joern.console.FaultInjectionTests.xml'), suiteXml('io.joern.console.FaultInjectionTests', 1, 1, 0, 0), 'utf8');
        return { status: 1, missing: false, timedOut: false, stdout: '', stderr: '' };
      }
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('missing chaos runtime marker for missing-input'), true);
    assert.equal(result.summary.violations.includes('missing JUnit suite io.joern.x2cpg.utils.ArtifactFetcherFaultTests'), true);
    assert.equal(result.summary.violations.includes('chaos suite io.joern.console.FaultInjectionTests failures=1 errors=0'), true);
    assert.equal(result.summary.violations.includes('chaos suite io.joern.console.FaultInjectionTests executed 1 tests below floor 2'), true);
    assert.equal(result.summary.violations.some((item) => item.includes('chaos coverage 0.0 below floor 100')), true);
    assert.equal(result.summary.violations.includes('chaos runtime sbt run exited 1'), true);
    assert.equal(existsSync(join(directory, 'guardrails/reports/chaos/summary.json')), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const config = readJson(directory, 'guardrails/chaos/scenarios.json');
    const thresholds = readJson(directory, 'guardrails/thresholds.json');
    const result = evaluateChaos(directory, config, thresholds, {
      runSbtCommands: () => ({ status: null, missing: true, timedOut: false, stdout: '', stderr: '' })
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('sbt command not found'), true);
    assert.equal(existsSync(join(directory, 'guardrails/reports/chaos/summary.json')), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const config = readJson(directory, 'guardrails/chaos/scenarios.json');
    const thresholds = readJson(directory, 'guardrails/thresholds.json');
    thresholds.chaos.minHandlers = 15;
    thresholds.chaos.minScenarios = 15;
    thresholds.chaos.minRuntimeScenarios = 15;
    delete thresholds.testExecuted.suites['io.joern.console.FaultInjectionTests'];
    delete thresholds.testExecuted.suites['io.joern.x2cpg.utils.ArtifactFetcherFaultTests'].minTests;
    const result = evaluateChaos(directory, config, thresholds, {
      runSbtCommands: (root) => {
        writeChaosArtifacts(root, config);
        return { status: 0, missing: false, timedOut: false, stdout: '', stderr: '' };
      }
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('chaos handlers 14 below floor 15'), true);
    assert.equal(result.summary.violations.includes('chaos scenarios 14 below floor 15'), true);
    assert.equal(result.summary.violations.includes('chaos runtime scenarios 0 below floor 15'), true);
    assert.equal(result.summary.violations.includes('chaos suite floor missing io.joern.console.FaultInjectionTests'), true);
    assert.equal(result.summary.violations.includes('chaos suite floor missing io.joern.x2cpg.utils.ArtifactFetcherFaultTests'), true);
    assert.equal(result.summary.suites.every((row) => row.status === 'failed'), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const config = readJson(directory, 'guardrails/chaos/scenarios.json');
    const thresholds = readJson(directory, 'guardrails/thresholds.json');
    delete thresholds.chaos;
    const result = evaluateChaos(directory, config, thresholds, {
      runSbtCommands: (root) => {
        writeChaosArtifacts(root, config);
        return { status: 0, missing: false, timedOut: false, stdout: '', stderr: '' };
      }
    });
    assert.equal(result.summary.status, 'failed');
    assert.equal(result.summary.violations.includes('thresholds.chaos.minCoverage invalid'), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const summaryPath = join(directory, 'guardrails/reports/chaos/summary.json');
    mkdirSync(join(directory, 'guardrails/reports/chaos'), { recursive: true });
    writeFileSync(summaryPath, '{"version":1,"lane":"chaos","status":"passed"}\n', 'utf8');
    writeFileSync(join(directory, 'guardrails/chaos/scenarios.json'), '{broken', 'utf8');
    const result = runChaos(directory);
    assert.equal(result.summary.status, 'failed');
    assert.deepEqual(result.summary.violations, ['chaos config invalid']);
    assert.equal(JSON.parse(readFileSync(summaryPath, 'utf8')).status, 'failed');
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const summaryPath = join(directory, 'guardrails/reports/chaos/summary.json');
    mkdirSync(join(directory, 'guardrails/reports/chaos'), { recursive: true });
    writeFileSync(summaryPath, '{"version":1,"lane":"chaos","status":"passed"}\n', 'utf8');
    writeFileSync(join(directory, 'guardrails/thresholds.json'), '{broken', 'utf8');
    const result = runChaos(directory);
    assert.equal(result.summary.status, 'failed');
    assert.deepEqual(result.summary.violations, ['chaos thresholds invalid']);
    assert.equal(JSON.parse(readFileSync(summaryPath, 'utf8')).status, 'failed');
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const summaryPath = join(directory, 'guardrails/reports/chaos/summary.json');
    mkdirSync(join(directory, 'guardrails/reports/chaos/runtime'), { recursive: true });
    writeFileSync(summaryPath, '{"version":1,"lane":"chaos","status":"passed","stale":true}\n', 'utf8');
    const runtimeMarker = join(directory, 'guardrails/reports/chaos/runtime/sentinel.json');
    writeFileSync(runtimeMarker, '{}\n', 'utf8');
    writeFileSync(join(directory, 'guardrails/chaos/scenarios.json'), '{"version":1,"handlers":[],"scenarios":[null]}\n', 'utf8');
    const result = runChaos(directory);
    assert.equal(result.summary.status, 'failed');
    assert.deepEqual(result.summary.violations, ['chaos config invalid']);
    const writtenSummary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    assert.equal(writtenSummary.status, 'failed');
    assert.deepEqual(writtenSummary.violations, ['chaos config invalid']);
    assert.equal(Object.hasOwn(writtenSummary, 'stale'), false);
    assert.equal(existsSync(runtimeMarker), true);
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const summaryPath = join(directory, 'guardrails/reports/chaos/summary.json');
    mkdirSync(join(directory, 'guardrails/reports/chaos'), { recursive: true });
    writeFileSync(summaryPath, '{"version":1,"lane":"chaos","status":"passed","stale":true}\n', 'utf8');
    const configPath = join(directory, 'guardrails/chaos/scenarios.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.handlers[0] = null;
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    const result = runChaos(directory);
    assert.equal(result.summary.status, 'failed');
    assert.deepEqual(result.summary.violations, ['chaos config invalid']);
    assert.equal(JSON.parse(readFileSync(summaryPath, 'utf8')).status, 'failed');
  });
  withTemp((directory) => {
    copyRel(directory, files);
    const summaryPath = join(directory, 'guardrails/reports/chaos/summary.json');
    mkdirSync(join(directory, 'guardrails/reports/chaos'), { recursive: true });
    writeFileSync(summaryPath, '{"version":1,"lane":"chaos","status":"passed","stale":true}\n', 'utf8');
    const thresholdsPath = join(directory, 'guardrails/thresholds.json');
    const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8'));
    thresholds.testExecuted.suites['io.joern.console.FaultInjectionTests'] = null;
    writeFileSync(thresholdsPath, `${JSON.stringify(thresholds, null, 2)}\n`, 'utf8');
    const result = runChaos(directory);
    assert.equal(result.summary.status, 'failed');
    assert.deepEqual(result.summary.violations, ['chaos thresholds invalid']);
    assert.equal(JSON.parse(readFileSync(summaryPath, 'utf8')).status, 'failed');
  });
});
