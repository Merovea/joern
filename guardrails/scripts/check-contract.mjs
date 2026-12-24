import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

function isSortedStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] < item);
}

function checkSchema(root, violations) {
  const build = readText(root, 'build.sbt');
  const match = build.match(/val cpgVersion\s*=\s*"([^"]+)"/);
  if (match === null) {
    violations.push('build.sbt missing cpgVersion');
  }
  const contract = readJson(root, 'guardrails/contracts/cpg-schema.json');
  if (contract.version !== 1) violations.push('cpg-schema version must be 1');
  if (match !== null && contract.cpgVersion !== match[1]) violations.push(`cpg-schema cpgVersion ${contract.cpgVersion} differs from build.sbt ${match[1]}`);
  for (const key of ['nodeTypes', 'edgeTypes', 'properties', 'languages', 'operators']) {
    if (!isSortedStrings(contract[key])) violations.push(`cpg-schema ${key} must be a sorted non-empty unique string array`);
  }
  const testPath = 'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala';
  if (!fileExists(root, testPath)) violations.push(`missing ${testPath}`);
  else if (!readText(root, testPath).includes('CpgSchemaContractTests')) violations.push(`${testPath} missing test class marker`);
}

export function checkBehavior(root, violations) {
  const config = readJson(root, 'guardrails/contracts/behavior/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  if (config.version !== 1) violations.push('behavior config version must be 1');
  const fixtureIds = new Set();
  const coveredFrontends = new Set();
  const validFrontends = new Set();
  for (const fixture of config.fixtures ?? []) {
    const start = violations.length;
    if (typeof fixture.id !== 'string' || fixture.id === '' || fixtureIds.has(fixture.id)) violations.push(`invalid or duplicate behavior fixture ${JSON.stringify(fixture.id)}`);
    fixtureIds.add(fixture.id);
    coveredFrontends.add(fixture.frontend);
    for (const key of ['sourceFile', 'snapshot']) {
      if (!fileExists(root, fixture[key])) violations.push(`behavior fixture ${fixture.id} missing ${key} ${fixture[key]}`);
    }
    if (typeof fixture.dataflow !== 'boolean') violations.push(`behavior fixture ${fixture.id} dataflow must be boolean`);
    const snapshot = fileExists(root, fixture.snapshot) ? readJson(root, fixture.snapshot) : null;
    if (snapshot !== null) validateSnapshot(fixture, snapshot, violations);
    const provider = fixture.providers?.scala;
    if (provider === undefined) violations.push(`behavior fixture ${fixture.id} missing providers.scala`);
    else {
      if (!fileExists(root, provider.testPath)) violations.push(`behavior fixture ${fixture.id} missing testPath ${provider.testPath}`);
      else {
        const source = readText(root, provider.testPath);
        if (!source.includes(provider.testClass)) violations.push(`behavior fixture ${fixture.id} testPath missing ${provider.testClass}`);
        if (!source.includes(provider.testName)) violations.push(`behavior fixture ${fixture.id} testPath missing testName ${provider.testName}`);
      }
    }
    if (violations.length === start && typeof fixture.frontend === 'string') validFrontends.add(fixture.frontend);
  }
  const eligible = [];
  for (const frontend of inventory.frontends ?? []) {
    if (!['source', 'bytecode', 'binary', 'framework'].includes(frontend.category)) violations.push(`frontend ${frontend.id} unknown category ${frontend.category}`);
    if (frontend.category === 'source' || frontend.category === 'bytecode') {
      eligible.push(frontend.id);
      if (!coveredFrontends.has(frontend.id) && !(config.excluded ?? []).some((entry) => entry.frontend === frontend.id)) violations.push(`missing behavior fixture for frontend ${frontend.id}`);
    }
  }
  const excluded = config.excluded ?? [];
  for (const entry of excluded) {
    if (typeof entry.frontend !== 'string' || entry.frontend !== 'ghidra2cpg') violations.push(`behavior excluded must not bypass frontend ${JSON.stringify(entry.frontend)}`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 8) violations.push(`behavior excluded ${entry.frontend} reason missing`);
  }
  if (!excluded.some((entry) => entry.frontend === 'ghidra2cpg' && typeof entry.reason === 'string' && entry.reason.trim().length >= 8)) violations.push('behavior excluded must record ghidra2cpg with reason');
  if (coveredFrontends.has('ghidra2cpg') || coveredFrontends.has('x2cpg')) violations.push('ghidra2cpg and x2cpg must not have behavior fixtures');
  const cliCoverage = checkCliCoverage(root, inventory, violations);
  const covered = eligible.filter((id) => validFrontends.has(id));
  return {
    behaviorCoverage: { covered: covered.length, total: eligible.length, uncovered: eligible.filter((id) => !validFrontends.has(id)).sort() },
    cliCoverage
  };
}

function checkCliCoverage(root, inventory, violations) {
  const cli = readJson(root, 'guardrails/contracts/behavior/cli.json');
  if (cli.version !== 1) violations.push('cli.json version must be 1');
  const binaries = (cli.entries ?? []).map((entry) => entry.binary);
  if (!Array.isArray(binaries) || binaries.length === 0 || !binaries.every((item, index) => index === 0 || binaries[index - 1] < item)) violations.push('cli.json entries must be sorted by binary');
  const inventoryBinaries = (inventory.cli ?? []).map((entry) => entry.binary);
  const knownBinaries = (inventory.cliKnownUncovered ?? []).map((entry) => entry.binary);
  const probeSet = new Set(binaries);
  const inventorySet = new Set(inventoryBinaries);
  if (probeSet.size !== binaries.length) violations.push('cli.json has duplicate probe binaries');
  for (const binary of inventoryBinaries) if (!probeSet.has(binary)) violations.push(`cli.json missing probe for inventory binary ${binary}`);
  for (const binary of binaries) if (!inventorySet.has(binary)) violations.push(`cli.json probe binary missing from inventory cli: ${binary}`);
  for (const binary of knownBinaries) if (probeSet.has(binary)) violations.push(`cliKnownUncovered binary must not have cli.json probe: ${binary}`);
  const validProbes = new Set();
  for (const entry of cli.entries ?? []) {
    if (!Array.isArray(entry.args) || typeof entry.exitCode !== 'number' || typeof entry.firstToken !== 'string' || entry.firstToken === '') {
      violations.push(`cli.json probe invalid for ${entry.binary}`);
    } else if (inventorySet.has(entry.binary)) validProbes.add(entry.binary);
  }
  if (!fileExists(root, 'guardrails/scripts/check_cli_contract.py')) violations.push('missing guardrails/scripts/check_cli_contract.py');
  const distro = fileExists(root, 'testDistro.py') ? readText(root, 'testDistro.py') : '';
  if (!distro.includes('check_cli_contract.py')) violations.push('testDistro.py does not run check_cli_contract.py');
  const uncovered = [...new Set([...knownBinaries, ...inventoryBinaries.filter((binary) => !validProbes.has(binary))])].sort();
  return { covered: validProbes.size, total: inventoryBinaries.length + knownBinaries.length, uncovered };
}

function validateSnapshot(fixture, snapshot, violations) {
  if (snapshot.version !== 1) violations.push(`snapshot ${fixture.id} version must be 1`);
  if (snapshot.id !== fixture.id || snapshot.frontend !== fixture.frontend || snapshot.language !== fixture.language) violations.push(`snapshot ${fixture.id} identity mismatch`);
  for (const key of ['nodeCounts', 'edgeCounts']) {
    const map = snapshot[key];
    if (map === null || typeof map !== 'object' || Array.isArray(map)) violations.push(`snapshot ${fixture.id} ${key} must be an object`);
    else {
      const keys = Object.keys(map);
      if (keys.length === 0 || !keys.every((item, index) => index === 0 || keys[index - 1] < item)) violations.push(`snapshot ${fixture.id} ${key} keys must be sorted non-empty`);
      if (!Object.values(map).every((value) => Number.isInteger(value) && value >= 0)) violations.push(`snapshot ${fixture.id} ${key} counts must be non-negative integers`);
    }
  }
  const query = snapshot.queryResults;
  if (query === null || typeof query !== 'object') violations.push(`snapshot ${fixture.id} missing queryResults`);
  else {
    for (const key of ['methods', 'calls', 'identifiers', 'files']) {
      if (!isSortedStringsAllowEmpty(query[key])) violations.push(`snapshot ${fixture.id} queryResults.${key} must be sorted string array`);
    }
  }
  const flows = snapshot.dataflowFlows;
  const validFlows =
    Array.isArray(flows) &&
    flows.every(
      (flow, index) =>
        Array.isArray(flow) &&
        flow.length >= 2 &&
        flow.every((item) => typeof item === 'string' && item !== '') &&
        (index === 0 || flows[index - 1].join('\u0000') < flow.join('\u0000'))
    );
  if (!validFlows) violations.push(`snapshot ${fixture.id} dataflowFlows must be sorted unique non-empty string arrays of length at least 2`);
  if (fixture.dataflow === false && flows.length > 0) violations.push(`snapshot ${fixture.id} has flows while dataflow false`);
  if (fixture.dataflow === true && flows.length === 0) violations.push(`snapshot ${fixture.id} has no flows while dataflow true`);
}

function isSortedStringsAllowEmpty(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] <= item);
}

export function checkContract(root = ROOT) {
  const violations = [];
  checkSchema(root, violations);
  const behavior = checkBehavior(root, violations);
  return { violations, ...behavior };
}

cliMain(import.meta.url, () => {
  const result = checkContract(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-contract', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('contract: schema, behavior fixtures/snapshots and CLI probes valid\n');
  return 0;
});
