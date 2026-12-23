import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT } from '../lib.mjs';
import { withTemp } from './helpers.mjs';

function pythonInvocation() {
  const candidates = process.platform === 'win32' ? [['py', ['-3']], ['python3', []]] : [['python3', []], ['python', []]];
  for (const [command, prefix] of candidates) {
    const probe = spawnSync(command, [...prefix, '--version'], { encoding: 'utf8' });
    if (probe.status === 0) return { command, prefix };
  }
  return null;
}

function writeContract(directory) {
  const contractPath = join(directory, 'guardrails/contracts/behavior/cli.json');
  mkdirSync(join(directory, 'guardrails/contracts/behavior'), { recursive: true });
  writeFileSync(contractPath, `${JSON.stringify({ version: 1, entries: [{ binary: 'probe', args: [], exitCode: 0, firstToken: 'joern' }] }, null, 2)}\n`, 'utf8');
  mkdirSync(join(directory, 'stage/bin'), { recursive: true });
}

function writeLauncher(directory, relDir, output) {
  const directoryPath = join(directory, relDir);
  mkdirSync(directoryPath, { recursive: true });
  if (process.platform === 'win32') {
    writeFileSync(join(directoryPath, 'probe.bat'), `@echo off\r\necho ${output}\r\nexit /b 0\r\n`, 'utf8');
  } else {
    const path = join(directoryPath, 'probe');
    writeFileSync(path, `#!/bin/sh\necho "${output}"\n`, 'utf8');
    chmodSync(path, 0o755);
  }
}

function runContract(directory, python) {
  const script = join(ROOT, 'guardrails/scripts/check_cli_contract.py');
  return spawnSync(python.command, [...python.prefix, script, '--bin-dir', 'stage/bin'], { cwd: directory, encoding: 'utf8' });
}

const python = pythonInvocation();
assert.notEqual(python, null, 'python3 launcher unavailable');

test('cli contract accepts an exact first token from a staged launcher', () => {
  withTemp((directory) => {
    writeContract(directory);
    writeLauncher(directory, 'stage/bin', 'joern 4.0');
    const result = runContract(directory, python);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('1 probes valid'), true);
  });
});

test('cli contract rejects a substring-only token match', () => {
  withTemp((directory) => {
    writeContract(directory);
    writeLauncher(directory, 'stage/bin', 'Writing logs to /tmp/joern/probe');
    const result = runContract(directory, python);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.includes("first output token 'Writing', expected 'joern'"), true);
  });
});

test('cli contract rejects a launcher outside the staged distribution', () => {
  withTemp((directory) => {
    writeContract(directory);
    writeLauncher(directory, '.', 'joern 4.0');
    const result = runContract(directory, python);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.includes('staged launcher not found'), true);
  });
});

test('cli contract executes executable launchers through their shebang', () => {
  if (process.platform === 'win32') return;
  withTemp((directory) => {
    writeContract(directory);
    const path = join(directory, 'stage/bin/probe');
    mkdirSync(join(directory, 'stage/bin'), { recursive: true });
    writeFileSync(path, '#!/usr/bin/env bash\necho "joern ${BASH_VERSION:+ok}"\n', 'utf8');
    chmodSync(path, 0o755);
    const result = runContract(directory, python);
    assert.equal(result.status, 0, result.stderr);
  });
});
