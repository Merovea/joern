import { join } from 'node:path';
import process from 'node:process';
import { cliMain, fetchPinned, readJson, ROOT, runProcess, violationsToError } from '../../guardrails/scripts/lib.mjs';
import { lanePath } from './provider-lib.mjs';

cliMain(import.meta.url, async () => {
  const config = readJson(ROOT, 'rust-provider/guardrails/provider.json');
  const pin = readJson(ROOT, lanePath(config, 'model', 'tlcPin'));
  const cachePath = join(ROOT, ...lanePath(config, 'model', 'tlcCache').split('/'));
  let tlcJar;
  try {
    tlcJar = await fetchPinned(pin.url, pin.sha256, cachePath);
  } catch (error) {
    process.stderr.write(`${violationsToError('rust-provider-model', [error instanceof Error ? error.message : String(error)]).message}\n`);
    return 1;
  }
  const reportPath = join(ROOT, ...lanePath(config, 'model', 'report').split('/'));
  const logPath = join(ROOT, ...lanePath(config, 'model', 'log').split('/'));
  const result = runProcess(
    'cargo',
    [
      'run',
      '--release',
      '--locked',
      '--manifest-path',
      'rust-provider/Cargo.toml',
      '--bin',
      'joern-provider',
      '--',
      'model-nightly',
      '--source-root',
      ROOT,
      '--tlc-jar',
      tlcJar,
      '--report',
      reportPath,
      '--tlc-log',
      logPath
    ],
    { cwd: ROOT, timeoutMs: 600000 }
  );
  const violations = [];
  if (result.missing) violations.push('cargo command not found');
  else if (result.timedOut) violations.push('model nightly command timed out');
  else if (result.status !== 0) violations.push(`model nightly exited ${result.status}`);
  if (violations.length > 0) {
    process.stderr.write(`${violationsToError('rust-provider-model', violations).message}\n`);
    return 1;
  }
  if (result.stdout.trim() !== '') process.stdout.write(`${result.stdout.trim()}\n`);
  return 0;
});
