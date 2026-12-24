import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

const ALLOWED_MECHANISMS = new Set(['test', 'script', 'contract', 'invariant']);
const ABSOLUTE_MIN_CONCEPTS = 18;

function docsHasRow(docs, id) {
  const cellsPattern = new RegExp(`^\\|\\s*\`${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`\\s*\\|`);
  return docs.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !cellsPattern.test(trimmed)) return false;
    return trimmed.split('|').slice(1, -1).length === 3;
  });
}

export function evaluateOntology(root = ROOT) {
  const violations = [];
  const ontology = readJson(root, 'guardrails/ontology.json');
  const thresholds = readJson(root, 'guardrails/thresholds.json');
  if (ontology.version !== 1) violations.push('ontology version must be 1');
  const concepts = ontology.concepts ?? [];
  const minimum = thresholds.ontology?.minConcepts ?? 0;
  if (!Number.isInteger(thresholds.ontology?.minConcepts) || minimum < ABSOLUTE_MIN_CONCEPTS) {
    violations.push(`thresholds.ontology.minConcepts must be integer >= ${ABSOLUTE_MIN_CONCEPTS}`);
  }
  if (concepts.length < minimum) violations.push(`ontology has ${concepts.length} concepts, floor ${minimum}`);
  const ids = new Set();
  const docs = fileExists(root, 'docs/guardrails/ONTOLOGY.md') ? readText(root, 'docs/guardrails/ONTOLOGY.md') : '';
  if (docs === '') violations.push('missing docs/guardrails/ONTOLOGY.md');
  let covered = 0;
  const uncovered = [];
  for (const concept of concepts) {
    const start = violations.length;
    if (typeof concept.id !== 'string' || concept.id === '' || ids.has(concept.id)) violations.push(`invalid or duplicate concept ${JSON.stringify(concept.id)}`);
    ids.add(concept.id);
    if (typeof concept.unit !== 'string' || concept.unit === '') violations.push(`concept ${concept.id} unit missing`);
    if (concept.values !== undefined && (!Array.isArray(concept.values) || concept.values.length === 0 || !concept.values.every((item, index) => index === 0 || concept.values[index - 1] < item))) violations.push(`concept ${concept.id} values must be sorted non-empty array`);
    if (!fileExists(root, concept.owner)) violations.push(`concept ${concept.id} owner path missing: ${concept.owner}`);
    if (typeof concept.invariant !== 'string' || concept.invariant === '') violations.push(`concept ${concept.id} invariant missing`);
    const mechanism = concept.mechanism ?? {};
    if (!ALLOWED_MECHANISMS.has(mechanism.type)) violations.push(`concept ${concept.id} mechanism type invalid`);
    if (!fileExists(root, mechanism.path)) violations.push(`concept ${concept.id} mechanism path missing: ${mechanism.path}`);
    if (!fileExists(root, mechanism.check)) violations.push(`concept ${concept.id} mechanism check path missing: ${mechanism.check}`);
    if (!docsHasRow(docs, concept.id)) violations.push(`docs/guardrails/ONTOLOGY.md missing concept ${concept.id}`);
    if (violations.length === start && typeof concept.id === 'string') covered += 1;
    else uncovered.push(String(concept.id));
  }
  return { violations, coverage: { covered, total: concepts.length, uncovered: uncovered.sort() } };
}

export function checkOntology(root = ROOT) {
  const result = evaluateOntology(root);
  return { violations: result.violations, coverage: result.coverage };
}

cliMain(import.meta.url, () => {
  const result = checkOntology(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-ontology', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`ontology: ${readJson(ROOT, 'guardrails/ontology.json').concepts.length} concepts valid\n`);
  return 0;
});
