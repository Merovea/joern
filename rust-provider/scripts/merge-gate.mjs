import { readFileSync } from 'node:fs';
import process from 'node:process';
import { cliMain, readJson, ROOT } from '../../guardrails/scripts/lib.mjs';
import { evaluatePullRequest } from '../../guardrails/scripts/merge-gate.mjs';
import { providerRequiredChecks } from './provider-lib.mjs';

export function evaluateProviderPullRequest(provider, pullRequest) {
  return evaluatePullRequest(pullRequest ?? {}, providerRequiredChecks(provider));
}

cliMain(import.meta.url, (args) => {
  if (args.length !== 2 || args[0] !== '--fixture') {
    process.stderr.write('usage: merge-gate.mjs --fixture <pr-shaped-json>\n');
    return 2;
  }
  let pullRequest;
  try {
    pullRequest = JSON.parse(readFileSync(args[1], 'utf8'));
  } catch {
    process.stderr.write('provider merge gate: fixture invalid\n');
    return 1;
  }
  const provider = readJson(ROOT, 'rust-provider/guardrails/provider.json');
  const result = evaluateProviderPullRequest(provider, pullRequest);
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  if (!result.ok) {
    for (const violation of result.violations) process.stderr.write(`provider merge gate: ${violation}\n`);
    return 1;
  }
  process.stdout.write('provider merge gate: all required provider checks are green\n');
  return 0;
});
