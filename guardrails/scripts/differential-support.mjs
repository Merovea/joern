import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { canonicalJson, readJson, readText, ROOT, sha256Bytes } from './lib.mjs';

export const DIFFERENTIAL_LANE_IDS = ['fuzz', 'dst', 'property', 'mutation', 'model'];
export const DIFFERENTIAL_LANE_FILES = {
  fuzz: 'fuzz.json',
  dst: 'dst.json',
  property: 'property.json',
  mutation: 'mutation.json',
  model: 'model.json'
};
export const MANIFEST_FILE = 'manifest.json';
export const PROPERTY_IDS = [
  'canonical-json-determinism',
  'dst-seed-contract',
  'fuzz-corpus-bounded',
  'fuzz-generated-determinism'
];
export const MODEL_EXPECTATIONS = { statesGenerated: 33, distinctStates: 9, operators: 19, invariants: 6 };
export const BUDGET_MINIMUMS = {
  fuzz: { maxWallMs: 600000, maxPeakRssBytes: 1073741824, maxArtifactBytes: 1048576, maxCpgNodesPerInput: 100000 },
  dst: { maxWallMs: 300000, maxPeakRssBytes: 1073741824, maxArtifactBytes: 1048576 },
  property: { maxWallMs: 60000, maxPeakRssBytes: 536870912, maxArtifactBytes: 262144 },
  mutation: { maxWallMs: 1800000, maxPeakRssBytes: 2147483648, maxArtifactBytes: 524288 },
  model: { maxWallMs: 60000, maxPeakRssBytes: 1073741824, maxArtifactBytes: 524288 }
};
const MAX_DEFAULT_STATES = 100000;
export const MAX_MODEL_STATES = MAX_DEFAULT_STATES;

function ascending(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sha256Canonical(value) {
  return sha256Bytes(Buffer.from(canonicalJson(value), 'utf8'));
}

export function sha256Text(value) {
  return sha256Bytes(Buffer.from(value, 'utf8'));
}

export function fuzzProjection(root = ROOT) {
  const corpus = readJson(root, 'guardrails/fuzz/corpus.json');
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const targets = (config.targets ?? [])
    .map((target) => ({
      frontend: target.frontend,
      kind: target.kind,
      language: target.language,
      corpusKeys: target.corpusKeys,
      validKeys: target.validKeys,
      minCpgInputs: target.minCpgInputs,
      validBaseline: target.providers?.scala?.validBaseline ?? []
    }))
    .sort((left, right) => ascending(left.frontend, right.frontend));
  return {
    corpus,
    config: {
      seeds: config.seeds,
      casesPerSeed: config.casesPerSeed,
      nightlySeeds: config.nightlySeeds,
      nightlyCasesPerSeed: config.nightlyCasesPerSeed,
      maxInputBytes: config.maxInputBytes,
      targets
    }
  };
}

export function dstProjection(root = ROOT) {
  const config = readJson(root, 'guardrails/dst/config.json');
  const rules = (config.rules ?? []).map((rule) => ({ id: rule.id, description: rule.description })).sort((left, right) => ascending(left.id, right.id));
  const faults = (config.faults ?? []).map((fault) => ({ id: fault.id, description: fault.description })).sort((left, right) => ascending(left.id, right.id));
  const scenarios = (config.scenarios ?? [])
    .map((scenario) => ({
      id: scenario.id,
      rules: [...(scenario.rules ?? [])].sort(ascending),
      faults: [...(scenario.faults ?? [])].sort(ascending),
      usesSeeds: scenario.usesSeeds
    }))
    .sort((left, right) => ascending(left.id, right.id));
  return {
    version: config.version,
    seeds: config.seeds,
    nightlySeeds: config.nightlySeeds,
    rules,
    faults,
    scenarios
  };
}

export function mutationProjection(root = ROOT) {
  const config = readJson(root, 'guardrails/mutation/config.json');
  const mutants = (config.mutants ?? []).map((mutant) => ({ id: mutant.id, tier: mutant.tier, reason: mutant.reason })).sort((left, right) => ascending(left.id, right.id));
  return {
    version: config.version,
    floor: config.floor,
    coverageFloor: config.coverageFloor,
    requiredKilled: config.requiredKilled,
    mutants
  };
}

export function modelProjection(root = ROOT) {
  return {
    statechart: readJson(root, 'guardrails/statecharts/workspace-project.json'),
    tla: readText(root, 'guardrails/model/WorkspaceLifecycle.tla'),
    cfg: readText(root, 'guardrails/model/WorkspaceLifecycle.cfg')
  };
}

export function propertyProjection(root = ROOT) {
  return {
    fuzz: fuzzProjection(root),
    dst: dstProjection(root),
    model: modelProjection(root)
  };
}

export function laneCorpusDigests(root = ROOT) {
  const fuzz = sha256Canonical(fuzzProjection(root));
  const dst = sha256Canonical(dstProjection(root));
  const model = sha256Canonical(modelProjection(root));
  return {
    fuzz,
    dst,
    property: sha256Canonical({ fuzz: fuzzProjection(root), dst: dstProjection(root), model: modelProjection(root) }),
    mutation: sha256Canonical(mutationProjection(root)),
    model
  };
}

export function decodeFuzzEntry(entry) {
  return Buffer.from(entry.startsWith('base64:') ? entry.slice('base64:'.length) : entry, entry.startsWith('base64:') ? 'base64' : 'utf8');
}

function modeSettings(config, mode) {
  return mode === 'nightly'
    ? { seeds: config.nightlySeeds, cases: config.nightlyCasesPerSeed }
    : { seeds: config.seeds, cases: config.casesPerSeed };
}

function lcgState(initialSeed) {
  return (BigInt(initialSeed) * 2654435761n) & 0x7fffffffn;
}

function lcgNext(state) {
  return (state * 1103515245n + 12345n) & 0x7fffffffn;
}

export function generateSourceMutations(pool, seed, count) {
  if (pool.length === 0) return [];
  let state = lcgState(seed);
  const outputs = [];
  for (let index = 0; index < count; index += 1) {
    state = lcgNext(state);
    const base = pool[Number(state % BigInt(pool.length))];
    state = lcgNext(state);
    const cut = Number(state % BigInt(base.length + 1));
    const prefix = base.slice(0, cut);
    state = lcgNext(state);
    const suffix = (state & 1n) === 0n ? '\u0000' : '{';
    outputs.push(prefix + suffix);
  }
  return outputs;
}

export function generateByteMutations(pool, seed, count) {
  if (pool.length === 0) return [];
  let state = lcgState(seed);
  const outputs = [];
  for (let index = 0; index < count; index += 1) {
    state = lcgNext(state);
    const base = pool[Number(state % BigInt(pool.length))];
    state = lcgNext(state);
    const cut = Number(state % BigInt(base.length + 1));
    const prefix = base.subarray(0, cut);
    state = lcgNext(state);
    const suffix = (state & 1n) === 0n ? 0x00 : 0x7a;
    outputs.push(Buffer.concat([prefix, Buffer.from([suffix])]));
  }
  return outputs;
}

function fuzzTargetEntries(corpus, target) {
  const valid = (target.validKeys ?? []).flatMap((key) => corpus.valid?.[key] ?? []);
  const hostile = (target.corpusKeys ?? []).flatMap((key) => corpus.hostile?.[key] ?? []);
  return { valid, hostile };
}

function caseSort(left, right) {
  return ascending(left.bucket, right.bucket) || ascending(left.digest, right.digest);
}

export function expectedFuzzInputs(root = ROOT, mode = 'smoke') {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const corpus = readJson(root, config.corpus);
  const { seeds, cases } = modeSettings(config, mode);
  const targets = (config.targets ?? [])
    .map((target) => {
      const entries = fuzzTargetEntries(corpus, target);
      const casesList = [];
      if (target.kind === 'source') {
        const validInputs = entries.valid;
        const hostileInputs = entries.hostile;
        const pool = [...validInputs, ...hostileInputs].filter((entry) => !entry.startsWith('base64:'));
        for (const entry of validInputs) casesList.push({ bucket: 'valid', digest: sha256Text(entry) });
        for (const entry of hostileInputs) casesList.push({ bucket: 'hostile', digest: sha256Text(entry) });
        for (const seed of seeds) {
          for (const generated of generateSourceMutations(pool, seed, cases)) {
            casesList.push({ bucket: 'generated', digest: sha256Text(generated) });
          }
        }
      } else {
        const validBytes = entries.valid.map(decodeFuzzEntry);
        const hostileBytes = entries.hostile.map(decodeFuzzEntry);
        const baselines = target.providers?.scala?.validBaseline ?? [];
        for (const entry of validBytes) casesList.push({ bucket: 'valid', digest: sha256Bytes(entry) });
        for (const baseline of baselines) {
          casesList.push({ bucket: 'baseline', digest: sha256Bytes(readFileSync(resolve(root, baseline))) });
        }
        for (const entry of hostileBytes) casesList.push({ bucket: 'hostile', digest: sha256Bytes(entry) });
        const pool = [...validBytes, ...hostileBytes];
        for (const seed of seeds) {
          for (const generated of generateByteMutations(pool, seed, cases)) {
            casesList.push({ bucket: 'generated', digest: sha256Bytes(generated) });
          }
        }
      }
      casesList.sort(caseSort);
      return { frontend: target.frontend, kind: target.kind, minCpgInputs: target.minCpgInputs, cases: casesList };
    })
    .sort((left, right) => ascending(left.frontend, right.frontend));
  return { targets };
}

function corpusEntryRows(root) {
  const corpus = readJson(root, 'guardrails/fuzz/corpus.json');
  const rows = [];
  for (const bucket of ['valid', 'hostile']) {
    for (const key of Object.keys(corpus[bucket] ?? {}).sort(ascending)) {
      const values = corpus[bucket][key] ?? [];
      values.forEach((entry, index) => rows.push({ bucket, key, index, entry }));
    }
  }
  return rows.sort((left, right) => ascending(left.bucket, right.bucket) || ascending(left.key, right.key) || left.index - right.index);
}

function propertyRow(id, checked, counterexample, evidence) {
  return {
    id,
    passed: counterexample === null,
    checked,
    counterexample,
    evidenceDigest: sha256Canonical(evidence)
  };
}

function canonicalProperty(root) {
  const rows = corpusEntryRows(root);
  const entries = [];
  let counterexample = null;
  for (const row of rows) {
    try {
      const canonical = canonicalJson(row.entry);
      if (canonicalJson(row.entry) !== canonical) counterexample = counterexample ?? `canonical drift ${row.bucket}.${row.key}[${row.index}]`;
      const digest = sha256Text(canonical);
      entries.push({ bucket: row.bucket, key: row.key, index: row.index, canonical, digest });
    } catch {
      counterexample = counterexample ?? `canonical drift ${row.bucket}.${row.key}[${row.index}]`;
    }
  }
  return propertyRow('canonical-json-determinism', rows.length, counterexample, { entries });
}

function entryBytesFor(row) {
  return row.entry.startsWith('base64:') ? Buffer.from(row.entry.slice('base64:'.length), 'base64') : Buffer.from(row.entry, 'utf8');
}

function boundedProperty(root) {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const corpus = readJson(root, config.corpus);
  const rows = corpusEntryRows(root);
  const entries = [];
  let counterexample = null;
  for (const row of rows) {
    const bytes = entryBytesFor(row);
    if (bytes.length > config.maxInputBytes) counterexample = counterexample ?? `size ${row.bucket}.${row.key}[${row.index}]`;
    if (row.entry.startsWith('base64:')) {
      const payload = row.entry.slice('base64:'.length);
      const valid = /^[A-Za-z0-9+/]*={0,2}$/.test(payload) && Buffer.from(payload, 'base64').toString('base64') === payload;
      if (!valid) counterexample = counterexample ?? `base64 ${row.bucket}.${row.key}[${row.index}]`;
    }
    entries.push({ bucket: row.bucket, key: row.key, index: row.index, size: bytes.length, base64: bytes.toString('base64') });
  }
  for (const target of config.targets ?? []) {
    for (const key of target.validKeys ?? []) {
      if ((corpus.valid?.[key] ?? []).length === 0) counterexample = counterexample ?? `empty valid.${key}`;
    }
    for (const key of target.corpusKeys ?? []) {
      if ((corpus.hostile?.[key] ?? []).length === 0) counterexample = counterexample ?? `empty hostile.${key}`;
    }
  }
  return propertyRow('fuzz-corpus-bounded', rows.length, counterexample, { maxInputBytes: config.maxInputBytes, entries });
}

function generatedTargetEvidence(root, config, corpus, target, mode) {
  const { seeds, cases } = modeSettings(config, mode);
  const entries = fuzzTargetEntries(corpus, target);
  let firstInputs;
  let secondInputs;
  if (target.kind === 'source') {
    const pool = [...entries.valid, ...entries.hostile].filter((entry) => !entry.startsWith('base64:'));
    firstInputs = seeds.flatMap((seed) => generateSourceMutations(pool, seed, cases)).map((value) => Buffer.from(value, 'utf8'));
    secondInputs = seeds.flatMap((seed) => generateSourceMutations(pool, seed, cases)).map((value) => Buffer.from(value, 'utf8'));
  } else {
    const pool = [...entries.valid.map(decodeFuzzEntry), ...entries.hostile.map(decodeFuzzEntry)];
    firstInputs = seeds.flatMap((seed) => generateByteMutations(pool, seed, cases));
    secondInputs = seeds.flatMap((seed) => generateByteMutations(pool, seed, cases));
  }
  const expectedCount = seeds.length * cases;
  const equal = firstInputs.length === expectedCount && secondInputs.length === expectedCount &&
    firstInputs.every((value, index) => value.equals(secondInputs[index]));
  const digests = firstInputs.map((value) => sha256Bytes(value)).sort(ascending);
  return { equal, checked: expectedCount, row: { frontend: target.frontend, count: firstInputs.length, digests } };
}

function generatedProperty(root) {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const corpus = readJson(root, config.corpus);
  const targets = [...(config.targets ?? [])].sort((left, right) => ascending(left.frontend, right.frontend));
  const modes = [];
  let checked = 0;
  let counterexample = null;
  for (const mode of ['nightly', 'smoke']) {
    const rows = [];
    for (const target of targets) {
      const result = generatedTargetEvidence(root, config, corpus, target, mode);
      checked += result.checked;
      if (!result.equal) counterexample = counterexample ?? `generated drift ${mode}.${target.frontend}`;
      rows.push(result.row);
    }
    modes.push({ mode, targets: rows });
  }
  return propertyRow('fuzz-generated-determinism', checked, counterexample, { modes });
}

function validSeedList(values) {
  return Array.isArray(values) && values.length > 0 && values.every((value) => Number.isInteger(value) && value > 0) && new Set(values).size === values.length;
}

function dstProperty(root) {
  const config = readJson(root, 'guardrails/dst/config.json');
  let checked = 0;
  let counterexample = null;
  for (const values of [config.seeds, config.nightlySeeds]) {
    if (!validSeedList(values)) counterexample = counterexample ?? 'dst seed list invalid';
    checked += Array.isArray(values) ? values.length : 0;
  }
  const checkRecords = (records, kind) => {
    const ids = new Set();
    for (const record of records ?? []) {
      const valid = typeof record.id === 'string' && record.id !== '' && !ids.has(record.id) && typeof record.description === 'string' && record.description !== '';
      if (!valid) counterexample = counterexample ?? `dst ${kind} ${String(record.id ?? 'invalid')} invalid`;
      ids.add(record.id);
      checked += 1;
    }
    return ids;
  };
  const ruleIds = checkRecords(config.rules, 'rule');
  const faultIds = checkRecords(config.faults, 'fault');
  for (const scenario of config.scenarios ?? []) {
    const rules = scenario.rules ?? [];
    const faults = scenario.faults ?? [];
    const valid = typeof scenario.id === 'string' && scenario.id !== '' && typeof scenario.usesSeeds === 'boolean' &&
      rules.length > 0 && faults.length > 0 && rules.every((id) => ruleIds.has(id)) && faults.every((id) => faultIds.has(id)) &&
      new Set(rules).size === rules.length && new Set(faults).size === faults.length;
    if (!valid) counterexample = counterexample ?? `dst scenario ${String(scenario.id ?? 'invalid')} invalid`;
    checked += 1;
  }
  return propertyRow('dst-seed-contract', checked, counterexample, dstProjection(root));
}

export function runPropertySuite(root = ROOT) {
  const properties = [canonicalProperty(root), dstProperty(root), boundedProperty(root), generatedProperty(root)]
    .sort((left, right) => ascending(left.id, right.id));
  return { digest: laneCorpusDigests(root).property, properties };
}
