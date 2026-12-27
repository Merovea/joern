import process from 'node:process';
import { cliMain, readJson, ROOT, violationsToError } from '../../guardrails/scripts/lib.mjs';
import { runMutationSuiteFromManifest } from '../../guardrails/scripts/mutation.mjs';
import { lanePath } from './provider-lib.mjs';

cliMain(import.meta.url, (args) => {
  if (args.some((argument) => !['--smoke', '--full'].includes(argument)) || args.length > 1) {
    process.stderr.write('usage: run-mutation.mjs [--smoke|--full]\n');
    return 2;
  }
  const tier = args.includes('--full') ? 'full' : 'smoke';
  const config = readJson(ROOT, 'rust-provider/guardrails/provider.json');
  const result = runMutationSuiteFromManifest(ROOT, lanePath(config, 'mutation', 'config'), lanePath(config, 'mutation', 'report'), tier);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('rust-provider-mutation', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`rust provider mutation ${tier}: score ${result.report.score} / floor ${result.report.floor}, coverage ${result.report.coverage} / floor ${result.report.coverageFloor} (${result.report.selected}/${result.report.selected} selected, ${result.report.configured} configured)\n`);
  return 0;
});
