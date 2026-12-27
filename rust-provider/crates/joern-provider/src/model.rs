use crate::contracts::{normalize_text, read_json, render_json};
use crate::model_spec::{generate_model, operator_invariants, parse_statechart};
use crate::paths::join_posix;
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::process::Command;

pub use crate::model_spec::{GeneratedModel, ModelMachine, ModelRejected, ModelTransition};

pub struct ModelFloors {
    pub min_states: usize,
    pub min_events: usize,
    pub min_rejected: usize,
    pub min_transitions: usize,
    pub min_invariants: usize,
    pub min_operators: usize,
    pub min_coverage: f64,
}

pub struct ModelConfig {
    pub statechart: String,
    pub tla: String,
    pub cfg: String,
    pub floors: ModelFloors,
}

pub struct ModelStatic {
    pub machine: ModelMachine,
    pub generated: GeneratedModel,
    pub counts: Value,
}

pub fn load_model_config(root: &Path) -> Result<ModelConfig, String> {
    let value = read_json(root, "rust-provider/guardrails/model/config.json")?;
    let config = value
        .as_object()
        .ok_or_else(|| "rust provider model config invalid".to_string())?;
    if config.get("version").and_then(Value::as_i64) != Some(1) {
        return Err("rust provider model config invalid".to_string());
    }
    let statechart = config
        .get("statechart")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider model config invalid".to_string())?
        .to_string();
    let tla = config
        .get("tla")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider model config invalid".to_string())?
        .to_string();
    let cfg = config
        .get("cfg")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider model config invalid".to_string())?
        .to_string();
    for relative in [&statechart, &tla, &cfg] {
        if !join_posix(root, relative).is_file() {
            return Err(format!("rust provider model file missing {relative}"));
        }
    }
    let floors = config
        .get("floors")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider model config invalid".to_string())?;
    let integer_floor = |key: &str, minimum: i64| -> Result<usize, String> {
        let value = floors
            .get(key)
            .and_then(Value::as_i64)
            .ok_or_else(|| "rust provider model config invalid".to_string())?;
        if value < minimum {
            return Err(format!(
                "rust provider model floor {key} below minimum {minimum}"
            ));
        }
        Ok(value as usize)
    };
    let min_coverage = floors
        .get("minCoverage")
        .and_then(Value::as_f64)
        .ok_or_else(|| "rust provider model config invalid".to_string())?;
    Ok(ModelConfig {
        statechart,
        tla,
        cfg,
        floors: ModelFloors {
            min_states: integer_floor("minStates", 4)?,
            min_events: integer_floor("minEvents", 5)?,
            min_rejected: integer_floor("minRejected", 2)?,
            min_transitions: integer_floor("minTransitions", 9)?,
            min_invariants: integer_floor("minInvariants", 6)?,
            min_operators: integer_floor("minOperators", 19)?,
            min_coverage,
        },
    })
}

pub fn validate_model_static(root: &Path) -> Result<ModelStatic, String> {
    let config = load_model_config(root)?;
    let statechart = read_json(root, &config.statechart)?;
    operator_invariants(&statechart)?;
    let machine = parse_statechart(&statechart)?;
    let generated = generate_model(&machine)?;
    let tla_text = normalize_text(
        &fs::read_to_string(join_posix(root, &config.tla))
            .map_err(|_| format!("rust provider model file missing {}", config.tla))?,
    );
    let cfg_text = normalize_text(
        &fs::read_to_string(join_posix(root, &config.cfg))
            .map_err(|_| format!("rust provider model file missing {}", config.cfg))?,
    );
    if tla_text != generated.tla {
        return Err(format!(
            "rust provider model tla differs from generated text: {}",
            config.tla
        ));
    }
    if cfg_text != generated.cfg {
        return Err(format!(
            "rust provider model cfg differs from generated text: {}",
            config.cfg
        ));
    }
    let counts = serde_json::json!({
        "states": machine.states.len(),
        "events": machine.events.len(),
        "rejected": machine.rejected.len(),
        "transitions": machine.transitions.len(),
        "invariants": generated.operator_names.len().saturating_sub(4 + machine.transitions.len())
    });
    let floors = &config.floors;
    if machine.states.len() < floors.min_states
        || machine.events.len() < floors.min_events
        || machine.rejected.len() < floors.min_rejected
        || machine.transitions.len() < floors.min_transitions
        || generated
            .operator_names
            .len()
            .saturating_sub(4 + machine.transitions.len())
            < floors.min_invariants
        || generated.operator_names.len() < floors.min_operators
    {
        return Err("rust provider model structure below floor".to_string());
    }
    Ok(ModelStatic {
        machine,
        generated,
        counts,
    })
}

pub fn parse_tlc_states(stdout: &str) -> (u64, u64) {
    for line in stdout.lines() {
        if !line.contains("states generated,") || !line.contains("distinct states found") {
            continue;
        }
        let tokens: Vec<&str> = line.split_whitespace().collect();
        let mut generated = 0;
        let mut distinct = 0;
        for window in tokens.windows(3) {
            if window[1] == "states" && window[2] == "generated," {
                generated = window[0].parse().unwrap_or(0);
            }
            if window[1] == "distinct" && window[2] == "states" {
                distinct = window[0].parse().unwrap_or(0);
            }
        }
        return (generated, distinct);
    }
    (0, 0)
}

pub struct TlcCoverage {
    pub covered: usize,
    pub expected: usize,
    pub coverage: f64,
    pub operators: Vec<(String, bool)>,
}

fn counts_evaluated(text: &str) -> bool {
    text.split(':')
        .any(|part| part.trim().parse::<u64>().is_ok_and(|value| value > 0))
}

fn parse_coverage_header(line: &str) -> Option<(String, bool)> {
    if !line.starts_with('<') {
        return None;
    }
    let end = line.find('>')?;
    let name_part = &line[1..end];
    let name = name_part.split_whitespace().next()?.trim_end_matches(',');
    if name.is_empty()
        || !name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        return None;
    }
    let rest = line[end + 1..].trim();
    let evaluated = rest.strip_prefix(':').is_some_and(counts_evaluated);
    Some((name.to_string(), evaluated))
}

pub fn evaluate_tlc_coverage(stdout: &str, expected_operators: &[String]) -> TlcCoverage {
    let mut blocks: std::collections::BTreeMap<String, bool> = std::collections::BTreeMap::new();
    let mut in_statistics = false;
    let mut current: Option<String> = None;
    for line in stdout.lines() {
        if !in_statistics {
            if line.contains("The coverage statistics") {
                in_statistics = true;
            }
            continue;
        }
        if line.starts_with("End of statistics") {
            break;
        }
        if let Some((name, evaluated)) = parse_coverage_header(line) {
            blocks.insert(name.clone(), evaluated);
            current = Some(name);
            continue;
        }
        if let Some(name) = &current {
            if line.contains(':') && counts_evaluated(line) {
                blocks.insert(name.clone(), true);
            }
        }
    }
    let operators: Vec<(String, bool)> = expected_operators
        .iter()
        .map(|name| (name.clone(), blocks.get(name).copied().unwrap_or(false)))
        .collect();
    let covered = operators.iter().filter(|(_, evaluated)| *evaluated).count();
    let expected = operators.len();
    let percent_tenth = (covered * 1000).checked_div(expected).unwrap_or(0) as u64;
    TlcCoverage {
        covered,
        expected,
        coverage: percent_tenth as f64 / 10.0,
        operators,
    }
}

pub struct ModelSummaryInput<'a> {
    pub static_result: Option<&'a ModelStatic>,
    pub tlc_clean: bool,
    pub coverage: f64,
    pub floor: f64,
    pub covered_operators: usize,
    pub expected_operators: usize,
    pub states_generated: u64,
    pub distinct_states: u64,
    pub violations: &'a [String],
}

pub fn model_summary(input: ModelSummaryInput<'_>) -> Value {
    let counts = input
        .static_result
        .map(|result| result.counts.clone())
        .unwrap_or_else(|| serde_json::json!({"states":0,"events":0,"rejected":0,"transitions":0,"invariants":0}));
    serde_json::json!({
        "version": 1,
        "lane": "model",
        "mode": "tlc",
        "status": if input.violations.is_empty() { "passed" } else { "failed" },
        "tlcClean": input.tlc_clean,
        "coverage": input.coverage,
        "floor": input.floor,
        "coveredOperators": input.covered_operators,
        "expectedOperators": input.expected_operators,
        "counts": counts,
        "statesGenerated": input.states_generated,
        "distinctStates": input.distinct_states,
        "violations": input.violations
    })
}

fn write_model_outputs(
    report: &Path,
    log: &Path,
    summary: &Value,
    tlc_log: &str,
) -> Result<(), String> {
    if let Some(parent) = report.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("rust provider model report mkdir failed: {error}"))?;
    }
    let report_text = render_json(summary)?;
    fs::write(report, report_text)
        .map_err(|error| format!("rust provider model report write failed: {error}"))?;
    if let Some(parent) = log.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("rust provider model log mkdir failed: {error}"))?;
    }
    fs::write(log, tlc_log)
        .map_err(|error| format!("rust provider model log write failed: {error}"))?;
    Ok(())
}

fn run_tlc_output(
    root: &Path,
    tlc_jar: &Path,
    config: &ModelConfig,
    report: &Path,
) -> (String, String, Option<i32>, bool) {
    let tla_path = join_posix(root, &config.tla);
    let cfg_path = join_posix(root, &config.cfg);
    let report_dir = report.parent().unwrap_or_else(|| Path::new("."));
    let meta_dir = report_dir.join("tlc-states");
    if meta_dir.exists() {
        let _ = fs::remove_dir_all(&meta_dir);
    }
    let _ = fs::create_dir_all(&meta_dir);
    let output = Command::new("java")
        .args([
            "-cp",
            &tlc_jar.to_string_lossy(),
            "tlc2.TLC",
            "-coverage",
            "1",
            "-config",
            &cfg_path.to_string_lossy(),
            "-metadir",
            &meta_dir.to_string_lossy(),
            &tla_path.to_string_lossy(),
        ])
        .current_dir(root)
        .output();
    match output {
        Ok(result) => (
            String::from_utf8_lossy(&result.stdout).to_string(),
            String::from_utf8_lossy(&result.stderr).to_string(),
            result.status.code(),
            false,
        ),
        Err(_) => (String::new(), String::new(), None, true),
    }
}

fn tlc_violations(
    missing: bool,
    status_code: Option<i32>,
    stdout: &str,
    coverage: &TlcCoverage,
    min_coverage: f64,
    states_generated: u64,
) -> Vec<String> {
    let mut violations = Vec::new();
    if missing {
        violations.push("java not available for TLC".to_string());
    } else if status_code != Some(0) {
        violations.push(format!("TLC exited {}", status_code.unwrap_or(-1)));
    } else if !stdout.contains("No error has been found") {
        violations.push("TLC did not report a clean model check".to_string());
    }
    if coverage.coverage < min_coverage {
        violations.push(format!(
            "model operator coverage {:.1} below floor {}",
            coverage.coverage, min_coverage
        ));
    }
    if !missing && status_code == Some(0) && states_generated == 0 {
        violations.push("TLC reported no generated states".to_string());
    }
    violations
}

pub fn run_model_nightly(
    root: &Path,
    tlc_jar: &Path,
    report: &Path,
    log: &Path,
) -> Result<Value, String> {
    let floor_fallback = load_model_config(root)
        .map(|config| config.floors.min_coverage)
        .unwrap_or(100.0);
    let static_result = match validate_model_static(root) {
        Ok(static_ok) => static_ok,
        Err(error) => {
            let violations = vec![error.clone()];
            let summary = model_summary(ModelSummaryInput {
                static_result: None,
                tlc_clean: false,
                coverage: 0.0,
                floor: floor_fallback,
                covered_operators: 0,
                expected_operators: 0,
                states_generated: 0,
                distinct_states: 0,
                violations: &violations,
            });
            write_model_outputs(report, log, &summary, &format!("{error}\n"))?;
            return Err(error);
        }
    };
    let config = load_model_config(root)?;
    let (stdout, stderr, status_code, missing) = run_tlc_output(root, tlc_jar, &config, report);
    let tlc_log = format!("{stdout}\n{stderr}");
    let coverage = evaluate_tlc_coverage(&stdout, &static_result.generated.operator_names);
    let (states_generated, distinct_states) = parse_tlc_states(&stdout);
    let violations = tlc_violations(
        missing,
        status_code,
        &stdout,
        &coverage,
        config.floors.min_coverage,
        states_generated,
    );
    let summary = model_summary(ModelSummaryInput {
        static_result: Some(&static_result),
        tlc_clean: violations.is_empty() && stdout.contains("No error has been found"),
        coverage: coverage.coverage,
        floor: config.floors.min_coverage,
        covered_operators: coverage.covered,
        expected_operators: coverage.expected,
        states_generated,
        distinct_states,
        violations: &violations,
    });
    write_model_outputs(report, log, &summary, &tlc_log)?;
    if violations.is_empty() {
        Ok(summary)
    } else {
        Err(violations.join("; "))
    }
}
