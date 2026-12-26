use crate::contracts::{render_candidate_bundle, render_json};
use crate::writer::{write_bundle_entries, FileOps};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

const REQUIRED_SCENARIOS: [&str; 2] = ["bundle-publish", "bundle-io-fault"];

struct SimFileOps {
    files: BTreeMap<String, Vec<u8>>,
    dirs: BTreeSet<String>,
    scheduled: usize,
    completed: usize,
    failed_tasks: usize,
    open_handles: usize,
    write_calls: usize,
    fault_write_at: Option<usize>,
    clock: u64,
    clock_jump_every: Option<usize>,
}

impl SimFileOps {
    fn new(fault_write_at: Option<usize>, clock_jump_every: Option<usize>) -> Self {
        Self {
            files: BTreeMap::new(),
            dirs: BTreeSet::new(),
            scheduled: 0,
            completed: 0,
            failed_tasks: 0,
            open_handles: 0,
            write_calls: 0,
            fault_write_at,
            clock: 0,
            clock_jump_every,
        }
    }

    fn key(path: &Path) -> String {
        path.to_string_lossy()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_string()
    }

    fn begin_task(&mut self) {
        self.scheduled += 1;
        self.clock = self.clock.wrapping_add(1);
        if self
            .clock_jump_every
            .is_some_and(|every| every > 0 && self.scheduled.is_multiple_of(every))
        {
            self.clock = self.clock.wrapping_add(7);
        }
    }

    fn finish_task(&mut self) {
        self.completed += 1;
    }

    fn add_dir(&mut self, key: &str) {
        if key.is_empty() || key == "." {
            return;
        }
        self.dirs.insert(key.to_string());
        if let Some(index) = key.rfind('/') {
            self.add_dir(&key[..index]);
        }
    }

    fn bundle_files(&self, destination_key: &str) -> BTreeMap<String, Vec<u8>> {
        let prefix = format!("{destination_key}/");
        self.files
            .iter()
            .filter_map(|(key, content)| {
                key.strip_prefix(&prefix)
                    .map(|relative| (relative.to_string(), content.clone()))
            })
            .collect()
    }

    fn staging_left(&self) -> bool {
        self.files.keys().any(|key| key.contains(".staging"))
            || self.dirs.iter().any(|key| key.contains(".staging"))
    }

    fn tasks_balanced(&self) -> bool {
        self.scheduled > 0 && self.scheduled == self.completed + self.failed_tasks
    }
}

impl FileOps for SimFileOps {
    fn exists(&self, path: &Path) -> bool {
        let key = Self::key(path);
        self.files.contains_key(&key) || self.dirs.contains(&key)
    }

    fn is_empty_dir(&self, path: &Path) -> Result<bool, String> {
        let key = Self::key(path);
        if !self.dirs.contains(&key) {
            return Err("rust provider export destination is not a directory".to_string());
        }
        let prefix = format!("{key}/");
        let has_children = self.files.keys().any(|file| file.starts_with(&prefix))
            || self.dirs.iter().any(|dir| dir.starts_with(&prefix));
        Ok(!has_children)
    }

    fn create_dir_all(&mut self, path: &Path) -> Result<(), String> {
        self.begin_task();
        let key = Self::key(path);
        self.add_dir(&key);
        self.finish_task();
        Ok(())
    }

    fn write_file(&mut self, path: &Path, content: &[u8]) -> Result<(), String> {
        self.begin_task();
        self.write_calls += 1;
        if self.fault_write_at == Some(self.write_calls) {
            self.failed_tasks += 1;
            return Err("injected io fault".to_string());
        }
        self.open_handles += 1;
        let key = Self::key(path);
        self.files.insert(key, content.to_vec());
        self.open_handles = self.open_handles.saturating_sub(1);
        self.finish_task();
        Ok(())
    }

    fn remove_dir_all(&mut self, path: &Path) -> Result<(), String> {
        if !self.exists(path) {
            return Ok(());
        }
        self.begin_task();
        let key = Self::key(path);
        let prefix = format!("{key}/");
        self.files
            .retain(|file, _| file != &key && !file.starts_with(&prefix));
        self.dirs
            .retain(|dir| dir != &key && !dir.starts_with(&prefix));
        self.finish_task();
        Ok(())
    }

    fn rename(&mut self, from: &Path, to: &Path) -> Result<(), String> {
        self.begin_task();
        let from_key = Self::key(from);
        let to_key = Self::key(to);
        let from_prefix = format!("{from_key}/");
        let moved_files: Vec<(String, Vec<u8>)> = self
            .files
            .iter()
            .filter(|(key, _)| key.starts_with(&from_prefix))
            .map(|(key, content)| (key.clone(), content.clone()))
            .collect();
        for (key, content) in moved_files {
            self.files.remove(&key);
            let suffix = key.strip_prefix(&from_prefix).unwrap_or(&key);
            self.files.insert(format!("{to_key}/{suffix}"), content);
        }
        let moved_dirs: Vec<String> = self
            .dirs
            .iter()
            .filter(|key| key.starts_with(&from_prefix))
            .cloned()
            .collect();
        for key in moved_dirs {
            self.dirs.remove(&key);
            let suffix = key.strip_prefix(&from_prefix).unwrap_or(&key);
            self.dirs.insert(format!("{to_key}/{suffix}"));
        }
        self.dirs.remove(&from_key);
        self.add_dir(&to_key);
        self.finish_task();
        Ok(())
    }
}

struct DstScenario {
    id: String,
    rules: Vec<String>,
    faults: Vec<String>,
    uses_seeds: bool,
}

struct DstConfig {
    seeds: Vec<u64>,
    nightly_seeds: Vec<u64>,
    rules: Vec<String>,
    faults: Vec<String>,
    scenarios: Vec<DstScenario>,
    min_coverage: f64,
}

fn unique_positive_ints(value: &Value, key: &str, minimum: usize) -> Result<Vec<u64>, String> {
    let items = value
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    let mut output = Vec::new();
    for item in items {
        let number = item
            .as_u64()
            .filter(|number| *number > 0)
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        if output.contains(&number) {
            return Err("rust provider dst config invalid".to_string());
        }
        output.push(number);
    }
    if output.len() < minimum {
        return Err("rust provider dst config invalid".to_string());
    }
    Ok(output)
}

fn catalog_ids(value: &Value, key: &str, minimum: usize) -> Result<Vec<String>, String> {
    let items = value
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    let mut ids = Vec::new();
    for item in items {
        let object = item
            .as_object()
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        let description = object
            .get("description")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        let _ = description;
        if ids.iter().any(|existing| existing == id) {
            return Err("rust provider dst config invalid".to_string());
        }
        ids.push(id.to_string());
    }
    if ids.len() < minimum {
        return Err("rust provider dst config invalid".to_string());
    }
    Ok(ids)
}

fn parse_string_list(
    scenario: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<Vec<String>, String> {
    scenario
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?
        .iter()
        .map(|entry| {
            entry
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| "rust provider dst config invalid".to_string())
        })
        .collect()
}

fn parse_scenario(
    scenario_value: &Value,
    rules: &[String],
    faults: &[String],
    existing: &[DstScenario],
) -> Result<DstScenario, String> {
    let scenario = scenario_value
        .as_object()
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    let id = scenario
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?
        .to_string();
    let rules_value = parse_string_list(scenario, "rules")?;
    let faults_value = parse_string_list(scenario, "faults")?;
    let uses_seeds = scenario
        .get("usesSeeds")
        .and_then(Value::as_bool)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    if !rules_value.iter().all(|rule| rules.contains(rule))
        || !faults_value.iter().all(|fault| faults.contains(fault))
        || rules_value.is_empty()
        || faults_value.is_empty()
        || existing.iter().any(|previous| previous.id == id)
    {
        return Err("rust provider dst config invalid".to_string());
    }
    Ok(DstScenario {
        id,
        rules: rules_value,
        faults: faults_value,
        uses_seeds,
    })
}

fn parse_dst_floors(object: &serde_json::Map<String, Value>) -> Result<f64, String> {
    let floors = object
        .get("floors")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    for (key, minimum) in [
        ("minSeeds", 4_i64),
        ("minNightlySeeds", 8),
        ("minScenarios", 2),
        ("minRules", 4),
        ("minFaults", 3),
        ("minCoverage", 100),
    ] {
        let floor = floors
            .get(key)
            .and_then(Value::as_i64)
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        if floor < minimum {
            return Err(format!(
                "rust provider dst floor {key} below minimum {minimum}"
            ));
        }
    }
    Ok(floors
        .get("minCoverage")
        .and_then(Value::as_f64)
        .unwrap_or(0.0))
}

fn parse_dst_config(value: &Value) -> Result<DstConfig, String> {
    let object = value
        .as_object()
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    if object.get("version").and_then(Value::as_i64) != Some(1) {
        return Err("rust provider dst config invalid".to_string());
    }
    let seeds = unique_positive_ints(value, "seeds", 4)?;
    let nightly_seeds = unique_positive_ints(value, "nightlySeeds", 8)?;
    let rules = catalog_ids(value, "rules", 4)?;
    let faults = catalog_ids(value, "faults", 3)?;
    let scenario_values = object
        .get("scenarios")
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider dst config invalid".to_string())?;
    let mut scenarios = Vec::new();
    for scenario_value in scenario_values {
        scenarios.push(parse_scenario(scenario_value, &rules, &faults, &scenarios)?);
    }
    if scenarios.len() != REQUIRED_SCENARIOS.len()
        || !REQUIRED_SCENARIOS
            .iter()
            .all(|required| scenarios.iter().any(|scenario| scenario.id == *required))
    {
        return Err("rust provider dst config invalid".to_string());
    }
    let min_coverage = parse_dst_floors(object)?;
    Ok(DstConfig {
        seeds,
        nightly_seeds,
        rules,
        faults,
        scenarios,
        min_coverage,
    })
}

fn run_single(
    scenario: &DstScenario,
    seed: u64,
    baseline: &[(String, Vec<u8>)],
) -> Result<(bool, Vec<String>), String> {
    let clock_jump = scenario.faults.iter().any(|fault| fault == "clock-jump");
    let reverse_order = scenario.faults.iter().any(|fault| fault == "reverse-order");
    let io_fault = scenario.faults.iter().any(|fault| fault == "io-fault");
    let mut entries = baseline.to_vec();
    if reverse_order {
        entries.reverse();
        if entries.len() > 1 && seed % 2 == 1 {
            let shift = (seed as usize) % entries.len();
            entries.rotate_left(shift);
        }
    }
    let fault_write_at = if io_fault {
        Some(((seed as usize) % 7) + 2)
    } else {
        None
    };
    let mut ops = SimFileOps::new(
        fault_write_at,
        if clock_jump {
            Some(3 + (seed as usize % 5))
        } else {
            None
        },
    );
    let destination = Path::new("dst/bundle");
    let result = write_bundle_entries(&mut ops, destination, &entries);
    let final_files = ops.bundle_files("dst/bundle");
    let baseline_map: BTreeMap<String, Vec<u8>> = baseline.iter().cloned().collect();
    let mut violations = Vec::new();
    let mut rules_ok = BTreeMap::new();
    for rule in &scenario.rules {
        let ok = match rule.as_str() {
            "bundle-equals-baseline" => {
                result.is_ok() && final_files == baseline_map && !ops.staging_left()
            }
            "no-lost-tasks" => ops.tasks_balanced(),
            "all-staging-closed" => !ops.staging_left() && ops.open_handles == 0,
            "artifact-outcome-contract" => {
                if io_fault {
                    result.is_err() && final_files.is_empty() && !ops.staging_left()
                } else {
                    result.is_ok() && final_files == baseline_map
                }
            }
            _ => false,
        };
        rules_ok.insert(rule.clone(), ok);
        if !ok {
            violations.push(format!(
                "rust provider dst scenario {} rule {} failed",
                scenario.id, rule
            ));
        }
    }
    let passed = violations.is_empty() && rules_ok.values().all(|ok| *ok);
    Ok((passed, violations))
}

fn scenario_seeds(scenario: &DstScenario, config: &DstConfig, nightly: bool) -> Vec<u64> {
    if !scenario.uses_seeds {
        return Vec::new();
    }
    if nightly {
        config.nightly_seeds.clone()
    } else {
        config.seeds.clone()
    }
}

pub fn run_dst_nightly(
    root: &Path,
    config_path: &Path,
    report_path: &Path,
    mode: &str,
) -> Result<Value, String> {
    let nightly = match mode {
        "smoke" => false,
        "nightly" => true,
        _ => return Err("rust provider dst mode invalid".to_string()),
    };
    let config_text = fs::read_to_string(config_path)
        .map_err(|_| "rust provider dst config missing".to_string())?;
    let config_value: Value = serde_json::from_str(&config_text)
        .map_err(|_| "rust provider dst config invalid JSON".to_string())?;
    let config = parse_dst_config(&config_value)?;
    let rendered = render_candidate_bundle(root)?;
    let baseline: Vec<(String, Vec<u8>)> = rendered.into_iter().collect();
    let mut scenario_rows = Vec::new();
    let mut violations = Vec::new();
    let mut covered_rules = BTreeSet::new();
    let mut covered_faults = BTreeSet::new();
    let mut sorted_scenarios = config
        .scenarios
        .iter()
        .map(|scenario| scenario.id.clone())
        .collect::<Vec<_>>();
    sorted_scenarios.sort();
    for scenario_id in sorted_scenarios {
        let scenario = config
            .scenarios
            .iter()
            .find(|scenario| scenario.id == scenario_id)
            .ok_or_else(|| "rust provider dst config invalid".to_string())?;
        let seeds_to_run = scenario_seeds(scenario, &config, nightly);
        let mut scenario_passed = true;
        if scenario.uses_seeds {
            for seed in &seeds_to_run {
                let (passed, seed_violations) = run_single(scenario, *seed, &baseline)?;
                scenario_passed = scenario_passed && passed;
                violations.extend(seed_violations);
            }
        } else {
            let (passed, seed_violations) = run_single(scenario, 0, &baseline)?;
            scenario_passed = passed;
            violations.extend(seed_violations);
        }
        if scenario_passed {
            for rule in &scenario.rules {
                covered_rules.insert(rule.clone());
            }
            for fault in &scenario.faults {
                covered_faults.insert(fault.clone());
            }
        }
        let mut rules_sorted = scenario.rules.clone();
        rules_sorted.sort();
        let mut faults_sorted = scenario.faults.clone();
        faults_sorted.sort();
        let row = serde_json::json!({
            "id": scenario.id,
            "status": if scenario_passed { "passed" } else { "failed" },
            "seeds": seeds_to_run,
            "rules": rules_sorted,
            "faults": faults_sorted
        });
        scenario_rows.push(row);
    }
    let total = config.rules.len() + config.faults.len();
    let covered = covered_rules.len() + covered_faults.len();
    let coverage_tenth = (covered * 1000).checked_div(total).unwrap_or(0);
    let coverage = coverage_tenth as f64 / 10.0;
    if total == 0 {
        violations.push("rust provider dst coverage denominator is empty".to_string());
    }
    if coverage < config.min_coverage {
        violations.push(format!(
            "rust provider dst coverage {coverage:.1} below floor {}",
            config.min_coverage
        ));
    }
    violations.sort();
    violations.dedup();
    let summary = serde_json::json!({
        "version": 1,
        "lane": "dst",
        "mode": mode,
        "status": if violations.is_empty() { "passed" } else { "failed" },
        "coverage": coverage,
        "floor": config.min_coverage,
        "rules": {"covered": covered_rules.len(), "expected": config.rules.len()},
        "faults": {"covered": covered_faults.len(), "expected": config.faults.len()},
        "scenarios": scenario_rows,
        "violations": violations
    });
    if let Some(parent) = report_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("rust provider dst report mkdir failed: {error}"))?;
    }
    fs::write(report_path, render_json(&summary)?)
        .map_err(|error| format!("rust provider dst report write failed: {error}"))?;
    if violations.is_empty() {
        Ok(summary)
    } else {
        Err(violations.join("; "))
    }
}
