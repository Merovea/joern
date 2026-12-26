use crate::contracts::{project_behavior_config, project_fuzz_config, render_json};
use crate::manifest::validate_manifest_header;
use crate::paths::validate_candidate_layout;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;

const TARGET_IDS: [&str; 3] = ["bundle-paths", "contract-projection", "manifest-fields"];
const MIN_SEEDS: usize = 3;
const MIN_CASES_PER_SEED: usize = 4;
const MIN_INPUTS: usize = 17;
const MIN_NIGHTLY_SEEDS: usize = 12;
const MIN_NIGHTLY_CASES_PER_SEED: usize = 12;
const MIN_NIGHTLY_INPUTS: usize = 149;
const MIN_COVERAGE: f64 = 100.0;

struct FuzzConfig {
    seeds: Vec<u64>,
    cases_per_seed: usize,
    nightly_seeds: Vec<u64>,
    nightly_cases_per_seed: usize,
    max_input_bytes: usize,
    targets: Vec<String>,
}

struct FuzzCorpus {
    valid: BTreeMap<String, Vec<Vec<u8>>>,
    hostile: BTreeMap<String, Vec<Vec<u8>>>,
}

struct DeterministicRng {
    state: u64,
}

impl DeterministicRng {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    fn next_value(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut value = self.state;
        value = (value ^ (value >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        value ^ (value >> 31)
    }
}

fn positive_int_array(
    object: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<Vec<u64>, String> {
    let items = object
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?;
    let mut values = Vec::new();
    for item in items {
        let number = item
            .as_u64()
            .filter(|value| *value > 0)
            .ok_or_else(|| "rust provider fuzz config invalid".to_string())?;
        values.push(number);
    }
    if values.is_empty()
        || values
            .iter()
            .enumerate()
            .any(|(index, value)| values[..index].contains(value))
    {
        return Err("rust provider fuzz config invalid".to_string());
    }
    Ok(values)
}

fn string_array(object: &serde_json::Map<String, Value>, key: &str) -> Result<Vec<String>, String> {
    object
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?
        .iter()
        .map(|item| {
            item.as_str()
                .filter(|value| !value.is_empty())
                .map(str::to_string)
                .ok_or_else(|| "rust provider fuzz config invalid".to_string())
        })
        .collect()
}

struct FuzzHeader {
    seeds: Vec<u64>,
    nightly_seeds: Vec<u64>,
    cases_per_seed: usize,
    nightly_cases_per_seed: usize,
    max_input_bytes: usize,
}

fn parse_fuzz_header(config: &serde_json::Map<String, Value>) -> Result<FuzzHeader, String> {
    let seeds = positive_int_array(config, "seeds")?;
    let nightly_seeds = positive_int_array(config, "nightlySeeds")?;
    let cases_per_seed = config
        .get("casesPerSeed")
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;
    let nightly_cases_per_seed = config
        .get("nightlyCasesPerSeed")
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;
    let max_input_bytes = config
        .get("maxInputBytes")
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;
    if seeds.len() < MIN_SEEDS
        || nightly_seeds.len() < MIN_NIGHTLY_SEEDS
        || cases_per_seed < MIN_CASES_PER_SEED
        || nightly_cases_per_seed < MIN_NIGHTLY_CASES_PER_SEED
        || max_input_bytes == 0
        || max_input_bytes > 8192
    {
        return Err("rust provider fuzz config invalid".to_string());
    }
    Ok(FuzzHeader {
        seeds,
        nightly_seeds,
        cases_per_seed,
        nightly_cases_per_seed,
        max_input_bytes,
    })
}

fn validate_fuzz_target(
    target_value: &Value,
    corpus: &FuzzCorpus,
    header: &FuzzHeader,
    seen_targets: &[String],
) -> Result<String, String> {
    let target = target_value
        .as_object()
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?;
    let id = target
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?
        .to_string();
    let kind = target.get("kind").and_then(Value::as_str).unwrap_or("");
    if kind != id || !TARGET_IDS.contains(&id.as_str()) || seen_targets.contains(&id) {
        return Err("rust provider fuzz config invalid".to_string());
    }
    for key in ["corpusKeys", "validKeys"] {
        let keys = string_array(target, key)?;
        if !keys.iter().all(|key_value| key_value == &id) {
            return Err("rust provider fuzz config invalid".to_string());
        }
    }
    let valid_entries = corpus
        .valid
        .get(&id)
        .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
    let hostile_entries = corpus
        .hostile
        .get(&id)
        .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
    if valid_entries.len() < 2 || hostile_entries.len() < 4 {
        return Err("rust provider fuzz corpus invalid".to_string());
    }
    let smoke_inputs =
        valid_entries.len() + hostile_entries.len() + header.seeds.len() * header.cases_per_seed;
    let nightly_inputs = valid_entries.len()
        + hostile_entries.len()
        + header.nightly_seeds.len() * header.nightly_cases_per_seed;
    if smoke_inputs < MIN_INPUTS || nightly_inputs < MIN_NIGHTLY_INPUTS {
        return Err("rust provider fuzz config floor invalid".to_string());
    }
    if valid_entries
        .iter()
        .chain(hostile_entries.iter())
        .any(|entry| entry.len() > header.max_input_bytes)
    {
        return Err("rust provider fuzz corpus entry exceeds maxInputBytes".to_string());
    }
    Ok(id)
}

fn parse_fuzz_config(value: &Value, corpus: &FuzzCorpus) -> Result<FuzzConfig, String> {
    let config = value
        .as_object()
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?;
    if config.get("version").and_then(Value::as_i64) != Some(1) {
        return Err("rust provider fuzz config invalid".to_string());
    }
    let header = parse_fuzz_header(config)?;
    let target_values = config
        .get("targets")
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider fuzz config invalid".to_string())?;
    let mut targets = Vec::new();
    for target_value in target_values {
        targets.push(validate_fuzz_target(
            target_value,
            corpus,
            &header,
            &targets,
        )?);
    }
    if targets.len() != TARGET_IDS.len()
        || TARGET_IDS
            .iter()
            .enumerate()
            .any(|(index, id)| targets[index] != *id)
    {
        return Err("rust provider fuzz config invalid".to_string());
    }
    Ok(FuzzConfig {
        seeds: header.seeds,
        cases_per_seed: header.cases_per_seed,
        nightly_seeds: header.nightly_seeds,
        nightly_cases_per_seed: header.nightly_cases_per_seed,
        max_input_bytes: header.max_input_bytes,
        targets,
    })
}

fn parse_corpus_bucket(
    bucket: &Value,
    max_input_bytes: Option<usize>,
) -> Result<BTreeMap<String, Vec<Vec<u8>>>, String> {
    let object = bucket
        .as_object()
        .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
    let mut output = BTreeMap::new();
    for (key, entries) in object {
        let array = entries
            .as_array()
            .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
        if array.is_empty() {
            return Err("rust provider fuzz corpus invalid".to_string());
        }
        let mut converted = Vec::new();
        for entry in array {
            let text = entry
                .as_str()
                .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
            let bytes = text.as_bytes().to_vec();
            if max_input_bytes.is_some_and(|max| bytes.len() > max) {
                return Err("rust provider fuzz corpus invalid".to_string());
            }
            converted.push(bytes);
        }
        output.insert(key.clone(), converted);
    }
    Ok(output)
}

fn load_fuzz_inputs(
    root: &Path,
    config_path: &Path,
    corpus_path: &Path,
) -> Result<(FuzzConfig, FuzzCorpus), String> {
    let config_text = fs::read_to_string(config_path)
        .map_err(|_| "rust provider fuzz config missing".to_string())?;
    let config_value: Value = serde_json::from_str(&config_text)
        .map_err(|_| "rust provider fuzz config invalid JSON".to_string())?;
    let corpus_text = fs::read_to_string(corpus_path)
        .map_err(|_| "rust provider fuzz corpus missing".to_string())?;
    let corpus_value: Value = serde_json::from_str(&corpus_text)
        .map_err(|_| "rust provider fuzz corpus invalid JSON".to_string())?;
    let corpus_object = corpus_value
        .as_object()
        .ok_or_else(|| "rust provider fuzz corpus invalid".to_string())?;
    if corpus_object.get("version").and_then(Value::as_i64) != Some(1) {
        return Err("rust provider fuzz corpus invalid".to_string());
    }
    let max_input_bytes = config_value
        .get("maxInputBytes")
        .and_then(Value::as_u64)
        .map(|value| value as usize);
    let valid = parse_corpus_bucket(
        corpus_object.get("valid").unwrap_or(&Value::Null),
        max_input_bytes,
    )?;
    let hostile = parse_corpus_bucket(
        corpus_object.get("hostile").unwrap_or(&Value::Null),
        max_input_bytes,
    )?;
    let corpus = FuzzCorpus { valid, hostile };
    let config = parse_fuzz_config(&config_value, &corpus)?;
    let _ = root;
    Ok((config, corpus))
}

fn validate_path_document(input: &[u8]) -> Result<(), String> {
    let text = std::str::from_utf8(input)
        .map_err(|_| "rust provider fuzz path invalid utf8".to_string())?;
    if text.trim().is_empty() {
        return Err("rust provider fuzz path empty".to_string());
    }
    let paths: Vec<String> = text.lines().map(str::to_string).collect();
    if paths.is_empty() || paths.len() > 134 {
        return Err("rust provider fuzz path count invalid".to_string());
    }
    validate_candidate_layout(&paths)
}

fn validate_contract_document(input: &[u8]) -> Result<(), String> {
    let value: Value = serde_json::from_slice(input)
        .map_err(|_| "rust provider fuzz contract invalid JSON".to_string())?;
    let object = value
        .as_object()
        .ok_or_else(|| "rust provider fuzz contract invalid".to_string())?;
    if object.contains_key("fixtures") {
        project_behavior_config(&value)?;
        Ok(())
    } else if object.contains_key("targets") {
        project_fuzz_config(&value)?;
        Ok(())
    } else {
        Err("rust provider fuzz contract invalid".to_string())
    }
}

fn validate_manifest_document(input: &[u8]) -> Result<(), String> {
    let value: Value = serde_json::from_slice(input)
        .map_err(|_| "rust provider fuzz manifest invalid JSON".to_string())?;
    validate_manifest_header(&value)
}

fn validator_for(target_id: &str) -> fn(&[u8]) -> Result<(), String> {
    match target_id {
        "bundle-paths" => validate_path_document,
        "contract-projection" => validate_contract_document,
        "manifest-fields" => validate_manifest_document,
        _ => |_| Err("rust provider fuzz unknown target".to_string()),
    }
}

fn classify(validator: fn(&[u8]) -> Result<(), String>, input: &[u8]) -> (bool, String) {
    match catch_unwind(AssertUnwindSafe(|| validator(input))) {
        Ok(Ok(())) => (true, String::new()),
        Ok(Err(error)) => (false, error),
        Err(_) => (false, "panic".to_string()),
    }
}

fn mutate_input(base: &[u8], rng: &mut DeterministicRng, max_input_bytes: usize) -> Vec<u8> {
    let hostile_tokens: [&[u8]; 7] = [
        b"../",
        b"\\",
        b"D:/outside",
        b"//server/share",
        b"null",
        b"manifest.json",
        b"\"version\":1,\"version\":1",
    ];
    let mut data = base.to_vec();
    let operations = 1 + (rng.next_value() % 3) as usize;
    for _ in 0..operations {
        match rng.next_value() % 5 {
            0 => {
                if !data.is_empty() {
                    let length = (rng.next_value() as usize) % (data.len() + 1);
                    data.truncate(length);
                }
            }
            1 => {
                if !data.is_empty() {
                    let index = (rng.next_value() as usize) % data.len();
                    data[index] ^= 1 << (rng.next_value() % 8);
                }
            }
            2 => {
                let token = hostile_tokens[(rng.next_value() as usize) % hostile_tokens.len()];
                let index = if data.is_empty() {
                    0
                } else {
                    (rng.next_value() as usize) % (data.len() + 1)
                };
                let mut combined = Vec::with_capacity(data.len() + token.len());
                combined.extend_from_slice(&data[..index]);
                combined.extend_from_slice(token);
                combined.extend_from_slice(&data[index..]);
                data = combined;
            }
            3 => {
                if !data.is_empty() {
                    let index = (rng.next_value() as usize) % data.len();
                    data[index] = (rng.next_value() % 256) as u8;
                }
            }
            _ => data.push((rng.next_value() % 256) as u8),
        }
        if data.len() > max_input_bytes {
            data.truncate(max_input_bytes);
        }
    }
    data
}

fn evaluate_target(
    target_id: &str,
    valid_entries: &[Vec<u8>],
    hostile_entries: &[Vec<u8>],
    seeds: &[u64],
    cases_per_seed: usize,
    max_input_bytes: usize,
    nightly: bool,
) -> (Value, Vec<String>) {
    let validator = validator_for(target_id);
    let mut violations = Vec::new();
    for entry in valid_entries {
        let (ok, error) = classify(validator, entry);
        if !ok {
            violations.push(format!(
                "rust provider fuzz target {target_id} rejected valid input: {error}"
            ));
        }
    }
    for entry in hostile_entries {
        let (ok, _) = classify(validator, entry);
        if ok {
            violations.push(format!(
                "rust provider fuzz target {target_id} accepted hostile input"
            ));
        }
    }
    let mut generated_inputs = 0;
    for seed in seeds {
        let mut rng = DeterministicRng::new(*seed);
        for _ in 0..cases_per_seed {
            let base_index =
                (rng.next_value() as usize) % (valid_entries.len() + hostile_entries.len());
            let base = if base_index < valid_entries.len() {
                &valid_entries[base_index]
            } else {
                &hostile_entries[base_index - valid_entries.len()]
            };
            let generated = mutate_input(base, &mut rng, max_input_bytes);
            if generated.len() > max_input_bytes {
                violations.push(format!(
                    "rust provider fuzz target {target_id} generated input exceeds maxInputBytes"
                ));
            }
            let first = classify(validator, &generated);
            let second = classify(validator, &generated);
            if first != second {
                violations.push(format!(
                    "rust provider fuzz target {target_id} generated input nondeterministic"
                ));
            }
            if first.1 == "panic" {
                violations.push(format!(
                    "rust provider fuzz target {target_id} generated input panicked"
                ));
            }
            generated_inputs += 1;
        }
    }
    let total_inputs = valid_entries.len() + hostile_entries.len() + generated_inputs;
    let status = if violations.is_empty() {
        "passed"
    } else {
        "failed"
    };
    let row = serde_json::json!({
        "id": target_id,
        "status": status,
        "validInputs": valid_entries.len(),
        "hostileInputs": hostile_entries.len(),
        "generatedInputs": generated_inputs,
        "totalInputs": total_inputs,
        "nightly": nightly,
        "seedCount": seeds.len(),
        "casesPerSeed": cases_per_seed
    });
    (row, violations)
}

pub fn run_fuzz_nightly(
    root: &Path,
    config_path: &Path,
    corpus_path: &Path,
    report_path: &Path,
    mode: &str,
) -> Result<Value, String> {
    let nightly = match mode {
        "smoke" => false,
        "nightly" => true,
        _ => return Err("rust provider fuzz mode invalid".to_string()),
    };
    let (config, corpus) = load_fuzz_inputs(root, config_path, corpus_path)?;
    let (seeds, cases) = if nightly {
        (&config.nightly_seeds, config.nightly_cases_per_seed)
    } else {
        (&config.seeds, config.cases_per_seed)
    };
    let mut rows = Vec::new();
    let mut violations = Vec::new();
    let mut covered_targets: usize = 0;
    for target_id in &config.targets {
        let valid_entries = corpus.valid.get(target_id).cloned().unwrap_or_default();
        let hostile_entries = corpus.hostile.get(target_id).cloned().unwrap_or_default();
        let (row, target_violations) = evaluate_target(
            target_id,
            &valid_entries,
            &hostile_entries,
            seeds,
            cases,
            config.max_input_bytes,
            nightly,
        );
        if target_violations.is_empty() {
            covered_targets += 1;
        }
        violations.extend(target_violations);
        rows.push(row);
    }
    let eligible_targets = config.targets.len();
    let coverage = (covered_targets * 1000)
        .checked_div(eligible_targets)
        .map(|value| value as f64 / 10.0)
        .unwrap_or(0.0);
    if target_violations_any(&violations) || coverage < MIN_COVERAGE {
        violations.push(format!(
            "rust provider fuzz coverage {coverage:.1} below floor {MIN_COVERAGE}"
        ));
    }
    let summary = serde_json::json!({
        "version": 1,
        "lane": "fuzz",
        "mode": mode,
        "status": if violations.is_empty() { "passed" } else { "failed" },
        "coverage": coverage,
        "floor": MIN_COVERAGE,
        "eligibleTargets": eligible_targets,
        "coveredTargets": covered_targets,
        "targets": rows,
        "violations": violations
    });
    if let Some(parent) = report_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("rust provider fuzz report mkdir failed: {error}"))?;
    }
    fs::write(report_path, render_json(&summary)?)
        .map_err(|error| format!("rust provider fuzz report write failed: {error}"))?;
    if violations.is_empty() {
        Ok(summary)
    } else {
        Err(violations.join("; "))
    }
}

fn target_violations_any(violations: &[String]) -> bool {
    !violations.is_empty()
}
