import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { canonicalJson, ROOT, runProcess, sha256Bytes } from '../lib.mjs';
import { parseStrictJson } from '../check-port-parity.mjs';
import { runFastChecks } from '../check-all.mjs';
import { applyLedger, buildGraphObservation, computeDiff, decodeGraphson, divergenceFingerprint, firstToken, loadLiveConfig, normalizeCliResult, normalizeCliStream, normalizeGraphml, normalizeNeo4jCsv, validateLedger, validateLiveSnapshot, validateQueryResult, writeDiff } from '../live-differential-lib.mjs';
import { runLiveDifferential, validateLiveDifferentialContract } from '../check-live-differential.mjs';
import { assertFullSnapshotBoundary, assertLiveLedgerIsolation, assertLiveStagingAndSalt } from './live-differential-adaptation-fixtures.mjs';
import { runBoundedProcess, sanitizedEnvironment } from '../live-differential-process.mjs';
import { prepareCandidate } from '../live-differential-runtime.mjs';
import {
  copyHarnessForCli, expectConfigViolation, graphmlSampleFiles, graphsonSample, initGitRoot, makeRoot, neo4jSampleFiles,
  queryValue, readJsonFile, recordCandidateCommit, runMissingLauncherCase, runOptions, runPair, runSpawnFailureCase, withTempDir, writeCandidateRepo, writeFakeScalaTools, writeJsonFile, writeLedger, writeLiveRoot
} from './live-differential-fixtures.mjs';
const CONFIG_REL = 'guardrails/contracts/live-differential/config.json';
test('validateLiveDifferentialContract passes repository contract and ledger', () => {
  assert.deepEqual(validateLiveDifferentialContract(ROOT), { violations: [] });
  const config = loadLiveConfig(ROOT);
  const port = readJsonFile(join(ROOT, 'guardrails/contracts/port/config.json'));
  assert.equal(config.providers.candidate.id, port.bundle.candidateManifest.provider); assert.equal(config.providers.candidate.manifest, port.bundle.candidateManifest.path);
  assert.deepEqual(readJsonFile(join(ROOT, 'guardrails/contracts/live-differential/divergences.json')), { version: 1, entries: [] });
  assertLiveLedgerIsolation();
  const checks = runFastChecks(ROOT);
  assert.equal(checks.length, 20);
  assert.deepEqual(checks.find((entry) => entry.name === 'live-differential').violations, []);
  const cli = runProcess(process.execPath, ['guardrails/scripts/check-live-differential.mjs', '--contract'], { cwd: ROOT });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, 'live differential: contract valid\n');
});
test('validateLiveDifferentialContract rejects malformed config, unsafe paths, missing scenarios and port binding drift', async () => {
  await withTempDir(async (base) => {
    const root = writeLiveRoot(join(base, 'root'));
    initGitRoot(root);
    const baseline = readFileSync(join(root, CONFIG_REL), 'utf8');
    assert.deepEqual(validateLiveDifferentialContract(root), { violations: [] });
    expectConfigViolation(root, baseline, (config) => { config.version = 2; }, 'live differential config version must be 1');
    expectConfigViolation(root, baseline, (config) => { delete config.protocol; }, 'live differential config keys mismatch');
    for (const mutate of [
      (config) => { config.protocol.operationTimeoutMs = 0; },
      (config) => { config.protocol.probeTimeoutMs = 3600001; },
      (config) => { config.protocol.maxOutputBytes = 64 * 1024 * 1024 + 1; },
      (config) => { config.protocol.refinementRounds = 11; },
      (config) => { config.protocol.maxLedgerEntries = 1001; },
      (config) => { config.protocol.requiredOverlayPrefix = ['base']; },
      (config) => { config.protocol.surfaces = ['cpg']; },
      (config) => { config.protocol.extra = true; }
    ]) expectConfigViolation(root, baseline, mutate, 'live differential config protocol invalid');
    expectConfigViolation(root, baseline, (config) => { config.queries = config.queries.filter((entry) => entry !== 'calls'); }, 'live differential config queries must equal sorted snapshot query names');
    expectConfigViolation(root, baseline, (config) => { config.inputs.schema = 'guardrails/contracts/missing.json'; }, 'live differential config input paths invalid');
    expectConfigViolation(root, baseline, (config) => { config.inputOverrides.jimple2cpg.preparation = 'none'; }, 'live differential config input overrides invalid');
    expectConfigViolation(root, baseline, (config) => { config.serializationScenarios.reverse(); }, 'live differential config serialization scenarios must be sorted unique ids');
    expectConfigViolation(root, baseline, (config) => { config.serializationScenarios.pop(); }, 'live differential config serialization c2cpg-all-neo4jcsv invalid');
    expectConfigViolation(root, baseline, (config) => { config.serializationScenarios[0].behaviorScenario = 'missing'; }, 'live differential config serialization c2cpg-all-graphml behavior scenario missing');
    expectConfigViolation(root, baseline, (config) => { config.files.report = '../report.json'; }, 'live differential config paths unsafe ../report.json');
    expectConfigViolation(root, baseline, (config) => { config.files.diffs = 'guardrails/reports/other'; }, 'live differential config paths unsafe guardrails/reports/other');
    expectConfigViolation(root, baseline, (config) => { config.providers.candidate.environmentKeys = ['LANG']; }, 'live differential config providers invalid');
    expectConfigViolation(root, baseline, (config) => { config.providers.oracle.script = 'guardrails/scripts/other.mjs'; }, 'live differential config providers invalid');
    const portPath = join(root, 'guardrails/contracts/port/config.json');
    const portBaseline = readFileSync(portPath, 'utf8');
    const port = JSON.parse(portBaseline);
    port.bundle.candidateManifest.provider = 'other';
    writeJsonFile(portPath, port);
    assert.equal(validateLiveDifferentialContract(root).violations.includes('live differential config port candidate contract mismatch'), true);
    writeFileSync(portPath, portBaseline, 'utf8');
    expectConfigViolation(root, baseline, (config) => { config.serializationScenarios[0].format = 'neo4jcsv'; }, 'live differential config serialization scenario c2cpg-all-graphml changed against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.queries = config.queries.filter((entry) => entry !== 'calls'); }, 'live differential config query calls removed against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.protocol.operationTimeoutMs = 299999; }, 'live differential config protocol operationTimeoutMs lowered against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.protocol.probeTimeoutMs = 119999; }, 'live differential config protocol probeTimeoutMs lowered against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.protocol.maxOutputBytes = 1048575; }, 'live differential config protocol maxOutputBytes lowered against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.protocol.refinementRounds = 3; }, 'live differential config protocol refinementRounds lowered against base', { baseRef: 'HEAD' });
    expectConfigViolation(root, baseline, (config) => { config.protocol.maxLedgerEntries = 65; }, 'live differential config protocol maxLedgerEntries increased against base', { baseRef: 'HEAD' });
  });
});
test('validateLedger rejects malformed, duplicate, unsorted, incomplete and oversized entries', () => {
  const config = loadLiveConfig(ROOT);
  const errors = [];
  validateLedger(null, config, errors);
  assert.equal(errors.includes('live differential ledger version must be 1'), true);
  assert.equal(errors.includes('live differential ledger entries must be an array'), true);
  const baseEntry = { fingerprint: 'a'.repeat(64), id: 'LD-001', owner: 'team', reason: 'one two three four', scenario: 'c2cpg', subject: 'calls', surface: 'queryResults' };
  const valid = [];
  validateLedger({ version: 1, entries: [baseEntry] }, config, valid);
  assert.deepEqual(valid, []);
  const invalid = [];
  validateLedger({ version: 2, entries: [{ ...baseEntry, id: 'bad', owner: ' ', fingerprint: 'xyz', reason: 'short' }] }, config, invalid);
  assert.equal(invalid.includes('live differential ledger version must be 1'), true);
  assert.equal(invalid.includes('live differential ledger entry invalid bad'), true);
  assert.equal(invalid.includes('live differential ledger invalid fingerprint bad'), true);
  assert.equal(invalid.includes('live differential ledger entry reason incomplete bad'), true);
  const duplicates = [];
  validateLedger({ version: 1, entries: [baseEntry, { ...baseEntry, subject: 'files' }, { ...baseEntry, id: 'LD-002' }] }, config, duplicates);
  assert.equal(duplicates.includes('live differential ledger duplicate id LD-001'), true);
  assert.equal(duplicates.includes('live differential ledger duplicate key queryResults/c2cpg/calls'), true);
  const unsorted = [];
  validateLedger({ version: 1, entries: [{ ...baseEntry, id: 'LD-002' }, baseEntry] }, config, unsorted);
  assert.equal(unsorted.includes('live differential ledger entries must be sorted by id'), true);
  const oversized = [];
  const entries = Array.from({ length: 65 }, (_, index) => ({ ...baseEntry, id: `LD-${String(index + 1).padStart(3, '0')}`, subject: `subject-${index}` }));
  validateLedger({ version: 1, entries }, config, oversized);
  assert.equal(oversized.includes('live differential ledger exceeds max entries'), true);
});
test('runLiveDifferential passes with matching neutral providers and writes deterministic reports and diffs', async () => {
  await withTempDir(async (base) => {
    const firstRoot = makeRoot(base, 'first');
    const firstRepo = writeCandidateRepo(join(base, 'first/candidate'));
    const secondRoot = makeRoot(base, 'second');
    const secondRepo = writeCandidateRepo(join(base, 'second/candidate'));
    const first = await runLiveDifferential(firstRoot, runOptions(firstRepo));
    const second = await runLiveDifferential(secondRoot, runOptions(secondRepo));
    assert.deepEqual(first.violations, []); assert.deepEqual(second.violations, []);
    const firstText = readFileSync(join(firstRoot, first.reportPath), 'utf8');
    const secondText = readFileSync(join(secondRoot, second.reportPath), 'utf8');
    assert.equal(firstText, secondText);
    assert.equal(firstText.endsWith('\n'), true);
    assert.equal(firstText.includes('\r'), false);
    assert.equal(firstText.includes(base), false);
    assert.equal(firstText.match(/20\d\d-\d\d-\d\dT/) === null, true);
    const report = JSON.parse(firstText);
    assert.deepEqual(Object.keys(report), ['version', 'status', 'protocolVersion', 'challengeSeed', 'configSha256', 'ledgerSha256', 'oracle', 'candidate', 'summary', 'surfaces', 'divergences', 'staleLedgerEntries', 'violations']);
    assert.equal(report.status, 'passed'); assert.equal(report.challengeSeed, 1); assert.equal(report.protocolVersion, 1);
    assert.deepEqual(report.summary, { expected: 221, comparisons: 221, matched: 221, known: 0, unexpected: 0, staleLedgerEntries: 0, scenarios: { behavior: 13, cli: 21, serialization: 2 } });
    assert.deepEqual(report.surfaces.map((surface) => [surface.id, surface.comparisons, surface.matched, surface.divergences]), [['cpg', 13, 13, 0], ['queryResults', 130, 130, 0], ['dataflowFlows', 13, 13, 0], ['cli', 63, 63, 0], ['serialization', 2, 2, 0]]);
    assert.deepEqual(report.divergences, []);
    assert.deepEqual(report.staleLedgerEntries, []);
    assert.deepEqual(report.violations, []);
    assert.equal(report.configSha256, sha256Bytes(readFileSync(join(firstRoot, CONFIG_REL))));
    assert.equal(report.ledgerSha256, sha256Bytes(readFileSync(join(firstRoot, 'guardrails/contracts/live-differential/divergences.json'))));
    assert.deepEqual(Object.keys(report.oracle), ['id', 'implementation', 'repoCommit', 'scriptPath', 'scriptSha256', 'binDir', 'launchers']);
    assert.deepEqual(Object.keys(report.candidate), ['id', 'repoCommit', 'providerPath', 'providerSha256', 'binDir', 'launchers']);
    assert.equal(report.oracle.repoCommit, null);
    assert.equal(report.oracle.scriptPath, 'guardrails/scripts/live-differential-scala-provider.mjs');
    assert.equal(report.oracle.scriptSha256, sha256Bytes(readFileSync(join(firstRoot, report.oracle.scriptPath))));
    assert.equal(report.oracle.launchers.length, 21);
    assert.equal(report.candidate.repoCommit.length, 40);
    assert.equal(report.candidate.providerPath, 'bin/provider.mjs');
    assert.equal(report.candidate.providerSha256, sha256Bytes(readFileSync(join(firstRepo, 'bin/provider.mjs'))));
    assert.equal(report.candidate.binDir, 'bin/cli');
    assert.equal(report.candidate.launchers.length, 21);
    assert.deepEqual(report.candidate.launchers.map((entry) => entry.binary), [...report.candidate.launchers.map((entry) => entry.binary)].sort());
    for (const launcher of report.candidate.launchers) {
      assert.equal(launcher.sha256, sha256Bytes(readFileSync(join(firstRepo, launcher.path))));
      assert.equal(launcher.path.startsWith('/') || launcher.path.includes(':'), false);
    }
    assert.equal(computeDiff({ value: 1 }, { value: 1 }).totals.added, 0);
    assert.deepEqual(computeDiff({ value: 1 }, { value: 1 }).totals, { added: 0, removed: 0, changed: 0 });
  });
});
test('runLiveDifferential reports cpg topology, query, flow, CLI and serialization divergences in sorted order', async () => {
  await withTempDir(async (base) => {
    const run = await runPair(base, ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg'], {
      target: 'c2cpg',
      graphson: { kind: 'rewire' },
      query: { kind: 'all' },
      serialization: { kind: 'graphmlChange' },
      cli: { binary: 'c2cpg', exitCode: 1 }
    }, { challengeSeed: 3 });
    assert.deepEqual(run.result.violations, [
      'live differential divergence cli c2cpg exitCode',
      'live differential divergence cpg c2cpg graph',
      'live differential divergence dataflowFlows c2cpg flows',
      'live differential divergence queryResults c2cpg calls',
      'live differential divergence serialization c2cpg-all-graphml files'
    ]);
    const report = run.result.report;
    assert.equal(report.status, 'failed');
    assert.equal(report.challengeSeed, 3);
    assert.equal(report.summary.comparisons, 41);
    assert.equal(report.summary.matched, 36);
    assert.equal(report.summary.known, 0);
    assert.equal(report.summary.unexpected, 5);
    assert.equal(report.summary.matched + report.summary.known + report.summary.unexpected, report.summary.comparisons);
    assert.deepEqual(report.surfaces.map((surface) => [surface.id, surface.comparisons, surface.matched, surface.divergences]), [['cpg', 3, 2, 1], ['queryResults', 30, 29, 1], ['dataflowFlows', 3, 2, 1], ['cli', 3, 2, 1], ['serialization', 2, 1, 1]]);
    assert.deepEqual(report.divergences.map((entry) => [entry.surface, entry.scenario, entry.subject, entry.status]), [['cli', 'c2cpg', 'exitCode', 'unexpected'], ['cpg', 'c2cpg', 'graph', 'unexpected'], ['dataflowFlows', 'c2cpg', 'flows', 'unexpected'], ['queryResults', 'c2cpg', 'calls', 'unexpected'], ['serialization', 'c2cpg-all-graphml', 'files', 'unexpected']]);
    for (const divergence of report.divergences) {
      assert.deepEqual(Object.keys(divergence), ['surface', 'scenario', 'subject', 'fingerprint', 'oracleDigest', 'candidateDigest', 'status', 'ledgerId', 'diffPath']);
      assert.equal(divergence.fingerprint, divergenceFingerprint(divergence.surface, divergence.scenario, divergence.subject, divergence.oracleDigest, divergence.candidateDigest));
      assert.equal(divergence.diffPath.startsWith('guardrails/reports/live-differential/diffs/'), true);
      const diff = readJsonFile(join(run.oracleRoot, divergence.diffPath));
      assert.deepEqual(Object.keys(diff), ['version', 'surface', 'scenario', 'subject', 'oracleDigest', 'candidateDigest', 'fingerprint', 'totals', 'truncated', 'added', 'removed', 'changed']);
      assert.equal(diff.fingerprint, divergence.fingerprint);
      assert.equal(JSON.stringify(diff).includes(base), false);
      assert.equal(JSON.stringify(diff).includes(run.oracleRoot), false);
    }
    const config = loadLiveConfig(run.oracleRoot);
    const fakeDivergence = { surface: 'queryResults', scenario: 'big', subject: 'calls', fingerprint: 'a'.repeat(64), oracleDigest: '0'.repeat(64), candidateDigest: '1'.repeat(64) };
    const longValue = `${'C:/tmp/secret/'}${'x'.repeat(200)}`;
    const diffPath = writeDiff(run.oracleRoot, config, fakeDivergence, { oracleValue: [], candidateValue: Array.from({ length: 60 }, (_, index) => `${longValue}${index}`) });
    const capped = readJsonFile(join(run.oracleRoot, diffPath));
    assert.equal(capped.totals.added, 60);
    assert.equal(capped.truncated.added, true);
    assert.equal(capped.added.length, 50);
    assert.equal(capped.added.every((entry) => entry.length <= 160), true);
    assert.equal(capped.added.some((entry) => entry.includes('C:/tmp') || entry.includes('/tmp/')), false);
    const changed = computeDiff({ value: 'old' }, { value: 'new' });
    assert.deepEqual(changed.changed, [{ path: '$["value"]', oracle: '"old"', candidate: '"new"' }]);
    assert.deepEqual(changed.totals, { added: 0, removed: 0, changed: 1 });
    assert.deepEqual(computeDiff([1, 1], [1]).totals, { added: 0, removed: 1, changed: 0 });
    copyHarnessForCli(run.oracleRoot);
    const script = join(run.oracleRoot, 'guardrails/scripts/check-live-differential.mjs');
    const usage = runProcess(process.execPath, [script], { cwd: run.oracleRoot });
    assert.equal(usage.status, 2);
    assert.equal(usage.stdout, '');
    assert.equal(usage.stderr, 'usage: check-live-differential.mjs --contract [--base-ref <ref>] | --candidate-repo <dir> --candidate-command <path> --candidate-bin-dir <path> [--challenge-seed <int>] [--report <rel>]\n');
    const badSeed = runProcess(process.execPath, [script, '--candidate-repo', run.candidateRepo, '--candidate-command', 'bin/provider.mjs', '--candidate-bin-dir', 'bin/cli', '--challenge-seed', '-1'], { cwd: run.oracleRoot });
    assert.equal(badSeed.status, 2);
    const semantic = runProcess(process.execPath, [script, '--candidate-repo', run.candidateRepo, '--candidate-command', 'bin/provider.mjs'], { cwd: run.oracleRoot });
    assert.equal(semantic.status, 1);
    assert.equal(semantic.stderr.includes('check-live-differential failed:\n- live differential candidate bin dir required'), true);
    const unsafe = runProcess(process.execPath, [script, '--candidate-repo', run.candidateRepo, '--candidate-command', 'bin/provider.mjs', '--candidate-bin-dir', 'bin/cli', '--report', '../escape.json'], { cwd: run.oracleRoot });
    assert.equal(unsafe.status, 1);
    assert.equal(unsafe.stderr.includes('live differential report path unsafe ../escape.json'), true);
  });
});
test('runLiveDifferential accepts exact ledgered divergences and rejects fingerprint drift or stale entries', async () => {
  await withTempDir(async (base) => {
    const oracleDigest = sha256Bytes(Buffer.from(canonicalJson(['sink']), 'utf8'));
    const candidateDigest = sha256Bytes(Buffer.from(canonicalJson(['other']), 'utf8'));
    const fingerprint = divergenceFingerprint('queryResults', 'c2cpg', 'calls', oracleDigest, candidateDigest);
    const entry = { fingerprint, id: 'LD-001', owner: 'team', reason: 'intentional query projection difference', scenario: 'c2cpg', subject: 'calls', surface: 'queryResults' };
    const fullRoot = writeLiveRoot(join(base, 'full/oracle'));
    const fullRepo = writeCandidateRepo(join(base, 'full/candidate'), { target: 'c2cpg', query: { kind: 'queryChange' } });
    writeLedger(fullRoot, [entry]);
    assert.deepEqual(validateLiveDifferentialContract(fullRoot).violations, []);
    const full = await runLiveDifferential(fullRoot, runOptions(fullRepo));
    assert.deepEqual(full.violations, []);
    assert.equal(full.report.status, 'passed');
    assert.deepEqual(full.report.summary, { expected: 221, comparisons: 221, matched: 220, known: 1, unexpected: 0, staleLedgerEntries: 0, scenarios: { behavior: 13, cli: 21, serialization: 2 } });
    assert.equal(full.report.divergences.length, 1);
    assert.equal(full.report.divergences[0].status, 'known');
    assert.equal(full.report.divergences[0].ledgerId, 'LD-001');
    assert.equal(full.report.divergences[0].diffPath.endsWith('queryResults-c2cpg-calls.json'), true);
    const mismatchRoot = makeRoot(base, 'mismatch', ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg']);
    writeJsonFile(join(mismatchRoot, 'guardrails/reports/live-differential/diffs/stale.json'), {});
    writeLedger(mismatchRoot, [{ ...entry, fingerprint: '0'.repeat(64) }]);
    const mismatch = await runLiveDifferential(mismatchRoot, runOptions(fullRepo));
    assert.deepEqual(mismatch.violations, ['live differential ledger fingerprint mismatch LD-001']);
    assert.equal(mismatch.report.divergences[0].status, 'unexpected');
    assert.equal(mismatch.report.divergences[0].ledgerId, null);
    assert.deepEqual(mismatch.report.staleLedgerEntries, []);
    assert.equal(mismatch.report.summary.unexpected, 1);
    assert.equal(mismatch.report.summary.known, 0);
    assert.equal(existsSync(join(mismatchRoot, 'guardrails/reports/live-differential/diffs/stale.json')), false);
    const staleRoot = makeRoot(base, 'stale', ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg']);
    const neutralRepo = writeCandidateRepo(join(base, 'stale/candidate'));
    writeLedger(staleRoot, [entry]);
    const stale = await runLiveDifferential(staleRoot, runOptions(neutralRepo));
    assert.deepEqual(stale.violations, ['live differential stale ledger entry LD-001']);
    assert.deepEqual(stale.report.staleLedgerEntries, ['LD-001']);
    assert.deepEqual(stale.report.divergences, []);
    assert.equal(stale.report.status, 'failed');
    assert.equal(stale.report.summary.matched, stale.report.summary.comparisons);
  });
});
test('runLiveDifferential rejects malformed provider outputs, snapshots, queries, overlays, GraphSON and serialization', async () => {
  await withTempDir(async (base) => {
    const run = await runPair(base, ['c2cpg', 'jimple2cpg', 'rust2cpg', 'javasrc2cpg'], ['c2cpg'], {
      byTarget: {
        c2cpg: { graphson: { kind: 'overlay' }, serializationByFormat: { graphml: { kind: 'graphmlMalformed' }, neo4jcsv: { kind: 'neo4jMalformed' } } },
        jimple2cpg: { query: { kind: 'duplicateJson' } },
        rust2cpg: { graphson: { kind: 'forbidden' } },
        javasrc2cpg: { query: { kind: 'noFlows' } }
      }
    });
    assert.deepEqual(run.result.violations, [
      'live differential overlay mismatch candidate c2cpg',
      'live differential provider candidate graph records invalid rust2cpg',
      'live differential provider candidate query result invalid javasrc2cpg',
      'live differential provider candidate query result invalid jimple2cpg',
      'live differential provider candidate serialization invalid c2cpg-all-graphml',
      'live differential provider candidate serialization invalid c2cpg-all-neo4jcsv'
    ]);
    assert.equal(run.result.report.status, 'failed');
    assert.equal(run.result.report.summary.comparisons, 3);
    const config = loadLiveConfig(run.oracleRoot);
    const schema = readJsonFile(join(run.oracleRoot, 'guardrails/contracts/cpg-schema.json'));
    const fixture = { id: 'abap2cpg', frontend: 'abap2cpg', language: 'abap', dataflow: false };
    const baseSample = graphsonSample();
    assert.equal(decodeGraphson(JSON.stringify(baseSample), 'sample.json').vertices.length, 5);
    assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ floatOrder: true })), 'float.json'));
    assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ unsupportedType: true })), 'type.json'));
    assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ duplicateId: true })), 'duplicate.json'));
    assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ missingEndpoint: true })), 'endpoint.json'));
    assert.throws(() => decodeGraphson(`{"@value":null,${JSON.stringify(baseSample).slice(1)}`, 'duplicate-json.json'));
    const defaultObservation = buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ defaultName: true })), 'default.json'), schema, config);
    assert.deepEqual(defaultObservation.violations, []);
    assert.equal(defaultObservation.snapshotGraph.nodes.some((record) => record.label === 'CALL' && record.properties.CODE === 'sourceA()' && record.properties.NAME === undefined), true);
    assert.equal(buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ forbidden: true })), 'forbidden.json'), schema, config).violations.length > 0, true);
    assert.equal(buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ overlay: true })), 'overlay.json'), schema, config).violations.some((entry) => entry.includes('overlay')), true);
    const validQuery = queryValue();
    assert.deepEqual(validateQueryResult(validQuery, config, false), []);
    assert.equal(validateQueryResult({ ...validQuery, extra: true }, config, false).length > 0, true);
    assert.equal(validateQueryResult({ ...validQuery, queries: { ...validQuery.queries, calls: ['sink', 'other'] } }, config, false).length > 0, true);
    assert.equal(validateQueryResult({ ...validQuery, queries: { ...validQuery.queries, extra: ['x'] } }, config, false).length > 0, true);
    assert.equal(validateQueryResult({ ...validQuery, flows: [['source', 'sink']] }, config, false).includes('query result flows'), true);
    const sampleGraph = decodeGraphson(JSON.stringify(baseSample), 'sample.json');
    const observation = buildGraphObservation(fixture, sampleGraph, schema, config);
    assert.deepEqual(validateQueryResult(validQuery, config, false), []);
    assert.deepEqual(validateLiveSnapshot(fixture, observation, validQuery, schema, 'oracle'), []);
    assert.equal(validateLiveSnapshot(fixture, observation, { ...validQuery, flows: [['source', 'sink']] }, schema, 'oracle').length > 0, true);
    assert.equal(validateLiveSnapshot(fixture, null, validQuery, schema, 'oracle').length > 0, true);
    assert.equal(validateLiveSnapshot(null, observation, validQuery, schema, 'oracle').length > 0, true);
    const graphml = graphmlSampleFiles();
    const normalizedGraphml = normalizeGraphml(graphml, schema);
    assert.deepEqual(normalizedGraphml.files, ['export.xml']);
    const extraGraphml = normalizeGraphml([...graphml, { path: 'notes.txt', content: 'extra' }], schema);
    assert.deepEqual(extraGraphml.files, ['export.xml', 'notes.txt']);
    assert.deepEqual(extraGraphml.graph, normalizedGraphml.graph);
    assert.throws(() => normalizeGraphml([{ path: 'notes.txt', content: 'only notes' }], schema));
    assert.throws(() => normalizeGraphml([{ path: 'export.xml', content: '<graphml><key' }], schema));
    assert.throws(() => normalizeGraphml([{ path: 'export.xml', content: graphml[0].content }, { path: 'export.xml', content: graphml[0].content }], schema));
    assert.throws(() => normalizeGraphml([{ path: 'Export.xml', content: graphml[0].content }, { path: 'export.xml', content: graphml[0].content }], schema));
    assert.throws(() => normalizeGraphml([{ path: '../escape.xml', content: graphml[0].content }], schema));
    const csv = neo4jSampleFiles();
    const normalizedCsv = normalizeNeo4jCsv(csv, schema);
    assert.deepEqual(normalizedCsv.files, csv.map((file) => file.path).sort());
    const changedCypher = csv.map((file) => file.path.endsWith('_cypher.csv') ? { ...file, content: 'different cypher' } : file);
    assert.deepEqual(normalizeNeo4jCsv(changedCypher, schema), normalizedCsv);
    const extraCsv = normalizeNeo4jCsv([...csv, { path: 'notes.txt', content: 'extra' }], schema);
    assert.equal(extraCsv.files.includes('notes.txt'), true);
    assert.deepEqual(extraCsv.graph, normalizedCsv.graph);
    assert.throws(() => normalizeNeo4jCsv(csv.filter((file) => !file.path.includes('edges_CFG_data')), schema));
    assert.throws(() => normalizeNeo4jCsv(csv.map((file) => file.path === 'nodes_CALL_data.csv' ? { ...file, content: `${file.content}2,CALL,,sink(x),sink,1\n` } : file), schema));
    assert.throws(() => normalizeNeo4jCsv(csv.map((file) => file.path === 'nodes_CALL_header.csv' ? { ...file, content: ':ID,:LABEL,BAD:unknown\n' } : file), schema));
    assert.throws(() => normalizeNeo4jCsv([...csv, { path: 'nodes_call_header.csv', content: 'bad' }], schema));
    assert.throws(() => normalizeNeo4jCsv([{ path: '../bad.csv', content: 'x' }, ...csv], schema));
    assert.equal(applyLedger([], { entries: [] }).matched, 0);
  });
});
test('runLiveDifferential enforces candidate provenance, tracked provider, containment and post-run rechecks', async () => {
  await withTempDir(async (base) => {
    const oracleRoot = writeLiveRoot(join(base, 'root'));
    const missing = await runLiveDifferential(oracleRoot, {});
    assert.deepEqual(missing.violations, ['live differential candidate bin dir required', 'live differential candidate command required', 'live differential candidate repo required']);
    assert.equal(missing.report.status, 'failed');
    assert.deepEqual(missing.report.candidate, { id: 'rust', repoCommit: null, providerPath: null, providerSha256: null, binDir: null, launchers: [] });
    const unavailable = await runLiveDifferential(oracleRoot, { candidateRepo: join(base, 'absent'), candidateCommand: 'bin/provider.mjs', candidateBinDir: 'bin/cli' });
    assert.equal(unavailable.violations.includes('live differential candidate repo unavailable'), true);
    const sameRoot = writeLiveRoot(join(base, 'same'));
    initGitRoot(sameRoot);
    const reused = await runLiveDifferential(sameRoot, { candidateRepo: sameRoot, candidateCommand: 'bin/provider.mjs', candidateBinDir: 'bin/cli' });
    assert.equal(reused.violations.includes('live differential candidate repo is oracle repository'), true);
    assert.equal(reused.report.candidate.repoCommit, null);
    const dirtyRepo = writeCandidateRepo(join(base, 'dirty'));
    writeFileSync(join(dirtyRepo, 'untracked.txt'), 'dirty\n');
    const dirty = await runLiveDifferential(oracleRoot, runOptions(dirtyRepo));
    assert.equal(dirty.violations.includes('live differential candidate tree dirty'), true);
    assert.equal(dirty.report.candidate.providerSha256, null);
    const untrackedRepo = writeCandidateRepo(join(base, 'untracked'));
    writeFileSync(join(untrackedRepo, 'bin/extra.mjs'), 'process.exit(0);\n');
    const untracked = await runLiveDifferential(oracleRoot, runOptions(untrackedRepo, { candidateCommand: 'bin/extra.mjs' }));
    assert.equal(untracked.violations.includes('live differential candidate provider untracked bin/extra.mjs'), true);
    const outsideDir = join(base, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    const outsideProvider = join(outsideDir, 'provider.mjs');
    writeFileSync(outsideProvider, 'process.exit(0);\n');
    const outside = await runLiveDifferential(oracleRoot, runOptions(dirtyRepo, { candidateCommand: outsideProvider }));
    assert.equal(outside.violations.some((entry) => entry.startsWith('live differential unsafe candidate path')), true);
    const outsideBin = await runLiveDifferential(oracleRoot, runOptions(dirtyRepo, { candidateBinDir: outsideDir }));
    assert.equal(outsideBin.violations.some((entry) => entry.startsWith('live differential unsafe candidate path')), true);
    const missingLauncher = await runMissingLauncherCase(base);
    assert.equal(missingLauncher.violations.includes('live differential provider candidate cli launcher missing c2cpg'), true);
    const outsideLauncherRoot = writeCandidateRepo(join(base, 'escape'));
    const launcherName = process.platform === 'win32' ? 'c2cpg.bat' : 'c2cpg';
    const launcherPath = join(outsideLauncherRoot, 'bin/cli', launcherName);
    let escaped = false;
    try {
      unlinkSync(launcherPath);
      const outsideLauncher = join(outsideDir, launcherName);
      writeFileSync(outsideLauncher, process.platform === 'win32' ? '@echo off\r\necho joern 4.0\r\nexit /b 0\r\n' : '#!/bin/sh\necho joern 4.0\n', 'utf8');
      if (process.platform !== 'win32') chmodSync(outsideLauncher, 0o755);
      symlinkSync(outsideLauncher, launcherPath, 'file');
      recordCandidateCommit(outsideLauncherRoot);
      escaped = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) throw error;
    }
    if (escaped) {
      const escape = await runLiveDifferential(oracleRoot, runOptions(outsideLauncherRoot));
      assert.equal(escape.violations.includes('live differential unsafe candidate path c2cpg'), true);
    }
    const recheckRepo = writeCandidateRepo(join(base, 'recheck'), { modifyProvider: true, modifyLauncher: true });
    const recheckConfig = loadLiveConfig(oracleRoot);
    const recheckCli = readJsonFile(join(oracleRoot, 'guardrails/contracts/behavior/cli.json'));
    const metadata = { id: 'rust', repoCommit: null, providerPath: null, providerSha256: null, binDir: null, launchers: [] };
    const preflight = [];
    const head = runProcess('git', ['rev-parse', 'HEAD'], { cwd: recheckRepo }).stdout.trim();
    const providerHash = sha256Bytes(readFileSync(join(recheckRepo, 'bin/provider.mjs')));
    const launcherHash = sha256Bytes(readFileSync(join(recheckRepo, 'bin/cli', launcherName)));
    const prepared = prepareCandidate(resolve(oracleRoot), { candidateRepo: recheckRepo, candidateCommand: 'bin/provider.mjs', candidateBinDir: 'bin/cli' }, recheckConfig, recheckCli, metadata, preflight);
    assert.deepEqual(preflight, []);
    assert.equal(prepared.repoReal, resolve(recheckRepo));
    assert.equal(metadata.repoCommit, head);
    assert.equal(metadata.providerPath, 'bin/provider.mjs');
    assert.equal(metadata.providerSha256, providerHash);
    assert.equal(metadata.binDir, 'bin/cli');
    assert.equal(metadata.launchers.find((entry) => entry.binary === 'c2cpg').sha256, launcherHash);
    const recheckRoot = makeRoot(base, 'recheck-run', ['c2cpg', 'jimple2cpg', 'rust2cpg'], ['c2cpg']);
    const recheck = await runLiveDifferential(recheckRoot, runOptions(recheckRepo));
    assert.equal(recheck.violations.includes('live differential candidate tree modified after run'), true);
    assert.equal(recheck.violations.includes('live differential candidate provider hash changed after run'), true);
    assert.equal(recheck.violations.includes('live differential candidate launcher hash changed after run'), true);
    assert.equal(recheck.report.candidate.repoCommit, head);
    assert.equal(recheck.report.candidate.providerSha256, providerHash);
    const spawnFailure = await runSpawnFailureCase(base);
    assert.equal(spawnFailure.violations.includes('live differential provider candidate parse c2cpg spawn failed'), true);
  });
});
test('runLiveDifferential handles provider failures, timeouts, overflow, environment sanitization and oracle tree checks', async () => {
  await withTempDir(async (base) => {
    const oracleRoot = makeRoot(base, 'oracle', ['c2cpg', 'jimple2cpg', 'rust2cpg', 'abap2cpg', 'csharpsrc2cpg', 'gosrc2cpg', 'jssrc2cpg'], ['c2cpg']);
    const oracleLauncher = join(oracleRoot, 'joern-cli/target/universal/stage/bin', process.platform === 'win32' ? 'c2cpg.bat' : 'c2cpg');
    writeFileSync(oracleLauncher, process.platform === 'win32' ? '@echo off\r\necho wrong\r\nexit /b 0\r\n' : '#!/bin/sh\nprintf "%s\\n" wrong\nexit 0\n', 'utf8');
    if (process.platform !== 'win32') chmodSync(oracleLauncher, 0o755);
    writeLedger(oracleRoot, [{ fingerprint: 'a'.repeat(64), id: 'LD-001', owner: 'team', reason: 'accepted known provider divergence', scenario: 'c2cpg-all-graphml', subject: 'files', surface: 'serialization' }]);
    initGitRoot(oracleRoot);
    const hangPidFile = join(base, 'grandchild.pid');
    const candidateRepo = writeCandidateRepo(join(base, 'candidate'), {
      pidFile: hangPidFile,
      byTarget: {
        c2cpg: { fail: { serialization: 'exit1' } },
        jimple2cpg: { fail: { parse: 'exit1' } },
        rust2cpg: { fail: { parse: 'noOutput' } },
        abap2cpg: { fail: { parse: 'overflow' } },
        csharpsrc2cpg: { fail: { parse: 'hang' } },
        gosrc2cpg: { fail: { query: 'exit1' } },
        jssrc2cpg: { fail: { export: 'exit1' } }
      }
    }, { appendTrackedPath: join(oracleRoot, 'tracked.txt'), modifyTracked: true });
    process.env.LIVE_DIFFERENTIAL_SECRET = 'do-not-pass';
    try {
      const result = await runLiveDifferential(oracleRoot, runOptions(candidateRepo, { operationTimeoutMs: 15000, probeTimeoutMs: 15000 }));
      assert.deepEqual(result.violations, [
        'live differential divergence cli c2cpg stdout',
        'live differential oracle tree modified',
        'live differential provider candidate export c2cpg-all-graphml failed: exit 1',
        'live differential provider candidate export c2cpg-all-neo4jcsv failed: exit 1',
        'live differential provider candidate export jssrc2cpg failed: exit 1',
        'live differential provider candidate parse abap2cpg output overflow',
        'live differential provider candidate parse csharpsrc2cpg timed out',
        'live differential provider candidate parse jimple2cpg failed: exit 1',
        'live differential provider candidate parse rust2cpg missing output',
        'live differential provider candidate query gosrc2cpg failed: exit 1',
        'live differential provider oracle cli contract mismatch c2cpg'
      ]);
      assert.equal(result.report.status, 'failed');
      assert.equal(result.report.summary.comparisons, 15);
      assert.equal(result.report.summary.matched, 14);
      assert.equal(result.report.summary.unexpected, 1);
      const grandchildPid = Number(readFileSync(hangPidFile, 'utf8'));
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
      let alive = true;
      try { process.kill(grandchildPid, 0); if (process.platform === 'linux' && readFileSync(`/proc/${grandchildPid}/stat`, 'utf8').split(' ')[2] === 'Z') alive = false; } catch { alive = false; }
      assert.equal(alive, false);
      assert.equal(result.violations.some((entry) => entry.includes('exit 9')), false);
      assert.deepEqual(result.report.staleLedgerEntries, []);
    } finally {
      delete process.env.LIVE_DIFFERENTIAL_SECRET;
    }
    const missingProcess = await runBoundedProcess('definitely-not-a-real-command-xyz', [], { cwd: base, env: sanitizedEnvironment([], process.env), timeoutMs: 1000 });
    assert.equal(missingProcess.missing, true);
    assert.notEqual(missingProcess.error, undefined);
  });
});
test('normalization compares CLI streams, JSON parsing options and GraphML/Neo4jCSV semantic exports deterministically', async () => {
  assert.equal(normalizeCliStream('C:\\tmp\\a.c'), '<PATH>\n');
  assert.equal(normalizeCliStream('\\\\server\\share\\x'), '<PATH>\n');
  assert.equal(normalizeCliStream('/home/u/x'), '<PATH>\n');
  assert.equal(normalizeCliStream('https://host/path'), 'https://host/path\n');
  assert.equal(normalizeCliStream('--help'), '--help\n');
  assert.equal(normalizeCliStream('a/b'), 'a/b\n');
  assert.equal(normalizeCliStream('Picked up JAVA_TOOL_OPTIONS: x\nOpenJDK 64-Bit\nok   \r\n\n\n'), 'ok\n');
  assert.equal(normalizeCliStream(''), '');
  assert.deepEqual(normalizeCliResult({ exitCode: 2, stdout: 'a  \r\n', stderr: 'b' }), { exitCode: 2, stdout: 'a\n', stderr: 'b\n' });
  assert.equal(firstToken({ stdout: '  \n hello world\n', stderr: 'fallback' }), 'hello');
  assert.equal(firstToken({ stdout: '  ', stderr: '\nfallback line' }), 'fallback');
  assert.equal(firstToken({ stdout: '', stderr: '' }), null);
  assert.throws(() => parseStrictJson('{"a":1,"a":2}', 'duplicate.json'));
  assert.throws(() => parseStrictJson('{"a":1.5}', 'float.json'));
  assert.deepEqual(parseStrictJson('{"a":1.5}', 'float.json', { allowFloats: true }), { a: 1.5 });
  const schema = readJsonFile(join(ROOT, 'guardrails/contracts/cpg-schema.json'));
  const graphml = normalizeGraphml(graphmlSampleFiles(), schema);
  const reversedGraphml = normalizeGraphml([...graphmlSampleFiles()].reverse(), schema);
  assert.deepEqual(reversedGraphml, graphml);
  assert.deepEqual(graphml.files, ['export.xml']);
  assert.deepEqual(normalizeGraphml([...graphmlSampleFiles(), { path: 'notes.txt', content: 'extra' }], schema).files, ['export.xml', 'notes.txt']);
  assert.equal(graphml.graph.edges.some((edge) => edge.label === 'REACHING_DEF' && edge.property === ''), true);
  assert.equal(graphml.graph.nodes.some((node) => node.label === 'CALL' && node.properties.CODE === 'sourceA()' && node.properties.NAME === undefined), true);
  assert.throws(() => normalizeGraphml([{ path: 'notes.txt', content: 'no xml' }], schema));
  const csv = normalizeNeo4jCsv(neo4jSampleFiles(), schema);
  assert.deepEqual(normalizeNeo4jCsv([...neo4jSampleFiles()].reverse(), schema), csv);
  assert.equal(csv.graph.edges.some((edge) => edge.label === 'REACHING_DEF' && edge.property === ''), true);
  assert.equal(csv.files.every((entry) => !entry.startsWith('/') && !entry.includes('..')), true);
  assert.equal(normalizeNeo4jCsv([...neo4jSampleFiles(), { path: 'notes.txt', content: 'extra' }], schema).files.includes('notes.txt'), true);
  assert.throws(() => normalizeNeo4jCsv(neo4jSampleFiles().map((file) => file.path === 'edges_CFG_header.csv' ? { ...file, content: ':START_ID,:END_ID\n' } : file), schema));
  await withTempDir(async (base) => {
    const contents = graphmlSampleFiles()[0].content;
    const dirs = ['first', 'second'].map((name) => { const dir = join(base, name); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'export.xml'), contents, 'utf8'); return dir; });
    const results = dirs.map((dir) => normalizeGraphml([{ path: 'export.xml', content: readFileSync(join(dir, 'export.xml'), 'utf8') }], schema));
    assert.deepEqual(results[0], results[1]);
    assert.deepEqual(normalizeNeo4jCsv(neo4jSampleFiles(), schema).files, csv.files);
  });
  await assertLiveStagingAndSalt();
});
test('GraphSON decoding produces canonical behavior snapshot validation and topology rewiring detection', () => {
  const schema = readJsonFile(join(ROOT, 'guardrails/contracts/cpg-schema.json'));
  const config = loadLiveConfig(ROOT);
  const fixture = { id: 'abap2cpg', frontend: 'abap2cpg', language: 'abap', dataflow: false };
  const decoded = decodeGraphson(JSON.stringify(graphsonSample()), 'sample.json');
  assert.equal(decoded.vertices.length, 5); assert.equal(decoded.edges.length, 3);
  const observation = buildGraphObservation(fixture, decoded, schema, config, 'oracle');
  assert.deepEqual(observation.violations, []);
  assert.deepEqual(observation.snapshotGraph.nodeCounts, { CALL: 4, META_DATA: 1 });
  assert.deepEqual(observation.snapshotGraph.edgeCounts, { AST: 1, CFG: 2 });
  const reversed = buildGraphObservation(fixture, { vertices: [...decoded.vertices].reverse(), edges: [...decoded.edges].reverse() }, schema, config, 'oracle');
  assert.deepEqual(reversed, observation);
  assert.equal(observation.topology.length, 5);
  assert.equal(observation.topology.every((entry) => Object.keys(entry).join(',') === 'color,label,properties'), true);
  assert.equal(observation.topology.some((entry, index) => index > 0 && canonicalJson(observation.topology[index - 1]) > canonicalJson(entry)), false);
  const duplicatePayload = observation.topology.filter((entry) => entry.label === 'CALL' && entry.properties.NAME === 'sink');
  assert.equal(duplicatePayload.length, 2); assert.notEqual(duplicatePayload[0].color, duplicatePayload[1].color);
  const rewired = buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ rewire: true })), 'rewire.json'), schema, config, 'oracle');
  assert.deepEqual(rewired.snapshotGraph, observation.snapshotGraph);
  assert.notDeepEqual(rewired.topology, observation.topology);
  assert.notEqual(canonicalJson(rewired), canonicalJson(observation));
  assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ floatOrder: true })), 'float.json'));
  assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ unsupportedType: true })), 'type.json'));
  assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ duplicateId: true })), 'duplicate.json'));
  assert.throws(() => decodeGraphson(JSON.stringify(graphsonSample({ missingEndpoint: true })), 'endpoint.json'));
  const defaultObservation = buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ defaultName: true })), 'default.json'), schema, config);
  assert.deepEqual(defaultObservation.violations, []);
  assert.equal(defaultObservation.snapshotGraph.nodes.some((record) => record.label === 'CALL' && record.properties.CODE === 'sourceA()' && record.properties.NAME === undefined), true);
  assert.equal(buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ forbidden: true })), 'forbidden.json'), schema, config).violations.length > 0, true);
  assert.deepEqual(buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ listProperties: true })), 'wrapped.json'), schema, config), observation);
  assert.equal(buildGraphObservation(fixture, decodeGraphson(JSON.stringify(graphsonSample({ overlay: true })), 'overlay.json'), schema, config).violations.some((entry) => entry.includes('overlay')), true);
  const query = queryValue();
  assert.deepEqual(validateQueryResult(query, config, false), []);
  assert.deepEqual(validateLiveSnapshot(fixture, observation, query, schema, 'oracle'), []);
  assert.equal(validateLiveSnapshot(fixture, observation, { ...query, flows: [['source', 'sink']] }, schema, 'oracle').length > 0, true);
  assert.equal(validateLiveSnapshot(fixture, null, query, schema, 'oracle').length > 0, true);
  assert.equal(validateLiveSnapshot(fixture, { snapshotGraph: { ...observation.snapshotGraph, nodes: [] } }, query, schema, 'oracle').length > 0, true);
  const nodePayloads = observation.snapshotGraph.nodes.map((record) => canonicalJson({ label: record.label, properties: record.properties }));
  assert.equal(nodePayloads.every((payload, index) => index === 0 || nodePayloads[index - 1] <= payload), true);
  const edgeRecords = observation.snapshotGraph.edges.map((record) => canonicalJson(record));
  assert.equal(edgeRecords.every((record, index) => index === 0 || edgeRecords[index - 1] <= record), true);
  assert.equal(observation.snapshotGraph.nodes.every((record) => record.key === sha256Bytes(Buffer.from(canonicalJson({ label: record.label, properties: record.properties }), 'utf8'))), true);
  assertFullSnapshotBoundary();
});
test('Scala adapter executes staged parse/export/query commands and CLI launcher resolution matches the contract', async () => {
  await withTempDir(async (base) => {
    const adapter = join(ROOT, 'guardrails/scripts/live-differential-scala-provider.mjs');
    const { stageRoot, binDir } = writeFakeScalaTools(base);
    if (process.platform !== 'win32') chmodSync(join(binDir, 'joern-parse'), 0o644);
    const { resolveCliLauncher } = await import('../live-differential-lib.mjs');
    assert.equal(resolveCliLauncher(binDir, 'shadow'), join(binDir, process.platform === 'win32' ? 'shadow.bat' : 'shadow'));
    assert.equal(resolveCliLauncher(binDir, 'rootonly'), join(stageRoot, process.platform === 'win32' ? 'rootonly.bat' : 'rootonly'));
    assert.equal(resolveCliLauncher(binDir, 'frontendonly'), join(stageRoot, 'frontends/frontendonly/bin', process.platform === 'win32' ? 'frontendonly.bat' : 'frontendonly'));
    assert.equal(resolveCliLauncher(binDir, 'absent-binary'), null);
    const env = { ...process.env, JOERN_LIVE_DIFFERENTIAL_BIN_DIR: binDir };
    const inputDir = join(base, 'input');
    mkdirSync(inputDir, { recursive: true });
    writeFileSync(join(inputDir, 'c2cpg.c'), 'int main(void) { return 0; }\n', 'utf8');
    const cpgPath = join(base, 'out/cpg.bin');
    const parsed = runProcess(process.execPath, [adapter, 'parse', '--input', inputDir, '--language', 'c', '--preparation', 'none', '--output', cpgPath], { env });
    assert.equal(parsed.status, 0, parsed.stderr); assert.equal(existsSync(cpgPath), true);
    assert.equal(readJsonFile(cpgPath).language, 'NEWC');
    const exportDir = join(base, 'export-out');
    const exported = runProcess(process.execPath, [adapter, 'export', '--cpg', cpgPath, '--representation', 'all', '--format', 'graphml', '--output', exportDir], { env });
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(readJsonFile(join(exportDir, 'export.xml')).format, 'graphml');
    const queryPath = join(base, 'query-out/query.json');
    const queried = runProcess(process.execPath, [adapter, 'query', '--cpg', cpgPath, '--flow', 'true', '--output', queryPath], { env });
    assert.equal(queried.status, 0, queried.stderr);
    const query = readJsonFile(queryPath);
    assert.deepEqual(query.flows, [['source', 'sink']]);
    assert.deepEqual(query.queries.calls, ['sink']);
    assert.deepEqual(query.queries.identifiers, ['source', 'value']);
    assert.equal(query.params.cpgPath, resolve(cpgPath));
    assert.equal(query.params.outFile, resolve(queryPath));
    assert.equal(query.params.flow, 'true');
    const missingStage = join(base, 'missing-stage');
    mkdirSync(join(missingStage, 'bin'), { recursive: true });
    const missing = runProcess(process.execPath, [adapter, 'parse', '--input', inputDir, '--language', 'c', '--preparation', 'none', '--output', join(base, 'missing.bin')], { env: { ...process.env, JOERN_LIVE_DIFFERENTIAL_BIN_DIR: join(missingStage, 'bin') } });
    assert.equal(missing.status, 1);
    assert.equal(missing.stderr, 'live differential scala provider: parse failed\n');
    assert.equal(missing.stderr.includes(base), false);
    const badJavaDir = join(base, 'bad-java');
    mkdirSync(badJavaDir, { recursive: true });
    writeFileSync(join(badJavaDir, 'Bad.java'), 'class Bad { this is not java }\n', 'utf8');
    const javacFailure = runProcess(process.execPath, [adapter, 'parse', '--input', badJavaDir, '--language', 'jimple', '--preparation', 'compile-java', '--output', join(base, 'jimple.bin')], { env: { ...process.env, JOERN_LIVE_DIFFERENTIAL_BIN_DIR: binDir, PATH: '', JAVA_HOME: '' } });
    assert.equal(javacFailure.status, 1);
    assert.equal(javacFailure.stderr, 'live differential scala provider: parse failed\n');
    assert.equal(javacFailure.stderr.includes(base), false);
  });
});
