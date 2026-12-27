import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, ROOT, readJson } from '../lib.mjs';
import { checkContract } from '../check-contract.mjs';
import { copyRel, withTemp } from './helpers.mjs';
import { ORACLE_MARKER_FILES } from './port-contracts-fixtures.mjs';

function fixtureFiles() {
  const config = readJson(ROOT, 'guardrails/contracts/behavior/config.json');
  return [
    'build.sbt',
    'guardrails/contracts',
    'guardrails/inventory.json',
    'guardrails/scripts/check_cli_contract.py',
    'testDistro.py',
    'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala',
    ...config.fixtures.map((fixture) => fixture.providers.scala.testPath),
    ...ORACLE_MARKER_FILES
  ];
}

function mutateJson(path, mutate) {
  const value = JSON.parse(readFileSync(path, 'utf8'));
  mutate(value);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeValue(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function hasViolation(result, expected) {
  return result.violations.some((item) => item.includes(expected));
}

test('checkContract passes on repository contracts and snapshots', () => {
  const result = checkContract(ROOT);
  assert.deepEqual(result.violations, []);
  assert.equal(result.behaviorCoverage.covered, 13);
  assert.equal(result.behaviorCoverage.total, 13);
  assert.equal(result.cliCoverage.covered, 21);
  assert.equal(result.cliCoverage.total, 22);
  assert.deepEqual(result.cliCoverage.uncovered, ['joern-cpg2scpg']);
  assert.deepEqual(result.serializationCoverage, { covered: 8, total: 8, uncovered: [] });
  assert.deepEqual(result.consoleCoverage, { covered: 8, total: 8, uncovered: [] });
  const schema = readJson(ROOT, 'guardrails/contracts/cpg-schema.json');
  assert.equal(schema.version, 3);
  assert.deepEqual(schema.nodeProperties.TAG_NODE_PAIR, []);
  assert.equal(schema.edgeEndpoints.source, 'GraphSchema neighboraccessors');
  assert.equal(Object.keys(schema.edgeEndpoints.edges).length, 34);
  const config = readJson(ROOT, 'guardrails/contracts/behavior/config.json');
  assert.equal(config.version, 2);
  assert.equal(config.dataflowGapFrontends.length, 0);
  assert.equal(config.fixtures.every((fixture) => fixture.dataflow === true), true);
  assert.deepEqual(config.divergences, []);
});

test('checkContract rejects an unsorted snapshot query result', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json'), (snapshot) => {
      snapshot.queryResults.methods = ['z', 'a'];
    });
    const result = checkContract(directory);
    assert.equal(hasViolation(result, 'snapshot c2cpg queryResults.methods must be sorted string array'), true);
  });
});

test('checkContract rejects cpgVersion drift and malformed schema metadata', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const schemaPath = join(directory, 'guardrails/contracts/cpg-schema.json');
    const original = readJson(directory, 'guardrails/contracts/cpg-schema.json');
    const assertViolation = (mutate, expected) => {
      const schema = JSON.parse(JSON.stringify(original));
      mutate(schema);
      writeValue(schemaPath, schema);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    assertViolation((schema) => {
      schema.cpgVersion = '0.0.0';
    }, 'cpg-schema cpgVersion 0.0.0 differs from build.sbt');
    assertViolation((schema) => {
      delete schema.nodeProperties.CALL;
    }, 'cpg-schema nodeProperties keys must equal nodeTypes');
    assertViolation((schema) => {
      schema.nodeProperties.CALL = [...schema.nodeProperties.CALL].reverse();
    }, 'cpg-schema nodeProperties CALL must be sorted unique string array');
    assertViolation((schema) => {
      schema.nodeProperties.CALL = [...schema.nodeProperties.CALL, 'ZZ_UNKNOWN'].sort();
    }, 'cpg-schema nodeProperties references unknown property ZZ_UNKNOWN');
    assertViolation((schema) => {
      delete schema.propertyTypes.NAME;
    }, 'cpg-schema propertyTypes keys must equal nodeProperties property union');
    assertViolation((schema) => {
      schema.propertyTypes.NAME.formalType = 'MysteryType';
    }, 'cpg-schema propertyTypes NAME invalid');
    assertViolation((schema) => {
      schema.propertyTypes.NAME.formalQuantity = 'QtyMaybe';
    }, 'cpg-schema propertyTypes NAME invalid');
    assertViolation((schema) => {
      schema.propertyDefaults.NAME = null;
    }, 'cpg-schema propertyDefaults NAME must be scalar');
    assertViolation((schema) => {
      schema.propertyDefaults.ZZ_UNKNOWN = 1;
    }, 'cpg-schema propertyDefaults keys must be sorted subset of propertyTypes');
    assertViolation((schema) => {
      delete schema.edgeProperties.AST;
    }, 'cpg-schema edgeProperties keys must equal edgeTypes');
    assertViolation((schema) => {
      schema.edgeProperties.AST = '';
    }, 'cpg-schema edgeProperties AST must be non-empty string or null');
    assertViolation((schema) => {
      delete schema.edgeEndpoints;
    }, 'cpg-schema edgeEndpoints metadata invalid');
    assertViolation((schema) => {
      delete schema.edgeEndpoints.edges.AST;
    }, 'cpg-schema edgeEndpoints keys must equal edgeTypes');
    assertViolation((schema) => {
      schema.edgeEndpoints.edges.AST.pairs[0].source = 'ZZ_UNKNOWN';
    }, 'cpg-schema edgeEndpoints references unknown node label ZZ_UNKNOWN');
    assertViolation((schema) => {
      schema.edgeEndpoints.edges.AST.pairs[0].cardinalityOut = 'sometimes';
    }, 'cpg-schema edgeEndpoints AST invalid');
  });
});

test('checkContract rejects unsorted or malformed dataflow flows', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/snapshots/javasrc2cpg.json'), (snapshot) => {
      snapshot.dataflowFlows = [['sink', 'source'], ['only-one']];
    });
    const result = checkContract(directory);
    assert.equal(hasViolation(result, 'dataflowFlows must be sorted unique non-empty string arrays'), true);
  });
});

test('checkContract rejects excluded frontends beyond ghidra2cpg', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/config.json'), (config) => {
      config.excluded.push({ frontend: 'c2cpg', reason: 'Bypass the behavior snapshot for the C frontend.' });
    });
    const result = checkContract(directory);
    assert.equal(hasViolation(result, 'must not bypass frontend "c2cpg"'), true);
  });
});

test('checkContract rejects CLI probe parity mismatches in both directions', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.entries = cli.entries.filter((entry) => entry.binary !== 'joern');
    });
    const missingProbe = checkContract(directory);
    assert.equal(missingProbe.violations.includes('cli.json missing probe for inventory binary joern'), true);
    mutateJson(join(directory, 'guardrails/inventory.json'), (inventory) => {
      inventory.cli = inventory.cli.filter((entry) => entry.binary !== 'c2cpg');
    });
    const missingInventory = checkContract(directory);
    assert.equal(missingInventory.violations.includes('cli.json probe binary missing from inventory cli: c2cpg'), true);
  });
});

test('checkContract rejects a probe for a known-uncovered binary and reports behavior debt', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.entries.push({ binary: 'joern-cpg2scpg', args: ['--help'], exitCode: 0, firstToken: 'joern' });
      cli.entries.sort((left, right) => (left.binary < right.binary ? -1 : left.binary > right.binary ? 1 : 0));
    });
    const result = checkContract(directory);
    assert.equal(result.violations.includes('cliKnownUncovered binary must not have cli.json probe: joern-cpg2scpg'), true);
  });
});

test('checkContract rejects duplicate CLI probe binaries', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.entries.splice(1, 0, { ...cli.entries[0] });
    });
    const result = checkContract(directory);
    assert.equal(result.violations.includes('cli.json has duplicate probe binaries'), true);
  });
});

test('checkContract rejects malformed snapshot version, canonical node/edge records, hashes, counts and endpoint labels', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const snapshotPath = join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json');
    const original = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    const assertViolation = (mutate, expected) => {
      const snapshot = JSON.parse(JSON.stringify(original));
      mutate(snapshot);
      writeValue(snapshotPath, snapshot);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    assertViolation((snapshot) => {
      snapshot.version = 1;
    }, 'snapshot c2cpg version must be 3');
    assertViolation((snapshot) => {
      snapshot.nodes[0].key = '0'.repeat(64);
    }, 'snapshot c2cpg node key mismatch');
    assertViolation((snapshot) => {
      snapshot.nodes[0].label = 'NOT_A_NODE_LABEL';
    }, 'snapshot c2cpg nodes unknown label NOT_A_NODE_LABEL');
    assertViolation((snapshot) => {
      snapshot.nodes[0].properties = { NOT_A_PROPERTY: 42 };
    }, 'snapshot c2cpg node properties invalid');
    assertViolation((snapshot) => {
      snapshot.nodes[0].properties = { NAME: 'C:\\Users\\Someone\\secret.rs' };
    }, 'snapshot c2cpg node properties invalid');
    assertViolation((snapshot) => {
      snapshot.nodes[0].properties = { NAME: 1.5 };
    }, 'snapshot c2cpg node properties invalid');
    assertViolation((snapshot) => {
      const keys = Object.keys(snapshot.nodeCounts);
      snapshot.nodeCounts[keys[0]] += 1;
    }, 'snapshot c2cpg nodeCounts mismatch');
    assertViolation((snapshot) => {
      snapshot.edges[0].src = 'f'.repeat(64);
    }, `snapshot c2cpg edge endpoint missing ${'f'.repeat(64)}`);
    assertViolation((snapshot) => {
      snapshot.edges[0].label = 'NOT_AN_EDGE_LABEL';
    }, 'snapshot c2cpg edges unknown label NOT_AN_EDGE_LABEL');
    assertViolation((snapshot) => {
      const edge = snapshot.edges.find((record) => record.label !== 'REACHING_DEF') ?? snapshot.edges[0];
      edge.property = 'unexpected';
    }, 'snapshot c2cpg edge property invalid');
    assertViolation((snapshot) => {
      const edge = snapshot.edges.find((record) => record.label !== 'REACHING_DEF') ?? snapshot.edges[0];
      edge.property = 'C:\\Users\\Someone\\secret';
    }, 'snapshot c2cpg edge property invalid');
    assertViolation((snapshot) => {
      const edge = snapshot.edges.find((record) => record.label === 'REACHING_DEF') ?? snapshot.edges[0];
      edge.property = 9007199254740992;
    }, 'snapshot c2cpg edge property invalid');
    assertViolation((snapshot) => {
      const keys = Object.keys(snapshot.edgeCounts);
      snapshot.edgeCounts[keys[0]] += 1;
    }, 'snapshot c2cpg edgeCounts mismatch');
    assertViolation((snapshot) => {
      const edge = snapshot.edges.find((record) => record.label === 'CFG') ?? snapshot.edges[0];
      edge.label = 'INHERITS_FROM';
      edge.property = null;
    }, 'snapshot c2cpg edge endpoint not allowed INHERITS_FROM');
  });
});

test('checkContract rejects malformed canonical JSON ordering and verifies the shared special-character vector', () => {
  assert.equal(
    canonicalJson({ b: 'é\n"\\\u0001', a: true }),
    '{"a":true,"b":"\\u00e9\\u000a\\"\\\\\\u0001"}'
  );
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const snapshotPath = join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json');
    const original = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    const writeSnapshot = (snapshot) => {
      writeValue(snapshotPath, snapshot);
      return checkContract(directory);
    };
    const swappedNodes = JSON.parse(JSON.stringify(original));
    const nodeSwapIndex = swappedNodes.nodes.findIndex((record, index) => {
      if (index + 1 >= swappedNodes.nodes.length) return false;
      const current = canonicalJson({ label: record.label, properties: record.properties });
      const next = swappedNodes.nodes[index + 1];
      const nextText = canonicalJson({ label: next.label, properties: next.properties });
      return current !== nextText;
    });
    const tempNode = swappedNodes.nodes[nodeSwapIndex];
    swappedNodes.nodes[nodeSwapIndex] = swappedNodes.nodes[nodeSwapIndex + 1];
    swappedNodes.nodes[nodeSwapIndex + 1] = tempNode;
    const nodeResult = writeSnapshot(swappedNodes);
    assert.equal(nodeResult.violations.includes('snapshot c2cpg nodes must be sorted canonical records'), true);
    const swappedEdges = JSON.parse(JSON.stringify(original));
    const edgeSwapIndex = swappedEdges.edges.findIndex((record, index) => {
      if (index + 1 >= swappedEdges.edges.length) return false;
      return canonicalJson(record) !== canonicalJson(swappedEdges.edges[index + 1]);
    });
    const tempEdge = swappedEdges.edges[edgeSwapIndex];
    swappedEdges.edges[edgeSwapIndex] = swappedEdges.edges[edgeSwapIndex + 1];
    swappedEdges.edges[edgeSwapIndex + 1] = tempEdge;
    const edgeResult = writeSnapshot(swappedEdges);
    assert.equal(edgeResult.violations.includes('snapshot c2cpg edges must be sorted canonical records'), true);
  });
});

test('checkContract rejects dataflowGapFrontends mismatch and unknown expanded queryResults arrays', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/config.json'), (config) => {
      config.dataflowGapFrontends.push('c2cpg');
      config.dataflowGapFrontends.sort();
    });
    const gapResult = checkContract(directory);
    assert.equal(gapResult.violations.includes('behavior dataflowGapFrontends mismatch'), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json'), (snapshot) => {
      snapshot.queryResults.extra = [];
    });
    const queryResult = checkContract(directory);
    assert.equal(queryResult.violations.includes('snapshot c2cpg queryResults keys must be sorted exact query names'), true);
  });
});

test('checkContract rejects malformed CLI v2 commands workflows fixture ownership', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.commands[0].args.push('$BAD');
    });
    const commandResult = checkContract(directory);
    assert.equal(commandResult.violations.some((item) => item.includes('cli.json command joern-export-error-missing-cpg unknown placeholder $BAD')), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.commands[0].args.pop();
    });
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.workflows.find((workflow) => workflow.id === 'script-query-workflow').files[0].path = '$TMP/nested/file.sc';
    });
    const workflowResult = checkContract(directory);
    assert.equal(workflowResult.violations.some((item) => item.includes('cli.json workflow script-query-workflow files path invalid')), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.workflows.find((workflow) => workflow.id === 'script-query-workflow').files[0].path = '$TMP/hello.sc';
      cli.fixtures[0].file = 'flow/other.c';
    });
    const fixtureResult = checkContract(directory);
    assert.equal(fixtureResult.violations.includes('cli.json fixtures mismatch'), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/cli.json'), (cli) => {
      cli.fixtures[0].file = 'flow/flow.c';
    });
    const operatorPath = join(directory, 'joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala');
    const original = readFileSync(operatorPath, 'utf8');
    try {
      writeFileSync(operatorPath, original.replaceAll('unsupportedCombination', 'unsupportedRemoved'), 'utf8');
      const ownerResult = checkContract(directory);
      assert.equal(ownerResult.violations.some((item) => item.includes('cli.json missing owner marker') && item.includes('unsupportedCombination')), true);
    } finally {
      writeFileSync(operatorPath, original, 'utf8');
    }
  });
});

test('checkContract rejects serialization and console contract drift', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    mutateJson(join(directory, 'guardrails/contracts/serialization/formats.json'), (formats) => {
      formats.formats.find((item) => item.id === 'dot').scope = 'interchange-roundtrip';
    });
    assert.equal(
      checkContract(directory).violations.includes('serialization format dot mismatch'),
      true
    );
    mutateJson(join(directory, 'guardrails/contracts/serialization/formats.json'), (formats) => {
      formats.formats.find((item) => item.id === 'dot').scope = 'interchange-oneway';
    });
    mutateJson(join(directory, 'guardrails/contracts/serialization/roundtrips.json'), (roundtrips) => {
      roundtrips.graphDigest = '0'.repeat(64);
    });
    assert.equal(
      checkContract(directory).violations.includes('serialization roundtrips graph digest mismatch'),
      true
    );
    mutateJson(join(directory, 'guardrails/contracts/serialization/roundtrips.json'), (roundtrips) => {
      roundtrips.graphDigest = readJson(ROOT, 'guardrails/contracts/serialization/roundtrips.json').graphDigest;
    });
    mutateJson(join(directory, 'guardrails/contracts/console/contracts.json'), (contract) => {
      contract.contracts.find((entry) => entry.id === 'api').expectations.array = false;
    });
    assert.equal(
      checkContract(directory).violations.includes('console contract api expectations mismatch'),
      true
    );
  });
});

test('checkContract rejects malformed project manifests, ignored-path observables and config v2 drift', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const manifestPath = join(directory, 'guardrails/contracts/behavior/fixtures/c2cpg.json');
    const originalManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const assertManifestViolation = (mutate, expected) => {
      const manifest = JSON.parse(JSON.stringify(originalManifest));
      mutate(manifest);
      writeValue(manifestPath, manifest);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    assertManifestViolation((manifest) => {
      manifest.files[0].path = '../escape.c';
    }, 'behavior project c2cpg path invalid');
    assertManifestViolation((manifest) => {
      manifest.files = manifest.files.filter((file) => !file.path.startsWith('ignored/'));
    }, 'behavior project c2cpg options invalid');
    assertManifestViolation((manifest) => {
      manifest.files.pop();
    }, 'behavior project c2cpg files invalid');
    assertManifestViolation((manifest) => {
      manifest.files[0] = { path: manifest.files[0].path, content: manifest.files[0].content };
    }, 'behavior project c2cpg files invalid');
    assertManifestViolation((manifest) => {
      manifest.options.ignoredPaths = ['other/'];
    }, 'behavior project c2cpg options invalid');
    assertManifestViolation((manifest) => {
      manifest.errorInput.path = manifest.files[0].path;
    }, 'behavior project c2cpg errorInput invalid');
    assertManifestViolation((manifest) => {
      manifest.semantics = [];
    }, 'behavior project c2cpg semantics invalid');
    assertManifestViolation((manifest) => {
      manifest.semantics[0].regex = '(?i).*sanitize.*';
    }, 'behavior project c2cpg semantics invalid');
    assertManifestViolation((manifest) => {
      manifest.version = 2;
    }, 'behavior project c2cpg manifest invalid');
    mutateJson(join(directory, 'guardrails/contracts/behavior/config.json'), (config) => {
      config.version = 1;
    });
    let result = checkContract(directory);
    assert.equal(result.violations.includes('behavior config version must be 2'), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/config.json'), (config) => {
      config.version = 2;
      config.fixtures.find((fixture) => fixture.id === 'c2cpg').sourceFile = 'guardrails/contracts/behavior/fixtures/c2cpg.c';
    });
    result = checkContract(directory);
    assert.equal(hasViolation(result, 'behavior fixture c2cpg sourceFile must match guardrails/contracts/behavior/fixtures/c2cpg.json'), true);
    mutateJson(join(directory, 'guardrails/contracts/behavior/config.json'), (config) => {
      config.fixtures.find((fixture) => fixture.id === 'c2cpg').sourceFile = 'guardrails/contracts/behavior/fixtures/c2cpg.json';
    });
    writeValue(manifestPath, originalManifest);
    mutateJson(join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json'), (snapshot) => {
      snapshot.queryResults.files = ['ignored/Generated.c'];
    });
    result = checkContract(directory);
    assert.equal(hasViolation(result, 'snapshot c2cpg ignored project file present ignored/Generated.c'), true);
  });
});

test('checkContract rejects edge endpoint metadata drift, missing endpoint metadata, snapshot v3 top-level/observable/error-input/semantics violations and malformed divergence entries', () => {
  withTemp((directory) => {
    copyRel(directory, fixtureFiles());
    const schemaPath = join(directory, 'guardrails/contracts/cpg-schema.json');
    const originalSchema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    const assertSchemaViolation = (mutate, expected) => {
      const schema = JSON.parse(JSON.stringify(originalSchema));
      mutate(schema);
      writeValue(schemaPath, schema);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    assertSchemaViolation((schema) => {
      schema.edgeEndpoints.source = 'manual';
    }, 'cpg-schema edgeEndpoints metadata invalid');
    assertSchemaViolation((schema) => {
      schema.edgeEndpoints.edges.AST.pairs[0].cardinalityIn = 'many';
      schema.edgeEndpoints.edges.AST.pairs[0].cardinalityOut = 'many';
      schema.edgeEndpoints.edges.AST.sources = ['ZZ_UNKNOWN'];
    }, 'cpg-schema edgeEndpoints AST invalid');
    writeValue(schemaPath, originalSchema);
    const snapshotPath = join(directory, 'guardrails/contracts/behavior/snapshots/c2cpg.json');
    const originalSnapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    const assertSnapshotViolation = (mutate, expected) => {
      const snapshot = JSON.parse(JSON.stringify(originalSnapshot));
      mutate(snapshot);
      writeValue(snapshotPath, snapshot);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    assertSnapshotViolation((snapshot) => {
      snapshot.extra = true;
    }, 'snapshot c2cpg top-level keys invalid');
    assertSnapshotViolation((snapshot) => {
      const entries = Object.entries(snapshot);
      const reordered = Object.fromEntries([entries[1], entries[0], ...entries.slice(2)]);
      for (const key of Object.keys(snapshot)) delete snapshot[key];
      Object.assign(snapshot, reordered);
    }, 'snapshot c2cpg top-level keys invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.cfg = [];
    }, 'snapshot c2cpg observables cfg mismatch');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.sourceLocations = [];
    }, 'snapshot c2cpg observables sourceLocations mismatch');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.semantics[0].regex = '.*sanitize.*';
    }, 'snapshot c2cpg observables semantics invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.semantics[0].defaultFlows = [];
    }, 'snapshot c2cpg observables semantics invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.semantics[0].defaultFlows = [...snapshot.observables.semantics[0].defaultFlows].reverse();
    }, 'snapshot c2cpg observables semantics invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.resolvedCalls = [];
    }, 'snapshot c2cpg observables resolvedCalls invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.observables.reachableBy = [];
    }, 'snapshot c2cpg observables reachableBy invalid');
    assertSnapshotViolation((snapshot) => {
      const call = snapshot.observables.resolvedCalls.find((record) => record.calleesNoResolve.length > 0);
      call.calleesNoResolve = ['src\\Main.c::main'];
    }, 'snapshot c2cpg contains native path separator src\\Main.c');
    assertSnapshotViolation((snapshot) => {
      snapshot.errorInputs[0].path = 'src/Other.c';
    }, 'snapshot c2cpg errorInputs invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.errorInputs[0].outcome = 'rejected';
    }, 'snapshot c2cpg errorInputs invalid');
    assertSnapshotViolation((snapshot) => {
      snapshot.queryResults.overlays = [];
    }, 'snapshot c2cpg queryResults.overlays mismatch');
    writeValue(snapshotPath, originalSnapshot);
    const configPath = join(directory, 'guardrails/contracts/behavior/config.json');
    const originalConfig = JSON.parse(readFileSync(configPath, 'utf8'));
    const assertDivergenceViolation = (mutate, expected) => {
      const config = JSON.parse(JSON.stringify(originalConfig));
      mutate(config);
      writeValue(configPath, config);
      const result = checkContract(directory);
      assert.equal(hasViolation(result, expected), true, `expected ${expected} in ${JSON.stringify(result.violations.slice(0, 8))}`);
    };
    const validEntry = {
      expected: 'candidateCode',
      fixture: 'c2cpg',
      id: 'RD-001',
      pointer: '/observables/resolvedCalls/0/code',
      reason: 'Approved candidate resolved-call divergence for the oracle.'
    };
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, pointer: '/nodes' }];
    }, 'behavior divergence RD-001 pointer invalid');
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, fixture: 'missingFixture' }];
    }, 'behavior divergence RD-001 fixture unknown');
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, expected: { nested: 'C:\\Users\\Someone\\secret' } }];
    }, 'behavior divergence RD-001 expected invalid');
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, reason: 'short' }];
    }, 'behavior divergence RD-001 reason missing');
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, kind: 'missing' }];
    }, 'behavior divergence RD-001 invalid');
    assertDivergenceViolation((config) => {
      config.divergences = [validEntry, { ...validEntry, id: 'RD-002' }];
    }, 'behavior divergences duplicate target c2cpg /observables/resolvedCalls/0/code');
    assertDivergenceViolation((config) => {
      config.divergences = [{ ...validEntry, id: 'RD-002' }, { ...validEntry, id: 'RD-001' }];
    }, 'behavior divergences must be sorted unique array');
    assertDivergenceViolation((config) => {
      config.divergences = [validEntry, { ...validEntry, id: 'RD-001' }];
    }, 'behavior divergence RD-001 duplicate');
  });
});
