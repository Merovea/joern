import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { inflateRawSync } from 'node:zlib';
import { fileExists, parseStrictJson, readText, sha256Bytes } from './lib.mjs';

export const DEFAULT_TIMEOUTS = {
  download: 180000,
  extraction: 120000,
  versionCheck: 30000,
  lakeBuild: 600000,
  checkTheorems: 120000,
  check: 120000,
  conformance: 120000,
  rustObserver: 600000,
  providerChaosList: 600000,
  providerChaosTest: 480000,
  evidenceSbt: 900000,
  chaosSbt: 900000
};
const PLATFORM_MAP = {
  'linux-x64': 'linux-x86_64',
  'linux-arm64': 'linux-aarch64',
  'darwin-x64': 'darwin-x86_64',
  'darwin-arm64': 'darwin-aarch64',
  'win32-x64': 'windows-x86_64'
};
export function timeoutFor(options, key) {
  if (typeof options.timeoutMs === 'number' && options.timeoutMs >= 0) return options.timeoutMs;
  if (options.timeouts !== undefined && typeof options.timeouts[key] === 'number') return options.timeouts[key];
  return DEFAULT_TIMEOUTS[key];
}
export async function callProcess(runner, command, args, options) {
  try {
    const result = await Promise.resolve(runner(command, args, options));
    if (result === undefined || result === null) {
      return { status: null, stdout: '', stderr: '', missing: true, timedOut: false };
    }
    return {
      status: result.status ?? null,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      missing: result.missing === true || result.error?.code === 'ENOENT',
      timedOut: result.timedOut === true
    };
  } catch (error) {
    return {
      status: null,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
      missing: false,
      timedOut: false
    };
  }
}

export function processFailure(result) {
  if (result.missing) return { kind: 'missing' };
  if (result.timedOut) return { kind: 'timedOut' };
  if (result.status !== 0) return { kind: 'exited', status: result.status };
  return null;
}
function crc32Table() {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
}

const CRC32_TABLE = crc32Table();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipEntryNameValid(name) {
  if (name === '' || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false;
  const trimmed = name.endsWith('/') ? name.slice(0, -1) : name;
  if (trimmed === '') return false;
  return trimmed.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function extractionDeadline(options) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUTS.extraction;
  const currentTime = options.now ?? Date.now;
  const startedAt = currentTime();
  return () => {
    if (currentTime() - startedAt >= timeoutMs) throw new Error('lean toolchain zip extraction timed out');
  };
}

function zipEntryPermissions(name, externalAttributes, platformName) {
  if (platformName === 'win32') return null;
  const unixPermissions = (externalAttributes >>> 16) & 0o777;
  const relativeName = name.replace(/\/$/, '');
  const segments = relativeName.split('/');
  if (segments.length >= 2) {
    const parentName = segments[segments.length - 2];
    const baseName = segments[segments.length - 1];
    if (parentName === 'bin' && (baseName === 'lean' || baseName === 'lake')) return 0o755;
  }
  if (name.endsWith('/')) return unixPermissions !== 0 ? (unixPermissions | 0o700) : 0o755;
  return unixPermissions !== 0 ? unixPermissions : 0o644;
}

function applyZipEntryPermissions(target, name, externalAttributes, platformName, chmod) {
  const mode = zipEntryPermissions(name, externalAttributes, platformName);
  if (mode !== null) chmod(target, mode);
}

function extractZipEntry(data, cursor, rootResolved, platformName, chmod, checkDeadline, remainingBytes) {
  if (cursor + 46 > data.length || data.readUInt32LE(cursor) !== 0x02014b50) {
    throw new Error('lean toolchain zip central directory invalid');
  }
  const flags = data.readUInt16LE(cursor + 8);
  const method = data.readUInt16LE(cursor + 10);
  const crcExpected = data.readUInt32LE(cursor + 16);
  const compressedSize = data.readUInt32LE(cursor + 20);
  const uncompressedSize = data.readUInt32LE(cursor + 24);
  const nameLength = data.readUInt16LE(cursor + 28);
  const extraLength = data.readUInt16LE(cursor + 30);
  const commentLength = data.readUInt16LE(cursor + 32);
  const externalAttributes = data.readUInt32LE(cursor + 38);
  const localOffset = data.readUInt32LE(cursor + 42);
  if ((flags & 0x1) !== 0) throw new Error('lean toolchain zip encrypted entry rejected');
  if (method !== 0 && method !== 8) throw new Error('lean toolchain zip compression method rejected');
  const unixMode = (externalAttributes >>> 16) & 0o170000;
  if (unixMode === 0o120000) throw new Error('lean toolchain zip symlink rejected');
  const name = data.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
  cursor += 46 + nameLength + extraLength + commentLength;
  if (!zipEntryNameValid(name)) throw new Error('lean toolchain zip unsafe path rejected');
  if (localOffset + 30 > data.length || data.readUInt32LE(localOffset) !== 0x04034b50) {
    throw new Error('lean toolchain zip local header invalid');
  }
  const localNameLength = data.readUInt16LE(localOffset + 26);
  const localExtraLength = data.readUInt16LE(localOffset + 28);
  const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
  if (dataOffset + compressedSize > data.length) throw new Error('lean toolchain zip data truncated');
  const relativeTarget = name.replace(/\/$/, '');
  const target = resolve(rootResolved, ...relativeTarget.split('/'));
  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
    throw new Error('lean toolchain zip path escapes destination');
  }
  if (name.endsWith('/')) {
    mkdirSync(target, { recursive: true });
    applyZipEntryPermissions(target, name, externalAttributes, platformName, chmod);
    checkDeadline();
    return { cursor, uncompressedSize: 0 };
  }
  if (uncompressedSize > remainingBytes) throw new Error('lean toolchain zip size limit exceeded');
  const compressed = data.subarray(dataOffset, dataOffset + compressedSize);
  const content = method === 0
    ? Buffer.from(compressed)
    : inflateRawSync(compressed, uncompressedSize > 0 ? { maxOutputLength: uncompressedSize } : undefined);
  if (content.length !== uncompressedSize) throw new Error('lean toolchain zip size mismatch');
  if (crc32(content) !== crcExpected) throw new Error('lean toolchain zip crc mismatch');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  applyZipEntryPermissions(target, name, externalAttributes, platformName, chmod);
  checkDeadline();
  return { cursor, uncompressedSize };
}

export function extractZipArchive(archivePath, destination, options = {}) {
  const checkDeadline = extractionDeadline(options);
  checkDeadline();
  const platformName = options.platform ?? process.platform;
  const chmod = options.chmod ?? chmodSync;
  const data = readFileSync(archivePath);
  let endOffset = -1;
  const minimumOffset = Math.max(0, data.length - 65557);
  for (let offset = data.length - 22; offset >= minimumOffset; offset -= 1) {
    if (data.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('lean toolchain zip end record missing');
  const totalEntries = data.readUInt16LE(endOffset + 10);
  let cursor = data.readUInt32LE(endOffset + 16);
  const rootResolved = resolve(destination);
  mkdirSync(rootResolved, { recursive: true });
  let totalUncompressed = 0;
  for (let entryIndex = 0; entryIndex < totalEntries; entryIndex += 1) {
    checkDeadline();
    const entry = extractZipEntry(
      data,
      cursor,
      rootResolved,
      platformName,
      chmod,
      checkDeadline,
      8 * 1024 * 1024 * 1024 - totalUncompressed
    );
    cursor = entry.cursor;
    totalUncompressed += entry.uncompressedSize;
  }
}

function sleepReal(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function fetchWithTimeout(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((resolvePromise, rejectPromise) => {
    timer = setTimeout(() => {
      controller.abort();
      rejectPromise(new Error('download timed out'));
    }, Math.max(1, timeoutMs));
    if (typeof timer.unref === 'function') timer.unref();
  });
  try {
    const response = await Promise.race([
      Promise.resolve().then(() => fetchImpl(url, { signal: controller.signal })),
      timeoutPromise
    ]);
    if (response === undefined || response === null || response.ok === false) {
      throw new Error(`download rejected ${response?.status ?? 'unknown'}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function downloadArchive(options, url, expectedSha256, destination, platformKey, violations, corruptCache) {
  const downloadAttempts = 3;
  const backoff = [1000, 2000, 4000];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const delay = options.sleep ?? sleepReal;
  const timeoutMs = timeoutFor(options, 'download');
  const attempts = corruptCache ? 1 : downloadAttempts;
  for (let attemptIndex = 0; attemptIndex < attempts; attemptIndex += 1) {
    try {
      if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable');
      const bytes = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      const actualSha = sha256Bytes(bytes);
      if (actualSha !== expectedSha256) {
        violations.push(`lean toolchain archive sha256 mismatch ${platformKey}`);
        return false;
      }
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, bytes);
      return true;
    } catch {
      if (attemptIndex + 1 < attempts) await delay(backoff[attemptIndex] ?? 4000);
    }
  }
  violations.push(corruptCache ? `lean toolchain archive sha256 mismatch ${platformKey}` : `lean toolchain download failed ${platformKey}`);
  return false;
}

export function executableName(baseName, platformName) {
  return platformName === 'win32' ? `${baseName}.exe` : baseName;
}

function resolvePlatform(options) {
  if (typeof options.platform === 'string' && options.platform.includes('-') && !options.arch) {
    const parts = options.platform.split('-');
    const architecture = parts.pop();
    return { platformName: parts.join('-'), architecture };
  }
  if (options.platform !== null && typeof options.platform === 'object') {
    return {
      platformName: options.platform.platform ?? process.platform,
      architecture: options.platform.arch ?? process.arch
    };
  }
  return {
    platformName: typeof options.platform === 'string' ? options.platform : process.platform,
    architecture: options.arch ?? process.arch
  };
}

function layoutForBinDir(binDir, platformName, version) {
  return {
    binDir,
    platformName,
    version,
    leanBinary: join(binDir, executableName('lean', platformName)),
    lakeBinary: join(binDir, executableName('lake', platformName))
  };
}

function uniqueStagingDirectory(cacheDir) {
  for (let attempt = 0; ; attempt += 1) {
    const candidate = join(cacheDir, `.staging-${process.pid}-${Date.now()}-${attempt}`);
    if (!existsSync(candidate)) return candidate;
  }
}

function extractToolchainAtomically(options, cacheDir, archivePath, toolchainRoot, archiveName, platformKey, platformName, violations) {
  const stagingDir = uniqueStagingDirectory(cacheDir);
  try {
    mkdirSync(stagingDir, { recursive: true });
    extractZipArchive(archivePath, stagingDir, {
      platform: platformName,
      chmod: options.chmod,
      now: options.now,
      timeoutMs: timeoutFor(options, 'extraction')
    });
    const stagedRoot = join(stagingDir, archiveName.replace(/\.zip$/, ''));
    const stagedLean = join(stagedRoot, 'bin', executableName('lean', platformName));
    const stagedLake = join(stagedRoot, 'bin', executableName('lake', platformName));
    if (!existsSync(stagedLean) || !existsSync(stagedLake)) throw new Error('lean toolchain staging incomplete');
    if (existsSync(toolchainRoot)) rmSync(toolchainRoot, { recursive: true, force: true });
    renameSync(stagedRoot, toolchainRoot);
    return true;
  } catch {
    violations.push(`lean toolchain extraction failed ${platformKey}`);
    return false;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

async function prepareCachedToolchain(root, options, platformName, architecture, violations) {
  const pinRelative = 'guardrails/lean/pin.json';
  if (!fileExists(root, pinRelative)) {
    violations.push('lean pin missing');
    return null;
  }
  let pin;
  try {
    pin = parseStrictJson(readText(root, pinRelative), pinRelative, { errorLabel: 'lean pin invalid JSON' });
  } catch {
    violations.push('lean pin invalid JSON');
    return null;
  }
  const platformKey = PLATFORM_MAP[`${platformName}-${architecture}`];
  if (platformKey === undefined) {
    violations.push(`lean toolchain unsupported platform ${platformName}-${architecture}`);
    return null;
  }
  const archive = pin.archives?.[platformKey];
  if (archive === undefined || typeof archive.name !== 'string' || typeof archive.sha256 !== 'string') {
    violations.push(`lean toolchain archive missing ${platformKey}`);
    return null;
  }
  const version = String(pin.version);
  const cacheDir = join(resolve(root, 'guardrails/.cache/lean'), version, platformKey);
  const archivePath = join(cacheDir, archive.name);
  const toolchainRoot = join(cacheDir, archive.name.replace(/\.zip$/, ''));
  const layout = layoutForBinDir(join(toolchainRoot, 'bin'), platformName, version);
  if (existsSync(layout.leanBinary) && existsSync(layout.lakeBinary)) return layout;
  let corruptCache = false;
  if (existsSync(archivePath)) {
    const archiveSha = sha256Bytes(readFileSync(archivePath));
    if (archiveSha !== archive.sha256) {
      rmSync(archivePath, { force: true });
      corruptCache = true;
    }
  }
  if (!existsSync(archivePath)) {
    const downloaded = await downloadArchive(
      options,
      `${pin.urlBase}${archive.name}`,
      archive.sha256,
      archivePath,
      platformKey,
      violations,
      corruptCache
    );
    if (!downloaded) return null;
  } else {
    const archiveSha = sha256Bytes(readFileSync(archivePath));
    if (archiveSha !== archive.sha256) {
      violations.push(`lean toolchain archive sha256 mismatch ${platformKey}`);
      return null;
    }
  }
  if (!extractToolchainAtomically(options, cacheDir, archivePath, toolchainRoot, archive.name, platformKey, platformName, violations)) {
    return null;
  }
  if (!existsSync(layout.leanBinary) || !existsSync(layout.lakeBinary)) {
    violations.push(`lean toolchain extraction failed ${platformKey}`);
    return null;
  }
  return layout;
}

async function checkToolchainVersions(root, layout, options, runner, violations) {
  const environment = {
    ...(options.env ?? process.env),
    PATH: `${layout.binDir}${process.platform === 'win32' ? ';' : ':'}${(options.env ?? process.env).PATH ?? ''}`
  };
  const leanVersion = await callProcess(runner, layout.leanBinary, ['--version'], {
    cwd: root,
    timeoutMs: timeoutFor(options, 'versionCheck'),
    env: environment
  });
  const leanFailure = processFailure(leanVersion);
  const leanOk =
    leanFailure === null &&
    leanVersion.stdout.includes('4.37.1') &&
    leanVersion.stdout.includes('6be762c4573d467cf3159beda61a8e74cc269a36');
  if (!leanOk) {
    violations.push('lean toolchain version check failed lean');
    return null;
  }
  const lakeVersion = await callProcess(runner, layout.lakeBinary, ['--version'], {
    cwd: root,
    timeoutMs: timeoutFor(options, 'versionCheck'),
    env: environment
  });
  const lakeFailure = processFailure(lakeVersion);
  if (lakeFailure !== null || !lakeVersion.stdout.includes('4.37.1')) {
    violations.push('lean toolchain version check failed lake');
    return null;
  }
  return { ...layout, env: environment };
}

export async function ensureToolchain(root, options, runner, violations) {
  const { platformName, architecture } = resolvePlatform(options);
  let layout;
  if (typeof options.toolchainRoot === 'string' && options.toolchainRoot !== '') {
    layout = layoutForBinDir(resolve(root, options.toolchainRoot, 'bin'), platformName, '4.37.1');
  } else {
    layout = await prepareCachedToolchain(root, options, platformName, architecture, violations);
    if (layout === null) return null;
  }
  return checkToolchainVersions(root, layout, options, runner, violations);
}
