import { validateMachine } from './statechart.mjs';

const OPERATOR_BY_INVARIANT = new Map([
  ['absent-no-project', 'AbsentNoProject'],
  ['closed-no-cpg', 'ClosedNoCpg'],
  ['open-active-cpg', 'OpenActiveCpg']
]);

const ACTIVE_BY_ACTION = new Map([
  ['create', 'FALSE'],
  ['open', 'TRUE'],
  ['close', 'FALSE'],
  ['delete', 'FALSE']
]);

const EXTRA_OPERATORS = new Map([
  ['NoActiveWithoutProject', '(active = TRUE) => (state /= "absent")'],
  ['ClosedImpliesInactive', '(state = "closed") => (active = FALSE)']
]);

function tlaString(value) {
  return JSON.stringify(String(value));
}

function transitionOperator(index, transition) {
  return [
    `T${index} ==`,
    `    /\\ state = ${tlaString(transition.from)}`,
    `    /\\ state' = ${tlaString(transition.to)}`,
    `    /\\ active' = ${ACTIVE_BY_ACTION.get(transition.action)}`,
    `    /\\ turn /= "free"`,
    `    /\\ UNCHANGED turn`
  ].join('\n');
}

function invariantOperators(machine) {
  const stateInvariants = [...new Set(machine.states.map((state) => state.invariant))];
  const operatorNames = stateInvariants.map((invariant) => OPERATOR_BY_INVARIANT.get(invariant));
  for (const [name] of EXTRA_OPERATORS) operatorNames.push(name);
  const operators = stateInvariants
    .map((invariant) => {
      const name = OPERATOR_BY_INVARIANT.get(invariant);
      const condition =
        invariant === 'absent-no-project'
          ? '(state = "absent") => (active = FALSE)'
          : invariant === 'closed-no-cpg'
            ? '(state = "closed") => (active = FALSE)'
            : '(state = "open") => (active = TRUE)';
      return `${name} == ${condition}`;
    })
    .concat([...EXTRA_OPERATORS].map(([name, condition]) => `${name} == ${condition}`));
  return { operatorNames, operators };
}

function buildTla(machine, transitions, transitionRefs, operators) {
  const states = machine.states.map((state) => tlaString(state.id)).join(', ');
  const events = machine.events.map((event) => tlaString(event.id)).join(', ');
  const rejected = machine.rejected.map((entry) => `<<${tlaString(entry.event)}, ${tlaString(entry.from)}>>`).join(', ');
  return [
    '---- MODULE WorkspaceLifecycle ----',
    'EXTENDS Naturals, TLC',
    '',
    'Clients == {"c1", "c2"}',
    `States == {${states}}`,
    `Events == {${events}}`,
    `Rejected == {${rejected}}`,
    '',
    'VARIABLES state, active, turn',
    'vars == <<state, active, turn>>',
    '',
    'Init ==',
    `    /\\ state = ${tlaString(machine.initial)}`,
    '    /\\ active = FALSE',
    '    /\\ turn = "free"',
    '',
    'Acquire(c) ==',
    '    /\\ c \\in Clients',
    '    /\\ turn = "free"',
    "    /\\ turn' = c",
    '    /\\ UNCHANGED <<state, active>>',
    '',
    'Release(c) ==',
    '    /\\ c \\in Clients',
    '    /\\ turn = c',
    '    /\\ turn\' = "free"',
    '    /\\ UNCHANGED <<state, active>>',
    '',
    transitions,
    '',
    'Next ==',
    '    \\/ (\\E c \\in Clients: Acquire(c))',
    '    \\/ (\\E c \\in Clients: Release(c))',
    transitionRefs,
    '',
    'Spec == Init /\\ [][Next]_vars',
    '',
    'TypeOK ==',
    '    /\\ state \\in States',
    '    /\\ active \\in BOOLEAN',
    '    /\\ turn \\in ({"free"} \\cup Clients)',
    '',
    ...operators,
    '',
    '===='
  ].join('\n') + '\n';
}

function buildCfg(operatorNames) {
  return [
    'SPECIFICATION Spec',
    'INVARIANT TypeOK',
    ...operatorNames.map((name) => `INVARIANT ${name}`),
    'CHECK_DEADLOCK FALSE',
    ''
  ].join('\n');
}

export function generateModel(machine) {
  const violations = validateMachine(machine);
  if (violations.length > 0) throw new Error(`invalid statechart machine: ${violations.join('; ')}`);
  const transitions = machine.transitions.map((transition, index) => transitionOperator(index, transition)).join('\n\n');
  const transitionRefs = machine.transitions.map((_, index) => `    \\/ T${index}`).join('\n');
  const { operatorNames, operators } = invariantOperators(machine);
  return {
    tla: buildTla(machine, transitions, transitionRefs, operators),
    cfg: buildCfg(operatorNames),
    operatorNames
  };
}

export function modelOperatorNames(machine) {
  const generated = generateModel(machine);
  const transitionNames = machine.transitions.map((_, index) => `T${index}`);
  return ['Init', 'Acquire', 'Release', ...transitionNames, 'TypeOK', ...generated.operatorNames];
}
