import process from 'node:process';
import { cliMain, fileExists, gitTrackedFiles, matchesAny, readJson, ROOT, toPosix, violationsToError } from './lib.mjs';

export function evaluatePolicy(root, policy, trackedFiles) {
  const violations = [];
  const top = new Set(trackedFiles.map(toPosix));
  for (const rel of top) {
    if (policy.privatePathPrefixes.some((prefix) => rel === prefix.replace(/\/$/, '') || rel.startsWith(prefix))) {
      violations.push(`tracked private path ${rel}`);
    }
    if (policy.privateExtensions.some((ext) => rel.startsWith('guardrails/') && rel.endsWith(ext))) {
      violations.push(`tracked private extension file ${rel}`);
    }
    if (rel.endsWith('.sc') && !matchesAny(rel, policy.allowedScGlobs)) {
      violations.push(`tracked .sc outside allowed upstream script globs: ${rel}`);
    }
    if (rel.startsWith('guardrails/') && matchesAny(rel, policy.forbiddenArtifacts)) {
      violations.push(`tracked generated artifact under guardrails: ${rel}`);
    }
  }
  for (const rel of policy.governanceFiles) {
    if (!fileExists(root, rel)) violations.push(`missing governance file ${rel}`);
  }
  return { violations };
}

export function checkPolicy(root = ROOT) {
  const policy = readJson(root, 'guardrails/policy.json');
  const trackedFiles = gitTrackedFiles(root);
  return evaluatePolicy(root, policy, trackedFiles);
}

cliMain(import.meta.url, () => {
  const result = checkPolicy(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-policy', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('policy: private boundary, artifacts and governance files valid\n');
  return 0;
});
