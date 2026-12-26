use serde_json::Value;
use std::collections::BTreeSet;

const STATES: [&str; 4] = ["absent", "staging", "published", "failed"];
const EVENTS: [&str; 5] = ["begin", "stage", "publish", "fail", "cleanup"];
const ACTIONS: [&str; 5] = ["begin", "stage", "publish", "fail", "cleanup"];
const INVARIANT_OPERATORS: [(&str, &str); 4] = [
    ("absent-no-staging", "AbsentNoStaging"),
    ("staging-unpublished", "StagingUnpublished"),
    ("published-complete", "PublishedComplete"),
    ("failed-cleaned", "FailedCleaned"),
];
const EXTRA_INVARIANTS: [(&str, &str); 2] = [
    (
        "NoPublishedWithoutStaging",
        "(state = \"published\") => (destination = TRUE)",
    ),
    (
        "ClosedStaging",
        "(staged = FALSE) => (state /= \"staging\")",
    ),
];

#[derive(Clone)]
pub struct ModelTransition {
    pub event: String,
    pub from: String,
    pub to: String,
    pub action: String,
    pub result: String,
}

#[derive(Clone)]
pub struct ModelRejected {
    pub event: String,
    pub from: String,
}

#[derive(Clone)]
pub struct ModelMachine {
    pub initial: String,
    pub states: Vec<String>,
    pub events: Vec<String>,
    pub transitions: Vec<ModelTransition>,
    pub rejected: Vec<ModelRejected>,
}

pub struct GeneratedModel {
    pub tla: String,
    pub cfg: String,
    pub operator_names: Vec<String>,
    pub invariant_operators: Vec<(String, String)>,
}

pub(crate) fn parse_object_array<'a>(
    value: &'a Value,
    key: &str,
) -> Result<&'a Vec<Value>, String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider model statechart invalid".to_string())
}

pub(crate) fn field_string(
    object: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<String, String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| "rust provider model statechart invalid".to_string())
}

pub(crate) fn parse_statechart(value: &Value) -> Result<ModelMachine, String> {
    let machine = value
        .as_object()
        .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
    if machine.get("version").and_then(Value::as_i64) != Some(1)
        || field_string(machine, "id")? != "bundle-publish"
    {
        return Err("rust provider model statechart invalid".to_string());
    }
    let initial = field_string(machine, "initial")?;
    let (states, state_ids) = parse_states(value, &initial)?;
    let (events, event_ids) = parse_events(value)?;
    let (transitions, transition_keys) = parse_transitions(value, &event_ids, &state_ids)?;
    let rejected = parse_rejected(value, &event_ids, &state_ids, &transition_keys)?;
    validate_concurrency(machine)?;
    validate_reachability(&initial, &states, &transitions)?;
    Ok(ModelMachine {
        initial,
        states,
        events,
        transitions,
        rejected,
    })
}

fn parse_states(value: &Value, initial: &str) -> Result<(Vec<String>, BTreeSet<String>), String> {
    let mut states = Vec::new();
    let mut state_ids = BTreeSet::new();
    let mut allowed_states = BTreeSet::from(["absent", "staging", "published", "failed"]);
    for state_value in parse_object_array(value, "states")? {
        let state = state_value
            .as_object()
            .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
        let id = field_string(state, "id")?;
        let invariant = field_string(state, "invariant")?;
        let expected_invariant = match id.as_str() {
            "absent" => "absent-no-staging",
            "staging" => "staging-unpublished",
            "published" => "published-complete",
            "failed" => "failed-cleaned",
            _ => "",
        };
        if expected_invariant.is_empty()
            || invariant != expected_invariant
            || !allowed_states.remove(id.as_str())
        {
            return Err("rust provider model statechart invalid".to_string());
        }
        if state.get("terminal").and_then(Value::as_bool).is_none() {
            return Err("rust provider model statechart invalid".to_string());
        }
        state_ids.insert(id.clone());
        states.push(id);
    }
    if !state_ids.contains(initial) || states.len() != STATES.len() {
        return Err("rust provider model statechart invalid".to_string());
    }
    Ok((states, state_ids))
}

fn parse_events(value: &Value) -> Result<(Vec<String>, BTreeSet<String>), String> {
    let mut events = Vec::new();
    for event_value in parse_object_array(value, "events")? {
        let event = event_value
            .as_object()
            .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
        let id = field_string(event, "id")?;
        let description = field_string(event, "description")?;
        if id.is_empty() || description.is_empty() || events.contains(&id) {
            return Err("rust provider model statechart invalid".to_string());
        }
        events.push(id);
    }
    let event_ids = events.iter().cloned().collect::<BTreeSet<_>>();
    if event_ids.len() != EVENTS.len() || !EVENTS.iter().all(|event| event_ids.contains(*event)) {
        return Err("rust provider model statechart invalid".to_string());
    }
    Ok((events, event_ids))
}

fn parse_transitions(
    value: &Value,
    event_ids: &BTreeSet<String>,
    state_ids: &BTreeSet<String>,
) -> Result<(Vec<ModelTransition>, BTreeSet<String>), String> {
    let mut transitions = Vec::new();
    let mut transition_keys = BTreeSet::new();
    let mut used_events = BTreeSet::new();
    for transition_value in parse_object_array(value, "transitions")? {
        let transition = transition_value
            .as_object()
            .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
        let event = field_string(transition, "event")?;
        let from = field_string(transition, "from")?;
        let to = field_string(transition, "to")?;
        let action = field_string(transition, "action")?;
        let result = field_string(transition, "result")?;
        if !event_ids.contains(&event)
            || !state_ids.contains(&from)
            || !state_ids.contains(&to)
            || !ACTIONS.contains(&action.as_str())
            || !["some", "none"].contains(&result.as_str())
            || !transition_keys.insert(format!("{event}|{from}"))
        {
            return Err("rust provider model statechart invalid".to_string());
        }
        used_events.insert(event.clone());
        transitions.push(ModelTransition {
            event,
            from,
            to,
            action,
            result,
        });
    }
    if !EVENTS.iter().all(|event| used_events.contains(*event)) {
        return Err("rust provider model statechart invalid".to_string());
    }
    Ok((transitions, transition_keys))
}

fn parse_rejected(
    value: &Value,
    event_ids: &BTreeSet<String>,
    state_ids: &BTreeSet<String>,
    transition_keys: &BTreeSet<String>,
) -> Result<Vec<ModelRejected>, String> {
    let mut rejected = Vec::new();
    for rejected_value in parse_object_array(value, "rejected")? {
        let entry = rejected_value
            .as_object()
            .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
        let event = field_string(entry, "event")?;
        let from = field_string(entry, "from")?;
        if field_string(entry, "expected")? != "noop"
            || !event_ids.contains(&event)
            || !state_ids.contains(&from)
            || transition_keys.contains(&format!("{event}|{from}"))
        {
            return Err("rust provider model statechart invalid".to_string());
        }
        rejected.push(ModelRejected { event, from });
    }
    Ok(rejected)
}

fn validate_concurrency(machine: &serde_json::Map<String, Value>) -> Result<(), String> {
    let concurrency = machine
        .get("concurrency")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
    if concurrency.get("clients").and_then(Value::as_i64) != Some(2)
        || concurrency.get("serialization").and_then(Value::as_str)
            != Some("provider-export-writer-mutex")
        || concurrency
            .get("statement")
            .and_then(Value::as_str)
            .is_none_or(str::is_empty)
    {
        return Err("rust provider model statechart invalid".to_string());
    }
    Ok(())
}

fn validate_reachability(
    initial: &str,
    states: &[String],
    transitions: &[ModelTransition],
) -> Result<(), String> {
    let mut seen = BTreeSet::from([initial.to_string()]);
    let mut queue = vec![initial.to_string()];
    while let Some(current) = queue.pop() {
        for transition in transitions
            .iter()
            .filter(|transition| transition.from == current)
        {
            if seen.insert(transition.to.clone()) {
                queue.push(transition.to.clone());
            }
        }
    }
    if states.iter().all(|state| seen.contains(state)) {
        Ok(())
    } else {
        Err("rust provider model statechart invalid".to_string())
    }
}

fn tla_string(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn action_values(action: &str) -> Result<(&'static str, &'static str), String> {
    match action {
        "begin" | "stage" => Ok(("TRUE", "FALSE")),
        "publish" => Ok(("FALSE", "TRUE")),
        "fail" | "cleanup" => Ok(("FALSE", "FALSE")),
        _ => Err("rust provider model statechart invalid".to_string()),
    }
}

fn transition_block(index: usize, transition: &ModelTransition) -> Result<String, String> {
    let (staged, destination) = action_values(&transition.action)?;
    Ok([
        format!("T{index} =="),
        format!("    /\\ state = {}", tla_string(&transition.from)),
        format!("    /\\ state' = {}", tla_string(&transition.to)),
        format!("    /\\ staged' = {staged}"),
        format!("    /\\ destination' = {destination}"),
        "    /\\ turn /= \"free\"".to_string(),
        "    /\\ UNCHANGED turn".to_string(),
    ]
    .join("\n"))
}

fn invariant_lines() -> Vec<(String, String)> {
    let mut lines = Vec::new();
    for (invariant, name) in INVARIANT_OPERATORS {
        let condition = match invariant {
            "absent-no-staging" => "(state = \"absent\") => (staged = FALSE)",
            "staging-unpublished" => "(state = \"staging\") => (staged = TRUE)",
            "published-complete" => "(state = \"published\") => (staged = FALSE)",
            _ => "(state = \"failed\") => (staged = FALSE)",
        };
        lines.push((name.to_string(), condition.to_string()));
    }
    for (name, condition) in EXTRA_INVARIANTS {
        lines.push((name.to_string(), condition.to_string()));
    }
    lines
}

struct ModelSections {
    transitions: String,
    transition_refs: String,
    invariants: Vec<(String, String)>,
    states: String,
    events: String,
    rejected: String,
}

fn render_sections(machine: &ModelMachine) -> Result<ModelSections, String> {
    let states = machine
        .states
        .iter()
        .map(|state| tla_string(state))
        .collect::<Vec<_>>()
        .join(", ");
    let events = machine
        .events
        .iter()
        .map(|event| tla_string(event))
        .collect::<Vec<_>>()
        .join(", ");
    let rejected = machine
        .rejected
        .iter()
        .map(|entry| {
            format!(
                "<<{}, {}>>",
                tla_string(&entry.event),
                tla_string(&entry.from)
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let transitions = machine
        .transitions
        .iter()
        .enumerate()
        .map(|(index, transition)| transition_block(index, transition))
        .collect::<Result<Vec<_>, _>>()?
        .join("\n\n");
    let transition_refs = machine
        .transitions
        .iter()
        .enumerate()
        .map(|(index, _)| format!("    \\/ T{index}"))
        .collect::<Vec<_>>()
        .join("\n");
    Ok(ModelSections {
        transitions,
        transition_refs,
        invariants: invariant_lines(),
        states,
        events,
        rejected,
    })
}

fn initial_tla_lines(machine: &ModelMachine, sections: &ModelSections) -> Vec<String> {
    vec![
        "---- MODULE BundlePublish ----".to_string(),
        "EXTENDS Naturals, TLC".to_string(),
        String::new(),
        "Clients == {\"c1\", \"c2\"}".to_string(),
        format!("States == {{{}}}", sections.states),
        format!("Events == {{{}}}", sections.events),
        format!("Rejected == {{{}}}", sections.rejected),
        String::new(),
        "VARIABLES state, staged, destination, turn".to_string(),
        "vars == <<state, staged, destination, turn>>".to_string(),
        String::new(),
        "Init ==".to_string(),
        format!("    /\\ state = {}", tla_string(&machine.initial)),
        "    /\\ staged = FALSE".to_string(),
        "    /\\ destination = FALSE".to_string(),
        "    /\\ turn = \"free\"".to_string(),
        String::new(),
    ]
}

fn flow_tla_lines(sections: &ModelSections) -> Vec<String> {
    vec![
        "Acquire(c) ==".to_string(),
        "    /\\ c \\in Clients".to_string(),
        "    /\\ turn = \"free\"".to_string(),
        "    /\\ turn' = c".to_string(),
        "    /\\ UNCHANGED <<state, staged, destination>>".to_string(),
        String::new(),
        "Release(c) ==".to_string(),
        "    /\\ c \\in Clients".to_string(),
        "    /\\ turn = c".to_string(),
        "    /\\ turn' = \"free\"".to_string(),
        "    /\\ UNCHANGED <<state, staged, destination>>".to_string(),
        String::new(),
        sections.transitions.clone(),
        String::new(),
        "Next ==".to_string(),
        "    \\/ (\\E c \\in Clients: Acquire(c))".to_string(),
        "    \\/ (\\E c \\in Clients: Release(c))".to_string(),
        sections.transition_refs.clone(),
        String::new(),
        "Spec == Init /\\ [][Next]_vars".to_string(),
        String::new(),
        "TypeOK ==".to_string(),
        "    /\\ state \\in States".to_string(),
        "    /\\ staged \\in BOOLEAN".to_string(),
        "    /\\ destination \\in BOOLEAN".to_string(),
        "    /\\ turn \\in ({\"free\"} \\cup Clients)".to_string(),
        String::new(),
    ]
}

fn build_tla(machine: &ModelMachine, sections: &ModelSections) -> String {
    let mut lines = initial_tla_lines(machine, sections);
    lines.extend(flow_tla_lines(sections));
    for (name, condition) in &sections.invariants {
        lines.push(format!("{name} == {condition}"));
    }
    lines.push(String::new());
    lines.push("====".to_string());
    format!("{}\n", lines.join("\n"))
}

fn build_cfg(invariants: &[(String, String)]) -> String {
    let mut lines = vec![
        "SPECIFICATION Spec".to_string(),
        "INVARIANT TypeOK".to_string(),
    ];
    for (name, _) in invariants {
        lines.push(format!("INVARIANT {name}"));
    }
    lines.push("CHECK_DEADLOCK FALSE".to_string());
    format!("{}\n", lines.join("\n"))
}

fn build_operator_names(machine: &ModelMachine, invariants: &[(String, String)]) -> Vec<String> {
    let mut names = vec![
        "Init".to_string(),
        "Acquire".to_string(),
        "Release".to_string(),
    ];
    for index in 0..machine.transitions.len() {
        names.push(format!("T{index}"));
    }
    names.push("TypeOK".to_string());
    for (name, _) in invariants {
        names.push(name.clone());
    }
    names
}

pub(crate) fn generate_model(machine: &ModelMachine) -> Result<GeneratedModel, String> {
    let sections = render_sections(machine)?;
    let tla = build_tla(machine, &sections);
    let cfg = build_cfg(&sections.invariants);
    let operator_names = build_operator_names(machine, &sections.invariants);
    Ok(GeneratedModel {
        tla,
        cfg,
        operator_names,
        invariant_operators: sections.invariants,
    })
}

pub(crate) fn operator_invariants(value: &Value) -> Result<(), String> {
    let machine = value
        .as_object()
        .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
    let states = parse_object_array(value, "states")?;
    let mut used = BTreeSet::new();
    for state_value in states {
        let state = state_value
            .as_object()
            .ok_or_else(|| "rust provider model statechart invalid".to_string())?;
        let invariant = field_string(state, "invariant")?;
        if !INVARIANT_OPERATORS
            .iter()
            .any(|(name, _)| *name == invariant)
            || !used.insert(invariant)
        {
            return Err("rust provider model statechart invalid".to_string());
        }
    }
    if used.len() != STATES.len()
        || machine
            .get("events")
            .and_then(Value::as_array)
            .map(|items| items.len())
            != Some(EVENTS.len())
    {
        return Err("rust provider model statechart invalid".to_string());
    }
    Ok(())
}
