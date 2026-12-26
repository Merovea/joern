import { gitFileAt, readJson } from './lib.mjs';

function compareConformanceValues(previous, current, path, violations) {
  if (previous === null || typeof previous !== 'object' || Array.isArray(previous) || current === null || typeof current !== 'object' || Array.isArray(current)) {
    if (JSON.stringify(previous) !== JSON.stringify(current)) violations.push(`${path} changed from ${JSON.stringify(previous)} to ${JSON.stringify(current)} against base`);
    return;
  }
  for (const [key, oldValue] of Object.entries(previous)) {
    if (!Object.hasOwn(current, key)) violations.push(`${path}.${key} removed against base`);
    else compareConformanceValues(oldValue, current[key], `${path}.${key}`, violations);
  }
}

function comparePortManifest(root, baseRef, violations) {
  const prefix = 'guardrails/contracts/port/config.json';
  const baseText = gitFileAt(root, baseRef, prefix); if (baseText === null) return;
  let previous, current;
  try { previous = JSON.parse(baseText); current = readJson(root, prefix); } catch { return; }
  const currentLayers = new Map((current.layers ?? []).map((layer) => [layer.id, layer]));
  for (const [id, oldLayer] of new Map((previous.layers ?? []).map((layer) => [layer.id, layer])).entries()) {
    const newLayer = currentLayers.get(id);
    if (newLayer === undefined) { violations.push(`${prefix} layer ${id} removed against base`); continue; }
    if (newLayer.validator !== oldLayer.validator) violations.push(`${prefix} layer ${id} validator changed against base`);
    if (JSON.stringify(newLayer.files ?? []) !== JSON.stringify(oldLayer.files ?? [])) violations.push(`${prefix} layer ${id} files changed against base`);
    for (const [key, oldFloor] of Object.entries(oldLayer.floors ?? {})) {
      if (!Object.hasOwn(newLayer.floors ?? {}, key)) violations.push(`${prefix} layer ${id} floor ${key} removed against base`);
      else if (typeof newLayer.floors[key] !== 'number' || typeof oldFloor !== 'number' || newLayer.floors[key] < oldFloor) violations.push(`${prefix} layer ${id} floor ${key} lowered from ${oldFloor} to ${newLayer.floors[key]}`);
    }
  }
  const newArtifacts = new Map((current.bundle?.artifacts ?? []).map((artifact) => [artifact.id, artifact]));
  for (const [id, oldArtifact] of new Map((previous.bundle?.artifacts ?? []).map((artifact) => [artifact.id, artifact])).entries()) {
    const newArtifact = newArtifacts.get(id);
    if (newArtifact === undefined) { violations.push(`${prefix} bundle artifact ${id} removed against base`); continue; }
    const fields = ['oracle', 'oracleKind', 'candidate', 'candidatePattern', 'media', 'transform'];
    if (fields.some((field) => JSON.stringify(oldArtifact[field] ?? null) !== JSON.stringify(newArtifact[field] ?? null))) violations.push(`${prefix} bundle artifact ${id} mapping changed against base`);
  }
  for (const key of ['neutralChecks', 'requiredDeepChecks', 'producerChecks']) {
    for (const value of previous.rustProvider?.[key] ?? []) if (!(current.rustProvider?.[key] ?? []).includes(value)) violations.push(`${prefix} rustProvider.${key} removed entry ${value} against base`);
  }
  if (previous.conformance !== undefined) {
    if (!Object.hasOwn(current, 'conformance') || current.conformance === undefined) violations.push(`${prefix} conformance removed against base`);
    else compareConformanceValues(previous.conformance, current.conformance, `${prefix} conformance`, violations);
  }
}

function compareDivergences(root, baseRef, violations) {
  const rel = 'guardrails/contracts/behavior/config.json';
  const baseText = gitFileAt(root, baseRef, rel);
  if (baseText === null) return;
  let previous;
  let current;
  try {
    previous = JSON.parse(baseText);
    current = readJson(root, rel);
  } catch {
    return;
  }
  const oldEntries = new Map((previous.divergences ?? []).map((entry) => [entry.id, entry]));
  for (const entry of current.divergences ?? []) {
    const oldEntry = oldEntries.get(entry.id);
    if (oldEntry === undefined) {
      violations.push(`${rel} added divergence ${entry.id} against base`);
      continue;
    }
    const fields = ['expected', 'fixture', 'pointer', 'reason'];
    if (fields.some((field) => JSON.stringify(oldEntry[field] ?? null) !== JSON.stringify(entry[field] ?? null))) {
      violations.push(`${rel} changed divergence ${entry.id} against base`);
    }
  }
}

export { compareDivergences, comparePortManifest };
