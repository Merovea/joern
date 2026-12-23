import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { cliMain, fetchPinned, normalizeLf, readJson, readText, ROOT, runProcess, violationsToError } from './lib.mjs';
import { generateModel } from './model-template.mjs';

export function checkModelStatic(root = ROOT) {
  const violations = [];
  const machine = readJson(root, 'guardrails/statecharts/workspace-project.json');
  const generated = generateModel(machine);
  const tlaPath = 'guardrails/model/WorkspaceLifecycle.tla';
  const cfgPath = 'guardrails/model/WorkspaceLifecycle.cfg';
  for (const [rel, expected] of [[tlaPath, generated.tla], [cfgPath, generated.cfg]]) {
    let actual;
    try {
      actual = readText(root, rel);
    } catch {
      violations.push(`missing generated model file ${rel}`);
      continue;
    }
    if (normalizeLf(actual) !== normalizeLf(expected)) violations.push(`${rel} differs from model-template generated text`);
  }
  return { violations, operatorNames: generated.operatorNames };
}

export async function checkModelTlc(root = ROOT) {
  const staticResult = checkModelStatic(root);
  if (staticResult.violations.length > 0) return staticResult;
  const violations = [];
  const pin = readJson(root, 'guardrails/scripts/tlc.json');
  const jar = await fetchPinned(pin.url, pin.sha256, join(root, 'guardrails', '.cache', 'tlc', `tla2tools-${pin.version}.jar`));
  const tla = join(root, 'guardrails', 'model', 'WorkspaceLifecycle.tla');
  const cfg = join(root, 'guardrails', 'model', 'WorkspaceLifecycle.cfg');
  mkdirSync(join(root, 'guardrails', 'reports', 'model'), { recursive: true });
  const metaDir = join(root, 'guardrails', 'reports', 'model', 'tlc-states');
  mkdirSync(metaDir, { recursive: true });
  const result = runProcess('java', ['-cp', jar, 'tlc2.TLC', '-config', cfg, '-metadir', metaDir, tla], {
    cwd: root,
    timeoutMs: 180000
  });
  writeFileSync(join(root, 'guardrails', 'reports', 'model', 'tlc.log'), `${result.stdout}\n${result.stderr}`, 'utf8');
  if (result.missing) violations.push('java not available for TLC');
  else if (result.timedOut) violations.push('TLC timed out');
  else if (result.status !== 0) violations.push(`TLC exited ${result.status}`);
  else if (!result.stdout.includes('No error has been found')) violations.push('TLC did not report a clean model check');
  return { violations, operatorNames: staticResult.operatorNames };
}

cliMain(import.meta.url, async (args) => {
  const staticOnly = args.includes('--static');
  const result = staticOnly ? checkModelStatic(ROOT) : await checkModelTlc(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-model', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`model: ${staticOnly ? 'static equality' : 'TLC'} valid with ${result.operatorNames.length} invariants\n`);
  return 0;
});
