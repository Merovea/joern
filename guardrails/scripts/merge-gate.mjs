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

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function readPullRequest(prNumber) {
  const args = ['pr', 'view', ...(prNumber ? [prNumber] : []), '--json', 'number,title,state,url,mergeable,statusCheckRollup'];
  return runProcess('gh', args, { cwd: ROOT, timeoutMs: 60000 });
}

export function mergeGate(root = ROOT, prNumber = null) {
  const config = readJson(root, 'slopbuster.config.json');
  const required = config.requiredChecks ?? [];
  let pr = null;
  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = readPullRequest(prNumber ?? undefined);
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
  const lines = [`PR #${pr.number}: ${pr.title ?? ''}`, ...(pr.url ? [pr.url] : []), ...evaluation.lines.map((line) => `  ${line}`)];
  if (!evaluation.ok) return { code: 1, violations: evaluation.violations, lines, pr };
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
