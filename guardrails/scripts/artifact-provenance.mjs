import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { runProcess, sha256Bytes } from './lib.mjs';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const MANIFEST_FIELDS = ['artifacts', 'cleanTree', 'generatorCommand', 'implementationCommit', 'oracleCommit', 'producer', 'provider', 'version'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort());
}

export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function jsonError(state) {
  return new Error(`${state.errorLabel} ${state.rel}`);
}

function skipJsonWhitespace(state) {
  while (state.index < state.text.length && ' \t\n\r'.includes(state.text[state.index])) state.index += 1;
}

function parseJsonString(state) {
  if (state.text[state.index] !== '"') throw jsonError(state);
  state.index += 1;
  let output = '';
  while (state.index < state.text.length) {
    const char = state.text[state.index];
    state.index += 1;
    if (char === '"') return output;
    if (char !== '\\') {
      if (char.charCodeAt(0) < 0x20) throw jsonError(state);
      output += char;
      continue;
    }
    if (state.index >= state.text.length) throw jsonError(state);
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
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw jsonError(state);
      output += String.fromCharCode(Number.parseInt(hex, 16));
      state.index += 4;
    } else throw jsonError(state);
  }
  throw jsonError(state);
}

function parseJsonNumber(state) {
  const match = /^-?(?:0|[1-9][0-9]*)/.exec(state.text.slice(state.index));
  if (match === null) throw jsonError(state);
  state.index += match[0].length;
  if (state.index < state.text.length && /[0-9.eE+-]/.test(state.text[state.index])) throw jsonError(state);
  const value = Number(match[0]);
  if (!Number.isSafeInteger(value)) throw jsonError(state);
  return value;
}

function parseJsonValue(state) {
  skipJsonWhitespace(state);
  const char = state.text[state.index];
  if (char === '"') return parseJsonString(state);
  if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) return parseJsonNumber(state);
  if (state.text.startsWith('true', state.index)) { state.index += 4; return true; }
  if (state.text.startsWith('false', state.index)) { state.index += 5; return false; }
  if (state.text.startsWith('null', state.index)) { state.index += 4; return null; }
  if (char === '[') {
    state.index += 1;
    const items = [];
    skipJsonWhitespace(state);
    if (state.text[state.index] === ']') { state.index += 1; return items; }
    for (;;) {
      items.push(parseJsonValue(state));
      skipJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === ']') { state.index += 1; return items; }
      throw jsonError(state);
    }
  }
  if (char === '{') {
    state.index += 1;
    const result = {};
    skipJsonWhitespace(state);
    if (state.text[state.index] === '}') { state.index += 1; return result; }
    for (;;) {
      skipJsonWhitespace(state);
      const key = parseJsonString(state);
      if (Object.hasOwn(result, key)) throw jsonError(state);
      skipJsonWhitespace(state);
      if (state.text[state.index] !== ':') throw jsonError(state);
      state.index += 1;
      const value = parseJsonValue(state);
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      skipJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === '}') { state.index += 1; return result; }
      throw jsonError(state);
    }
  }
  throw jsonError(state);
}

export function parseStrictJson(text, rel = 'json', errorLabel = 'port parity invalid JSON') {
  const state = { text, rel, errorLabel, index: 0 };
  const value = parseJsonValue(state);
  skipJsonWhitespace(state);
  if (state.index !== text.length) throw jsonError(state);
  return value;
}

export function walkArtifactTree(root) {
  const files = [];
  const symlinks = [];
  const directories = [];
  const visit = (relDir) => {
    const absoluteDir = relDir === '' ? root : join(root, relDir);
    const entries = readdirSync(absoluteDir, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const absolute = join(root, ...rel.split('/'));
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) symlinks.push(rel);
      else if (stat.isDirectory()) {
        directories.push(rel);
        visit(rel);
      } else if (stat.isFile()) files.push(rel);
    }
  };
  visit('');
  return { files: files.sort(), symlinks: symlinks.sort(), directories: directories.sort() };
}

export function validateManifestShape(manifest, options, violations) {
  const { label, provider, artifactPaths } = options;
  if (!fieldKeysEqual(manifest, MANIFEST_FIELDS)) {
    violations.push(`${label} invalid manifest`);
    return false;
  }
  if (!isPlainObject(manifest.producer)) {
    violations.push(`${label} invalid manifest`);
    return false;
  }
  if (typeof manifest.producer.path === 'string' && !isSafeRelativePath(manifest.producer.path)) {
    violations.push(`${label} unsafe candidate path ${manifest.producer.path}`);
    return false;
  }
  const producerValid = fieldKeysEqual(manifest.producer, ['path', 'sha256']) &&
    typeof manifest.producer.path === 'string' && manifest.producer.path !== '' &&
    typeof manifest.producer.sha256 === 'string' && HASH_PATTERN.test(manifest.producer.sha256);
  const commandValid = Array.isArray(manifest.generatorCommand) && manifest.generatorCommand.length > 0 &&
    manifest.generatorCommand.every((item) => typeof item === 'string' && item !== '');
  const providerValid = provider === null
    ? typeof manifest.provider === 'string' && /^[a-z][a-z0-9-]*$/.test(manifest.provider)
    : manifest.provider === provider;
  const topValid = manifest.version === 1 && providerValid &&
    typeof manifest.implementationCommit === 'string' && COMMIT_PATTERN.test(manifest.implementationCommit) &&
    typeof manifest.oracleCommit === 'string' && COMMIT_PATTERN.test(manifest.oracleCommit) &&
    manifest.cleanTree === true && producerValid && commandValid;
  if (!topValid) {
    violations.push(`${label} invalid manifest`);
    return false;
  }
  if (!isPlainObject(manifest.artifacts)) {
    violations.push(`${label} manifest artifacts invalid`);
    return false;
  }
  const expectedKeys = [...artifactPaths].sort();
  const actualKeys = Object.keys(manifest.artifacts).sort();
  const hashesValid = expectedKeys.length === actualKeys.length &&
    expectedKeys.every((key, index) => actualKeys[index] === key && typeof manifest.artifacts[key] === 'string' && HASH_PATTERN.test(manifest.artifacts[key]));
  if (!hashesValid) {
    violations.push(`${label} manifest artifacts invalid`);
    return false;
  }
  return true;
}

export function verifyArtifactProvenance({ root, repo, manifest, label, violations }) {
  if (typeof repo !== 'string' || repo === '') {
    violations.push(`${label} candidate repo required`);
    return;
  }
  const candidateRepoRoot = resolve(repo);
  let candidateRepoReal;
  try {
    candidateRepoReal = realpathSync(candidateRepoRoot);
  } catch {
    violations.push(`${label} candidate repo unavailable`);
    return;
  }
  const repoHead = runProcess('git', ['rev-parse', 'HEAD'], { cwd: candidateRepoReal });
  if (repoHead.missing || repoHead.status !== 0) {
    violations.push(`${label} candidate repo unavailable`);
    return;
  }
  if (repoHead.stdout.trim() !== manifest.implementationCommit) violations.push(`${label} implementation commit mismatch`);
  const repoStatus = runProcess('git', ['status', '--porcelain'], { cwd: candidateRepoReal });
  if (repoStatus.missing || repoStatus.status !== 0) violations.push(`${label} candidate repo unavailable`);
  else if (repoStatus.stdout.trim() !== '') violations.push(`${label} candidate tree dirty`);
  const lexicalProducer = resolve(candidateRepoReal, ...manifest.producer.path.split('/'));
  let producerReal = null;
  try {
    producerReal = realpathSync(lexicalProducer);
  } catch {
    producerReal = null;
  }
  if (producerReal === null) {
    violations.push(`${label} producer missing ${manifest.producer.path}`);
  } else {
    const containment = relative(candidateRepoReal, producerReal);
    const containmentPosix = containment.split(sep).join('/');
    if (containment === '' || !isSafeRelativePath(containmentPosix) || resolve(candidateRepoReal, containment) !== producerReal) {
      violations.push(`${label} unsafe candidate path ${manifest.producer.path}`);
    } else if (!lstatSync(producerReal).isFile()) {
      violations.push(`${label} producer missing ${manifest.producer.path}`);
    } else if (sha256Bytes(readFileSync(producerReal)) !== manifest.producer.sha256) {
      violations.push(`${label} producer hash mismatch`);
    }
  }
  if (manifest.generatorCommand[0] !== manifest.producer.path) violations.push(`${label} generator command mismatch`);
  const oracleHead = runProcess('git', ['rev-parse', 'HEAD'], { cwd: root });
  if (oracleHead.missing || oracleHead.status !== 0) violations.push(`${label} oracle repository unavailable`);
  else if (oracleHead.stdout.trim() !== manifest.oracleCommit) violations.push(`${label} oracle commit mismatch`);
}
