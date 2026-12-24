import process from 'node:process';
import { cliMain, readJson, ROOT, runProcess, violationsToError } from './lib.mjs';

const GREEN = new Set(['SUCCESS', 'NEUTRAL']);

function stateOf(check) {
  if (check === null || check === undefined) return 'missing';
  if (check.__typename === 'StatusContext') return check.state ?? 'UNKNOWN';
  if (check.status !== 'COMPLETED') return check.status ?? 'PENDING';
  return check.conclusion ?? 'UNKNOWN';
}

function timestampOf(check) {
  const value = check.startedAt ?? check.createdAt ?? check.completedAt;
  if (typeof value !== 'string') return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function latestCheck(rollup, name) {
  const matches = rollup.filter((check) => (check.name ?? check.context) === name);
  if (matches.length === 0) return null;
  return [...matches].sort((left, right) => timestampOf(right) - timestampOf(left))[0];
}

export function evaluatePullRequest(pr, required) {
  const lines = [];
  const violations = [];
  const rollup = Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup : [];
  if (pr?.state !== 'OPEN') violations.push(`state: ${pr?.state ?? 'missing'} (must be OPEN)`);
  if (pr?.mergeable !== 'MERGEABLE') violations.push(`mergeable: ${pr?.mergeable ?? 'missing'} (must be MERGEABLE)`);
  if (rollup.length === 0) violations.push('checks: none reported');
  const names = [...new Set(rollup.map((check) => check.name ?? check.context ?? 'check'))].sort();
  for (const name of names) {
    const state = stateOf(latestCheck(rollup, name));
    const green = GREEN.has(state);
    lines.push(`${green ? 'ok  ' : 'FAIL'} ${name}: ${state}`);
    if (!green) violations.push(`check ${name} is ${state}`);
  }
  for (const name of required) {
    const state = stateOf(latestCheck(rollup, name));
    if (!GREEN.has(state)) violations.push(`required check ${name} is ${state}`);
  }
  return { ok: violations.length === 0, lines, violations };
}

export function evaluateBranchProtection(protection, required) {
  const violations = [];
  const raw = protection?.required_status_checks;
  const contexts = Array.isArray(raw?.contexts)
    ? raw.contexts
    : Array.isArray(raw?.checks)
      ? raw.checks.map((entry) => entry?.context)
      : null;
  if (contexts === null || !contexts.every((entry) => typeof entry === 'string')) {
    violations.push('branch protection missing required_status_checks contexts');
    return { ok: false, contexts: [], violations };
  }
  const current = new Set(contexts);
  const requiredSet = new Set(required);
  for (const name of required) if (!current.has(name)) violations.push(`branch protection missing required check ${name}`);
  for (const name of [...current].sort()) if (!requiredSet.has(name)) violations.push(`branch protection has extra required check ${name}`);
  return { ok: violations.length === 0, contexts: [...contexts], violations };
}

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

export function readPullRequest(prNumber, run = runProcess) {
  const args = ['pr', 'view', ...(prNumber ? [prNumber] : []), '--json', 'number,title,state,url,mergeable,statusCheckRollup,baseRefName'];
  return run('gh', args, { cwd: ROOT, timeoutMs: 60000 });
}

export function readRepoName(run = runProcess) {
  return run('gh', ['repo', 'view', '--json', 'nameWithOwner'], { cwd: ROOT, timeoutMs: 60000 });
}

export function readBranchProtection(repo, branch, run = runProcess) {
  return run('gh', ['api', `repos/${repo}/branches/${branch}/protection`], { cwd: ROOT, timeoutMs: 60000 });
}

function branchProtectionViolations(root, pr, run, required) {
  const repoResult = readRepoName(run);
  if (repoResult.missing) return { code: 2, violations: ['cannot read branch protection: gh CLI not available'] };
  if (repoResult.status !== 0) {
    return { code: 2, violations: [`cannot read branch protection: ${repoResult.stderr.trim() || repoResult.stdout.trim() || `gh exited ${repoResult.status}`}`] };
  }
  let repo;
  try {
    repo = JSON.parse(repoResult.stdout).nameWithOwner;
  } catch {
    return { code: 2, violations: ['cannot read branch protection: non-JSON repository output'] };
  }
  const branch = pr.baseRefName ?? 'master';
  const protectionResult = readBranchProtection(repo, branch, run);
  if (protectionResult.missing) return { code: 2, violations: ['cannot read branch protection: gh CLI not available'] };
  if (protectionResult.status !== 0) {
    return { code: 2, violations: [`cannot read branch protection: ${protectionResult.stderr.trim() || protectionResult.stdout.trim() || `gh exited ${protectionResult.status}`}`] };
  }
  let protection;
  try {
    protection = JSON.parse(protectionResult.stdout);
  } catch {
    return { code: 2, violations: ['cannot read branch protection: non-JSON output'] };
  }
  return { code: 0, protection, evaluation: evaluateBranchProtection(protection, required) };
}

export function mergeGate(root = ROOT, prNumber = null, options = {}) {
  const config = readJson(root, 'slopbuster.config.json');
  const required = config.requiredChecks ?? [];
  const run = options.run ?? runProcess;
  let pr = null;
  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = readPullRequest(prNumber ?? undefined, run);
    if (result.missing) return { code: 2, violations: ['gh CLI not available'], lines: [] };
    if (result.status !== 0) {
      lastError = result.stderr.trim() || result.stdout.trim() || `gh exited ${result.status}`;
      break;
    }
    try {
      pr = JSON.parse(result.stdout);
    } catch {
      return { code: 2, violations: ['gh returned non-JSON output'], lines: [] };
    }
    const unknown = pr.mergeable === 'UNKNOWN' || (pr.statusCheckRollup ?? []).length === 0;
    if (!unknown) break;
    if (attempt < 2) sleep(2000);
  }
  if (pr === null) return { code: 2, violations: [`cannot read pull request: ${lastError}`], lines: [] };
  const evaluation = evaluatePullRequest(pr, required);
  let protectionCheck = { code: 0, evaluation: { ok: true, contexts: [], violations: [] } };
  if (pr.state === 'OPEN' && pr.mergeable === 'MERGEABLE') protectionCheck = branchProtectionViolations(root, pr, run, required);
  const lines = [`PR #${pr.number}: ${pr.title ?? ''}`, ...(pr.url ? [pr.url] : []), ...evaluation.lines.map((line) => `  ${line}`)];
  if (protectionCheck.code !== 0) {
    return { code: protectionCheck.code, violations: protectionCheck.violations, lines, pr };
  }
  const protectionEvaluation = protectionCheck.evaluation;
  if (protectionEvaluation.ok && protectionEvaluation.contexts.length > 0) lines.push(`  branch protection: ${protectionEvaluation.contexts.length} required contexts match`);
  const violations = [...evaluation.violations, ...protectionEvaluation.violations];
  if (violations.length > 0) return { code: 1, violations, lines, pr };
  return { code: 0, violations: [], lines, pr };
}

cliMain(import.meta.url, (args) => {
  const prArgument = args.find((arg) => !arg.startsWith('-')) ?? null;
  const result = mergeGate(ROOT, prArgument);
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  if (result.code !== 0) {
    for (const violation of result.violations) process.stderr.write(`merge gate: ${violation}\n`);
    return result.code;
  }
  process.stdout.write('merge gate: all required checks are green\n');
  return 0;
});
