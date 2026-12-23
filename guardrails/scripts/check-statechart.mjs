import process from 'node:process';
import { cliMain, readJson, readText, ROOT, violationsToError } from './lib.mjs';
import { evaluateStatechart } from './statechart.mjs';

export function checkStatechart(root = ROOT) {
  const machine = readJson(root, 'guardrails/statecharts/workspace-project.json');
  const readme = readText(root, 'docs/guardrails/README.md');
  return evaluateStatechart(machine, readme);
}

cliMain(import.meta.url, (args) => {
  const result = checkStatechart(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-statechart', result.violations).message}\n`);
    return 1;
  }
  if (args.includes('--json')) process.stdout.write(`${JSON.stringify(result.summary, null, 2)}\n`);
  else process.stdout.write(`statechart: ${result.summary.paths} paths cover ${result.summary.coveredTransitions}/${result.summary.transitions} transitions\n`);
  return 0;
});
