import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT } from '../lib.mjs';
import { withTemp } from './helpers.mjs';

function pythonInvocation() {
  const candidates = process.platform === 'win32' ? [['py', ['-3']], ['python3', []], ['python', []]] : [['python3', []], ['python', []]];
  for (const [command, prefix] of candidates) {
    const probe = spawnSync(command, [...prefix, '--version'], { encoding: 'utf8' });
    if (probe.status === 0) return { command, prefix };
  }
  return null;
}

function writeContract(directory, overrides = {}) {
  const contractPath = join(directory, 'guardrails/contracts/behavior/cli.json');
  mkdirSync(join(directory, 'guardrails/contracts/behavior'), { recursive: true });
  const contract = {
    version: 2,
    entries: [{ binary: 'probe', args: [], exitCode: 0, firstToken: 'joern' }],
    fixtures: [],
    commands: [],
    workflows: [],
    ...overrides
  };
  writeFileSync(contractPath, `${JSON.stringify(contract, null, 2)}\n`, 'utf8');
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

function writePythonLauncher(directory, python, script, binary = 'wf') {
  const binDir = join(directory, 'stage/bin');
  mkdirSync(binDir, { recursive: true });
  const scriptPath = join(binDir, 'fake.py');
  writeFileSync(scriptPath, script, 'utf8');
  if (process.platform === 'win32') {
    const prefix = python.prefix.join(' ');
    const command = `${python.command}${prefix === '' ? '' : ` ${prefix}`} "%~dp0fake.py" %*`;
    writeFileSync(join(binDir, `${binary}.bat`), `@echo off\r\n${command}\r\nexit /b %ERRORLEVEL%\r\n`, 'utf8');
  } else {
    const prefix = python.prefix.join(' ');
    const command = [`"${python.command}"`, prefix, '"$(dirname "$0")/fake.py"', '"$@"'].filter(Boolean).join(' ');
    const path = join(binDir, binary);
    writeFileSync(path, `#!/bin/sh\nexec ${command}\n`, 'utf8');
    chmodSync(path, 0o755);
  }
}

function runContract(directory, python, extraArgs = []) {
  const script = join(ROOT, 'guardrails/scripts/check_cli_contract.py');
  return spawnSync(python.command, [...python.prefix, script, '--bin-dir', 'stage/bin', ...extraArgs], { cwd: directory, encoding: 'utf8' });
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

test('cli contract executes command probes with exit stdout stderr and first-token assertions', () => {
  withTemp((directory) => {
    writeContract(directory, {
      entries: [],
      commands: [
        {
          id: 'command-ok',
          binary: 'wf',
          kind: 'help',
          args: ['--ok', '--param', 'name=world', '$TMP'],
          exitCode: 0,
          stdoutContains: ['hello', 'world'],
          stdoutNotContains: ['forbidden'],
          stderrNotContains: ['error'],
          stdoutFirstToken: 'joern'
        },
        {
          id: 'command-error',
          binary: 'wf',
          kind: 'error',
          args: ['--error'],
          exitCode: 1,
          stderrContains: ['broken'],
          stderrNotContains: ['clean'],
          stdoutNotContains: ['broken']
        }
      ]
    });
    writePythonLauncher(
      directory,
      python,
      `import sys
from pathlib import Path
args = sys.argv[1:]
if "--error" in args:
    sys.stdout.write("joern helper\\n")
    sys.stderr.write("broken\\n")
    raise SystemExit(1)
if "name=world" not in args:
    sys.stdout.write("joern missing-param\\n")
    raise SystemExit(0)
if len(args) > 1 and Path(args[-1]).is_dir():
    sys.stdout.write("joern 4.0 hello world\\n")
else:
    sys.stdout.write("joern missing-tmp\\n")
raise SystemExit(0)
`
    );
    const result = runContract(directory, python);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('0 probes valid'), true);
    assert.equal(result.stdout.includes('2 command probes valid'), true);
  });
});

test('cli contract rejects command expectation mismatches', () => {
  withTemp((directory) => {
    writeContract(directory, {
      entries: [],
      commands: [
        { id: 'mismatch-exit', binary: 'wf', kind: 'error', args: ['--exit'], exitCode: 1 },
        { id: 'mismatch-stdout', binary: 'wf', kind: 'help', args: ['--stdout'], exitCode: 0, stdoutContains: ['missing'] },
        { id: 'mismatch-forbidden', binary: 'wf', kind: 'help', args: ['--clean'], exitCode: 0, stdoutNotContains: ['present'] },
        { id: 'mismatch-first-token', binary: 'wf', kind: 'help', args: ['--token'], exitCode: 0, stdoutFirstToken: 'joern' },
        { id: 'mismatch-stderr', binary: 'wf', kind: 'error', args: ['--stderr'], exitCode: 1, stderrContains: ['expected-error'] }
      ]
    });
    writePythonLauncher(
      directory,
      python,
      `import sys
args = sys.argv[1:]
if "--exit" in args:
    raise SystemExit(0)
if "--stdout" in args:
    sys.stdout.write("present\\n")
    raise SystemExit(0)
if "--clean" in args:
    sys.stdout.write("present\\n")
    raise SystemExit(0)
if "--token" in args:
    sys.stdout.write("other present\\n")
    raise SystemExit(0)
sys.stdout.write("actual\\n")
sys.stderr.write("other-error\\n")
raise SystemExit(1)
`
    );
    const result = runContract(directory, python);
    assert.equal(result.status, 1);
    const expected = [
      'cli contract: mismatch-exit: exit 0, expected 1',
      "cli contract: mismatch-stdout: stdout missing 'missing'",
      "cli contract: mismatch-forbidden: stdout contains forbidden 'present'",
      "cli contract: mismatch-first-token: first output token 'other', expected 'joern'",
      "cli contract: mismatch-stderr: stderr missing 'expected-error'"
    ];
    for (const message of expected) assert.equal(result.stderr.includes(message), true, `expected ${message} in ${result.stderr}`);
    assert.equal(result.stdout.includes('command probes valid'), false);
  });
});

test('cli contract executes staged workflows with placeholders inline files outputs and JSON assertions', () => {
  withTemp((directory) => {
    writeContract(directory, {
      entries: [],
      fixtures: [{ id: 'flow', file: 'flow/flow.c', media: 'text' }],
      workflows: [
        {
          id: 'workflow-ok',
          fixture: 'flow',
          files: [{ path: '$TMP/inline.txt', content: 'inline-content\n' }],
          steps: [
            {
              id: 'stage-copy',
              binary: 'wf',
              kind: 'parse',
              args: ['copy', '$FIXTURE', '$TMP/inline.txt', '$CPG'],
              exitCode: 0,
              stdoutContains: ['copied'],
              outputs: [{ path: '$CPG', kind: 'file', contains: ['fixture-flow'] }]
            },
            {
              id: 'stage-json',
              binary: 'wf',
              kind: 'export',
              args: ['json', '$CPG', '$TMP/out.json'],
              exitCode: 0,
              outputs: [{ path: '$TMP/out.json', kind: 'file', jsonKeys: ['items', 'name'], arrayNonEmpty: ['items'] }]
            },
            {
              id: 'stage-dir',
              binary: 'wf',
              kind: 'export',
              args: ['dir', '$TMP/export'],
              exitCode: 0,
              outputs: [{ path: '$TMP/export', kind: 'directory', glob: '*.dot', minFiles: 2, contains: ['digraph'] }]
            }
          ]
        }
      ]
    });
    const fixturePath = join(directory, 'guardrails/contracts/cli/fixtures/flow/flow.c');
    mkdirSync(join(fixturePath, '..'), { recursive: true });
    writeFileSync(fixturePath, 'fixture-flow\n', 'utf8');
    writePythonLauncher(
      directory,
      python,
      `import json
import sys
from pathlib import Path
args = sys.argv[1:]
mode = args[0]
if mode == "copy":
    fixture = Path(args[1])
    inline = Path(args[2])
    cpg = Path(args[3])
    if "inline-content" not in inline.read_text(encoding="utf-8"):
        raise SystemExit(2)
    cpg.write_text(fixture.read_text(encoding="utf-8"), encoding="utf-8")
    sys.stdout.write("copied\\n")
elif mode == "json":
    Path(args[2]).write_text(json.dumps({"items": [1], "name": "ok"}), encoding="utf-8")
elif mode == "dir":
    target = Path(args[1])
    target.mkdir(parents=True, exist_ok=True)
    (target / "a.dot").write_text("digraph a {}\\n", encoding="utf-8")
    (target / "b.dot").write_text("digraph b {}\\n", encoding="utf-8")
    (target / "ignored.txt").write_text("ignored\\n", encoding="utf-8")
else:
    raise SystemExit(3)
`
    );
    const result = runContract(directory, python);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('1 workflow probes valid'), true);
  });
});

test('cli contract rejects workflow missing outputs malformed JSON and wrong stream expectations', () => {
  withTemp((directory) => {
    writeContract(directory, {
      entries: [],
      fixtures: [{ id: 'flow', file: 'flow/flow.c', media: 'text' }],
      workflows: [
        {
          id: 'workflow-fail',
          fixture: 'flow',
          files: [],
          steps: [
            { id: 'step-missing-output', binary: 'wf', kind: 'parse', args: ['noop'], exitCode: 0, outputs: [{ path: '$TMP/missing.txt', kind: 'file' }] },
            {
              id: 'step-missing-dir',
              binary: 'wf',
              kind: 'export',
              args: ['noop'],
              exitCode: 0,
              outputs: [{ path: '$TMP/missingdir', kind: 'directory', glob: '*.dot', minFiles: 1 }]
            },
            {
              id: 'step-bad-json',
              binary: 'wf',
              kind: 'export',
              args: ['badjson', '$TMP/bad.json'],
              exitCode: 0,
              outputs: [{ path: '$TMP/bad.json', kind: 'file', jsonKeys: ['a'] }]
            },
            { id: 'step-wrong-stdout', binary: 'wf', kind: 'help', args: ['stdout'], exitCode: 0, stdoutContains: ['expected'] },
            { id: 'step-wrong-stderr', binary: 'wf', kind: 'error', args: ['stderr'], exitCode: 1, stderrContains: ['expected'] },
            { id: 'step-forbidden-stderr', binary: 'wf', kind: 'help', args: ['stderr-ok'], exitCode: 0, stderrNotContains: ['forbidden'] }
          ]
        }
      ]
    });
    const fixturePath = join(directory, 'guardrails/contracts/cli/fixtures/flow/flow.c');
    mkdirSync(join(fixturePath, '..'), { recursive: true });
    writeFileSync(fixturePath, 'fixture-flow\n', 'utf8');
    writePythonLauncher(
      directory,
      python,
      `import sys
from pathlib import Path
args = sys.argv[1:]
mode = args[0]
if mode == "noop":
    raise SystemExit(0)
if mode == "badjson":
    Path(args[1]).write_text("{not-json", encoding="utf-8")
    raise SystemExit(0)
if mode == "stdout":
    sys.stdout.write("actual\\n")
    raise SystemExit(0)
if mode == "stderr":
    sys.stdout.write("actual\\n")
    raise SystemExit(1)
if mode == "stderr-ok":
    sys.stderr.write("forbidden\\n")
    raise SystemExit(0)
raise SystemExit(2)
`
    );
    const result = runContract(directory, python);
    assert.equal(result.status, 1);
    const expected = [
      'cli contract: step-missing-output: output missing $TMP/missing.txt',
      'cli contract: step-missing-dir: output missing $TMP/missingdir',
      'cli contract: step-bad-json: output $TMP/bad.json malformed JSON',
      "cli contract: step-wrong-stdout: stdout missing 'expected'",
      "cli contract: step-wrong-stderr: stderr missing 'expected'",
      "cli contract: step-forbidden-stderr: stderr contains forbidden 'forbidden'"
    ];
    for (const message of expected) assert.equal(result.stderr.includes(message), true, `expected ${message} in ${result.stderr}`);
    assert.equal(result.stdout.includes('workflow probes valid'), false);
  });
});
