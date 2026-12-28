import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, normalizeLf, parseStrictJson } from './json-support.mjs';
import { CONFORMANCE_CANONICAL_MUTATIONS, CONFORMANCE_MUTATIONS, cloneJson } from './lean-conformance-mutations.mjs';

export { CONFORMANCE_CANONICAL_MUTATIONS, CONFORMANCE_MUTATIONS };

const CONFORMANCE_SNAPSHOT_IDS = [
  'abap2cpg',
  'c2cpg',
  'csharpsrc2cpg',
  'gosrc2cpg',
  'javasrc2cpg',
  'jimple2cpg',
  'jssrc2cpg',
  'kotlin2cpg',
  'php2cpg',
  'pysrc2cpg',
  'rubysrc2cpg',
  'rust2cpg',
  'swiftsrc2cpg'
];

export const CONFORMANCE_BASE_PATHS = [
  'guardrails/contracts/cpg-schema.json',
  ...CONFORMANCE_SNAPSHOT_IDS.map((id) => `guardrails/contracts/behavior/snapshots/${id}.json`),
  'guardrails/contracts/serialization/roundtrips.json'
];

export function materializeConformanceCase(base, mutation, root = ROOT, cache = null) {
  if (base === null) {
    if (typeof mutation !== 'string' || !Object.hasOwn(CONFORMANCE_CANONICAL_MUTATIONS, mutation)) {
      throw new Error(`unknown canonical conformance mutation ${String(mutation)}`);
    }
    return CONFORMANCE_CANONICAL_MUTATIONS[mutation]();
  }
  if (typeof base !== 'string' || !CONFORMANCE_BASE_PATHS.includes(base)) {
    throw new Error(`unknown conformance base ${String(base)}`);
  }
  if (mutation !== null && (typeof mutation !== 'string' || !Object.hasOwn(CONFORMANCE_MUTATIONS, mutation))) {
    throw new Error(`unknown conformance mutation ${String(mutation)}`);
  }
  let parsed;
  if (cache !== null && cache.has(base)) {
    parsed = cache.get(base);
  } else {
    const baseText = normalizeLf(readFileSync(resolve(root, base), 'utf8'));
    parsed = parseStrictJson(baseText, base, { errorLabel: 'conformance base invalid JSON' });
    if (cache !== null) cache.set(base, parsed);
  }
  const mutated = mutation === null ? parsed : CONFORMANCE_MUTATIONS[mutation](cloneJson(parsed));
  return `${JSON.stringify(mutated, null, 2)}\n`;
}
