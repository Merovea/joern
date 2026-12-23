import process from 'node:process';
import { cliMain, readJson, ROOT, violationsToError } from './lib.mjs';
import { runSbtCommands } from './sbt-test.mjs';

export function fuzzCommands(root = ROOT) {
  const config = readJson(root, 'guardrails/fuzz/config.json');
  return config.targets.map((target) => `${target.frontend}/testOnly *${target.providers.scala.testClass}`);
}

export function runFuzzNightly(root = ROOT) {
  const violations = [];
  const commands = fuzzCommands(root);
  const result = runSbtCommands(root, commands, {
    env: { ...process.env, GUARDRAILS_FUZZ_NIGHTLY: '1' },
    timeoutMs: 7200000
  });
  if (result.missing) violations.push('sbt command not found');
  else if (result.timedOut) violations.push('fuzz nightly sbt run timed out');
  else if (result.status !== 0) violations.push(`fuzz nightly sbt run exited ${result.status}`);
  return { violations, commands };
}

cliMain(import.meta.url, () => {
  const result = runFuzzNightly(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('run-fuzz-nightly', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`fuzz nightly: ${result.commands.length} targets passed with nightly seeds\n`);
  return 0;
});
