import { isSafeRelativePath, readJson } from './lib.mjs';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function querydbExpansion(root) {
  const config = readJson(root, 'guardrails/contracts/querydb/config.json');
  const traversal = readJson(root, 'guardrails/contracts/querydb/traversal.json');
  if (!isPlainObject(config) || !Array.isArray(config.scanners) || !isPlainObject(traversal) || !isPlainObject(traversal.fixture) || typeof traversal.fixture.path !== 'string') {
    throw new Error('port config bundle expanded artifacts mismatch');
  }
  const entries = [];
  for (const scanner of config.scanners) {
    if (!isPlainObject(scanner) || typeof scanner.id !== 'string' || !Array.isArray(scanner.fixtureFiles) || typeof scanner.expected !== 'string') {
      throw new Error('port config bundle expanded artifacts mismatch');
    }
    for (const fixture of scanner.fixtureFiles) {
      if (!isSafeRelativePath(fixture)) throw new Error(`port config bundle unsafe path ${fixture}`);
      entries.push({
        id: 'querydb-fixtures',
        media: 'text',
        transform: 'identity',
        oraclePath: `guardrails/contracts/querydb/${fixture}`,
        candidatePath: `querydb/${fixture}`
      });
    }
    if (!isSafeRelativePath(scanner.expected)) throw new Error(`port config bundle unsafe path ${scanner.expected}`);
    entries.push({
      id: 'querydb-expected',
      media: 'json',
      transform: 'identity',
      oraclePath: `guardrails/contracts/querydb/${scanner.expected}`,
      candidatePath: `querydb/${scanner.expected}`
    });
  }
  if (!isSafeRelativePath(traversal.fixture.path)) throw new Error(`port config bundle unsafe path ${traversal.fixture.path}`);
  entries.push({
    id: 'querydb-fixtures',
    media: 'text',
    transform: 'identity',
    oraclePath: `guardrails/contracts/querydb/${traversal.fixture.path}`,
    candidatePath: `querydb/${traversal.fixture.path}`
  });
  return entries;
}
