import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import process from 'node:process';
import { readJson, ROOT, runProcess } from '../lib.mjs';
import { checkContract, validateCliContract } from '../check-contract.mjs';
import {
  CONSOLE_CONTRACT_IDS,
  ROUNDTRIP_IDS,
  SERIALIZATION_FORMAT_IDS,
  checkCliSerialization,
  validateConsoleContract,
  validateSerializationContract
} from '../check-cli-serialization.mjs';
import { bundleArtifacts } from '../check-port-oracle.mjs';
import { copyRel, withTemp } from './helpers.mjs';
import { ORACLE_MARKER_FILES, writeCandidateFile } from './port-contracts-fixtures.mjs';

const TREE_FILES = [
  'guardrails/contracts',
  'guardrails/inventory.json',
  'guardrails/scripts/check_cli_contract.py',
  'guardrails/scripts/check-cli-serialization.mjs',
  'testDistro.py',
  ...ORACLE_MARKER_FILES
];

function withTree(callback) {
  withTemp((directory) => {
    copyRel(directory, TREE_FILES);
    callback(directory);
  });
}

function mutateJson(directory, rel, mutate, verify) {
  const target = join(directory, ...rel.split('/'));
  const original = readFileSync(target, 'utf8');
  try {
    const value = JSON.parse(original);
    mutate(value);
    writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    verify();
  } finally {
    writeFileSync(target, original, 'utf8');
  }
}

function mutateText(directory, rel, mutate, verify) {
  const target = join(directory, ...rel.split('/'));
  const original = readFileSync(target, 'utf8');
  try {
    writeFileSync(target, mutate(original), 'utf8');
    verify();
  } finally {
    writeFileSync(target, original, 'utf8');
  }
}

function assertViolation(result, expected) {
  assert.equal(result.violations.includes(expected), true, `expected ${expected} in ${JSON.stringify(result.violations)}`);
}

test('validateSerializationContract passes repository contracts', () => {
  const result = validateSerializationContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.serializationCoverage, { covered: 8, total: 8, uncovered: [] });
  assert.deepEqual(SERIALIZATION_FORMAT_IDS, [...SERIALIZATION_FORMAT_IDS].sort());
  assert.equal(SERIALIZATION_FORMAT_IDS.length, 9);
  assert.deepEqual(ROUNDTRIP_IDS, [...ROUNDTRIP_IDS].sort());
  assert.equal(ROUNDTRIP_IDS.length, 7);
});

test('validateSerializationContract rejects format scope metadata and wire drift', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.formats.find((item) => item.id === 'dot').scope = 'interchange-roundtrip';
    }, () => {
      const result = validateSerializationContract(directory);
      assertViolation(result, 'serialization format dot mismatch');
      assert.equal(result.serializationCoverage.uncovered.includes('dot'), true);
    });
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.formats.find((item) => item.id === 'graphml').wire.root = 'changed';
    }, () => {
      const result = validateSerializationContract(directory);
      assertViolation(result, 'serialization format graphml mismatch');
      assert.equal(result.serializationCoverage.uncovered.includes('graphml'), true);
    });
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.formats.find((item) => item.id === 'vectors-json').representations.push('extra');
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization format vectors-json mismatch');
    });
  });
});

test('validateSerializationContract rejects fixture mismatch and missing fixture file with no old snapshot dependency', () => {
  for (const relative of [
    'guardrails/contracts/serialization/formats.json',
    'guardrails/contracts/serialization/roundtrips.json',
    'guardrails/scripts/check-cli-serialization.mjs',
    'joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala',
    'joern-cli/src/test/scala/io/joern/joerncli/guardrails/SerializationContractSupport.scala',
    'joern-cli/src/test/scala/io/joern/joerncli/guardrails/SerializationGraphSupport.scala'
  ]) {
    const text = readFileSync(join(ROOT, relative), 'utf8');
    assert.equal(text.includes('behavior/snapshots/c2cpg.json'), false, relative);
    assert.equal(text.includes('behavior/fixtures/c2cpg.c'), false, relative);
  }
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.fixture.sourceBehaviorFixture = 'java';
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization fixture mismatch');
    });
    rmSync(join(directory, 'guardrails/contracts/cli/fixtures/flow/flow.c'));
    assertViolation(validateSerializationContract(directory), 'serialization fixture file missing guardrails/contracts/cli/fixtures/flow/flow.c');
  });
  withTree((directory) => {
    rmSync(join(directory, 'guardrails/contracts/serialization/formats.json'));
    assertViolation(validateSerializationContract(directory), 'missing guardrails/contracts/serialization/formats.json');
  });
});

test('validateSerializationContract rejects roundtrip mapping drift', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.roundTrips.find((item) => item.id === 'graphml').mode = 'decode';
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrip graphml mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/formats.json', (formats) => {
      formats.roundTrips = formats.roundTrips.filter((item) => item.id !== 'vectors-json');
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrip vectors-json mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.roundTrips[0].equal = false;
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips roundTrips mismatch');
    });
  });
});

test('validateSerializationContract rejects embedded graph digest counts and observations', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.graphDigest = '0'.repeat(64);
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips graph digest mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.nodeCount += 1;
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips counts mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.graph.nodes[0].key = '0'.repeat(64);
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips graph invalid');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.observations.dotDumpFiles.pop();
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips observations mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.observations.sarif.version = '2.0.0';
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips observations mismatch');
    });
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.graph.nodes[0].properties.FORBIDDEN = 1.5;
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips graph invalid');
    });
  });
});

test('validateSerializationContract rejects forbidden values and missing local markers', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/serialization/roundtrips.json', (roundtrips) => {
      roundtrips.observations.graphmlFiles = ['C:\\Users\\secret\\export.xml'];
    }, () => {
      assertViolation(validateSerializationContract(directory), 'serialization roundtrips forbidden value');
    });
    mutateText(directory, 'joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', (text) => text.replace('dot representations', 'dot removed'), () => {
      assertViolation(
        validateSerializationContract(directory),
        'serialization missing test marker joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala dot representations'
      );
    });
  });
  withTree((directory) => {
    rmSync(join(directory, 'joern-cli/src/main/scala/io/joern/joerncli/JoernVectors.scala'));
    assertViolation(validateSerializationContract(directory), 'serialization missing file joern-cli/src/main/scala/io/joern/joerncli/JoernVectors.scala');
  });
});

test('validateConsoleContract passes repository contracts', () => {
  const result = validateConsoleContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.consoleCoverage, { covered: 8, total: 8, uncovered: [] });
  assert.deepEqual(CONSOLE_CONTRACT_IDS, ['api', 'config', 'frontend-server', 'plugin', 'repl', 'script', 'server-config', 'workspace']);
});

test('validateConsoleContract rejects malformed contract shape and ids', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
      contract.version = 2;
    }, () => {
      assertViolation(validateConsoleContract(directory), 'console contract version must be 1');
    });
    mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
      delete contract.contracts;
    }, () => {
      assertViolation(validateConsoleContract(directory), 'console contract invalid contract shape');
    });
    mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
      contract.contracts.find((entry) => entry.id === 'workspace').id = 'extra';
    }, () => {
      assertViolation(validateConsoleContract(directory), 'console contract invalid contract workspace');
      assertViolation(validateConsoleContract(directory), 'console contract invalid contract extra');
    });
    mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
      delete contract.contracts.find((entry) => entry.id === 'api').expectations;
    }, () => {
      assertViolation(validateConsoleContract(directory), 'console contract invalid contract api');
    });
    mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
      contract.contracts.reverse();
    }, () => {
      const result = validateConsoleContract(directory);
      assert.equal(result.violations.some((item) => item.startsWith('console contract ') && item.endsWith(' mismatch') && !item.includes('expectations')), true);
    });
  });
});

test('validateConsoleContract rejects expectation drift across all eight contracts', () => {
  withTree((directory) => {
    for (const id of CONSOLE_CONTRACT_IDS) {
      mutateJson(directory, 'guardrails/contracts/console/contracts.json', (contract) => {
        contract.contracts.find((entry) => entry.id === id).expectations.drifted = true;
      }, () => {
        const result = validateConsoleContract(directory);
        assertViolation(result, `console contract ${id} expectations mismatch`);
        assert.equal(result.consoleCoverage.uncovered.includes(id), true);
      });
    }
  });
});

test('validateConsoleContract rejects missing local owner and test markers', () => {
  withTree((directory) => {
    mutateText(directory, 'console/src/main/scala/io/joern/console/PluginManager.scala', (text) => text.replaceAll('joernext-', 'changed-'), () => {
      const result = validateConsoleContract(directory);
      assertViolation(result, 'console missing owner marker console/src/main/scala/io/joern/console/PluginManager.scala joernext-');
      assert.equal(result.consoleCoverage.uncovered.includes('plugin'), true);
    });
    mutateText(directory, 'console/src/test/scala/io/joern/console/HelpTests.scala', (text) => text.replace('contract repl commands', 'contract removed'), () => {
      const result = validateConsoleContract(directory);
      assertViolation(result, 'console missing test marker console/src/test/scala/io/joern/console/HelpTests.scala contract repl commands');
      assert.equal(result.consoleCoverage.uncovered.includes('repl'), true);
    });
  });
  withTree((directory) => {
    rmSync(join(directory, 'console/src/main/scala/io/joern/console/Help.scala'));
    const result = validateConsoleContract(directory);
    assertViolation(result, 'console contract missing file console/src/main/scala/io/joern/console/Help.scala');
    assert.equal(result.consoleCoverage.uncovered.includes('repl'), true);
  });
});

test('validateCliContract accepts the v2 matrix and rejects malformed commands owner tokens duplicate ids', () => {
  const base = validateCliContract(ROOT);
  assert.deepEqual(base.violations, []);
  assert.deepEqual(base.cliCoverage, { covered: 21, total: 22, uncovered: ['joern-cpg2scpg'] });
  withTree((directory) => {
    const commandId = 'joern-export-error-missing-cpg';
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      delete contract.commands[0].args;
    }, () => {
      assertViolation(validateCliContract(directory), `cli.json command ${commandId} invalid`);
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.commands[0].args.push('$UNKNOWN');
    }, () => {
      assertViolation(validateCliContract(directory), `cli.json command ${commandId} unknown placeholder $UNKNOWN`);
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.commands[0].args.push('--not-a-real-flag');
    }, () => {
      assertViolation(validateCliContract(directory), `cli.json command ${commandId} flag --not-a-real-flag missing from owner source`);
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.commands[1].id = contract.commands[0].id;
    }, () => {
      assertViolation(validateCliContract(directory), `cli.json duplicate command id ${commandId}`);
    });
  });
});

test('validateCliContract rejects workflow fixture files placeholders outputs and step shape errors', () => {
  withTree((directory) => {
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      const workflow = contract.workflows.find((item) => item.id === 'script-query-workflow');
      workflow.files.reverse();
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow script-query-workflow files must be sorted by path');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.workflows.find((item) => item.id === 'script-query-workflow').files[0].path = '$TMP/nested/file.sc';
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow script-query-workflow files path invalid $TMP/nested/file.sc');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.workflows.find((item) => item.id === 'script-query-workflow').fixture = 'missing';
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow script-query-workflow fixture invalid');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.workflows.find((item) => item.id === 'script-query-workflow').steps[0].args.push('$BAD');
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow script-query-workflow step parse-flow unknown placeholder $BAD');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.workflows.find((item) => item.id === 'flow-slice-workflow').steps.find((step) => step.id === 'slice-dataflow').outputs[0].kind = 'invalid';
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow flow-slice-workflow step slice-dataflow output kind invalid');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      contract.workflows.find((item) => item.id === 'parse-export-workflow').steps.find((step) => step.id === 'export-neo4jcsv').outputs.reverse();
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow parse-export-workflow step export-neo4jcsv outputs must be sorted by path glob and kind');
    });
    mutateJson(directory, 'guardrails/contracts/behavior/cli.json', (contract) => {
      delete contract.workflows.find((item) => item.id === 'script-query-workflow').steps[0].kind;
    }, () => {
      assertViolation(validateCliContract(directory), 'cli.json workflow script-query-workflow step parse-flow invalid');
    });
  });
});

test('checkCliSerialization CLI and candidate mode print success and fail closed', () => {
  const successLine = 'cli serialization: 9 formats (8 interchange), 7 roundtrips and 8 console contracts valid';
  const local = runProcess(process.execPath, ['guardrails/scripts/check-cli-serialization.mjs'], { cwd: ROOT });
  assert.equal(local.status, 0, local.stderr);
  assert.equal(local.stdout.includes(successLine), true);
  withTemp((candidate) => {
    writeCandidateFile(candidate, 'serialization/formats.json', readJson(ROOT, 'guardrails/contracts/serialization/formats.json'));
    writeCandidateFile(candidate, 'serialization/roundtrips.json', readJson(ROOT, 'guardrails/contracts/serialization/roundtrips.json'));
    writeCandidateFile(candidate, 'console/contracts.json', readJson(ROOT, 'guardrails/contracts/console/contracts.json'));
    writeCandidateFile(candidate, 'cpg-schema.json', readJson(ROOT, 'guardrails/contracts/cpg-schema.json'));
    writeCandidateFile(candidate, 'cli/fixtures/flow/flow.c', readFileSync(join(ROOT, 'guardrails/contracts/cli/fixtures/flow/flow.c'), 'utf8'));
    const candidateResult = runProcess(process.execPath, ['guardrails/scripts/check-cli-serialization.mjs', '--candidate', candidate], { cwd: ROOT });
    assert.equal(candidateResult.status, 0, candidateResult.stderr);
    assert.equal(candidateResult.stdout.includes(successLine), true);
    const roundtrips = readJson(candidate, 'serialization/roundtrips.json');
    roundtrips.graphDigest = '0'.repeat(64);
    writeCandidateFile(candidate, 'serialization/roundtrips.json', roundtrips);
    const tampered = runProcess(process.execPath, ['guardrails/scripts/check-cli-serialization.mjs', '--candidate', candidate], { cwd: ROOT });
    assert.equal(tampered.status, 1);
    assert.equal(tampered.stderr.includes('serialization roundtrips graph digest mismatch'), true);
    assert.equal(tampered.stdout.includes(successLine), false);
    const usage = runProcess(process.execPath, ['guardrails/scripts/check-cli-serialization.mjs', '--bad'], { cwd: ROOT });
    assert.equal(usage.status, 2);
  });
});

test('checkContract and conformance bundle wiring include new validators contracts and receipts', () => {
  const result = checkContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.serializationCoverage, { covered: 8, total: 8, uncovered: [] });
  assert.deepEqual(result.consoleCoverage, { covered: 8, total: 8, uncovered: [] });
  const portConfig = readJson(ROOT, 'guardrails/contracts/port/config.json');
  assert.equal(portConfig.layers.length, 12);
  assert.deepEqual(portConfig.layers.map((layer) => layer.id), ['schema', 'behavior', 'cli', 'serialization', 'console', 'querydb', 'fuzz', 'mutation', 'dst', 'chaos', 'model', 'lean']);
  assert.deepEqual(portConfig.layers.find((layer) => layer.id === 'serialization').floors, { minFormats: 9, minInterchangeFormats: 8, minRoundTrips: 7 });
  assert.deepEqual(portConfig.layers.find((layer) => layer.id === 'console').floors, { minContracts: 8 });
  assert.deepEqual(portConfig.conformance.cli.counts, { probes: 21, commands: 25, workflows: 3 });
  assert.deepEqual(portConfig.conformance.serialization.counts, { formats: 9, interchangeFormats: 8, roundTrips: 7 });
  assert.equal(portConfig.bundle.artifacts.length, 25);
  const entries = bundleArtifacts(ROOT);
  assert.equal(entries.length, 134);
  const paths = entries.map((entry) => entry.candidatePath);
  for (const required of [
    'cli/check_cli_contract.py',
    'cli/fixtures/flow/flow.c',
    'console/contracts.json',
    'differential/config.json',
    'differential/fuzz-vectors.json',
    'querydb/config.json',
    'querydb/traversal.json',
    'serialization/check-cli-serialization.mjs',
    'serialization/formats.json',
    'serialization/roundtrips.json'
  ]) assert.equal(paths.includes(required), true);
  const direct = checkCliSerialization(ROOT);
  assert.deepEqual(direct.violations, []);
});
