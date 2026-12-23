import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

export function checkDst(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/dst/config.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  if (config.version !== 1) violations.push('dst config version must be 1');
  for (const key of ['seeds', 'nightlySeeds']) {
    const values = config[key];
    if (!Array.isArray(values) || values.length === 0 || !values.every((value) => Number.isInteger(value) && value > 0) || new Set(values).size !== values.length) violations.push(`dst ${key} must be unique positive integers`);
  }
  if ((config.seeds?.length ?? 0) < (thresholds.dst?.minSeeds ?? 0)) violations.push(`dst smoke seeds below floor ${thresholds.dst?.minSeeds}`);
  const ruleIds = new Set();
  for (const rule of config.rules ?? []) {
    if (typeof rule.id !== 'string' || rule.id === '' || ruleIds.has(rule.id) || typeof rule.description !== 'string' || rule.description === '') violations.push(`invalid or duplicate dst rule ${JSON.stringify(rule.id)}`);
    ruleIds.add(rule.id);
  }
  if (ruleIds.size === 0) violations.push('dst rules must be non-empty');
  const faultIds = new Set();
  for (const fault of config.faults ?? []) {
    if (typeof fault.id !== 'string' || fault.id === '' || faultIds.has(fault.id) || typeof fault.description !== 'string' || fault.description === '') violations.push(`invalid or duplicate dst fault ${JSON.stringify(fault.id)}`);
    faultIds.add(fault.id);
  }
  if (faultIds.size === 0) violations.push('dst faults must be non-empty');
  const scenarios = config.scenarios ?? [];
  const scenarioIds = new Set();
  for (const scenario of scenarios) {
    if (typeof scenario.id !== 'string' || scenario.id === '' || scenarioIds.has(scenario.id)) violations.push(`invalid or duplicate dst scenario ${JSON.stringify(scenario.id)}`);
    scenarioIds.add(scenario.id);
    if (!Array.isArray(scenario.rules) || scenario.rules.length === 0 || !scenario.rules.every((id) => ruleIds.has(id))) violations.push(`dst scenario ${scenario.id} references unknown rules`);
    if (!Array.isArray(scenario.faults) || scenario.faults.length === 0 || !scenario.faults.every((id) => faultIds.has(id))) violations.push(`dst scenario ${scenario.id} references unknown faults`);
    const scala = scenario.providers?.scala;
    if (scala === undefined) {
      violations.push(`dst scenario ${scenario.id} missing providers.scala`);
      continue;
    }
    if (!fileExists(root, scala.testPath)) violations.push(`dst scenario ${scenario.id} missing testPath ${scala.testPath}`);
    else {
      const source = readText(root, scala.testPath);
      if (!source.includes(scala.testClass)) violations.push(`dst scenario ${scenario.id} testPath missing ${scala.testClass}`);
      if (!source.includes(scala.testName)) violations.push(`dst scenario ${scenario.id} testPath missing ${scala.testName}`);
    }
  }
  for (const required of ['dataflow-engine-scheduler', 'artifact-network']) {
    if (!scenarioIds.has(required)) violations.push(`dst missing scenario ${required}`);
  }
  if (!fileExists(root, 'guardrails/dst/README.md')) violations.push('missing guardrails/dst/README.md');
  if (!fileExists(root, 'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala')) violations.push('missing Engine.scala');
  else {
    const engine = readText(root, 'dataflowengineoss/src/main/scala/io/joern/dataflowengineoss/queryengine/Engine.scala');
    if (!engine.includes('TaskExecutionScheduler')) violations.push('Engine.scala missing TaskExecutionScheduler seam');
    if (!engine.includes('clockMillis')) violations.push('Engine.scala missing clockMillis seam');
  }
  const simPath = 'dataflowengineoss/src/test/scala/io/joern/dataflowengineoss/queryengine/DataflowEngineSimulationTests.scala';
  if (!fileExists(root, simPath)) violations.push(`missing ${simPath}`);
  else {
    const source = readText(root, simPath);
    if (!source.includes('GUARDRAILS_DST_NIGHTLY')) violations.push('DataflowEngineSimulationTests missing nightly env consumer');
  }
  return { violations };
}

cliMain(import.meta.url, () => {
  const result = checkDst(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-dst', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`dst: ${readJson(ROOT, 'guardrails/dst/config.json').scenarios.length} scenarios valid\n`);
  return 0;
});
