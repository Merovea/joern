import process from 'node:process';
import { cliMain, fileExists, gitTrackedFiles, globToRegExp, matchesAny, readJson, readText, ROOT, runProcess, toPosix, violationsToError } from './lib.mjs';

const REQUIRED_PRIVATE_PREFIXES = ['guardrails/private/', 'guardrails/private-rules/', 'guardrails/query-packs/'];
const PREFIX_PATTERN = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/;

function isValidPrivatePrefix(value) {
  if (typeof value !== 'string' || !PREFIX_PATTERN.test(value)) return false;
  const segments = value.slice(0, -1).split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function isRelatedNegation(pattern, prefix) {
  const normalized = pattern.replace(/^\/+/, '').replaceAll('\\', '/');
  const withoutSlash = prefix.replace(/\/$/, '');
  const candidates = [withoutSlash, prefix, `${prefix}sentinel.txt`, `${prefix}foo.txt`, `${prefix}__guardrails_probe__/probe.txt`];
  if (candidates.some((candidate) => globToRegExp(normalized).test(candidate))) return true;
  return normalized === withoutSlash || normalized.startsWith(prefix);
}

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

export function validatePrivateIgnores(root, policy, violations) {
  const prefixes = Array.isArray(policy.privatePathPrefixes) ? policy.privatePathPrefixes : [];
  if (!Array.isArray(policy.privatePathPrefixes) || prefixes.length === 0) {
    violations.push('policy private path prefix invalid: []');
  }
  const prefixSet = new Set();
  for (const prefix of prefixes) {
    if (!isValidPrivatePrefix(prefix) || prefixSet.has(prefix)) {
      violations.push(`policy private path prefix invalid: ${String(prefix)}`);
      continue;
    }
    prefixSet.add(prefix);
  }
  for (const prefix of REQUIRED_PRIVATE_PREFIXES) {
    if (!prefixSet.has(prefix)) violations.push(`policy private path prefix missing: ${prefix}`);
  }
  const gitignore = fileExists(root, '.gitignore') ? readText(root, '.gitignore') : '';
  const activeLines = gitignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  let slopIgnore = [];
  try {
    const slop = readJson(root, 'slopbuster.config.json');
    slopIgnore = Array.isArray(slop.ignore) ? slop.ignore : [];
  } catch {
    slopIgnore = [];
  }
  for (const prefix of prefixSet) {
    for (const line of activeLines) {
      if (line.startsWith('!') && isRelatedNegation(line.slice(1).trim(), prefix)) {
        violations.push(`policy private path ${prefix} is negated in .gitignore`);
      }
    }
    if (!activeLines.includes(prefix)) violations.push(`policy private path ${prefix} missing from .gitignore`);
    for (const entry of slopIgnore) {
      if (typeof entry === 'string' && entry.startsWith('!') && isRelatedNegation(entry.slice(1).trim(), prefix)) {
        violations.push(`policy private path ${prefix} is negated in slopbuster.config.json ignore`);
      }
    }
    if (!slopIgnore.includes(prefix)) violations.push(`policy private path ${prefix} missing from slopbuster.config.json ignore`);
    const check = runProcess('git', ['check-ignore', '--no-index', '-q', `${prefix}__guardrails_probe__/probe.txt`], { cwd: root });
    if (check.status !== 0) violations.push(`policy private path ${prefix} is not effectively ignored`);
  }
}

export function checkPolicy(root = ROOT) {
  const policy = readJson(root, 'guardrails/policy.json');
  const trackedFiles = gitTrackedFiles(root);
  const violations = [...evaluatePolicy(root, policy, trackedFiles).violations];
  validatePrivateIgnores(root, policy, violations);
  return { violations };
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
