import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'dist', 'out', 'coverage', 'bazel', '.graymatter', '.slopbuster', 'resources', '.bsp', '.metals', '.idea']);

export function toPosix(value) {
  return value.split(sep).join('/').replaceAll('\\', '/');
}

export function findRepoRoot(start = ROOT) {
  let current = resolve(start);
  for (;;) {
    if (existsSync(join(current, 'guardrails', 'inventory.json'))) return current;
    const parent = dirname(current);
    if (parent === current) throw new Error(`repository root marker not found from ${start}`);
    current = parent;
  }
}

export function readJson(root, rel) {
  const path = resolve(root, rel);
  if (!existsSync(path)) throw new Error(`missing file: ${rel}`);
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

export function writeJson(root, rel, value) {
  const path = resolve(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function fileExists(root, rel) {
  return existsSync(resolve(root, rel)) && statSync(resolve(root, rel)).isFile();
}

export function walkFiles(root, options = {}) {
  const ignore = options.ignore ?? [];
  const max = options.maxFiles ?? 200000;
  const out = [];
  const visit = (relDir) => {
    if (out.length >= max) return;
    const absDir = relDir === '' ? root : join(root, relDir);
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (ignore.some((pattern) => rel === pattern.replace(/\/$/, '') || rel.startsWith(pattern.replace(/\/$/, '') + '/'))) continue;
        visit(rel);
      } else if (entry.isFile() && out.length < max) {
        out.push(toPosix(rel));
      }
    }
  };
  visit('');
  return out.sort();
}

export function globToRegExp(glob) {
  const pattern = toPosix(glob);
  let out = '';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        index += 2;
        if (pattern[index] === '/') {
          index += 1;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
        continue;
      }
      out += '[^/]*';
      index += 1;
      continue;
    }
    if (char === '?') {
      out += '[^/]';
      index += 1;
      continue;
    }
    if (char === '{') {
      const end = pattern.indexOf('}', index);
      if (end > index) {
        const choices = pattern.slice(index + 1, end).split(',').map(escapeRegExp).join('|');
        out += `(?:${choices})`;
        index = end + 1;
        continue;
      }
    }
    out += escapeRegExp(char);
    index += 1;
  }
  return new RegExp(`^${out}$`);
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesAny(rel, globs) {
  const path = toPosix(rel);
  return globs.some((glob) => globToRegExp(glob).test(path));
}

export function listTestSourceFiles(root) {
  return walkFiles(root).filter((rel) => rel.endsWith('Tests.scala'));
}

const CASE_PATTERN = /(?:\bin\s*(?:\{|\(|new\b|[A-Za-z_][\w.]*\s*[({])|\bit\s*\(|\btest\s*\(|\bignore\s*\{|\brunAllTests\s*\()/g;

export function countTestCases(source) {
  return (source.match(CASE_PATTERN) ?? []).length;
}

export function countTestsInFile(root, rel) {
  return countTestCases(readFileSync(resolve(root, rel), 'utf8'));
}

export function readText(root, rel) {
  return readFileSync(resolve(root, rel), 'utf8');
}

export function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function sha256File(path) {
  return sha256Bytes(readFileSync(path));
}

export async function fetchPinned(url, expectedSha256, destination) {
  if (existsSync(destination)) {
    const actual = sha256File(destination);
    if (actual !== expectedSha256) throw new Error(`cached sha256 mismatch for ${destination}: expected ${expectedSha256}, got ${actual}`);
    return destination;
  }
  mkdirSync(dirname(destination), { recursive: true });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download rejected ${response.status}: ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256Bytes(bytes);
  if (actual !== expectedSha256) throw new Error(`sha256 mismatch for ${url}: expected ${expectedSha256}, got ${actual}`);
  writeFileSync(destination, bytes);
  return destination;
}

export function quoteCmd(value) {
  if (value !== '' && !/[\s"&|<>^()]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export function runProcess(command, args, options = {}) {
  const cwd = options.cwd ?? ROOT;
  const timeoutMs = options.timeoutMs ?? 120000;
  const isBatch = process.platform === 'win32' && /\.(bat|cmd)$/i.test(command);
  const executable = isBatch ? (process.env.ComSpec ?? 'cmd.exe') : command;
  const commandArgs = isBatch
    ? ['/d', '/s', '/c', `"${[command, ...args].map(quoteCmd).join(' ')}"`]
    : args;
  const result = spawnSync(executable, commandArgs, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 128 * 1024 * 1024,
    shell: false,
    windowsVerbatimArguments: isBatch,
    input: '',
    env: options.env ?? process.env
  });
  const timedOut = result.error?.code === 'ETIMEDOUT' || (result.status === null && result.signal === 'SIGTERM');
  return {
    command,
    args,
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
    missing: result.error?.code === 'ENOENT',
    timedOut
  };
}

export function runNode(args, options = {}) {
  return runProcess(process.execPath, args, options);
}

export function violationsToError(name, violations) {
  if (violations.length === 0) return null;
  return new Error(`${name} failed:\n${violations.map((entry) => `- ${entry}`).join('\n')}`);
}

export function assertValue(condition, message) {
  if (!condition) throw new Error(message);
}

export function cliMain(importUrl, handler) {
  const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(importUrl);
  if (!isMain) return;
  Promise.resolve(handler(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code ?? 0;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}

export function normalizeLf(text) {
  return text.replaceAll('\r\n', '\n');
}

export function normalizeText(text) {
  return normalizeLf(text).replaceAll('\r', '\n').replace(/\n*$/, '\n');
}

export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function strictJsonError(state) {
  return new Error(`${state.errorLabel} ${state.rel}`);
}

function skipStrictJsonWhitespace(state) {
  while (state.index < state.text.length && ' \t\n\r'.includes(state.text[state.index])) state.index += 1;
}

function parseStrictJsonString(state) {
  if (state.text[state.index] !== '"') throw strictJsonError(state);
  state.index += 1;
  let output = '';
  while (state.index < state.text.length) {
    const char = state.text[state.index];
    state.index += 1;
    if (char === '"') return output;
    if (char !== '\\') {
      if (char.charCodeAt(0) < 0x20) throw strictJsonError(state);
      output += char;
      continue;
    }
    if (state.index >= state.text.length) throw strictJsonError(state);
    const escape = state.text[state.index];
    state.index += 1;
    if (escape === '"' || escape === '\\' || escape === '/') output += escape;
    else if (escape === 'b') output += '\b';
    else if (escape === 'f') output += '\f';
    else if (escape === 'n') output += '\n';
    else if (escape === 'r') output += '\r';
    else if (escape === 't') output += '\t';
    else if (escape === 'u') {
      const hex = state.text.slice(state.index, state.index + 4);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw strictJsonError(state);
      output += String.fromCharCode(Number.parseInt(hex, 16));
      state.index += 4;
    } else throw strictJsonError(state);
  }
  throw strictJsonError(state);
}

function parseStrictJsonNumber(state) {
  const pattern = state.allowFloats ? /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/ : /^-?(?:0|[1-9][0-9]*)/;
  const match = pattern.exec(state.text.slice(state.index));
  if (match === null) throw strictJsonError(state);
  state.index += match[0].length;
  if (state.index < state.text.length && /[0-9.eE+-]/.test(state.text[state.index])) throw strictJsonError(state);
  const value = Number(match[0]);
  if (state.allowFloats) {
    if (!Number.isFinite(value)) throw strictJsonError(state);
    return value;
  }
  if (!Number.isSafeInteger(value)) throw strictJsonError(state);
  return value;
}

function parseStrictJsonValue(state) {
  skipStrictJsonWhitespace(state);
  const char = state.text[state.index];
  if (char === '"') return parseStrictJsonString(state);
  if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) return parseStrictJsonNumber(state);
  if (state.text.startsWith('true', state.index)) { state.index += 4; return true; }
  if (state.text.startsWith('false', state.index)) { state.index += 5; return false; }
  if (state.text.startsWith('null', state.index)) { state.index += 4; return null; }
  if (char === '[') {
    state.index += 1;
    const items = [];
    skipStrictJsonWhitespace(state);
    if (state.text[state.index] === ']') { state.index += 1; return items; }
    for (;;) {
      items.push(parseStrictJsonValue(state));
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === ']') { state.index += 1; return items; }
      throw strictJsonError(state);
    }
  }
  if (char === '{') {
    state.index += 1;
    const result = {};
    skipStrictJsonWhitespace(state);
    if (state.text[state.index] === '}') { state.index += 1; return result; }
    for (;;) {
      skipStrictJsonWhitespace(state);
      const key = parseStrictJsonString(state);
      if (Object.hasOwn(result, key)) throw strictJsonError(state);
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] !== ':') throw strictJsonError(state);
      state.index += 1;
      const value = parseStrictJsonValue(state);
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === '}') { state.index += 1; return result; }
      throw strictJsonError(state);
    }
  }
  throw strictJsonError(state);
}

export function parseStrictJson(text, rel = 'json', options = 'port parity') {
  let allowFloats = false;
  let errorLabel = 'port parity invalid JSON';
  if (typeof options === 'string') {
    errorLabel = options.includes('invalid JSON') ? options : `${options} invalid JSON`;
  } else if (options !== null && typeof options === 'object') {
    allowFloats = options.allowFloats === true;
    if (typeof options.errorLabel === 'string') errorLabel = options.errorLabel;
    else if (typeof options.errorPrefix === 'string') errorLabel = `${options.errorPrefix} invalid JSON`;
  }
  const state = { text, rel, errorLabel, allowFloats, index: 0 };
  const value = parseStrictJsonValue(state);
  skipStrictJsonWhitespace(state);
  if (state.index !== text.length) throw strictJsonError(state);
  return value;
}

function quoteCanonical(value) {
  let output = '"';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const code = value.charCodeAt(index);
    if (char === '"') output += '\\"';
    else if (char === '\\') output += '\\\\';
    else if (code < 0x20 || code >= 0x7f) output += `\\u${code.toString(16).padStart(4, '0')}`;
    else output += char;
  }
  return `${output}"`;
}

export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`canonical JSON requires safe integer, got ${value}`);
    return String(value);
  }
  if (typeof value === 'string') return quoteCanonical(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value !== 'object') throw new Error(`canonical JSON unsupported value ${typeof value}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('canonical JSON unsupported object');
  const keys = Object.keys(value).sort();
  const entries = keys.map((key) => `${quoteCanonical(key)}:${canonicalJson(value[key])}`);
  return `{${entries.join(',')}}`;
}

export function gitTrackedFiles(root, options = {}) {
  const result = runProcess('git', ['ls-files', '-z'], { cwd: root, ...options });
  if (result.status !== 0 || result.missing) throw new Error(`git ls-files failed: ${result.stderr.trim() || result.error?.message || 'unknown error'}`);
  return result.stdout.split('\u0000').filter((entry) => entry !== '').map(toPosix).sort();
}

export function gitFileAt(root, ref, rel) {
  const result = runProcess('git', ['show', `${ref}:${toPosix(rel)}`], { cwd: root });
  if (result.status === 0) return result.stdout;
  const message = result.stderr.trim();
  if (result.missing) return null;
  if (message.includes('does not exist') || message.includes('exists on disk, but not in')) return null;
  throw new Error(`git show ${ref}:${rel} failed: ${message || result.error?.message || 'unknown error'}`);
}

export function gitRefExists(root, ref) {
  if (typeof ref !== 'string' || ref === '') return false;
  const result = runProcess('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: root });
  return !result.missing && result.status === 0;
}

export function compareNumericFloors(previous, current, path, violations) {
  assertValue(previous !== null && typeof previous === 'object' && !Array.isArray(previous), `${path} base value must be an object`);
  for (const [key, oldValue] of Object.entries(previous)) {
    const nextValue = current?.[key];
    const nextPath = `${path}.${key}`;
    if (nextValue === undefined) {
      violations.push(`${nextPath} was removed`);
      continue;
    }
    if (typeof oldValue === 'number') {
      if (typeof nextValue !== 'number' || nextValue < oldValue) violations.push(`${nextPath} lowered from ${oldValue} to ${nextValue}`);
      continue;
    }
    if (oldValue !== null && typeof oldValue === 'object' && !Array.isArray(oldValue)) {
      compareNumericFloors(oldValue, nextValue, nextPath, violations);
      continue;
    }
    if (Array.isArray(oldValue)) {
      if (!Array.isArray(nextValue)) {
        violations.push(`${nextPath} is no longer an array`);
        continue;
      }
      for (const oldItem of oldValue) {
        if (!nextValue.includes(oldItem)) violations.push(`${nextPath} removed entry ${JSON.stringify(oldItem)}`);
      }
    }
  }
}

export function parseJUnitXml(xml) {
  const suites = [];
  const pattern = /<testsuite\b([^>]*)>/g;
  let match = pattern.exec(xml);
  while (match !== null) {
    const attrs = {};
    const attrPattern = /(\w+)="([^"]*)"/g;
    let attr = attrPattern.exec(match[1]);
    while (attr !== null) {
      attrs[attr[1]] = attr[2];
      attr = attrPattern.exec(match[1]);
    }
    suites.push({
      name: attrs.name ?? '',
      tests: Number(attrs.tests ?? '0'),
      failures: Number(attrs.failures ?? '0'),
      errors: Number(attrs.errors ?? '0'),
      skipped: Number(attrs.skipped ?? '0')
    });
    match = pattern.exec(xml);
  }
  return suites;
}

export function findJUnitReports(root) {
  const base = join(root, 'target', 'out', 'jvm');
  const out = [];
  const visit = (directory) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && /^TEST-[^/]+\.xml$/.test(entry.name) && basename(dirname(full)) === 'test-reports') {
        out.push({ rel: toPosix(relative(root, full)), xml: readFileSync(full, 'utf8') });
      }
    }
  };
  visit(base);
  return out;
}

export function evaluateJUnit(reports, thresholds) {
  const violations = [];
  const found = new Map();
  for (const report of reports) {
    for (const suite of parseJUnitXml(report.xml)) {
      const previous = found.get(suite.name) ?? { tests: 0, failures: 0, errors: 0, skipped: 0 };
      previous.tests += suite.tests;
      previous.failures += suite.failures;
      previous.errors += suite.errors;
      previous.skipped += suite.skipped;
      found.set(suite.name, previous);
      if (suite.failures > 0 || suite.errors > 0) violations.push(`${suite.name} reported failures=${suite.failures} errors=${suite.errors}`);
    }
  }
  for (const [suiteName, floor] of Object.entries(thresholds.suites ?? {})) {
    const actual = found.get(suiteName);
    if (actual === undefined) {
      violations.push(`missing JUnit suite ${suiteName}`);
      continue;
    }
    if (actual.tests < floor.minTests) violations.push(`${suiteName} executed ${actual.tests} tests, floor ${floor.minTests}`);
    if (actual.skipped > floor.maxSkipped) violations.push(`${suiteName} skipped ${actual.skipped}, ceiling ${floor.maxSkipped}`);
  }
  return { violations, found };
}
