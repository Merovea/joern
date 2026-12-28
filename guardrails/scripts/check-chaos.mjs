import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const DEPENDENCIES = new Set(['workspace', 'cpg', 'network', 'loader']);
const CHAOS_ABSOLUTE_FLOORS = {
  minHandlers: 14,
  minScenarios: 14,
  minRuntimeScenarios: 14,
  minCoverage: 100
};
const SUITE_CLASS_PATTERN = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$/;

function expectedModule(suiteClass) {
  if (suiteClass.startsWith('io.joern.console.')) return 'console';
  if (suiteClass.startsWith('io.joern.x2cpg.')) return 'x2cpg';
  return null;
}

function validateThresholds(thresholds, violations) {
  if (thresholds === null || thresholds === undefined || typeof thresholds !== 'object' || Array.isArray(thresholds)) {
    violations.push('chaos thresholds missing');
    return;
  }
  for (const [key, floor] of Object.entries(CHAOS_ABSOLUTE_FLOORS)) {
    const value = thresholds[key];
    if (!Number.isInteger(value) || value < floor) violations.push(`thresholds.chaos.${key} must be integer >= ${floor}`);
  }
}

function validateHandlers(config, violations) {
  const handlerIds = new Set();
  for (const handler of config.handlers ?? []) {
    if (typeof handler.id !== 'string' || handler.id === '' || handlerIds.has(handler.id) || typeof handler.description !== 'string' || handler.description === '') {
      violations.push(`invalid or duplicate chaos handler ${JSON.stringify(handler.id)}`);
    }
    handlerIds.add(handler.id);
  }
  return handlerIds;
}

function validateScenarioSource(root, scenario, scala, violations) {
  if (typeof scala.testPath !== 'string' || !fileExists(root, scala.testPath)) {
    violations.push(`chaos scenario ${scenario.id} missing testPath ${scala.testPath}`);
    return;
  }
  const source = readText(root, scala.testPath);
  if (!source.includes('GuardrailRuntimeReport.writeChaos')) violations.push(`chaos scenario ${scenario.id} missing runtime marker writer`);
  if (typeof scala.testClass === 'string' && !source.includes(scala.testClass)) {
    violations.push(`chaos scenario ${scenario.id} testPath missing ${scala.testClass}`);
  }
  if (typeof scala.testName === 'string' && !source.includes(scala.testName)) {
    violations.push(`chaos scenario ${scenario.id} testPath missing ${scala.testName}`);
  }
  if (!source.includes(`"${scenario.handler}"`)) {
    violations.push(`chaos scenario ${scenario.id} testPath missing handler literal "${scenario.handler}"`);
  }
}

function validateScenarioEntry(root, scenario, handlerIds, dependencies, handlersUsed, suiteClasses, violations) {
  if (!DEPENDENCIES.has(scenario.dependency)) violations.push(`chaos scenario ${scenario.id} dependency invalid`);
  dependencies.add(scenario.dependency);
  if (!handlerIds.has(scenario.handler)) violations.push(`chaos scenario ${scenario.id} references unknown handler ${scenario.handler}`);
  handlersUsed.add(scenario.handler);
  if (typeof scenario.fault !== 'string' || scenario.fault === '' || typeof scenario.expected !== 'string' || scenario.expected === '') {
    violations.push(`chaos scenario ${scenario.id} fault/expected missing`);
  }
  if (scenario.testOnly !== undefined) violations.push(`chaos scenario ${scenario.id} testOnly must not be configured`);
  const scala = scenario.providers?.scala;
  if (scala === undefined) {
    violations.push(`chaos scenario ${scenario.id} missing providers.scala`);
    return false;
  }
  if (scala.testOnly !== undefined) violations.push(`chaos scenario ${scenario.id} testOnly must not be configured`);
  if (typeof scala.module !== 'string' || scala.module === '') violations.push(`chaos scenario ${scenario.id} missing module`);
  if (typeof scala.suiteClass !== 'string' || !SUITE_CLASS_PATTERN.test(scala.suiteClass)) {
    violations.push(`chaos scenario ${scenario.id} invalid suiteClass`);
  } else {
    const moduleExpected = expectedModule(scala.suiteClass);
    if (moduleExpected === null || (typeof scala.module === 'string' && scala.module !== '' && scala.module !== moduleExpected)) {
      violations.push(`chaos scenario ${scenario.id} invalid suiteClass`);
    }
    const expectedSuffix = `/${scala.suiteClass.replaceAll('.', '/')}.scala`;
    if (typeof scala.testPath !== 'string' || !scala.testPath.endsWith(expectedSuffix)) {
      violations.push(`chaos scenario ${scenario.id} testPath does not match suiteClass`);
    }
    suiteClasses.add(scala.suiteClass);
  }
  validateScenarioSource(root, scenario, scala, violations);
  return true;
}

function validateScenarios(root, config, handlerIds, suiteClasses, violations) {
  const scenarioIds = new Set();
  const dependencies = new Set();
  const handlersUsed = new Set();
  let runtimeScenarios = 0;
  for (const scenario of config.scenarios ?? []) {
    if (typeof scenario.id !== 'string' || scenario.id === '' || scenarioIds.has(scenario.id)) {
      violations.push(`invalid or duplicate chaos scenario ${JSON.stringify(scenario.id)}`);
    }
    scenarioIds.add(scenario.id);
    if (validateScenarioEntry(root, scenario, handlerIds, dependencies, handlersUsed, suiteClasses, violations)) runtimeScenarios += 1;
  }
  for (const dependency of DEPENDENCIES) {
    if (!dependencies.has(dependency)) violations.push(`chaos scenarios missing dependency kind ${dependency}`);
  }
  for (const handler of handlerIds) {
    if (!handlersUsed.has(handler)) violations.push(`chaos handler ${handler} unused by scenarios`);
  }
  return runtimeScenarios;
}

function validateSuiteFloors(thresholdsFile, suiteClasses, violations) {
  const suites = thresholdsFile?.testExecuted?.suites ?? {};
  for (const suiteClass of suiteClasses) {
    const floor = suites[suiteClass];
    if (floor === undefined || !Number.isInteger(floor.minTests) || floor.minTests < 1 || !Number.isInteger(floor.maxSkipped)) {
      violations.push(`chaos suite floor missing ${suiteClass}`);
      continue;
    }
    if (floor.maxSkipped !== 0) violations.push(`chaos suite floor ${suiteClass} maxSkipped must be 0`);
    const requiredMinTests = suiteClass.endsWith('FaultInjectionTests') ? 2 : 1;
    if (floor.minTests < requiredMinTests) violations.push(`chaos suite floor ${suiteClass} minTests must be integer >= ${requiredMinTests}`);
  }
}

export function checkChaos(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/chaos/scenarios.json');
  if (config.version !== 1) violations.push('chaos config version must be 1');
  const thresholdsFile = fileExists(root, 'guardrails/thresholds.json') ? readJson(root, 'guardrails/thresholds.json') : null;
  const thresholds = thresholdsFile?.chaos;
  validateThresholds(thresholds, violations);
  const handlerIds = validateHandlers(config, violations);
  const suiteClasses = new Set();
  const runtimeScenarios = validateScenarios(root, config, handlerIds, suiteClasses, violations);
  if (thresholds !== null && thresholds !== undefined && typeof thresholds === 'object') {
    if ((config.handlers ?? []).length < thresholds.minHandlers) violations.push(`chaos handlers below floor ${thresholds.minHandlers}`);
    if ((config.scenarios ?? []).length < thresholds.minScenarios) violations.push(`chaos scenarios below floor ${thresholds.minScenarios}`);
    if (runtimeScenarios < thresholds.minRuntimeScenarios) violations.push(`chaos runtime scenarios below floor ${thresholds.minRuntimeScenarios}`);
  }
  validateSuiteFloors(thresholdsFile, suiteClasses, violations);
  return { violations };
}

cliMain(import.meta.url, () => {
  const result = checkChaos(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-chaos', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`chaos: ${readJson(ROOT, 'guardrails/chaos/scenarios.json').scenarios.length} scenarios valid\n`);
  return 0;
});
