import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ROOT,
  canonicalJson,
  fileExists,
  isSafeRelativePath,
  normalizeLf,
  parseStrictJson,
  readText,
  sha256Bytes
} from './lib.mjs';
import { validateSchemaContract } from './check-contract.mjs';
import { validateBehaviorSnapshot } from './check-behavior.mjs';
import { validateSerializationContract } from './check-cli-serialization.mjs';

const SNAPSHOT_IDS = [
  'abap2cpg',
  'c2cpg',
  'csharpsrc2cpg',
  'gosrc2cpg',
  'javasrc2cpg',
  'jimple2cpg',
  'jssrc2cpg',
  'kotlin2cpg',
  'php2cpg',
  'pysrc2cpg',
  'rubysrc2cpg',
  'rust2cpg',
  'swiftsrc2cpg'
];
const FLOW_FIXTURE_PATH = 'guardrails/contracts/cli/fixtures/flow/flow.c';
function lfSha256(text) {
  return sha256Bytes(Buffer.from(normalizeLf(text), 'utf8'));
}

export function fileLfSha256(root, relativePath) {
  return lfSha256(readText(root, relativePath));
}

function expectedObservationCount(scope) {
  return scope === 'rust-provider' ? 15 : 31;
}

function expectedManifestDefinitions(producer) {
  const definitions = [
    {
      filename: 'graph-schema.json',
      invariant: 'graph-schema',
      subject: 'schema',
      mode: 'contract',
      inputPath: 'guardrails/contracts/cpg-schema.json',
      binding: 'contract'
    }
  ];
  for (const id of SNAPSHOT_IDS) {
    definitions.push({
      filename: `behavior-snapshot-${id}.json`,
      invariant: 'behavior-snapshot',
      subject: `behavior-snapshot/${id}`,
      mode: 'contract',
      inputPath: `guardrails/contracts/behavior/snapshots/${id}.json`,
      binding: 'contract'
    });
  }
  definitions.push({
    filename: 'serialization-graph-contract.json',
    invariant: 'serialization-graph',
    subject: 'serialization',
    mode: 'contract',
    inputPath: 'guardrails/contracts/serialization/roundtrips.json',
    binding: 'contract'
  });
  if (producer === 'scala-oracle') {
    definitions.push({
      filename: 'serialization-graph-runtime.json',
      invariant: 'serialization-graph',
      subject: 'serialization',
      mode: 'runtime',
      inputPath: 'guardrails/contracts/serialization/roundtrips.json',
      binding: 'runtime'
    });
  }
  return definitions;
}
function createTempRoot(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function copyFileWithParents(source, target) {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}

export function evaluateSharedNodeAgreement(root, caseEntry) {
  if (caseEntry.agreement !== 'shared') return null;
  try {
    if (caseEntry.kind === 'canonical-json') {
      try {
        const parsed = parseStrictJson(caseEntry.inputText, caseEntry.id, { errorLabel: 'node canonical invalid JSON' });
        return { accepted: true, canonical: canonicalJson(parsed) };
      } catch {
        return { accepted: false, canonical: null };
      }
    }
    if (caseEntry.kind === 'serialization-runtime') return null;
    const data = parseStrictJson(caseEntry.inputText, caseEntry.id, { errorLabel: 'node conformance invalid JSON' });
    if (caseEntry.kind === 'schema') {
      const tempRoot = createTempRoot('lean-node-schema-');
      try {
        copyFileWithParents(join(root, 'build.sbt'), join(tempRoot, 'build.sbt'));
        copyFileWithParents(
          join(root, 'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala'),
          join(tempRoot, 'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala')
        );
        mkdirSync(join(tempRoot, 'guardrails/contracts'), { recursive: true });
        writeFileSync(join(tempRoot, 'guardrails/contracts/cpg-schema.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
        const violations = validateSchemaContract(tempRoot);
        return { accepted: violations.length === 0, canonical: null };
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    }
    if (caseEntry.kind === 'snapshot') {
      const fixtureId = data?.id;
      if (typeof fixtureId !== 'string') return { accepted: false, canonical: null };
      const violations = validateBehaviorSnapshot(root, fixtureId, data);
      return { accepted: violations.length === 0, canonical: null };
    }
    if (caseEntry.kind === 'serialization-contract') {
      const tempRoot = createTempRoot('lean-node-serialization-');
      try {
        copyFileWithParents(
          join(root, 'guardrails/contracts/cpg-schema.json'),
          join(tempRoot, 'guardrails/contracts/cpg-schema.json')
        );
        copyFileWithParents(
          join(root, 'guardrails/contracts/serialization/formats.json'),
          join(tempRoot, 'guardrails/contracts/serialization/formats.json')
        );
        copyFileWithParents(
          join(root, 'guardrails/contracts/serialization/roundtrips.json'),
          join(tempRoot, 'guardrails/contracts/serialization/roundtrips.json')
        );
        writeFileSync(
          join(tempRoot, 'guardrails/contracts/serialization/roundtrips.json'),
          `${JSON.stringify(data, null, 2)}\n`,
          'utf8'
        );
        copyFileWithParents(join(root, FLOW_FIXTURE_PATH), join(tempRoot, FLOW_FIXTURE_PATH));
        const result = validateSerializationContract(tempRoot, { ownership: false });
        return { accepted: result.violations.length === 0, canonical: null };
      } finally {
        rmTempTree(tempRoot);
      }
    }
    return null;
  } catch {
    return { accepted: false, canonical: null };
  }
}

function rmTempTree(tempRoot) {
  rmSync(tempRoot, { recursive: true, force: true });
}

function sortedManifests(manifests) {
  const key = (manifest) =>
    `${manifest.implementation}\u0000${manifest.invariant}\u0000${manifest.subject}\u0000${manifest.mode}`;
  const insertManifest = (manifest, remaining) => {
    if (remaining.length === 0) return [manifest];
    const head = remaining[0];
    if (key(manifest) < key(head)) return [manifest, ...remaining];
    return [head, ...insertManifest(manifest, remaining.slice(1))];
  };
  let result = [];
  for (const manifest of manifests) result = insertManifest(manifest, result);
  return result;
}

function validateRuntimeData(root, data, label, violations) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    violations.push(`manifest ${label} runtime data invalid`);
    return;
  }
  if (Object.keys(data).join(',') !== 'version,fixturePath,fixtureSha256,sourceGraph,formats') {
    violations.push(`manifest ${label} runtime data keys invalid`);
    return;
  }
  if (data.version !== 1) violations.push(`manifest ${label} runtime version invalid`);
  if (data.fixturePath !== FLOW_FIXTURE_PATH || !isSafeRelativePath(data.fixturePath)) {
    violations.push(`manifest ${label} fixture path invalid`);
  } else if (!fileExists(root, FLOW_FIXTURE_PATH)) {
    violations.push(`manifest ${label} fixture missing`);
  } else if (data.fixtureSha256 !== fileLfSha256(root, FLOW_FIXTURE_PATH)) {
    violations.push(`manifest ${label} fixture digest invalid`);
  }
  if (typeof data.fixtureSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.fixtureSha256)) {
    violations.push(`manifest ${label} fixture digest invalid`);
  }
}

function validateManifest(root, producer, definition, text, commit, violations) {
  const label = `${producer}/${definition.filename}`;
  let manifest;
  try {
    manifest = parseStrictJson(text, label, { errorLabel: 'lean manifest invalid JSON' });
  } catch {
    violations.push(`manifest ${label} invalid JSON`);
    return null;
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    violations.push(`manifest ${label} invalid shape`);
    return null;
  }
  const expectedKeys = ['version', 'implementation', 'invariant', 'subject', 'mode', 'implementationCommit', 'inputPath', 'inputSha256', 'data'];
  if (JSON.stringify(Object.keys(manifest)) !== JSON.stringify(expectedKeys)) {
    violations.push(`manifest ${label} keys or order invalid`);
    return null;
  }
  if (manifest.version !== 1) violations.push(`manifest ${label} version must be 1`);
  if (manifest.implementation !== producer) violations.push(`manifest ${label} implementation mismatch`);
  if (manifest.invariant !== definition.invariant) violations.push(`manifest ${label} invariant mismatch`);
  if (manifest.subject !== definition.subject) violations.push(`manifest ${label} subject mismatch`);
  if (manifest.mode !== definition.mode) violations.push(`manifest ${label} mode mismatch`);
  if (typeof manifest.implementationCommit !== 'string' || !/^[0-9a-f]{40}$/.test(manifest.implementationCommit)) {
    violations.push(`manifest ${label} implementationCommit invalid`);
  } else if (commit === '' || manifest.implementationCommit !== commit) {
    violations.push(`manifest ${label} implementationCommit mismatch`);
  }
  if (manifest.inputPath !== definition.inputPath || !isSafeRelativePath(manifest.inputPath)) {
    violations.push(`manifest ${label} inputPath invalid`);
  } else if (!fileExists(root, manifest.inputPath)) {
    violations.push(`manifest ${label} inputPath missing`);
  } else {
    let inputStat;
    try {
      inputStat = lstatSync(join(root, manifest.inputPath));
      if (inputStat.isSymbolicLink() || !inputStat.isFile()) violations.push(`manifest ${label} inputPath not regular file`);
    } catch {
      violations.push(`manifest ${label} inputPath unreadable`);
    }
    if (typeof manifest.inputSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.inputSha256)) {
      violations.push(`manifest ${label} inputSha256 invalid`);
    } else {
      let actualSha = '';
      try {
        actualSha = fileLfSha256(root, manifest.inputPath);
      } catch {
        violations.push(`manifest ${label} inputPath unreadable`);
      }
      if (actualSha !== '' && manifest.inputSha256 !== actualSha) violations.push(`manifest ${label} inputSha256 mismatch`);
    }
  }
  if (definition.binding === 'contract') {
    if (manifest.inputPath === definition.inputPath && fileExists(root, manifest.inputPath)) {
      try {
        const inputText = normalizeLf(readFileSync(join(root, manifest.inputPath), 'utf8'));
        const inputData = parseStrictJson(inputText, manifest.inputPath, { errorLabel: 'lean input invalid JSON' });
        if (!isDeepStrictEqual(manifest.data, inputData)) violations.push(`manifest ${label} data does not match input`);
      } catch {
        violations.push(`manifest ${label} input parse failed`);
      }
    }
  } else {
    validateRuntimeData(root, manifest.data, label, violations);
  }
  return {
    implementation: manifest.implementation,
    invariant: manifest.invariant,
    subject: manifest.subject,
    mode: manifest.mode,
    data: manifest.data
  };
}

function listSortedNames(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .map((entry) => entry.name)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function validateObservationFile(root, producer, producerDir, definition, commit, violations) {
  const filePath = join(producerDir, definition.filename);
  if (!existsSync(filePath)) {
    violations.push(`missing lean observation file ${producer}/${definition.filename}`);
    return null;
  }
  let entryStat;
  try {
    entryStat = lstatSync(filePath);
  } catch {
    violations.push(`lean observation file unreadable ${producer}/${definition.filename}`);
    return null;
  }
  if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
    violations.push(`lean observation file invalid ${producer}/${definition.filename}`);
    return null;
  }
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    violations.push(`lean observation file unreadable ${producer}/${definition.filename}`);
    return null;
  }
  return validateManifest(root, producer, definition, text, commit, violations);
}

function validateProducer(root, producer, observationsRoot, commit, violations) {
  const producerDir = join(observationsRoot, producer);
  if (!existsSync(producerDir)) {
    violations.push(`missing lean observation producer ${producer}`);
    return [];
  }
  let producerStat;
  try {
    producerStat = lstatSync(producerDir);
  } catch {
    violations.push(`lean observation producer unreadable ${producer}`);
    return [];
  }
  if (producerStat.isSymbolicLink() || !producerStat.isDirectory()) {
    violations.push(`lean observation producer invalid ${producer}`);
    return [];
  }
  const definitions = expectedManifestDefinitions(producer);
  const expectedNames = new Set(definitions.map((entry) => entry.filename));
  for (const name of listSortedNames(producerDir)) {
    if (!expectedNames.has(name)) violations.push(`unexpected lean observation file ${producer}/${name}`);
  }
  const manifests = [];
  for (const definition of definitions) {
    const manifest = validateObservationFile(root, producer, producerDir, definition, commit, violations);
    if (manifest !== null) manifests.push(manifest);
  }
  return manifests;
}

export function validateObservations(root, scope, observationsRoot, commit, violations) {
  const producers = scope === 'rust-provider' ? ['rust-provider'] : ['scala-oracle', 'rust-provider'];
  if (!existsSync(observationsRoot)) {
    violations.push('lean observations root missing');
    return [];
  }
  let rootStat;
  try {
    rootStat = lstatSync(observationsRoot);
  } catch {
    violations.push('lean observations root unreadable');
    return [];
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    violations.push('lean observations root invalid');
    return [];
  }
  for (const name of listSortedNames(observationsRoot)) {
    if (!producers.includes(name)) violations.push(`unexpected lean observation entry ${name}`);
  }
  const manifests = [];
  for (const producer of producers) manifests.push(...validateProducer(root, producer, observationsRoot, commit, violations));
  const expectedCount = expectedObservationCount(scope);
  if (manifests.length !== expectedCount) {
    const expectedManifestTotal = producers.reduce((sum, producer) => sum + expectedManifestDefinitions(producer).length, 0);
    if (expectedManifestTotal === expectedCount && manifests.length > 0) {
      violations.push(`lean observation count ${manifests.length} expected ${expectedCount}`);
    }
  }
  return sortedManifests(manifests);
}

export { expectedObservationCount };
