import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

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

function checkTarget(root, target, corpus, config, thresholds, violations) {
  const scala = target.providers?.scala;
  if (scala === undefined) {
    violations.push(`fuzz target ${target.frontend} missing providers.scala`);
    return;
  }
  const keys = [...(target.corpusKeys ?? []), ...(target.validKeys ?? [])];
  if (keys.length === 0) violations.push(`fuzz target ${target.frontend} has no corpus keys`);
  for (const key of target.corpusKeys ?? []) {
    if (!(key in (corpus.hostile ?? {}))) violations.push(`fuzz target ${target.frontend} unknown corpus key ${key}`);
  }
  for (const key of target.validKeys ?? []) {
    if (!(key in (corpus.valid ?? {}))) violations.push(`fuzz target ${target.frontend} unknown corpus key ${key}`);
    else if (!(corpus.valid ?? {})[key]?.length) violations.push(`fuzz target ${target.frontend} valid key ${key} empty`);
  }
  if (target.kind === 'bytecode') {
    for (const key of target.corpusKeys ?? []) {
      for (const entry of (corpus.hostile ?? {})[key] ?? []) {
        if (typeof entry !== 'string' || !entry.startsWith('base64:')) violations.push(`bytecode target ${target.frontend} hostile key ${key} entry must start with base64:`);
      }
    }
    for (const key of target.validKeys ?? []) {
      for (const entry of (corpus.valid ?? {})[key] ?? []) {
        if (typeof entry !== 'string' || !entry.startsWith('base64:')) violations.push(`bytecode target ${target.frontend} valid key ${key} entry must start with base64:`);
      }
    }
  }
  if (!fileExists(root, scala.testPath)) violations.push(`fuzz target ${target.frontend} missing testPath ${scala.testPath}`);
  else {
    const source = readText(root, scala.testPath);
    if (typeof scala.testClass !== 'string' || scala.testClass === '' || !source.includes(scala.testClass)) violations.push(`fuzz target ${target.frontend} testPath missing ${scala.testClass}`);
    if (typeof scala.handler !== 'string' || scala.handler === '' || !source.includes(scala.handler)) violations.push(`fuzz target ${target.frontend} testPath missing handler ${scala.handler}`);
    if (typeof scala.fixtureClass !== 'string' || scala.fixtureClass === '') violations.push(`fuzz target ${target.frontend} missing fixtureClass`);
    else if (target.kind === 'source' && !source.includes(scala.fixtureClass)) violations.push(`fuzz target ${target.frontend} testPath missing fixtureClass ${scala.fixtureClass}`);
    if (typeof scala.extension !== 'string' || scala.extension === '' || !scala.extension.startsWith('.')) violations.push(`fuzz target ${target.frontend} extension must start with a dot`);
    else if (!source.includes(scala.extension)) violations.push(`fuzz target ${target.frontend} testPath missing extension ${scala.extension}`);
  }
  if (target.kind === 'source' && scala.testClass !== 'GuardrailHostileSourceFuzzTests') violations.push(`source target ${target.frontend} testClass must be GuardrailHostileSourceFuzzTests`);
  if (target.kind === 'bytecode') {
    if (scala.testClass !== 'GuardrailHostileBytecodeFuzzTests') violations.push('bytecode target testClass must be GuardrailHostileBytecodeFuzzTests');
    for (const baseline of scala.validBaseline ?? []) {
      if (!fileExists(root, baseline)) violations.push(`jimple valid baseline resource missing: ${baseline}`);
    }
    if (!(scala.validBaseline ?? []).length) violations.push('jimple target must list validBaseline resources');
    const entries = [
      ...(target.corpusKeys ?? []).flatMap((key) => (corpus.hostile ?? {})[key] ?? []),
      ...(target.validKeys ?? []).flatMap((key) => (corpus.valid ?? {})[key] ?? [])
    ];
    if (!entries.some((entry) => typeof entry === 'string' && entry.startsWith('base64:'))) violations.push('bytecode target corpus must contain base64: entries');
  }
  const validCount = (target.validKeys ?? []).reduce((sum, key) => sum + ((corpus.valid ?? {})[key]?.length ?? 0), 0);
  const hostileCount = (target.corpusKeys ?? []).reduce((sum, key) => sum + ((corpus.hostile ?? {})[key]?.length ?? 0), 0);
  const generated = (config.seeds?.length ?? 0) * (config.casesPerSeed ?? 0);
  const total = validCount + hostileCount + generated;
  const fuzzThresholds = thresholds.fuzz ?? {};
  if (target.minCpgInputs < (fuzzThresholds.minCpgInputsPerTarget ?? 0)) violations.push(`fuzz target ${target.frontend} minCpgInputs ${target.minCpgInputs} below threshold floor ${fuzzThresholds.minCpgInputsPerTarget}`);
  if (total < (fuzzThresholds.minInputsPerTarget ?? 0)) violations.push(`fuzz target ${target.frontend} input count ${total} below minInputsPerTarget ${fuzzThresholds.minInputsPerTarget}`);
  if (total < (target.minCpgInputs ?? 0)) violations.push(`fuzz target ${target.frontend} input count ${total} below minCpgInputs ${target.minCpgInputs}`);
}

export function checkFuzz(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/fuzz/config.json');
  const inventory = readJson(root, 'guardrails/inventory.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  if (config.version !== 1) violations.push('fuzz config version must be 1');
  for (const key of ['seeds', 'nightlySeeds']) {
    const values = config[key];
    if (!Array.isArray(values) || values.length === 0 || !values.every((value) => Number.isInteger(value) && value > 0) || new Set(values).size !== values.length) violations.push(`fuzz ${key} must be unique positive integers`);
  }
  for (const key of ['casesPerSeed', 'nightlyCasesPerSeed', 'maxInputBytes']) {
    if (!Number.isInteger(config[key]) || config[key] <= 0) violations.push(`fuzz ${key} must be positive integer`);
  }
  if (typeof config.corpus !== 'string' || !config.corpus.startsWith('guardrails/fuzz/')) violations.push('fuzz corpus path must live under guardrails/fuzz/');
  const corpus = checkCorpus(root, config, violations);
  if (corpus === null) return { violations };
  const targets = config.targets ?? [];
  if (!Array.isArray(targets) || targets.length < (thresholds.fuzz?.minTargets ?? 0)) violations.push(`fuzz targets ${targets.length} below floor ${thresholds.fuzz?.minTargets}`);
  const targetFrontends = new Set();
  for (const target of targets) {
    if (typeof target.frontend !== 'string' || targetFrontends.has(target.frontend)) violations.push(`invalid or duplicate fuzz target ${JSON.stringify(target.frontend)}`);
    targetFrontends.add(target.frontend);
    if (!['source', 'bytecode'].includes(target.kind)) violations.push(`fuzz target ${target.frontend} kind invalid`);
    checkTarget(root, target, corpus, config, thresholds, violations);
  }
  for (const frontend of inventory.frontends ?? []) {
    if (frontend.category === 'source' || frontend.category === 'bytecode') {
      if (!targetFrontends.has(frontend.id)) violations.push(`missing fuzz target for frontend ${frontend.id}`);
    }
    if (['binary', 'framework'].includes(frontend.category) && targetFrontends.has(frontend.id)) violations.push(`fuzz target must not exist for ${frontend.id}`);
  }
  const excluded = config.excluded ?? [];
  if (!excluded.some((entry) => entry.frontend === 'ghidra2cpg' && typeof entry.reason === 'string' && entry.reason.length >= 8)) violations.push('fuzz excluded must record ghidra2cpg with reason');
  if (!fileExists(root, 'joern-cli/frontends/x2cpg/src/test/scala/io/joern/x2cpg/guardrails/GuardrailFuzzSupport.scala')) violations.push('missing GuardrailFuzzSupport.scala');
  return { violations };
}

cliMain(import.meta.url, () => {
  const result = checkFuzz(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-fuzz', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`fuzz: ${readJson(ROOT, 'guardrails/fuzz/config.json').targets.length} targets and corpus valid\n`);
  return 0;
});
