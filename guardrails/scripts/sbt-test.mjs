import process from 'node:process';
import { cliMain, ROOT, runProcess } from './lib.mjs';

export function resolveSbt() {
  if (process.env.SBT !== undefined && process.env.SBT !== '') return process.env.SBT;
  return process.platform === 'win32' ? 'sbt.bat' : 'sbt';
}

export function sbtArgs(commands, options = {}) {
  const baseArgs = ['--server', '--batch', '--no-colors', commands.join('; ')];
  if (options.uncached === true) return ['-Dsbt.cache_test_result=false', ...baseArgs];
  return baseArgs;
}

export function runSbtCommands(root, commands, options = {}) {
  return runProcess(resolveSbt(), sbtArgs(commands, options), {
    cwd: root,
    env: options.env ?? process.env,
    timeoutMs: options.timeoutMs ?? 1800000
  });
}

export function runSbtTest(root, module, pattern, options = {}) {
  const compile = runSbtCommands(root, [`${module}/Test/compile`], options);
  if (compile.missing || compile.timedOut || compile.status !== 0) {
    if (compile.stdout) process.stderr.write(compile.stdout);
    if (compile.stderr) process.stderr.write(compile.stderr);
    return 3;
  }
  const test = runSbtCommands(root, [`${module}/testOnly ${pattern}`], options);
  if (test.stdout) process.stdout.write(test.stdout);
  if (test.stderr) process.stderr.write(test.stderr);
  if (test.missing || test.timedOut) return 3;
  if (test.status === 0) return 0;
  if (test.status === 1) return 1;
  return 3;
}

cliMain(import.meta.url, (args) => {
  if (args.length < 2) {
    process.stderr.write('usage: sbt-test.mjs <module> <testOnlyPattern>\n');
    return 2;
  }
  return runSbtTest(ROOT, args[0], args[1]);
});
