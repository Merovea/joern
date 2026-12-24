import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const FUZZ_ABSOLUTE_FLOORS = {
  minTargets: 13,
  minSeeds: 3,
  minCasesPerSeed: 4,
  minInputsPerTarget: 17,
  minNightlySeeds: 12,
  minNightlyCasesPerSeed: 12,
  minNightlyInputsPerTarget: 149,
  minCpgInputsPerTarget: 2,
  minCoverage: 100
};

const SUITE_PATTERN = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;

function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

function validateFuzzThresholds(thresholds, violations) {
  const fuzz = thresholds.fuzz;
  if (fuzz === null || typeof fuzz !== 'object' || Array.isArray(fuzz)) {
    violations.push('thresholds.fuzz missing');
    return FUZZ_ABSOLUTE_FLOORS;
  }
  for (const [key, minimum] of Object.entries(FUZZ_ABSOLUTE_FLOORS)) {
    if (!Number.isInteger(fuzz[key]) || fuzz[key] < minimum) violations.push(`thresholds.fuzz.${key} must be integer >= ${minimum}`);
  }
  return fuzz;
}

function checkCorpus(root, config, violations) {
  if (!fileExists(root, config.corpus)) {
    violations.push(`missing fuzz corpus ${config.corpus}`);
    return null;
  }
  const corpus = readJson(root, config.corpus);
  if (corpus.version !== 1) violations.push('fuzz corpus version must be 1');
  for (const bucket of ['valid', 'hostile']) {
    if (corpus[bucket] === null || typeof corpus[bucket] !== 'object' || Array.isArray(corpus[bucket])) {
      violations.push(`fuzz corpus.${bucket} must be an object`);
      continue;
    }
    for (const [key, entries] of Object.entries(corpus[bucket])) {
      if (!Array.isArray(entries) || entries.length === 0) violations.push(`fuzz corpus.${bucket}.${key} must be non-empty array`);
      for (const entry of entries ?? []) {
        if (typeof entry !== 'string') violations.push(`fuzz corpus.${bucket}.${key} contains non-string entry`);
        else {
          const size = entry.startsWith('base64:') ? Buffer.from(entry.slice('base64:'.length), 'base64').length : Buffer.byteLength(entry, 'utf8');
          if (size > config.maxInputBytes) violations.push(`fuzz corpus.${bucket}.${key} exceeds maxInputBytes`);
        }
      }
    }
  }
  return corpus;
}

function validateTargetKeys(target, corpus, violations) {
  if (!Array.isArray(target.corpusKeys) || target.corpusKeys.length === 0) violations.push(`fuzz target ${target.frontend} requires non-empty corpusKeys`);
  else if (new Set(target.corpusKeys).size !== target.corpusKeys.length) violations.push(`fuzz target ${target.frontend} has duplicate corpusKeys`);
  if (!Array.isArray(target.validKeys) || target.validKeys.length === 0) violations.push(`fuzz target ${target.frontend} requires non-empty validKeys`);
  else if (new Set(target.validKeys).size !== target.validKeys.length) violations.push(`fuzz target ${target.frontend} has duplicate validKeys`);
  for (const key of target.corpusKeys ?? []) {
    if (!(key in (corpus.hostile ?? {}))) violations.push(`fuzz target ${target.frontend} unknown corpus key ${key}`);
    else if (!(corpus.hostile ?? {})[key]?.length) violations.push(`fuzz target ${target.frontend} hostile key ${key} empty`);
  }
  for (const key of target.validKeys ?? []) {
    if (!(key in (corpus.valid ?? {}))) violations.push(`fuzz target ${target.frontend} unknown corpus key ${key}`);
    else if (!(corpus.valid ?? {})[key]?.length) violations.push(`fuzz target ${target.frontend} valid key ${key} empty`);
  }
  if (target.kind === 'bytecode') {
    for (const bucket of ['hostile', 'valid']) {
      const keys = bucket === 'hostile' ? target.corpusKeys ?? [] : target.validKeys ?? [];
      for (const key of keys) {
        for (const entry of (corpus[bucket] ?? {})[key] ?? []) {
          if (typeof entry !== 'string' || !entry.startsWith('base64:')) violations.push(`bytecode target ${target.frontend} ${bucket} key ${key} entry must start with base64:`);
        }
      }
    }
  }
}

function validateScalaProvider(root, target, violations) {
  const scala = target.providers?.scala;
  if (scala === undefined) {
    violations.push(`fuzz target ${target.frontend} missing providers.scala`);
    return;
  }
  if (typeof scala.suiteClass !== 'string' || !SUITE_PATTERN.test(scala.suiteClass)) violations.push(`fuzz target ${target.frontend} suiteClass invalid`);
  if (!fileExists(root, scala.testPath)) {
    violations.push(`fuzz target ${target.frontend} missing testPath ${scala.testPath}`);
    return;
  }
  if (typeof scala.suiteClass === 'string' && !scala.testPath.endsWith(`${scala.suiteClass.replace(/\./g, '/')}.scala`)) {
    violations.push(`fuzz target ${target.frontend} testPath does not match suiteClass`);
  }
  const source = readText(root, scala.testPath);
  if (typeof scala.testClass !== 'string' || scala.testClass === '' || !source.includes(scala.testClass)) violations.push(`fuzz target ${target.frontend} testPath missing ${scala.testClass}`);
  if (typeof scala.handler !== 'string' || scala.handler === '' || !source.includes(scala.handler)) violations.push(`fuzz target ${target.frontend} testPath missing handler ${scala.handler}`);
  if (typeof scala.fixtureClass !== 'string' || scala.fixtureClass === '') violations.push(`fuzz target ${target.frontend} missing fixtureClass`);
  else if (target.kind === 'source' && !source.includes(scala.fixtureClass)) violations.push(`fuzz target ${target.frontend} testPath missing fixtureClass ${scala.fixtureClass}`);
  if (typeof scala.extension !== 'string' || scala.extension === '' || !scala.extension.startsWith('.')) violations.push(`fuzz target ${target.frontend} extension must start with a dot`);
  else if (!source.includes(scala.extension)) violations.push(`fuzz target ${target.frontend} testPath missing extension ${scala.extension}`);
  if (target.kind === 'source' && scala.testClass !== 'GuardrailHostileSourceFuzzTests') violations.push(`source target ${target.frontend} testClass must be GuardrailHostileSourceFuzzTests`);
  if (target.kind === 'bytecode') {
    if (scala.testClass !== 'GuardrailHostileBytecodeFuzzTests') violations.push('bytecode target testClass must be GuardrailHostileBytecodeFuzzTests');
    if (!(scala.validBaseline ?? []).length) violations.push('jimple target must list validBaseline resources');
    for (const baseline of scala.validBaseline ?? []) if (!fileExists(root, baseline)) violations.push(`jimple valid baseline resource missing: ${baseline}`);
  }
}

function targetInputCounts(target, corpus, config) {
  const validCount = (target.validKeys ?? []).reduce((sum, key) => sum + ((corpus.valid ?? {})[key]?.length ?? 0), 0);
  const hostileCount = (target.corpusKeys ?? []).reduce((sum, key) => sum + ((corpus.hostile ?? {})[key]?.length ?? 0), 0);
  const generatedSmoke = (config.seeds?.length ?? 0) * (config.casesPerSeed ?? 0);
  const generatedNightly = (config.nightlySeeds?.length ?? 0) * (config.nightlyCasesPerSeed ?? 0);
  return {
    validCount,
    hostileCount,
    generatedSmoke,
    generatedNightly,
    totalSmoke: validCount + hostileCount + generatedSmoke,
    totalNightly: validCount + hostileCount + generatedNightly
  };
}

function checkTarget(root, target, corpus, config, fuzzThresholds, violations) {
  const start = violations.length;
  validateScalaProvider(root, target, violations);
  validateTargetKeys(target, corpus, violations);
  if (!Number.isInteger(target.minCpgInputs) || target.minCpgInputs < 1) {
    violations.push(`fuzz target ${target.frontend} minCpgInputs invalid or below threshold floor ${fuzzThresholds.minCpgInputsPerTarget}`);
  } else if (target.minCpgInputs < fuzzThresholds.minCpgInputsPerTarget) {
    violations.push(`fuzz target ${target.frontend} minCpgInputs ${target.minCpgInputs} below threshold floor ${fuzzThresholds.minCpgInputsPerTarget}`);
  }
  const counts = targetInputCounts(target, corpus, config);
  if (counts.validCount < 1 || counts.hostileCount < 1) violations.push(`fuzz target ${target.frontend} requires valid and hostile corpus inputs`);
  if (counts.totalSmoke < fuzzThresholds.minInputsPerTarget) violations.push(`fuzz target ${target.frontend} smoke input count ${counts.totalSmoke} below minInputsPerTarget ${fuzzThresholds.minInputsPerTarget}`);
  if (counts.totalNightly < fuzzThresholds.minNightlyInputsPerTarget) violations.push(`fuzz target ${target.frontend} nightly input count ${counts.totalNightly} below minNightlyInputsPerTarget ${fuzzThresholds.minNightlyInputsPerTarget}`);
  if (Number.isInteger(target.minCpgInputs) && target.minCpgInputs >= 1 && counts.totalSmoke < target.minCpgInputs) violations.push(`fuzz target ${target.frontend} input count ${counts.totalSmoke} below minCpgInputs ${target.minCpgInputs}`);
  return violations.length === start;
}

function validateConfig(config, fuzzThresholds, violations) {
  if (config.version !== 1) violations.push('fuzz config version must be 1');
  for (const [key, floor] of [['seeds', 'minSeeds'], ['nightlySeeds', 'minNightlySeeds']]) {
    const values = config[key];
    if (!Array.isArray(values) || values.length === 0 || !values.every((value) => Number.isInteger(value) && value > 0) || new Set(values).size !== values.length) violations.push(`fuzz ${key} must be unique positive integers`);
    else if (values.length < fuzzThresholds[floor]) violations.push(`fuzz ${key} length ${values.length} below floor ${fuzzThresholds[floor]}`);
  }
  for (const [key, floor] of [['casesPerSeed', 'minCasesPerSeed'], ['nightlyCasesPerSeed', 'minNightlyCasesPerSeed']]) {
    if (!Number.isInteger(config[key]) || config[key] <= 0) violations.push(`fuzz ${key} must be positive integer`);
    else if (config[key] < fuzzThresholds[floor]) violations.push(`fuzz ${key} ${config[key]} below floor ${fuzzThresholds[floor]}`);
  }
  if (!Number.isInteger(config.maxInputBytes) || config.maxInputBytes <= 0) violations.push('fuzz maxInputBytes must be positive integer');
  if (typeof config.corpus !== 'string' || !config.corpus.startsWith('guardrails/fuzz/')) violations.push('fuzz corpus path must live under guardrails/fuzz/');
}

function coverageFromTargets(eligible, validFrontends) {
  const covered = eligible.filter((id) => validFrontends.has(id));
  const score = eligible.length === 0 ? 0 : truncateOne((covered.length / eligible.length) * 100);
  return {
    violations: eligible.length === 0 ? ['fuzz eligible frontends must be non-empty'] : [],
    coverage: { covered: covered.length, total: eligible.length, uncovered: eligible.filter((id) => !validFrontends.has(id)).sort(), score }
  };
}

export function checkFuzz(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const fuzzThresholds = validateFuzzThresholds(thresholds, violations);
  validateConfig(config, fuzzThresholds, violations);
  const corpus = checkCorpus(root, config, violations);
  if (corpus === null) return { violations, coverage: { covered: 0, total: 0, uncovered: [], score: 0 } };
  const targets = config.targets ?? [];
  if (!Array.isArray(targets) || targets.length < fuzzThresholds.minTargets) violations.push(`fuzz targets ${targets.length} below floor ${fuzzThresholds.minTargets}`);
  const frontends = new Map((inventory.frontends ?? []).map((frontend) => [frontend.id, frontend.category]));
  for (const frontend of inventory.frontends ?? []) {
    if (!['source', 'bytecode', 'binary', 'framework'].includes(frontend.category)) violations.push(`frontend ${frontend.id} unknown category ${frontend.category}`);
  }
  const eligible = (inventory.frontends ?? []).filter((frontend) => ['source', 'bytecode'].includes(frontend.category)).map((frontend) => frontend.id).sort();
  const seen = new Set();
  const counts = new Map();
  for (const target of targets) counts.set(target.frontend, (counts.get(target.frontend) ?? 0) + 1);
  const validFrontends = new Set();
  for (const target of targets) {
    const start = violations.length;
    const duplicate = counts.get(target.frontend) > 1;
    if (typeof target.frontend !== 'string' || seen.has(target.frontend)) violations.push(`invalid or duplicate fuzz target ${JSON.stringify(target.frontend)}`);
    seen.add(target.frontend);
    if (duplicate) violations.push(`duplicate fuzz target ${JSON.stringify(target.frontend)}`);
    if (!['source', 'bytecode'].includes(target.kind)) violations.push(`fuzz target ${target.frontend} kind invalid`);
    const category = frontends.get(target.frontend);
    if (category === undefined) violations.push(`fuzz target ${target.frontend} not in inventory frontends`);
    else if (['binary', 'framework'].includes(category)) violations.push(`fuzz target must not exist for ${target.frontend}`);
    else if (category !== target.kind) violations.push(`fuzz target ${target.frontend} kind ${target.kind} differs from inventory category ${category}`);
    checkTarget(root, target, corpus, config, fuzzThresholds, violations);
    if (violations.length === start && !duplicate && eligible.includes(target.frontend)) validFrontends.add(target.frontend);
  }
  for (const frontend of eligible) if (!seen.has(frontend)) violations.push(`missing fuzz target for frontend ${frontend}`);
  const excluded = config.excluded ?? [];
  if (!excluded.some((entry) => entry.frontend === 'ghidra2cpg' && typeof entry.reason === 'string' && entry.reason.length >= 8)) violations.push('fuzz excluded must record ghidra2cpg with reason');
  if (!fileExists(root, 'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/GuardrailFuzzSupport.scala')) violations.push('missing GuardrailFuzzSupport.scala');
  const evaluated = coverageFromTargets(eligible, validFrontends);
  violations.push(...evaluated.violations);
  if (evaluated.coverage.score < fuzzThresholds.minCoverage) violations.push(`fuzz coverage ${evaluated.coverage.score.toFixed(1)} below floor ${fuzzThresholds.minCoverage}`);
  return { violations, coverage: evaluated.coverage };
}

cliMain(import.meta.url, () => {
  const result = checkFuzz(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-fuzz', result.violations).message}\n`);
    return 1;
  }
  const config = readJson(ROOT, 'guardrails/fuzz/config.json');
  process.stdout.write(`fuzz: ${result.coverage.covered}/${result.coverage.total} frontends, coverage ${result.coverage.score.toFixed(1)} / floor 100, ${config.targets.length} targets and corpus valid\n`);
  return 0;
});
