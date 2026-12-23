const ACTIONS = new Set(['create', 'open', 'close', 'delete']);
const RESULTS = new Set(['some', 'none']);
const INVARIANT_IDS = ['absent-no-project', 'closed-no-cpg', 'open-active-cpg'];
const STATE_INVARIANTS = new Map([
  ['absent', 'absent-no-project'],
  ['closed', 'closed-no-cpg'],
  ['open', 'open-active-cpg']
]);

export function validateMachine(machine) {
  const violations = [];
  if (machine === null || typeof machine !== 'object' || Array.isArray(machine)) return ['machine must be an object'];
  if (machine.version !== 1) violations.push('machine version must be 1');
  if (typeof machine.id !== 'string' || machine.id === '') violations.push('machine id missing');
  const states = Array.isArray(machine.states) ? machine.states : [];
  const events = Array.isArray(machine.events) ? machine.events : [];
  const transitions = Array.isArray(machine.transitions) ? machine.transitions : [];
  const rejected = Array.isArray(machine.rejected) ? machine.rejected : [];
  if (states.length === 0) violations.push('states must be a non-empty array');
  const stateIds = new Set();
  for (const state of states) {
    if (typeof state.id !== 'string' || state.id === '' || stateIds.has(state.id)) violations.push(`invalid or duplicate state ${JSON.stringify(state.id)}`);
    stateIds.add(state.id);
    if (typeof state.terminal !== 'boolean') violations.push(`state ${state.id} terminal must be boolean`);
    if (!INVARIANT_IDS.includes(state.invariant)) violations.push(`state ${state.id} unknown invariant ${state.invariant}`);
    if (STATE_INVARIANTS.get(state.id) !== undefined && STATE_INVARIANTS.get(state.id) !== state.invariant) violations.push(`state ${state.id} invariant must be ${STATE_INVARIANTS.get(state.id)}`);
  }
  if (!stateIds.has(machine.initial)) violations.push(`initial state ${machine.initial} not in states`);
  if (!STATE_INVARIANTS.has(machine.initial)) violations.push(`initial state ${machine.initial} has no supported invariant`);
  const eventIds = new Set();
  for (const event of events) {
    if (typeof event.id !== 'string' || event.id === '' || eventIds.has(event.id)) violations.push(`invalid or duplicate event ${JSON.stringify(event.id)}`);
    eventIds.add(event.id);
    if (typeof event.description !== 'string' || event.description === '') violations.push(`event ${event.id} description missing`);
  }
  const transitionKeys = new Set();
  const usedEvents = new Set();
  for (const [index, transition] of transitions.entries()) {
    const label = `transition ${index}`;
    if (!eventIds.has(transition.event)) violations.push(`${label} unknown event ${transition.event}`);
    if (!stateIds.has(transition.from) || !stateIds.has(transition.to)) violations.push(`${label} unknown from/to state`);
    if (!ACTIONS.has(transition.action)) violations.push(`${label} unknown action ${transition.action}`);
    if (!RESULTS.has(transition.result)) violations.push(`${label} invalid result ${transition.result}`);
    const key = `${transition.event}|${transition.from}`;
    if (transitionKeys.has(key)) violations.push(`${label} duplicate event/from ${key}`);
    transitionKeys.add(key);
    usedEvents.add(transition.event);
  }
  const rejectedKeys = new Set();
  for (const entry of rejected) {
    if (!eventIds.has(entry.event) || !stateIds.has(entry.from)) violations.push(`rejected entry references unknown event/state ${entry.event}/${entry.from}`);
    if (entry.expected !== 'noop') violations.push(`rejected ${entry.event}/${entry.from} expected must be noop`);
    if (transitionKeys.has(`${entry.event}|${entry.from}`)) violations.push(`rejected ${entry.event}/${entry.from} also has a transition`);
    if (entry.from !== 'absent' || !['open', 'close'].includes(entry.event)) violations.push(`rejected ${entry.event}/${entry.from} is not a supported noop absent operation`);
    const key = `${entry.event}|${entry.from}`;
    if (rejectedKeys.has(key)) violations.push(`duplicate rejected ${key}`);
    rejectedKeys.add(key);
    usedEvents.add(entry.event);
  }
  for (const event of eventIds) if (!usedEvents.has(event)) violations.push(`event ${event} unused`);
  checkReachability(machine, stateIds, transitions, violations);
  const concurrency = machine.concurrency;
  if (concurrency === null || typeof concurrency !== 'object' || concurrency.clients !== 2 || concurrency.serialization !== 'workspace-session-mutex' || typeof concurrency.statement !== 'string' || concurrency.statement === '') violations.push('concurrency object incomplete');
  return violations;
}

function checkReachability(machine, stateIds, transitions, violations) {
  const adjacency = new Map([...stateIds].map((id) => [id, []]));
  for (const transition of transitions) {
    if (adjacency.has(transition.from) && stateIds.has(transition.to)) adjacency.get(transition.from).push(transition.to);
  }
  const seen = new Set([machine.initial]);
  const queue = [machine.initial];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  for (const id of stateIds) if (!seen.has(id)) violations.push(`state ${id} unreachable from ${machine.initial}`);
}

function shortestPathTo(machine, targetState) {
  if (targetState === machine.initial) return [];
  const queue = [[machine.initial, []]];
  const seen = new Set([machine.initial]);
  while (queue.length > 0) {
    const [state, path] = queue.shift();
    for (const [index, transition] of machine.transitions.entries()) {
      if (transition.from !== state) continue;
      const next = [...path, index];
      if (transition.to === targetState) return next;
      if (!seen.has(transition.to)) {
        seen.add(transition.to);
        queue.push([transition.to, next]);
      }
    }
  }
  return null;
}

export function buildPaths(machine) {
  const states = machine.states.map((state) => state.id);
  const paths = [];
  const keys = new Set();
  const addPath = (indices) => {
    const key = indices.join(',');
    if (keys.has(key)) return;
    keys.add(key);
    paths.push(indices.map((index) => machine.transitions[index]));
  };
  const dfs = (state, visited, indices) => {
    addPath(indices);
    if (indices.length >= states.length - 1) return;
    for (const [index, transition] of machine.transitions.entries()) {
      if (transition.from !== state || visited.has(transition.to)) continue;
      visited.add(transition.to);
      dfs(transition.to, visited, [...indices, index]);
      visited.delete(transition.to);
    }
  };
  dfs(machine.initial, new Set([machine.initial]), []);
  for (const [index, transition] of machine.transitions.entries()) {
    const prefix = shortestPathTo(machine, transition.from);
    if (prefix === null) continue;
    const full = [...prefix, index];
    const baseKey = full.join(',');
    if (!keys.has(baseKey)) {
      const events = full.map((item) => machine.transitions[item]);
      if (events.every((item) => item !== undefined)) addPath(full);
    }
  }
  return paths;
}

function initialStateOf(stateId) {
  if (stateId === 'absent') return { state: 'absent', exists: false, cpg: false, active: false };
  if (stateId === 'closed') return { state: 'closed', exists: true, cpg: false, active: false };
  if (stateId === 'open') return { state: 'open', exists: true, cpg: true, active: true };
  return { state: stateId, exists: false, cpg: false, active: false };
}

function applyAction(current, action) {
  if (action === 'create') return { next: { state: 'closed', exists: true, cpg: false, active: false }, some: true };
  if (action === 'open') {
    if (!current.exists) return { next: current, some: false };
    return { next: { state: 'open', exists: true, cpg: true, active: true }, some: true };
  }
  if (action === 'close') {
    if (!current.exists) return { next: current, some: false };
    return { next: { state: 'closed', exists: true, cpg: false, active: false }, some: true };
  }
  if (action === 'delete') return { next: { state: 'absent', exists: false, cpg: false, active: false }, some: current.exists };
  return { next: current, some: false };
}

function checkInvariant(machine, project, stateId) {
  const invariant = machine.states.find((state) => state.id === stateId)?.invariant;
  if (invariant === 'absent-no-project') return !project.exists && !project.cpg && !project.active;
  if (invariant === 'closed-no-cpg') return project.exists && !project.cpg && !project.active;
  if (invariant === 'open-active-cpg') return project.exists && project.cpg && project.active;
  return false;
}

function checkRejected(machine) {
  const violations = [];
  for (const entry of machine.rejected ?? []) {
    const start = initialStateOf(entry.from);
    const project = { ...start };
    if (entry.from === 'absent' && ['open', 'close'].includes(entry.event)) {
      const result = applyAction(project, entry.event);
      if (result.some || result.next.state !== project.state || result.next.exists !== project.exists) violations.push(`rejected ${entry.event}/${entry.from} did not noop`);
    } else {
      violations.push(`rejected ${entry.event}/${entry.from} unsupported by driver`);
    }
  }
  return violations;
}

export function evaluateStatechart(machine, readmeText = '') {
  const violations = validateMachine(machine).slice();
  if (violations.length > 0) return { violations, summary: null };
  if (!readmeText.includes(machine.concurrency.statement)) violations.push('docs/guardrails/README.md missing concurrency.statement');
  const paths = buildPaths(machine);
  const covered = new Set();
  for (const path of paths) {
    let project = initialStateOf(machine.initial);
    if (!checkInvariant(machine, project, project.state)) violations.push(`initial path violates invariant for state ${project.state}`);
    for (const transition of path) {
      covered.add(`${transition.event}|${transition.from}|${transition.to}`);
      const result = applyAction(project, transition.action);
      if (result.some !== (transition.result === 'some')) violations.push(`transition ${transition.event} ${transition.from}->${transition.to} result expected ${transition.result}`);
      project = result.next;
      if (project.state !== transition.to) violations.push(`transition ${transition.event} ${transition.from}->${transition.to} landed in ${project.state}`);
      if (!checkInvariant(machine, project, project.state)) violations.push(`transition ${transition.event} ${transition.from}->${transition.to} violated invariant ${project.state}`);
    }
  }
  for (const transition of machine.transitions) {
    const key = `${transition.event}|${transition.from}|${transition.to}`;
    if (!covered.has(key)) violations.push(`transition ${key} uncovered by paths`);
  }
  violations.push(...checkRejected(machine));
  return {
    violations,
    summary: {
      states: machine.states.length,
      transitions: machine.transitions.length,
      paths: paths.length,
      coveredTransitions: covered.size
    }
  };
}
