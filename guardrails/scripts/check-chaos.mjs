import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const DEPENDENCIES = new Set(['workspace', 'cpg', 'network', 'loader']);

export function checkChaos(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/chaos/scenarios.json');
  if (config.version !== 1) violations.push('chaos config version must be 1');
  const handlerIds = new Set();
  for (const handler of config.handlers ?? []) {
    if (typeof handler.id !== 'string' || handler.id === '' || handlerIds.has(handler.id) || typeof handler.description !== 'string' || handler.description === '') violations.push(`invalid or duplicate chaos handler ${JSON.stringify(handler.id)}`);
    handlerIds.add(handler.id);
  }
  const scenarioIds = new Set();
  const dependencies = new Set();
  const handlersUsed = new Set();
  for (const scenario of config.scenarios ?? []) {
    if (typeof scenario.id !== 'string' || scenario.id === '' || scenarioIds.has(scenario.id)) violations.push(`invalid or duplicate chaos scenario ${JSON.stringify(scenario.id)}`);
    scenarioIds.add(scenario.id);
    if (!DEPENDENCIES.has(scenario.dependency)) violations.push(`chaos scenario ${scenario.id} dependency invalid`);
    dependencies.add(scenario.dependency);
    if (!handlerIds.has(scenario.handler)) violations.push(`chaos scenario ${scenario.id} references unknown handler ${scenario.handler}`);
    handlersUsed.add(scenario.handler);
    if (typeof scenario.fault !== 'string' || scenario.fault === '' || typeof scenario.expected !== 'string' || scenario.expected === '') violations.push(`chaos scenario ${scenario.id} fault/expected missing`);
    const scala = scenario.providers?.scala;
    if (scala === undefined) {
      violations.push(`chaos scenario ${scenario.id} missing providers.scala`);
      continue;
    }
    if (!fileExists(root, scala.testPath)) violations.push(`chaos scenario ${scenario.id} missing testPath ${scala.testPath}`);
    else {
      const source = readText(root, scala.testPath);
      if (!source.includes(scala.testClass)) violations.push(`chaos scenario ${scenario.id} testPath missing ${scala.testClass}`);
      if (!source.includes(scala.testName)) violations.push(`chaos scenario ${scenario.id} testPath missing ${scala.testName}`);
      if (!source.includes(`"${scenario.handler}"`)) violations.push(`chaos scenario ${scenario.id} testPath missing handler literal "${scenario.handler}"`);
    }
  }
  for (const dependency of DEPENDENCIES) if (!dependencies.has(dependency)) violations.push(`chaos scenarios missing dependency kind ${dependency}`);
  for (const handler of handlerIds) if (!handlersUsed.has(handler)) violations.push(`chaos handler ${handler} unused by scenarios`);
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
