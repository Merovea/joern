import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const DST_ABSOLUTE_FLOORS = {
  minSeeds: 4,
  minNightlySeeds: 8,
  minScenarios: 2,
  minRules: 4,
  minFaults: 3,
  minCoverage: 100
};

const SUITE_PATTERN = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;

function truncateOne(value) {
  return Number((Math.floor(value * 10) / 10).toFixed(1));
}

function validateDstThresholds(thresholds, violations) {
  const dst = thresholds.dst;
  if (dst === null || typeof dst !== 'object' || Array.isArray(dst)) {
    violations.push('thresholds.dst missing');
    return { ...DST_ABSOLUTE_FLOORS };
  }
  const effective = {};
  for (const [key, minimum] of Object.entries(DST_ABSOLUTE_FLOORS)) {
    if (!Number.isInteger(dst[key]) || dst[key] < minimum) violations.push(`thresholds.dst.${key} must be integer >= ${minimum}`);
    effective[key] = Number.isInteger(dst[key]) && dst[key] >= minimum ? dst[key] : minimum;
  }
  return effective;
}

function validateCatalog(config, dstThresholds, violations) {
  for (const [key, floorKey] of [['seeds', 'minSeeds'], ['nightlySeeds', 'minNightlySeeds']]) {
    const values = config[key];
    if (!Array.isArray(values) || values.length === 0 || !values.every((value) => Number.isInteger(value) && value > 0) || new Set(values).size !== values.length) {
      violations.push(`dst ${key} must be unique positive integers`);
    } else if (values.length < dstThresholds[floorKey]) {
      violations.push(`dst ${key} length ${values.length} below floor ${dstThresholds[floorKey]}`);
    }
  }
  return config;
}

function validateRulesAndFaults(config, dstThresholds, violations) {
  const ruleIds = new Set();
  for (const rule of config.rules ?? []) {
    if (typeof rule.id !== 'string' || rule.id === '' || ruleIds.has(rule.id) || typeof rule.description !== 'string' || rule.description === '') violations.push(`invalid or duplicate dst rule ${JSON.stringify(rule.id)}`);
    ruleIds.add(rule.id);
  }
  if (ruleIds.size < dstThresholds.minRules) violations.push(`dst rules ${ruleIds.size} below floor ${dstThresholds.minRules}`);
  const faultIds = new Set();
  for (const fault of config.faults ?? []) {
    if (typeof fault.id !== 'string' || fault.id === '' || faultIds.has(fault.id) || typeof fault.description !== 'string' || fault.description === '') violations.push(`invalid or duplicate dst fault ${JSON.stringify(fault.id)}`);
    faultIds.add(fault.id);
  }
  if (faultIds.size < dstThresholds.minFaults) violations.push(`dst faults ${faultIds.size} below floor ${dstThresholds.minFaults}`);
  return { ruleIds, faultIds };
}

function validUniqueReferences(refs, validIds, label, scenarioId, violations) {
  if (!Array.isArray(refs) || refs.length === 0 || !refs.every((id) => validIds.has(id))) {
    violations.push(`dst scenario ${scenarioId} references unknown ${label}`);
  }
  if (!Array.isArray(refs)) return [];
  const validRefs = refs.filter((id) => validIds.has(id));
  if (new Set(validRefs).size !== validRefs.length) violations.push(`dst scenario ${scenarioId} has duplicate ${label}`);
  return validRefs;
}

function validateScenarioSource(root, scenario, ruleIds, faultIds, violations) {
  const scala = scenario.providers?.scala;
  if (scala === undefined) {
    violations.push(`dst scenario ${scenario.id} missing providers.scala`);
    return;
  }
  if (typeof scenario.usesSeeds !== 'boolean') violations.push(`dst scenario ${scenario.id} usesSeeds must be boolean`);
  if (typeof scala.module !== 'string' || scala.module === '') violations.push(`dst scenario ${scenario.id} missing module`);
  if (typeof scala.suiteClass !== 'string' || !SUITE_PATTERN.test(scala.suiteClass)) violations.push(`dst scenario ${scenario.id} suiteClass invalid`);
  if (!fileExists(root, scala.testPath)) {
    violations.push(`dst scenario ${scenario.id} missing testPath ${scala.testPath}`);
    return;
  }
  if (typeof scala.suiteClass === 'string' && !scala.testPath.endsWith(`${scala.suiteClass.replace(/\./g, '/')}.scala`)) {
    violations.push(`dst scenario ${scenario.id} testPath does not match suiteClass`);
  }
  const source = readText(root, scala.testPath);
  if (!source.includes(scala.testClass)) violations.push(`dst scenario ${scenario.id} testPath missing ${scala.testClass}`);
  if (!source.includes(scala.testName)) violations.push(`dst scenario ${scenario.id} testPath missing ${scala.testName}`);
  if (!source.includes('GUARDRAILS_DST_NIGHTLY')) violations.push(`dst scenario ${scenario.id} testPath missing nightly env consumer`);
  for (const id of scenario.rules ?? []) if (ruleIds.has(id) && !source.includes(id)) violations.push(`dst scenario ${scenario.id} test source missing rule ${id}`);
  for (const id of scenario.faults ?? []) if (faultIds.has(id) && !source.includes(id)) violations.push(`dst scenario ${scenario.id} test source missing fault ${id}`);
}

function validateScenarios(root, config, ruleIds, faultIds, dstThresholds, violations) {
  const scenarios = config.scenarios ?? [];
  if (scenarios.length < dstThresholds.minScenarios) violations.push(`dst scenarios ${scenarios.length} below floor ${dstThresholds.minScenarios}`);
  const scenarioIds = new Set();
  const usedRules = new Set();
  const usedFaults = new Set();
  for (const scenario of scenarios) {
    const start = violations.length;
    if (typeof scenario.id !== 'string' || scenario.id === '' || scenarioIds.has(scenario.id)) violations.push(`invalid or duplicate dst scenario ${JSON.stringify(scenario.id)}`);
    scenarioIds.add(scenario.id);
    const rules = validUniqueReferences(scenario.rules, ruleIds, 'rules', scenario.id, violations);
    const faults = validUniqueReferences(scenario.faults, faultIds, 'faults', scenario.id, violations);
    validateScenarioSource(root, scenario, ruleIds, faultIds, violations);
    if (violations.length === start) {
      for (const id of rules) usedRules.add(id);
      for (const id of faults) usedFaults.add(id);
    }
  }
  for (const required of ['dataflow-engine-scheduler', 'artifact-network']) if (!scenarioIds.has(required)) violations.push(`dst missing scenario ${required}`);
  return { usedRules, usedFaults };
}

function checkSeams(root, violations) {
  if (!fileExists(root, 'guardrails/dst/README.md')) violations.push('missing guardrails/dst/README.md');
  if (!fileExists(root, 'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala')) violations.push('missing Engine.scala');
  else {
    const engine = readText(root, 'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala');
    if (!engine.includes('TaskExecutionScheduler')) violations.push('Engine.scala missing TaskExecutionScheduler seam');
    if (!engine.includes('clockMillis')) violations.push('Engine.scala missing clockMillis seam');
  }
}

export function checkDst(root = ROOT) {
  const violations = [];
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  const dstThresholds = validateDstThresholds(thresholds, violations);
  const config = validateCatalog(readJson(root, 'guardrails/dst/config.json'), dstThresholds, violations);
  if (config.version !== 1) violations.push('dst config version must be 1');
  const { ruleIds, faultIds } = validateRulesAndFaults(config, dstThresholds, violations);
  const used = validateScenarios(root, config, ruleIds, faultIds, dstThresholds, violations);
  const uncovered = [
    ...config.rules?.filter((rule) => !used.usedRules.has(rule.id)).map((rule) => `rule:${rule.id}`) ?? [],
    ...config.faults?.filter((fault) => !used.usedFaults.has(fault.id)).map((fault) => `fault:${fault.id}`) ?? []
  ].sort();
  const total = ruleIds.size + faultIds.size;
  const covered = used.usedRules.size + used.usedFaults.size;
  const rawScore = total === 0 ? 0 : (covered / total) * 100;
  const score = truncateOne(rawScore);
  if (total === 0) violations.push('dst coverage denominator is empty');
  if (rawScore < dstThresholds.minCoverage) violations.push(`dst coverage ${score.toFixed(1)} below floor ${dstThresholds.minCoverage}`);
  checkSeams(root, violations);
  return { violations, coverage: { covered, total, uncovered, score } };
}

cliMain(import.meta.url, () => {
  const result = checkDst(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-dst', result.violations).message}\n`);
    return 1;
  }
  const config = readJson(ROOT, 'guardrails/dst/config.json');
  const thresholds = readJson(ROOT, 'guardrails/thresholds.json');
  process.stdout.write(`dst: ${config.scenarios.length} scenarios, coverage ${result.coverage.score.toFixed(1)} / floor ${thresholds.dst.minCoverage} (${result.coverage.covered}/${result.coverage.total} rules and faults)\n`);
  return 0;
});
