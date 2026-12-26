import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkMutation } from '../check-mutation.mjs';
import { classifyOutcome, commandFor, coverageResults, runMutationSuite, runMutationSuiteFromManifest, scoreResults, selectMutants } from '../mutation.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const files = [
  'guardrails/mutation/config.json',
  'guardrails/scripts/mutation.mjs',
  'guardrails/scripts/sbt-test.mjs',
  'semanticcpg/src/main/scala/io/shiftleft/semanticcpg/Overlays.scala',
  'semanticcpg/src/main/scala/io/shiftleft/semanticcpg/language/SarifExtension.scala',
  'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala',
  'console/src/main/scala/io/joern/console/workspacehandling/WorkspaceManager.scala',
  'console/src/main/scala/io/joern/console/workspacehandling/Project.scala',
  'querydb/src/main/scala/io/joern/scanners/java/DangerousFunctions.scala',
  'querydb/src/main/scala/io/joern/scanners/java/CertificateChecks.scala',
  'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/OverlaysTests.scala',
  'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/language/SarifTests.scala',
  'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala',
  'console/src/test/scala/io/joern/console/workspacehandling/WorkspaceProjectStatechartTests.scala',
  'querydb/src/test/scala/io/joern/scanners/java/DangerousFunctionsTests.scala',
  'querydb/src/test/scala/io/joern/scanners/java/CertificateChecksTests.scala'
];

test('checkMutation passes on the repository mutation manifest', () => {
  assert.deepEqual(checkMutation(ROOT).violations, []);
  const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/mutation/config.json'), 'utf8'));
  assert.deepEqual(config.requiredKilled, ['dangerous-functions-full-name', 'certificate-checks-void-return']);
});

test('selectMutants returns smoke six and full twelve', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/mutation/config.json'), 'utf8'));
  assert.equal(selectMutants(config, 'smoke').length, 6);
  assert.equal(selectMutants(config, 'full').length, 12);
  assert.equal(selectMutants(config, 'full').filter((mutant) => mutant.language === 'scala').length, 10);
  assert.equal(selectMutants(config, 'full').filter((mutant) => mutant.language === 'javascript').length, 2);
});

test('mutation score and outcome classification are strict', () => {
  assert.equal(scoreResults([{ status: 'killed' }, { status: 'survived' }, { status: 'killed' }, { status: 'killed' }]), 75);
  assert.equal(scoreResults([{ status: 'invalid' }]), 0);
  assert.equal(coverageResults([{ status: 'killed' }, { status: 'survived' }, { status: 'invalid' }]), (2 / 3) * 100);
  assert.equal(coverageResults([]), 0);
  assert.equal(classifyOutcome(0, false, false), 'survived');
  assert.equal(classifyOutcome(1, false, false), 'killed');
  assert.equal(classifyOutcome(3, false, false), 'invalid');
  assert.equal(classifyOutcome(1, true, false), 'invalid');
  assert.equal(classifyOutcome(null, false, true), 'invalid');
});

test('commandFor selects default JavaScript and scala provider commands', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'guardrails/mutation/config.json'), 'utf8'));
  const scalaMutant = config.mutants.find((mutant) => mutant.language === 'scala');
  const jsMutant = config.mutants.find((mutant) => mutant.language === 'javascript');
  assert.equal(commandFor(scalaMutant)[0], 'node');
  assert.equal(commandFor(jsMutant).includes('--test'), true);
});

test('checkMutation rejects a lowered floor and duplicate find literal', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/mutation/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.floor = 50;
    config.mutants[0].find = 'val';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkMutation(directory);
    assert.equal(result.violations.includes('mutation floor must be integer >= 80'), true);
    assert.equal(result.violations.some((item) => item.includes('find literal occurs')), true);
  });
});

test('checkMutation rejects an unknown mutant tier and missing script', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/mutation/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.mutants[0].tier = 'nightly';
    config.requiredKilled = ['missing-mutant'];
    const dangerous = config.mutants.find((mutant) => mutant.id === 'dangerous-functions-full-name');
    dangerous.providers.scala.testCommand[3] = 'io.joern.scanners.java.MissingTests';
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkMutation(directory);
    assert.equal(result.violations.some((item) => item.includes('tier invalid')), true);
    assert.equal(result.violations.includes('mutation requiredKilled unknown mutant missing-mutant'), true);
    assert.equal(result.violations.includes('mutation requiredKilled must contain dangerous-functions-full-name and certificate-checks-void-return'), true);
    assert.equal(result.violations.includes('mutant dangerous-functions-full-name test class missing: querydb/src/test/scala/io/joern/scanners/java/MissingTests.scala'), true);
  });
});

test('runMutationSuite restores raw non-UTF8 bytes and kills the mutant', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'guardrails/mutation'), { recursive: true });
    const original = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00]), Buffer.from('TOKEN'), Buffer.from([0x80, 0xff])]);
    writeFileSync(join(directory, 'data.bin'), original);
    const config = {
      version: 1,
      floor: 80,
      coverageFloor: 100,
      timeoutMs: 30000,
      mutants: [
        {
          id: 'byte-restore',
          tier: 'smoke',
          language: 'javascript',
          file: 'data.bin',
          find: 'TOKEN',
          replace: 'MUTATED',
          reason: 'Raw bytes must be restored exactly after mutation.',
          providers: {
            default: {
              testCommand: ['node', '-e', "process.exit(require('fs').readFileSync('data.bin').includes('MUTATED') ? 1 : 0)"]
            }
          }
        }
      ]
    };
    writeFileSync(join(directory, 'guardrails/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = runMutationSuite(directory, 'smoke');
    assert.deepEqual(result.violations, []);
    assert.equal(result.report.mutants[0].status, 'killed');
    assert.equal(result.report.coverage, 100);
    assert.equal(result.report.coverageFloor, 100);
    assert.equal(result.report.selected, 1);
    assert.equal(result.report.configured, 1);
    assert.equal(readFileSync(join(directory, 'data.bin')).equals(original), true);
  });
});

test('runMutationSuite rejects a missing coverageFloor and invalid mutant results', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'guardrails/mutation'), { recursive: true });
    writeFileSync(join(directory, 'data.bin'), 'TOKEN');
    const config = {
      version: 1,
      floor: 80,
      timeoutMs: 30000,
      mutants: [
        {
          id: 'missing-floor',
          tier: 'smoke',
          language: 'javascript',
          file: 'data.bin',
          find: 'TOKEN',
          replace: 'MUTATED',
          reason: 'Missing coverage floor must fail closed.',
          providers: { default: { testCommand: ['node', '-e', "process.exit(require('fs').readFileSync('data.bin').includes('MUTATED') ? 1 : 0)"] } }
        }
      ]
    };
    writeFileSync(join(directory, 'guardrails/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = runMutationSuite(directory, 'smoke');
    assert.equal(result.violations.includes('mutation coverageFloor must be 100'), true);
    assert.equal(result.report.coverageFloor, null);
    assert.equal(result.report.mutants[0].status, 'killed');
    assert.equal(result.report.coverage, 100);
  });
});

test('runMutationSuite permits two survivors in a full floor-80 manifest', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'guardrails/mutation'), { recursive: true });
    writeFileSync(join(directory, 'data.bin'), 'T0T1T2T3T4T5T6T7T8T9');
    const mutants = Array.from({ length: 10 }, (_, index) => ({
      id: `mutant-${index}`,
      tier: index < 6 ? 'smoke' : 'full',
      language: 'javascript',
      file: 'data.bin',
      find: `T${index}`,
      replace: `X${index}`,
      reason: 'Count survivors against score floor 80.',
      providers: {
        default: {
          testCommand: ['node', '-e', "process.exit(/X[0-7]/.test(require('fs').readFileSync('data.bin')) ? 1 : 0)"]
        }
      }
    }));
    const config = { version: 1, floor: 80, coverageFloor: 100, timeoutMs: 30000, mutants };
    writeFileSync(join(directory, 'guardrails/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = runMutationSuite(directory, 'full');
    assert.equal(result.violations.some((item) => item.includes('mutation score')), false);
    assert.equal(result.report.score, 80);
    assert.equal(result.report.coverage, 100);
    assert.equal(result.report.mutants.filter((entry) => entry.status === 'survived').length, 2);
    config.requiredKilled = ['mutant-8'];
    writeFileSync(join(directory, 'guardrails/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const required = runMutationSuite(directory, 'full');
    assert.equal(required.violations.includes('mutation required mutant mutant-8 was survived'), true);
    assert.deepEqual(required.report.requiredKilled, ['mutant-8']);
    assert.equal(required.report.score, 80);
    assert.equal(required.report.coverage, 100);
  });
});

test('checkMutation rejects a missing or lowered coverageFloor', () => {
  withTemp((directory) => {
    copyRel(directory, files);
    const configPath = join(directory, 'guardrails/mutation/config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.coverageFloor = 99;
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = checkMutation(directory);
    assert.equal(result.violations.includes('mutation coverageFloor must be integer 100'), true);
  });
});

test('runMutationSuite rejects baseline precheck and missing commands', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'guardrails/mutation'), { recursive: true });
    writeFileSync(join(directory, 'data.bin'), 'TOKEN');
    const config = {
      version: 1,
      floor: 80,
      coverageFloor: 100,
      timeoutMs: 30000,
      mutants: [
        {
          id: 'baseline-fails',
          tier: 'smoke',
          language: 'javascript',
          file: 'data.bin',
          find: 'TOKEN',
          replace: 'MUTATED',
          reason: 'Baseline precheck must reject a failing test command.',
          providers: { default: { testCommand: ['node', '-e', 'process.exit(1)'] } }
        }
      ]
    };
    writeFileSync(join(directory, 'guardrails/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = runMutationSuite(directory, 'smoke');
    assert.equal(result.violations.some((item) => item.includes('baseline precheck failed')), true);
    assert.equal(result.report.mutants[0].status, 'invalid');
    assert.equal(readFileSync(join(directory, 'data.bin'), 'utf8'), 'TOKEN');
  });
});

test('commandFor selects providers.rust.testCommand for Rust mutants', () => {
  const mutant = { language: 'rust', providers: { rust: { testCommand: ['cargo', 'test', '--test', 'evidence'] } } };
  assert.deepEqual(commandFor(mutant), ['cargo', 'test', '--test', 'evidence']);
  assert.equal(classifyOutcome(101, false, false, [1, 101]), 'killed');
  assert.equal(classifyOutcome(101, false, false), 'invalid');
});

test('runMutationSuiteFromManifest writes a custom report and executes a PATH executable', () => {
  withTemp((directory) => {
    mkdirSync(join(directory, 'provider/mutation'), { recursive: true });
    writeFileSync(join(directory, 'data.bin'), 'TOKEN');
    const config = {
      version: 1,
      floor: 0,
      coverageFloor: 100,
      timeoutMs: 30000,
      mutants: [
        {
          id: 'path-executable',
          tier: 'smoke',
          language: 'rust',
          file: 'data.bin',
          find: 'TOKEN',
          replace: 'MUTATED',
          reason: 'PATH executables must run through the generic manifest runner.',
          providers: { rust: { testCommand: ['git', '--version'] } }
        }
      ]
    };
    writeFileSync(join(directory, 'provider/mutation/config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
    const result = runMutationSuiteFromManifest(directory, 'provider/mutation/config.json', 'provider/reports/mutation.json', 'smoke');
    assert.deepEqual(result.violations, []);
    assert.equal(result.report.selected, 1);
    assert.equal(result.report.configured, 1);
    assert.equal(result.report.mutants[0].status, 'survived');
    assert.equal(result.report.coverage, 100);
    assert.equal(result.report.tier, 'smoke');
    const report = JSON.parse(readFileSync(join(directory, 'provider/reports/mutation.json'), 'utf8'));
    assert.deepEqual(report, result.report);
  });
});
