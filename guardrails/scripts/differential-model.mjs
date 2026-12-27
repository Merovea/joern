import { canonicalJson, readJson, readText, ROOT } from './lib.mjs';
import { generateModel, modelOperatorNames } from './model-template.mjs';
import { MAX_MODEL_STATES, modelProjection, sha256Canonical } from './differential-support.mjs';

const STATE_VARIABLES = ['active', 'state', 'turn'];
const SKIPPED_OPERATORS = new Set(['vars', 'Next', 'Spec', 'Events', 'Rejected']);
const TLA_PATH = 'guardrails/model/WorkspaceLifecycle.tla';
const CFG_PATH = 'guardrails/model/WorkspaceLifecycle.cfg';

function tokenize(text) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '"') {
      let value = '';
      index += 1;
      while (index < text.length && text[index] !== '"') {
        if (text[index] === '\\' && index + 1 < text.length) {
          value += text[index + 1];
          index += 2;
        } else {
          value += text[index];
          index += 1;
        }
      }
      if (text[index] !== '"') throw new Error('unterminated string');
      tokens.push({ type: 'string', value });
      index += 1;
      continue;
    }
    const two = text.slice(index, index + 2);
    if (two === '=>' || two === '/\\' || two === '\\/' || two === '/=' || two === '<<' || two === '>>') {
      tokens.push({ type: 'symbol', value: two });
      index += 2;
      continue;
    }
    const four = text.slice(index, index + 4);
    if (four === String.raw`\cup`) {
      tokens.push({ type: 'symbol', value: four });
      index += 4;
      continue;
    }
    const three = text.slice(index, index + 3);
    if (three === '\\in') {
      tokens.push({ type: 'symbol', value: three });
      index += 3;
      continue;
    }
    if (char === '\\' && text.slice(index, index + 2) === '\\E') {
      tokens.push({ type: 'symbol', value: '\\E' });
      index += 2;
      continue;
    }
    if ('(),{}:='.includes(char)) {
      tokens.push({ type: 'symbol', value: char });
      index += 1;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_']*/.exec(text.slice(index));
    if (word !== null) {
      tokens.push({ type: 'word', value: word[0] });
      index += word[0].length;
      continue;
    }
    throw new Error(`unsupported token ${char}`);
  }
  return tokens;
}

function peekToken(state) {
  return state.tokens[state.position];
}

function takeToken(state) {
  const token = state.tokens[state.position];
  state.position += 1;
  return token;
}

function expectToken(state, value) {
  const token = peekToken(state);
  if (token === undefined || token.type !== 'symbol' || token.value !== value) throw new Error(`expected ${value}`);
  state.position += 1;
  return token;
}

function parsePrimaryNode(state) {
  const token = takeToken(state);
  if (token === undefined) throw new Error('unexpected end of expression');
  if (token.type === 'string') return { type: 'literal', value: token.value };
  if (token.type === 'word') {
    if (token.value === 'TRUE') return { type: 'literal', value: true };
    if (token.value === 'FALSE') return { type: 'literal', value: false };
    if (token.value === 'UNCHANGED') return { type: 'unchanged', target: parsePrimaryNode(state) };
    return { type: 'variable', name: token.value };
  }
  if (token.type === 'symbol' && token.value === '(') {
    const value = parseExpressionNode(state);
    expectToken(state, ')');
    return value;
  }
  if (token.type === 'symbol' && token.value === '{') return parseDelimitedNode(state, '}', 'set', 'expected set separator');
  if (token.type === 'symbol' && token.value === '<<') return parseDelimitedNode(state, '>>', 'tuple', 'expected tuple separator');
  if (token.type === 'symbol' && token.value === '\\E') {
    const variable = takeToken(state);
    if (variable?.type !== 'word') throw new Error('expected quantifier variable');
    const membership = takeToken(state);
    if (membership?.type !== 'symbol' || membership.value !== '\\in') throw new Error('expected quantifier membership');
    const set = parseUnionNode(state);
    expectToken(state, ':');
    return { type: 'exists', variable: variable.value, set, body: parseExpressionNode(state) };
  }
  throw new Error(`unsupported token ${token.value}`);
}

function parseDelimitedNode(state, closing, type, separatorMessage) {
  const items = [];
  if (peekToken(state)?.type === 'symbol' && peekToken(state).value === closing) {
    takeToken(state);
    return { type, items };
  }
  for (;;) {
    items.push(parseExpressionNode(state));
    const next = takeToken(state);
    if (next?.type === 'symbol' && next.value === closing) break;
    if (next?.type !== 'symbol' || next.value !== ',') throw new Error(separatorMessage);
  }
  return { type, items };
}

function parseUnionNode(state) {
  let left = parsePrimaryNode(state);
  while (peekToken(state)?.type === 'symbol' && peekToken(state).value === '\\cup') {
    takeToken(state);
    left = { type: 'binary', operator: '\\cup', left, right: parsePrimaryNode(state) };
  }
  return left;
}

function parseCompareNode(state) {
  let left = parseUnionNode(state);
  while (peekToken(state)?.type === 'symbol' && ['=', '/=', '\\in'].includes(peekToken(state).value)) {
    const operator = takeToken(state).value;
    left = { type: 'binary', operator, left, right: parseUnionNode(state) };
  }
  return left;
}

function parseAndNode(state) {
  let left = parseCompareNode(state);
  while (peekToken(state)?.type === 'symbol' && peekToken(state).value === '/\\') {
    takeToken(state);
    left = { type: 'binary', operator: '/\\', left, right: parseCompareNode(state) };
  }
  return left;
}

function parseOrNode(state) {
  let left = parseAndNode(state);
  while (peekToken(state)?.type === 'symbol' && peekToken(state).value === '\\/') {
    takeToken(state);
    left = { type: 'binary', operator: '\\/', left, right: parseAndNode(state) };
  }
  return left;
}

function parseExpressionNode(state) {
  let left = parseOrNode(state);
  while (peekToken(state)?.type === 'symbol' && peekToken(state).value === '=>') {
    takeToken(state);
    left = { type: 'binary', operator: '=>', left, right: parseExpressionNode(state) };
  }
  return left;
}

function parseExpression(text) {
  const state = { tokens: tokenize(text), position: 0 };
  const value = parseExpressionNode(state);
  if (state.position !== state.tokens.length) throw new Error(`unexpected token ${state.tokens[state.position].value}`);
  return value;
}

function parseOperatorDefinitions(tlaText) {
  const definitions = new Map();
  const lines = tlaText.split(/\r?\n/);
  let current = null;
  const flush = () => {
    if (current !== null) definitions.set(current.name, current);
    current = null;
  };
  for (const line of lines) {
    const header = /^([A-Za-z][A-Za-z0-9_]*)(?:\(([A-Za-z][A-Za-z0-9_]*)\))?\s*==(?:\s*(.*))?$/.exec(line);
    if (header !== null) {
      flush();
      current = { name: header[1], params: header[2] === undefined ? [] : [header[2]], bodyLines: [] };
      if (header[3] !== undefined && header[3].trim() !== '') current.bodyLines.push(header[3].trim());
      continue;
    }
    if (/^\s+\S/.test(line) && current !== null) {
      const trimmed = line.trim();
      if (trimmed !== '' && !trimmed.startsWith('----')) current.bodyLines.push(trimmed);
      continue;
    }
    flush();
  }
  flush();
  return definitions;
}

function readVariables(tlaText) {
  const match = /^VARIABLES\s+(.+)$/m.exec(tlaText);
  if (match === null) return null;
  return match[1].split(',').map((value) => value.trim()).filter(Boolean);
}

function parseCfgInvariants(cfgText) {
  const names = [];
  for (const line of cfgText.split(/\r?\n/)) {
    const match = /^\s*INVARIANT\s+([A-Za-z][A-Za-z0-9_]*)\s*$/.exec(line);
    if (match !== null && !names.includes(match[1])) names.push(match[1]);
  }
  return names.sort();
}

function evaluateNode(node, env, aliases) {
  if (node.type === 'literal') return node.value;
  if (node.type === 'set') return node.items.map((item) => evaluateNode(item, env, aliases));
  if (node.type === 'tuple') return { tuple: node.items.map((item) => evaluateNode(item, env, aliases)) };
  if (node.type === 'variable') {
    if (Object.hasOwn(env, node.name)) return env[node.name];
    if (node.name === 'BOOLEAN') return [false, true];
    if (aliases.has(node.name)) return evaluateNode(aliases.get(node.name), {}, aliases);
    throw new Error(`unknown identifier ${node.name}`);
  }
  if (node.type === 'exists') {
    const values = evaluateNode(node.set, env, aliases);
    if (!Array.isArray(values)) throw new Error('quantifier domain is not a set');
    return values.some((value) => evaluateNode(node.body, { ...env, [node.variable]: value }, aliases));
  }
  if (node.type === 'binary') {
    if (node.operator === '/\\') return Boolean(evaluateNode(node.left, env, aliases)) && Boolean(evaluateNode(node.right, env, aliases));
    if (node.operator === '\\/') return Boolean(evaluateNode(node.left, env, aliases)) || Boolean(evaluateNode(node.right, env, aliases));
    if (node.operator === '=>') return !evaluateNode(node.left, env, aliases) || Boolean(evaluateNode(node.right, env, aliases));
    if (node.operator === '\\cup') {
      const left = evaluateNode(node.left, env, aliases);
      const right = evaluateNode(node.right, env, aliases);
      if (!Array.isArray(left) || !Array.isArray(right)) throw new Error('set union operands are not sets');
      return [...left, ...right].filter((value, index, values) => values.indexOf(value) === index);
    }
    if (node.operator === '=') return canonicalJson(evaluateNode(node.left, env, aliases)) === canonicalJson(evaluateNode(node.right, env, aliases));
    if (node.operator === '/=') return canonicalJson(evaluateNode(node.left, env, aliases)) !== canonicalJson(evaluateNode(node.right, env, aliases));
    if (node.operator === '\\in') {
      const value = evaluateNode(node.left, env, aliases);
      const set = evaluateNode(node.right, env, aliases);
      if (!Array.isArray(set)) throw new Error('membership domain is not a set');
      return set.some((entry) => canonicalJson(entry) === canonicalJson(value));
    }
    throw new Error(`unsupported operator ${node.operator}`);
  }
  throw new Error(`unsupported expression ${node.type}`);
}

function splitActionClauses(bodyLines) {
  const clauses = [];
  for (const line of bodyLines) {
    if (!line.startsWith('/\\')) throw new Error('unsupported action body');
    const withoutPrefix = line.slice(2).trim();
    if (withoutPrefix === '' || withoutPrefix.includes('\\/') || withoutPrefix.includes('/\\')) throw new Error('unsupported action conjunction');
    clauses.push(parseExpression(withoutPrefix));
  }
  return clauses;
}

function variableNamesFromUnchanged(target) {
  if (target.type === 'variable') return [target.name];
  if (target.type === 'tuple') return target.items.map((item) => {
    if (item.type !== 'variable') throw new Error('unsupported UNCHANGED target');
    return item.name;
  });
  throw new Error('unsupported UNCHANGED target');
}

function buildActionDefinition(definition, stateVariables) {
  if (definition.params.length > 1) throw new Error('unsupported action arity');
  const clauses = splitActionClauses(definition.bodyLines);
  const guards = [];
  const assignments = new Map();
  const unchanged = new Set();
  for (const clause of clauses) {
    if (clause.type === 'unchanged') {
      for (const variable of variableNamesFromUnchanged(clause.target)) {
        if (!stateVariables.includes(variable)) throw new Error(`unsupported unchanged variable ${variable}`);
        unchanged.add(variable);
      }
      continue;
    }
    if (clause.type === 'binary' && clause.operator === '=' && clause.left.type === 'variable' && clause.left.name.endsWith("'")) {
      const variable = clause.left.name.slice(0, -1);
      if (!stateVariables.includes(variable)) throw new Error(`unsupported primed variable ${variable}`);
      if (assignments.has(variable)) throw new Error(`duplicate assignment ${variable}`);
      assignments.set(variable, clause.right);
      continue;
    }
    guards.push(clause);
  }
  if (assignments.size === 0 && unchanged.size === 0) throw new Error('action has no assignments');
  return {
    name: definition.name,
    param: definition.params[0] ?? null,
    guards,
    assignments,
    unchanged
  };
}

function buildInitDefinition(definition) {
  const clauses = splitActionClauses(definition.bodyLines);
  const assignments = new Map();
  for (const clause of clauses) {
    if (clause.type !== 'binary' || clause.operator !== '=' || clause.left.type !== 'variable') throw new Error('unsupported Init clause');
    const variable = clause.left.name;
    if (assignments.has(variable)) throw new Error(`duplicate Init assignment ${variable}`);
    assignments.set(variable, clause.right);
  }
  return assignments;
}

function operatorAliases(definitions) {
  const aliases = new Map();
  for (const name of ['Clients', 'States']) {
    const definition = definitions.get(name);
    if (definition === undefined) throw new Error(`missing alias ${name}`);
    if (definition.params.length > 0 || definition.bodyLines.length === 0) throw new Error(`unsupported alias ${name}`);
    aliases.set(name, parseExpression(definition.bodyLines.join(' ')));
  }
  return aliases;
}

function parseOperatorExpression(definition) {
  const parts = definition.bodyLines.map((line) => {
    if (line.startsWith('/\\')) return line.slice(2).trim();
    if (line.startsWith('\\/')) throw new Error('unsupported disjunction');
    return line;
  });
  if (parts.length === 0) throw new Error('empty operator body');
  return parseExpression(parts.join(' /\\ '));
}

function initializeStates(initDefinition, stateVariables, aliases) {
  const initAssignments = buildInitDefinition(initDefinition);
  const initial = {};
  for (const variable of stateVariables) {
    if (!initAssignments.has(variable)) throw new Error(`missing Init assignment ${variable}`);
    const value = evaluateNode(initAssignments.get(variable), {}, aliases);
    if (typeof value !== 'string' && typeof value !== 'boolean') throw new Error('unsupported Init value');
    initial[variable] = value;
  }
  return initial;
}

function actionBindings(action, env, aliases) {
  if (action.param === null) return [{}];
  const domainNode = aliases.get('Clients');
  const values = evaluateNode(domainNode, {}, aliases);
  if (!Array.isArray(values) || values.length === 0) throw new Error('action parameter domain invalid');
  return values.map((value) => ({ [action.param]: value }));
}

function applyAction(action, currentState, binding, stateVariables, aliases) {
  const env = { ...currentState, ...binding };
  for (const guard of action.guards) {
    if (!evaluateNode(guard, env, aliases)) return null;
  }
  const next = {};
  for (const variable of stateVariables) {
    if (action.assignments.has(variable)) {
      next[variable] = evaluateNode(action.assignments.get(variable), env, aliases);
    } else if (action.unchanged.has(variable)) {
      next[variable] = currentState[variable];
    } else {
      throw new Error(`action ${action.name} leaves variable ${variable} unconstrained`);
    }
  }
  return next;
}

function stateKey(state) {
  return canonicalJson({ active: state.active, state: state.state, turn: state.turn });
}

function modelViolationResult(violations, corpusDigest) {
  return { violations, statesGenerated: 0, distinctStates: 0, statesDigest: null, invariants: [], operators: [], invariantFailures: [], corpusDigest };
}

function parseModelInputs(root) {
  const violations = [];
  let machine;
  try {
    machine = readJson(root, 'guardrails/statecharts/workspace-project.json');
  } catch {
    violations.push('differential model machine invalid');
    return { violations };
  }
  let generated;
  try {
    generated = generateModel(machine);
  } catch {
    violations.push('differential model machine invalid');
    return { violations };
  }
  let tlaText;
  let cfgText;
  try {
    tlaText = readText(root, TLA_PATH);
  } catch {
    violations.push(`differential model template drift ${TLA_PATH}`);
  }
  try {
    cfgText = readText(root, CFG_PATH);
  } catch {
    violations.push(`differential model template drift ${CFG_PATH}`);
  }
  if (tlaText !== undefined && tlaText !== generated.tla) violations.push(`differential model template drift ${TLA_PATH}`);
  if (cfgText !== undefined && cfgText !== generated.cfg) violations.push(`differential model template drift ${CFG_PATH}`);
  if (tlaText === undefined || cfgText === undefined) return { violations, machine };
  return { violations, machine, generated, tlaText, cfgText };
}

function buildInvariantNodes(definitions, invariantNames) {
  const invariants = new Map();
  for (const name of invariantNames) {
    const definition = definitions.get(name);
    if (definition === undefined || definition.params.length > 0 || definition.bodyLines.length === 0) throw new Error(`missing invariant ${name}`);
    invariants.set(name, parseOperatorExpression(definition));
  }
  return invariants;
}

function buildActions(definitions, expectedOperators, invariants, variables) {
  const actions = [];
  for (const name of expectedOperators) {
    if (name === 'Init' || name === 'TypeOK' || invariants.has(name)) continue;
    const definition = definitions.get(name);
    if (definition === undefined) throw new Error(`missing action ${name}`);
    actions.push(buildActionDefinition(definition, variables));
  }
  for (const name of expectedOperators) {
    if (name === 'Init' || name === 'TypeOK' || invariants.has(name) || actions.some((action) => action.name === name)) continue;
    throw new Error(`missing operator ${name}`);
  }
  return actions;
}

function verifyDefinitions(definitions, expectedOperators, aliases, actions) {
  for (const name of definitions.keys()) {
    if (name === 'Init' || expectedOperators.includes(name) || aliases.has(name) || SKIPPED_OPERATORS.has(name)) continue;
    throw new Error(`unsupported operator ${name}`);
  }
  if (actions.length === 0) throw new Error('no action operators');
}

function exploreModel(initial, actions, invariants, invariantNames, expectedOperators, variables, aliases, violations) {
  const counts = new Map(expectedOperators.map((name) => [name, 0]));
  counts.set('Init', 1);
  const seen = new Map([[stateKey(initial), initial]]);
  const queue = [initial];
  let transitions = 0;
  const invariantPassed = new Map(invariantNames.map((name) => [name, true]));
  const failures = [];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    for (const name of invariantNames) {
      const passed = Boolean(evaluateNode(invariants.get(name), current, aliases));
      counts.set(name, (counts.get(name) ?? 0) + 1);
      if (!passed) {
        invariantPassed.set(name, false);
        failures.push(`differential model invariant ${name} failed at ${stateKey(current)}`);
      }
    }
    for (const action of actions) {
      for (const binding of actionBindings(action, current, aliases)) {
        counts.set(action.name, (counts.get(action.name) ?? 0) + 1);
        const next = applyAction(action, current, binding, variables, aliases);
        if (next === null) continue;
        transitions += 1;
        const key = stateKey(next);
        if (seen.has(key)) continue;
        if (seen.size >= MAX_MODEL_STATES) {
          violations.push('differential model state limit exceeded');
          return { counts, seen, failures, invariantPassed, transitions };
        }
        seen.set(key, next);
        queue.push(next);
      }
    }
  }
  return { counts, seen, failures, invariantPassed, transitions };
}

function evaluateReachableStates(definitions, tlaText, cfgText, machine) {
  const violations = [];
  const variables = readVariables(tlaText);
  if (variables === null || JSON.stringify([...variables].sort()) !== JSON.stringify(STATE_VARIABLES)) {
    violations.push('differential model machine invalid');
    return { violations };
  }
  const aliases = operatorAliases(definitions);
  const invariantNames = parseCfgInvariants(cfgText);
  const expectedOperators = [...modelOperatorNames(machine)].sort();
  const invariants = buildInvariantNodes(definitions, invariantNames);
  const initDefinition = definitions.get('Init');
  if (initDefinition === undefined) throw new Error('missing Init');
  const initial = initializeStates(initDefinition, variables, aliases);
  const actions = buildActions(definitions, expectedOperators, invariants, variables);
  verifyDefinitions(definitions, expectedOperators, aliases, actions);
  const explored = exploreModel(initial, actions, invariants, invariantNames, expectedOperators, variables, aliases, violations);
  const states = [...explored.seen.values()];
  return {
    violations: [...violations, ...explored.failures],
    statesGenerated: explored.transitions + 1,
    distinctStates: explored.seen.size,
    states,
    invariants: invariantNames.map((name) => ({ name, passed: explored.invariantPassed.get(name), checkedStates: explored.seen.size })),
    operators: expectedOperators.map((name) => ({ name, evaluated: (explored.counts.get(name) ?? 0) > 0, count: explored.counts.get(name) ?? 0 })),
    invariantFailures: explored.failures
  };
}

export function exhaustiveModelCheck(root = ROOT) {
  const parsed = parseModelInputs(root);
  const digest = (() => {
    try {
      return sha256Canonical(modelProjection(root));
    } catch {
      return null;
    }
  })();
  if (parsed.violations.length > 0 && (parsed.tlaText === undefined || parsed.cfgText === undefined)) {
    return modelViolationResult([...new Set(parsed.violations)].sort(), digest);
  }
  try {
    const definitions = parseOperatorDefinitions(parsed.tlaText);
    const evaluated = evaluateReachableStates(definitions, parsed.tlaText, parsed.cfgText, parsed.machine);
    if (evaluated.states === undefined) {
      const merged = [...new Set([...parsed.violations, ...evaluated.violations])].sort();
      return {
        violations: merged,
        statesGenerated: evaluated.statesGenerated,
        distinctStates: evaluated.distinctStates,
        statesDigest: null,
        invariants: evaluated.invariants,
        operators: evaluated.operators,
        invariantFailures: evaluated.invariantFailures,
        corpusDigest: digest
      };
    }
    const sortedStates = evaluated.states
      .map((state) => ({ active: state.active, state: state.state, turn: state.turn }))
      .sort((left, right) => {
        const leftText = canonicalJson(left);
        const rightText = canonicalJson(right);
        return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
      });
    const violations = [...new Set([...parsed.violations, ...evaluated.violations])].sort();
    return {
      violations,
      statesGenerated: evaluated.statesGenerated,
      distinctStates: evaluated.distinctStates,
      statesDigest: sha256Canonical(sortedStates),
      invariants: evaluated.invariants,
      operators: evaluated.operators,
      invariantFailures: evaluated.invariantFailures,
      corpusDigest: digest
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return modelViolationResult([...new Set([...parsed.violations, `differential model unsupported expression ${message}`])].sort(), digest);
  }
}

export function evaluateTlaExpression(expression, env) {
  let aliases = new Map();
  if (env.__aliases instanceof Map) aliases = env.__aliases;
  const clean = { ...env };
  delete clean.__aliases;
  return evaluateNode(parseExpression(expression), clean, aliases);
}
