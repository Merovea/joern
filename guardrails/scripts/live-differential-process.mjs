import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';

const ALLOWED_ENV_KEYS = ['PATH', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'JAVA_HOME', 'LANG'];

export function sanitizedEnvironment(extraKeys = [], baseEnv = process.env, overrides = {}) {
  const output = {};
  for (const key of [...ALLOWED_ENV_KEYS, ...(Array.isArray(extraKeys) ? extraKeys : [])]) {
    if (typeof key === 'string' && baseEnv !== undefined && baseEnv[key] !== undefined) output[key] = String(baseEnv[key]);
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) output[key] = String(value);
  }
  return output;
}

function quoteBatchArg(value) {
  const text = String(value);
  if (text === '' || /[\s"&|<>^()=%!]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function killTree(child) {
  if (child === null || child === undefined || child.pid === undefined) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    if (result.error !== undefined || result.status !== 0) {
      try {
        child.kill('SIGKILL');
      } catch {
        return;
      }
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      return;
    }
  }
}

function spawnParts(command, args) {
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(command)) {
    const executable = process.env.ComSpec || 'cmd.exe';
    const line = [command, ...args].map(quoteBatchArg).join(' ');
    return { executable, spawnArgs: ['/d', '/s', '/c', `"${line}"`], batch: true };
  }
  return { executable: command, spawnArgs: args, batch: false };
}

export function runBoundedProcess(command, args, options = {}) {
  return new Promise((resolvePromise) => {
    const timeoutMs = options.timeoutMs ?? 120000;
    const maxOutputBytes = options.maxOutputBytes ?? 1048576;
    const chunks = { stdout: [], stderr: [] };
    const bytes = { stdout: 0, stderr: 0 };
    const state = {
      timedOut: false,
      overflowed: false,
      missing: false,
      error: undefined,
      settled: false
    };
    let child = null;
    let deadline = null;
    let fallback = null;
    const finish = (status, signal) => {
      if (state.settled) return;
      state.settled = true;
      if (deadline !== null) clearTimeout(deadline);
      if (fallback !== null) clearTimeout(fallback);
      resolvePromise({
        status,
        signal,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
        timedOut: state.timedOut,
        overflowed: state.overflowed,
        missing: state.missing,
        error: state.error
      });
    };
    const append = (field, chunk) => {
      if (state.overflowed) return;
      const remaining = maxOutputBytes - bytes[field];
      if (chunk.length > remaining) {
        if (remaining > 0) {
          chunks[field].push(chunk.subarray(0, remaining));
          bytes[field] += remaining;
        }
        state.overflowed = true;
        killTree(child);
        if (!state.settled && fallback === null) fallback = setTimeout(() => finish(null, null), 2000);
        return;
      }
      chunks[field].push(chunk);
      bytes[field] += chunk.length;
    };
    try {
      const { executable, spawnArgs, batch } = spawnParts(command, args);
      child = spawn(executable, spawnArgs, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        detached: process.platform === 'win32' ? false : options.detached !== false,
        windowsHide: true,
        windowsVerbatimArguments: batch,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      state.error = error;
      state.missing = error?.code === 'ENOENT';
      finish(null, null);
      return;
    }
    child.stdout.on('data', (chunk) => append('stdout', chunk));
    child.stderr.on('data', (chunk) => append('stderr', chunk));
    child.on('error', (error) => {
      state.error = error;
      state.missing = error?.code === 'ENOENT';
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
    deadline = setTimeout(() => {
      if (state.settled) return;
      state.timedOut = true;
      killTree(child);
      fallback = setTimeout(() => finish(null, null), 2000);
    }, timeoutMs);
  });
}
