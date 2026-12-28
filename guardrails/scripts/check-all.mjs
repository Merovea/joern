import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT } from './lib.mjs';
import { checkPlanning } from './check-planning.mjs';
import { checkPolicy } from './check-policy.mjs';
import { validateLiveDifferentialContract } from './check-live-differential.mjs';
import { checkTooling } from './check-tooling.mjs';
import { checkContract } from './check-contract.mjs';
import { checkPortOracle } from './check-port-oracle.mjs';
import { validateQuerydbOracle } from './check-querydb-oracle.mjs';
import { checkOntology } from './check-ontology.mjs';
import { checkStatechart } from './check-statechart.mjs';
import { checkFuzz } from './check-fuzz.mjs';
import { checkDst } from './check-dst.mjs';
import { checkChaos } from './check-chaos.mjs';
import { checkMutation } from './check-mutation.mjs';
import { checkDifferentialContract } from './check-differential-lanes.mjs';
import { checkDebt } from './check-debt.mjs';
import { checkInventory } from './check-inventory.mjs';
import { checkModelStatic } from './check-model.mjs';
import { checkLean } from './check-lean.mjs';
import { evaluateCoverageScore, writeCoverageSummary } from './check-coverage-score.mjs';

export function checkEvidence(root) {
  const violations = [];
  if (!fileExists(root, 'guardrails/evidence.json')) return ['missing guardrails/evidence.json'];
  const evidence = readJson(root, 'guardrails/evidence.json');
  if (evidence.version !== 1) violations.push('evidence manifest version must be 1');
  const ids = new Set();
  for (const suite of evidence.suites ?? []) {
    if (typeof suite.id !== 'string' || suite.id === '' || ids.has(suite.id)) violations.push(`invalid or duplicate evidence suite ${JSON.stringify(suite.id)}`);
    ids.add(suite.id);
    if (typeof suite.module !== 'string' || typeof suite.testOnly !== 'string' || typeof suite.class !== 'string') violations.push(`evidence suite ${suite.id} missing module/testOnly/class`);
    const scala = suite.providers?.scala;
    if (scala === undefined || typeof scala.testOnly !== 'string') violations.push(`evidence suite ${suite.id} missing providers.scala.testOnly`);
    if (typeof suite.testPath !== 'string' || !fileExists(root, suite.testPath)) violations.push(`evidence suite ${suite.id} missing testPath ${suite.testPath}`);
    else if (!readText(root, suite.testPath).includes(suite.class.split('.').pop())) violations.push(`evidence suite ${suite.id} testPath missing class ${suite.class}`);
  }
  if ((evidence.suites ?? []).length < 5) violations.push('evidence manifest must declare at least 5 suites');
  return violations;
}

export function coverageScoreEntry(root, evaluator = evaluateCoverageScore) {
  const result = evaluator(root);
  writeCoverageSummary(root, result.summary);
  return result;
}

export function runFastChecks(root = ROOT, options = {}) {
  const baseRef = options.baseRef ?? process.env.GUARDRAILS_BASE_REF ?? '';
  const entries = [
    ['planning', () => checkPlanning(root)],
    ['policy', () => checkPolicy(root)],
    ['tooling', () => checkTooling(root, { baseRef })],
    ['contract', () => checkContract(root)],
    ['querydb-oracle', () => ({ violations: validateQuerydbOracle(root).violations })],
    ['port-oracle', () => checkPortOracle(root)],
    ['ontology', () => checkOntology(root)],
    ['statechart', () => checkStatechart(root)],
    ['model-static', () => checkModelStatic(root)],
    ['differential', () => checkDifferentialContract(root, { baseRef })],
    ['fuzz', () => checkFuzz(root)],
    ['dst', () => checkDst(root)],
    ['chaos', () => checkChaos(root)],
    ['lean', () => checkLean(root, { baseRef })],
    ['mutation', () => checkMutation(root)],
    ['debt', () => checkDebt(root, { baseRef })],
    ['inventory', () => checkInventory(root, { baseRef })],
    ['coverage-score', () => coverageScoreEntry(root)],
    ['evidence', () => ({ violations: checkEvidence(root) })],
    ['live-differential', () => validateLiveDifferentialContract(root, { baseRef })]
  ];
  const results = [];
  for (const [name, run] of entries) {
    try {
      const outcome = run();
      results.push({ name, violations: outcome.violations ?? [], summary: outcome.summary });
    } catch (error) {
      results.push({ name, violations: [error instanceof Error ? error.message : String(error)] });
    }
  }
  return results;
}

cliMain(import.meta.url, (args) => {
  const options = {};
  if (args.includes('--base-ref')) options.baseRef = args[args.indexOf('--base-ref') + 1] ?? '';
  const results = runFastChecks(ROOT, options);
  let failed = 0;
  for (const result of results) {
    if (result.violations.length === 0) {
      if (result.name === 'coverage-score' && result.summary !== undefined) {
        const summary = result.summary;
        process.stdout.write(`ok   coverage-score: guardrail coverage: min ${summary.minScore.toFixed(1)} (${summary.minCategory}) / floor ${summary.minFloor.toFixed(1)}, average ${summary.average.toFixed(1)}, uncovered ${summary.uncoveredCount}\n`);
      } else {
        process.stdout.write(`ok   ${result.name}\n`);
      }
    } else {
      failed += 1;
      process.stdout.write(`FAIL ${result.name}\n`);
      for (const violation of result.violations) process.stderr.write(`  - ${violation}\n`);
    }
  }
  if (failed > 0) {
    process.stderr.write(`guardrails check failed: ${failed}/${results.length} checks\n`);
    return 1;
  }
  process.stdout.write(`guardrails check: ${results.length} static checks passed\n`);
  return 0;
});
