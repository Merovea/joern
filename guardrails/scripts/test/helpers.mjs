import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT } from '../lib.mjs';

export function withTemp(callback, prefix = 'guardrails-test-') {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    return callback(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function copyRel(temp, rels, root = ROOT) {
  for (const rel of rels) {
    const source = join(root, rel);
    if (!existsSync(source)) continue;
    const target = join(temp, rel);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true });
  }
}

export function writeRel(temp, rel, text) {
  const target = join(temp, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, 'utf8');
}
