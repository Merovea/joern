import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import {
  CONFORMANCE_BASE_PATHS,
  CONFORMANCE_CANONICAL_MUTATIONS,
  CONFORMANCE_MUTATIONS,
  ROOT,
  cliMain,
  fileExists,
  gitFileAt,
  gitRefExists,
  materializeConformanceCase,
  normalizeLf,
  parseStrictJson,
  readText,
  sha256Bytes,
  violationsToError,
  walkFiles
} from './lib.mjs';
import {
  ABSOLUTE_THRESHOLDS,
  EXPECTED_CONTRACT_FILES,
  EXPECTED_INVARIANTS,
  EXPECTED_LEAN_FILES,
  EXPECTED_PIN,
  EXPECTED_ROOT_IMPORTS,
  EXPECTED_SCRIPTS,
  EXPECTED_SOURCE_PATHS,
  EXPECTED_THEOREM_DECLARATIONS,
  EXPECTED_THEOREM_SIGNATURES,
  FORBIDDEN_LEAN_TOKENS,
  LAKEFILE_SNIPPETS,
  LEAN_ONLY_MUTATIONS,
  NORMALIZATION_FAMILIES,
  REQUIRED_CASE_KEYS,
  REQUIRED_CODES,
  REQUIRED_FAMILIES,
  REQUIRED_KINDS,
  THRESHOLD_KEYS
} from './lean-schema.mjs';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSortedUniqueStrings(value) {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item !== '') &&
    value.every((item, index) => index === 0 || value[index - 1] < item)
  );
}

function keysExact(value, expected) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function deepEqual(leftValue, rightValue) {
  return JSON.stringify(leftValue) === JSON.stringify(rightValue);
}

function normalizeWhitespace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function lfSha256(text) {
  return sha256Bytes(Buffer.from(normalizeLf(text), 'utf8'));
}

function readStrictContract(root, rel, violations) {
  if (!fileExists(root, rel)) {
    violations.push(`missing ${rel}`);
    return null;
  }
  try {
    return parseStrictJson(readText(root, rel), rel, { errorLabel: 'lean contract invalid JSON' });
  } catch (error) {
    violations.push(`invalid JSON ${rel}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function scanLeanSource(rel, source, violations) {
  let index = 0;
  let line = 1;
  let column = 1;
  const advance = (character) => {
    index += 1;
    if (character === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  };
  while (index < source.length) {
    const character = source[index];
    const nextCharacter = source[index + 1];
    if (character === '"') {
      advance(character);
      while (index < source.length) {
        const inner = source[index];
        if (inner === '\\' && index + 1 < source.length) {
          advance(inner);
          advance(source[index]);
          continue;
        }
        advance(inner);
        if (inner === '"') break;
      }
      continue;
    }
    if (character === "'" && nextCharacter !== undefined) {
      advance(character);
      if (source[index] === '\\' && index + 1 < source.length) {
        advance(source[index]);
        advance(source[index]);
      } else if (index < source.length) {
        advance(source[index]);
      }
      if (source[index] === "'") advance(source[index]);
      continue;
    }
    if (character === '-' && nextCharacter === '-') {
      violations.push(`${rel} contains a line comment`);
      while (index < source.length && source[index] !== '\n') advance(source[index]);
      continue;
    }
    if (character === '/' && nextCharacter === '-') {
      violations.push(`${rel} contains a block comment`);
      let depth = 0;
      while (index < source.length) {
        if (source[index] === '/' && source[index + 1] === '-') {
          depth += 1;
          advance(source[index]);
          advance(source[index]);
        } else if (source[index] === '-' && source[index + 1] === '/') {
          depth -= 1;
          advance(source[index]);
          advance(source[index]);
          if (depth === 0) break;
        } else {
          advance(source[index]);
        }
      }
      continue;
    }
    if (/[A-Za-z_]/.test(character)) {
      let token = '';
      while (index < source.length && /[A-Za-z0-9_.']/.test(source[index])) {
        token += source[index];
        advance(source[index]);
      }
      const forbidden = FORBIDDEN_LEAN_TOKENS.has(token) ||
        token.split('.').some((segment) => FORBIDDEN_LEAN_TOKENS.has(segment));
      if (forbidden) violations.push(`${rel} contains forbidden Lean token ${token}`);
      continue;
    }
    advance(character);
  }
}

function declaredTheorems(source) {
  const scopeStack = [];
  const declarations = [];
  const currentNamespace = () => scopeStack.filter((entry) => entry !== null).join('.');
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    const namespaceMatch = /^namespace\s+([A-Za-z_][\w.']*)$/.exec(line);
    if (namespaceMatch !== null) { scopeStack.push(namespaceMatch[1]); continue; }
    if (/^(?:mutual|section)(?:\s+[A-Za-z_][\w.']*)?$/.test(line)) {
      scopeStack.push(null);
      continue;
    }
    const endMatch = /^end(?:\s+([A-Za-z_][\w.']*))?$/.exec(line);
    if (endMatch !== null) {
      if (endMatch[1] !== undefined) {
        const matchIndex = scopeStack.lastIndexOf(endMatch[1]);
        if (matchIndex >= 0) scopeStack.splice(matchIndex);
      } else if (scopeStack.length > 0) scopeStack.pop();
      continue;
    }
    const theoremMatch = /^(?:private\s+|protected\s+)?theorem\s+([A-Za-z_][\w']*)\b/.exec(line);
    if (theoremMatch !== null) declarations.push({ name: theoremMatch[1], namespace: currentNamespace() });
  }
  return declarations;
}

function validateTheoremNamespaces(root, violations) {
  const declarationsByFile = new Map();
  for (const expected of EXPECTED_THEOREM_DECLARATIONS) {
    if (!fileExists(root, expected.rel)) continue;
    if (!declarationsByFile.has(expected.rel)) declarationsByFile.set(expected.rel, declaredTheorems(readText(root, expected.rel)));
    const matches = declarationsByFile.get(expected.rel).filter((entry) => entry.name === expected.name);
    if (matches.length === 0) {
      violations.push(`missing theorem ${expected.name} in ${expected.rel}`);
      continue;
    }
    if (matches.length > 1) violations.push(`duplicate theorem ${expected.name} in ${expected.rel}`);
    if (matches.some((entry) => entry.namespace !== expected.namespace)) {
      violations.push(`theorem ${expected.name} in ${expected.rel} namespace mismatch`);
    }
  }
}

function validateRootImports(root, violations) {
  const relativePath = 'guardrails/lean/JoernGuardrails.lean';
  if (!fileExists(root, relativePath)) return;
  const lines = normalizeLf(readText(root, relativePath)).split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const actualImports = lines.filter((line) => line.startsWith('import '));
  if (JSON.stringify(actualImports) !== JSON.stringify(EXPECTED_ROOT_IMPORTS)) violations.push('root module imports mismatch');
  for (const expectedImport of EXPECTED_ROOT_IMPORTS) {
    if (!actualImports.includes(expectedImport)) violations.push(`root module missing ${expectedImport}`);
  }
}

function validateLeanTree(root, violations) {
  const leanTree = walkFiles(root).filter((rel) => rel.startsWith('guardrails/lean/'));
  for (const rel of EXPECTED_LEAN_FILES) {
    if (!fileExists(root, rel)) violations.push(`missing lean file ${rel}`);
    else {
      try {
        if (lstatSync(join(root, rel)).isSymbolicLink()) violations.push(`lean file symlink rejected ${rel}`);
      } catch {
        violations.push(`lean file unreadable ${rel}`);
      }
    }
  }
  for (const rel of leanTree) {
    if (rel === 'guardrails/lean/lake-manifest.json') continue;
    if (!EXPECTED_LEAN_FILES.includes(rel)) violations.push(`unexpected lean file ${rel}`);
  }
  for (const rel of EXPECTED_CONTRACT_FILES) if (!fileExists(root, rel)) violations.push(`missing lean contract ${rel}`);
  for (const rel of EXPECTED_SCRIPTS) if (!fileExists(root, rel)) violations.push(`missing lean script ${rel}`);
  const contractTree = walkFiles(root).filter((rel) => rel.startsWith('guardrails/contracts/lean/'));
  for (const rel of contractTree) if (!EXPECTED_CONTRACT_FILES.includes(rel)) violations.push(`unexpected lean contract file ${rel}`);
  if (fileExists(root, 'guardrails/lean/lean-toolchain')) {
    const content = normalizeLf(readText(root, 'guardrails/lean/lean-toolchain')).trim();
    if (content !== 'leanprover/lean4:v4.37.1') violations.push('lean-toolchain must be leanprover/lean4:v4.37.1');
  }
  if (fileExists(root, 'guardrails/lean/pin.json')) {
    let pin = null;
    try {
      pin = parseStrictJson(readText(root, 'guardrails/lean/pin.json'), 'pin.json', { errorLabel: 'lean pin invalid JSON' });
    } catch {
      violations.push('lean pin invalid JSON');
    }
    if (pin !== null && !deepEqual(pin, EXPECTED_PIN)) violations.push('lean pin mismatch');
  }
  if (fileExists(root, 'guardrails/lean/lakefile.lean')) {
    const lakefile = readText(root, 'guardrails/lean/lakefile.lean');
    if (/\brequire\b/.test(lakefile.replace(/"[^"]*"/g, ''))) violations.push('lakefile must not contain require entries');
    for (const snippet of LAKEFILE_SNIPPETS) {
      if (!lakefile.includes(snippet)) violations.push(`lakefile missing snippet ${snippet}`);
    }
  }
  for (const rel of EXPECTED_LEAN_FILES.filter((entry) => entry.endsWith('.lean'))) {
    if (fileExists(root, rel)) scanLeanSource(rel, readText(root, rel), violations);
  }
  validateTheoremNamespaces(root, violations);
  validateRootImports(root, violations);
  if (fileExists(root, 'guardrails/lean/JoernGuardrails/CheckTheorems.lean')) {
    const source = readText(root, 'guardrails/lean/JoernGuardrails/CheckTheorems.lean');
    const assertions = [...source.matchAll(/example\s*:\s*([\s\S]*?)\s*:=/g)].map((match) => normalizeWhitespace(match[1]));
    const expectedTypes = EXPECTED_THEOREM_SIGNATURES.map((entry) => normalizeWhitespace(entry.type));
    if (assertions.length !== expectedTypes.length) violations.push('CheckTheorems example assertions count mismatch');
    for (const expectedType of expectedTypes) {
      if (!assertions.includes(expectedType)) violations.push(`CheckTheorems missing type assertion ${expectedType}`);
    }
    for (const signature of EXPECTED_THEOREM_SIGNATURES) {
      if (!new RegExp(`^#print axioms\\s+${signature.name.replaceAll('.', '\\.')}\\s*$`, 'm').test(source)) {
        violations.push(`CheckTheorems missing #print axioms ${signature.name}`);
      }
    }
  }
}

function validateThresholds(root, violations) {
  if (!fileExists(root, 'guardrails/thresholds.json')) {
    violations.push('missing guardrails/thresholds.json');
    return null;
  }
  const thresholds = JSON.parse(readText(root, 'guardrails/thresholds.json'));
  const leanThresholds = thresholds.lean;
  if (!keysExact(leanThresholds, THRESHOLD_KEYS)) {
    violations.push('thresholds.lean must contain exactly six keys');
    return null;
  }
  for (const key of THRESHOLD_KEYS) {
    const value = leanThresholds[key];
    if (!Number.isInteger(value)) violations.push(`thresholds.lean.${key} must be an integer`);
    else if (value < ABSOLUTE_THRESHOLDS[key]) violations.push(`thresholds.lean.${key} must be at least ${ABSOLUTE_THRESHOLDS[key]}`);
  }
  return leanThresholds;
}

function validateInvariants(root, violations) {
  const invariants = readStrictContract(root, 'guardrails/contracts/lean/invariants.json', violations);
  if (invariants === null) return { checks: 0, theoremCount: 0, invariants: null };
  if (!keysExact(invariants, ['version', 'observationManifestVersion', 'toolchain', 'invariants', 'theoremSignatures', 'sources'])) {
    violations.push('lean invariants schema mismatch');
  }
  if (invariants.version !== 1) violations.push('lean invariants version must be 1');
  if (invariants.observationManifestVersion !== 1) violations.push('lean observationManifestVersion must be 1');
  if (invariants.toolchain !== 'leanprover/lean4:v4.37.1') violations.push('lean invariants toolchain mismatch');
  if (!Array.isArray(invariants.invariants)) violations.push('lean invariants list missing');
  else {
    if (invariants.invariants.length !== EXPECTED_INVARIANTS.length) violations.push('lean invariants count mismatch');
    for (let index = 0; index < Math.min(invariants.invariants.length, EXPECTED_INVARIANTS.length); index += 1) {
      const entry = invariants.invariants[index];
      const expected = EXPECTED_INVARIANTS[index];
      if (!keysExact(entry, ['id', 'theorems', 'producers', 'runtimeProducers']) || !deepEqual(entry, expected)) {
        violations.push(`lean invariant ${expected.id} mismatch`);
      }
    }
  }
  if (!Array.isArray(invariants.theoremSignatures) || invariants.theoremSignatures.length !== EXPECTED_THEOREM_SIGNATURES.length) {
    violations.push('lean theoremSignatures count mismatch');
  } else {
    for (let index = 0; index < EXPECTED_THEOREM_SIGNATURES.length; index += 1) {
      const entry = invariants.theoremSignatures[index];
      const expected = EXPECTED_THEOREM_SIGNATURES[index];
      if (!keysExact(entry, ['name', 'type']) || entry.name !== expected.name || entry.type !== expected.type) {
        violations.push(`lean theoremSignature ${expected.name} mismatch`);
      }
    }
  }
  if (!Array.isArray(invariants.sources) || invariants.sources.length !== EXPECTED_SOURCE_PATHS.length) {
    violations.push('lean sources count mismatch');
  } else {
    for (let index = 0; index < EXPECTED_SOURCE_PATHS.length; index += 1) {
      const entry = invariants.sources[index];
      const expectedPath = EXPECTED_SOURCE_PATHS[index];
      if (!keysExact(entry, ['path', 'sha256']) || entry.path !== expectedPath) {
        violations.push(`lean source ${expectedPath} mismatch`);
        continue;
      }
      if (!/^[0-9a-f]{64}$/.test(entry.sha256)) violations.push(`lean source ${expectedPath} sha256 invalid`);
      if (!fileExists(root, expectedPath)) violations.push(`lean source missing ${expectedPath}`);
      else {
        const actualDigits = lfSha256(readText(root, expectedPath));
        if (entry.sha256 !== actualDigits) violations.push(`lean source ${expectedPath} sha256 mismatch`);
      }
    }
  }
  const theoremNames = new Set((invariants.invariants ?? []).flatMap((entry) => Array.isArray(entry.theorems) ? entry.theorems : []));
  return { checks: (invariants.invariants ?? []).length, theoremCount: theoremNames.size, invariants };
}

const conformanceCache = new Map();

function conformanceBaseDigest(root) {
  const parts = CONFORMANCE_BASE_PATHS.map((relativePath) => {
    if (!fileExists(root, relativePath)) return `missing:${relativePath}`;
    return `${relativePath}:${sha256Bytes(readFileSync(join(root, relativePath)))}`;
  });
  return sha256Bytes(Buffer.from(parts.join('\n'), 'utf8'));
}

function loadConformance(root, violations) {
  const relativePath = 'guardrails/contracts/lean/conformance.json';
  if (!fileExists(root, relativePath)) {
    violations.push(`missing ${relativePath}`);
    return { conformance: null, materializedById: null, cacheKey: null };
  }
  let rawBytes;
  try {
    rawBytes = readFileSync(join(root, relativePath));
  } catch {
    violations.push(`invalid JSON ${relativePath}: unreadable`);
    return { conformance: null, materializedById: null, cacheKey: null };
  }
  const cacheKey = `${sha256Bytes(rawBytes)}:${conformanceBaseDigest(root)}`;
  const cached = conformanceCache.get(cacheKey);
  if (cached !== undefined) {
    conformanceCache.delete(cacheKey);
    conformanceCache.set(cacheKey, cached);
    return { conformance: cached.conformance, materializedById: cached.materializedById, cacheKey };
  }
  let conformance;
  try {
    conformance = parseStrictJson(rawBytes.toString('utf8'), relativePath, { errorLabel: 'lean contract invalid JSON' });
  } catch (error) {
    violations.push(`invalid JSON ${relativePath}: ${error instanceof Error ? error.message : String(error)}`);
    return { conformance: null, materializedById: null, cacheKey: null };
  }
  return { conformance, materializedById: null, cacheKey };
}

function validateConformanceIdentity(entry, ids, previousId, families, violations) {
  if (typeof entry.id !== 'string' || entry.id === '') violations.push('conformance case id invalid');
  else if (ids.has(entry.id)) violations.push(`conformance duplicate id ${entry.id}`);
  else {
    ids.add(entry.id);
    if (previousId !== null && previousId >= entry.id) violations.push(`conformance cases not strictly sorted at ${entry.id}`);
    previousId = entry.id;
  }
  if (!REQUIRED_FAMILIES.includes(entry.family)) violations.push(`conformance case ${entry.id} unknown family ${entry.family}`);
  else families.add(entry.family);
  if (!REQUIRED_KINDS.has(entry.kind)) violations.push(`conformance case ${entry.id} unknown kind ${entry.kind}`);
  if (entry.agreement !== 'shared' && entry.agreement !== 'lean-only') violations.push(`conformance case ${entry.id} invalid agreement ${String(entry.agreement)}`);
  const leanOnlyClause = NORMALIZATION_FAMILIES.has(entry.family) || LEAN_ONLY_MUTATIONS.has(entry.mutation) || entry.kind === 'serialization-runtime';
  if (entry.agreement === 'shared' && leanOnlyClause) violations.push(`conformance case ${entry.id} lean-only clause marked shared`);
  if (entry.agreement === 'lean-only' && !leanOnlyClause) violations.push(`conformance case ${entry.id} shared clause marked lean-only`);
  return previousId;
}

function validateConformanceBase(entry, violations) {
  if (entry.kind === 'canonical-json') {
    if (entry.base !== null) violations.push(`conformance case ${entry.id} canonical-json base must be null`);
    if (typeof entry.mutation !== 'string' || !Object.hasOwn(CONFORMANCE_CANONICAL_MUTATIONS, entry.mutation)) {
      violations.push(`conformance case ${entry.id} canonical-json mutation invalid`);
    }
    return;
  }
  if (typeof entry.base !== 'string' || !CONFORMANCE_BASE_PATHS.includes(entry.base)) {
    violations.push(`conformance case ${entry.id} base invalid`);
  }
  if (entry.mutation !== null && (typeof entry.mutation !== 'string' || !Object.hasOwn(CONFORMANCE_MUTATIONS, entry.mutation))) {
    violations.push(`conformance case ${entry.id} mutation invalid`);
  }
}

function validateConformanceMaterialization(root, entry, baseCache, materializedById, violations) {
  if (typeof entry.inputText !== 'string') {
    violations.push(`conformance case ${entry.id} inputText invalid`);
    return;
  }
  if (typeof entry.base !== 'string' && entry.base !== null) return;
  try {
    let materialized = materializedById.get(entry.id);
    if (materialized === undefined) {
      materialized = materializeConformanceCase(entry.base, entry.mutation, root, baseCache);
      materializedById.set(entry.id, materialized);
    }
    if (entry.inputText !== materialized) violations.push(`conformance case ${entry.id} inputText does not match materialization`);
  } catch (error) {
    violations.push(`conformance case ${entry.id} materialization failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function validateConformanceOutcome(entry, violations) {
  if (entry.expected !== 'accept' && entry.expected !== 'reject') violations.push(`conformance case ${entry.id} expected outcome invalid`);
  else if (entry.expected === 'accept') {
    if (entry.expectedCode !== null) violations.push(`conformance case ${entry.id} accepted case must have null expectedCode`);
  } else if (typeof entry.expectedCode !== 'string' || !REQUIRED_CODES.has(entry.expectedCode)) {
    violations.push(`conformance case ${entry.id} expectedCode invalid`);
  }
}

function validateConformance(root, thresholds, violations) {
  const loaded = loadConformance(root, violations);
  const conformance = loaded.conformance;
  if (conformance === null) return;
  if (!keysExact(conformance, ['version', 'cases']) || conformance.version !== 1 || !Array.isArray(conformance.cases)) {
    violations.push('lean conformance schema mismatch');
    return;
  }
  const families = new Set();
  const ids = new Set();
  const baseCache = new Map();
  const materializedById = loaded.materializedById ?? new Map();
  let previousId = null;
  for (const entry of conformance.cases) {
    if (!keysExact(entry, REQUIRED_CASE_KEYS)) {
      violations.push(`conformance case ${String(entry?.id)} schema mismatch`);
      continue;
    }
    previousId = validateConformanceIdentity(entry, ids, previousId, families, violations);
    validateConformanceBase(entry, violations);
    validateConformanceMaterialization(root, entry, baseCache, materializedById, violations);
    validateConformanceOutcome(entry, violations);
  }
  for (const family of REQUIRED_FAMILIES) {
    if (!families.has(family)) violations.push(`conformance missing required family ${family}`);
  }
  if (conformance.cases.length < thresholds.minConformanceCases) {
    violations.push(`conformance cases ${conformance.cases.length} below floor ${thresholds.minConformanceCases}`);
  }
  if (families.size < thresholds.minConformanceFamilies) {
    violations.push(`conformance families ${families.size} below floor ${thresholds.minConformanceFamilies}`);
  }
  if (loaded.cacheKey !== null && loaded.materializedById === null) {
    conformanceCache.set(loaded.cacheKey, { conformance, materializedById });
    while (conformanceCache.size > 2) conformanceCache.delete(conformanceCache.keys().next().value);
  }
  return conformance;
}

function validateBaseRatchet(root, baseRef, invariants, conformance, violations) {
  if (typeof baseRef !== 'string' || baseRef === '') return;
  if (!gitRefExists(root, baseRef)) { violations.push(`base ref ${baseRef} is not available`); return; }
  const baseInvariantsText = gitFileAt(root, baseRef, 'guardrails/contracts/lean/invariants.json');
  if (baseInvariantsText !== null) {
    try {
      const previous = parseStrictJson(normalizeLf(baseInvariantsText), 'base invariants.json', { errorLabel: 'base lean invariants invalid JSON' });
      if (invariants !== null && typeof invariants === 'object' && !Array.isArray(invariants)) {
        if (Array.isArray(invariants.invariants)) {
          for (const previousInvariant of previous.invariants ?? []) {
            const current = invariants.invariants.find((entry) => entry.id === previousInvariant.id);
            if (current === undefined) violations.push(`lean invariant ${previousInvariant.id} removed against base`);
            else if (!deepEqual(current, previousInvariant)) violations.push(`lean invariant ${previousInvariant.id} changed against base`);
          }
        }
        if (Array.isArray(invariants.theoremSignatures)) {
          for (const previousSignature of previous.theoremSignatures ?? []) {
            const current = invariants.theoremSignatures.find((entry) => entry.name === previousSignature.name);
            if (current === undefined) violations.push(`lean theoremSignature ${previousSignature.name} removed against base`);
            else if (current.type !== previousSignature.type) violations.push(`lean theoremSignature ${previousSignature.name} changed against base`);
          }
        }
        if (Array.isArray(invariants.sources)) {
          for (const previousSource of previous.sources ?? []) {
            const current = invariants.sources.find((entry) => entry.path === previousSource.path);
            if (current === undefined) violations.push(`lean source ${previousSource.path} removed against base`);
            else if (current.sha256 !== previousSource.sha256) violations.push(`lean source ${previousSource.path} hash changed against base`);
          }
        }
      }
    } catch {
      violations.push('base lean invariants invalid JSON');
    }
  }
  const basePinText = gitFileAt(root, baseRef, 'guardrails/lean/pin.json');
  if (basePinText !== null && fileExists(root, 'guardrails/lean/pin.json')) {
    try {
      const previousPin = parseStrictJson(normalizeLf(basePinText), 'base pin.json', { errorLabel: 'base lean pin invalid JSON' });
      const currentPin = parseStrictJson(readText(root, 'guardrails/lean/pin.json'), 'pin.json', { errorLabel: 'lean pin invalid JSON' });
      for (const field of ['version', 'tag', 'commit', 'urlBase']) {
        if (previousPin[field] !== currentPin[field]) violations.push(`lean pin ${field} changed against base`);
      }
      for (const [platform, previousArchive] of Object.entries(previousPin.archives ?? {})) {
        const currentArchive = currentPin.archives?.[platform];
        if (currentArchive === undefined) violations.push(`lean pin archive ${platform} removed against base`);
        else if (currentArchive.name !== previousArchive.name || currentArchive.sha256 !== previousArchive.sha256) {
          violations.push(`lean pin archive ${platform} changed against base`);
        }
      }
    } catch {
      violations.push('base lean pin invalid JSON');
    }
  }
  const baseConformanceText = gitFileAt(root, baseRef, 'guardrails/contracts/lean/conformance.json');
  if (baseConformanceText !== null && conformance !== null) {
    try {
      const previous = parseStrictJson(normalizeLf(baseConformanceText), 'base conformance.json', { errorLabel: 'base lean conformance invalid JSON' });
      const currentById = new Map((conformance.cases ?? []).map((entry) => [entry.id, entry]));
      for (const previousCase of previous.cases ?? []) {
        const current = currentById.get(previousCase.id);
        if (current === undefined) {
          violations.push(`conformance case ${previousCase.id} removed against base`);
          continue;
        }
        for (const field of ['family', 'kind', 'agreement', 'expected', 'expectedCode', 'base', 'mutation']) {
          if (!deepEqual(current[field], previousCase[field])) violations.push(`conformance case ${previousCase.id} changed ${field} against base`);
        }
        if (typeof previousCase.inputText === 'string' && typeof current.inputText === 'string') {
          if (lfSha256(current.inputText) !== lfSha256(previousCase.inputText)) {
            violations.push(`conformance case ${previousCase.id} changed inputText against base`);
          }
        }
      }
    } catch {
      violations.push('base lean conformance invalid JSON');
    }
  }
}

export function checkLean(root = ROOT, options = {}) {
  const violations = [];
  validateLeanTree(root, violations);
  const thresholds = validateThresholds(root, violations);
  const invariantsResult = validateInvariants(root, violations);
  const conformance = thresholds === null ? null : validateConformance(root, thresholds, violations);
  validateBaseRatchet(root, options.baseRef ?? '', invariantsResult.invariants, conformance, violations);
  if (thresholds !== null) {
    if (invariantsResult.checks < thresholds.minInvariants) violations.push(`lean invariants ${invariantsResult.checks} below floor ${thresholds.minInvariants}`);
    if (invariantsResult.theoremCount < thresholds.minTheorems) violations.push(`lean theorems ${invariantsResult.theoremCount} below floor ${thresholds.minTheorems}`);
  }
  return { violations: [...new Set(violations)].sort(), invariants: invariantsResult.checks, theorems: invariantsResult.theoremCount };
}

cliMain(import.meta.url, (args) => {
  const options = {};
  if (args.includes('--base-ref')) options.baseRef = args[args.indexOf('--base-ref') + 1] ?? '';
  else if (process.env.GUARDRAILS_BASE_REF !== undefined) options.baseRef = process.env.GUARDRAILS_BASE_REF;
  const result = checkLean(ROOT, options);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-lean', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`lean: ${result.invariants} invariants, ${result.theorems} theorems valid\n`);
  return 0;
});
