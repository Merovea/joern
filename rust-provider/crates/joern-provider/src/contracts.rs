use crate::paths::{basename_posix, is_safe_relative_path, join_posix};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

pub struct FixtureInfo {
    pub id: String,
    pub source_file: String,
    pub snapshot: String,
    pub basename: String,
}

pub(crate) fn sort_string_values(values: &mut [String]) {
    values.sort();
}

pub fn normalize_lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

pub fn normalize_text(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let trimmed = normalized.trim_end_matches('\n');
    format!("{trimmed}\n")
}

pub fn render_json(value: &Value) -> Result<String, String> {
    serde_json::to_string_pretty(value)
        .map(|rendered| format!("{rendered}\n"))
        .map_err(|error| format!("rust provider contract JSON render failed: {error}"))
}

pub fn read_json(root: &Path, relative: &str) -> Result<Value, String> {
    let path = join_posix(root, relative);
    let text = fs::read_to_string(&path)
        .map_err(|_| format!("rust provider contract missing {relative}"))?;
    serde_json::from_str(&text)
        .map_err(|_| format!("rust provider contract invalid JSON {relative}"))
}

pub(crate) fn object<'a>(value: &'a Value, label: &str) -> Result<&'a Map<String, Value>, String> {
    value
        .as_object()
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

pub(crate) fn string_field(
    object: &Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<String, String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

pub(crate) fn bool_field(
    object: &Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<bool, String> {
    object
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

pub(crate) fn int_field(
    object: &Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<i64, String> {
    object
        .get(key)
        .and_then(Value::as_i64)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

pub(crate) fn array_field<'a>(
    object: &'a Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<&'a Vec<Value>, String> {
    object
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

pub(crate) fn string_array_field(
    object: &Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<Vec<String>, String> {
    let items = array_field(object, key, label)?;
    items
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| format!("rust provider contract invalid {label}"))
        })
        .collect()
}

pub fn project_behavior_config(value: &Value) -> Result<(Value, Vec<FixtureInfo>), String> {
    let source = object(value, "behavior config")?;
    if int_field(source, "version", "behavior config")? != 2
        || source
            .get("divergences")
            .and_then(Value::as_array)
            .is_none()
    {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let fixture_values = array_field(source, "fixtures", "behavior config")?;
    if fixture_values.is_empty() || fixture_values.len() > 13 {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let excluded = source
        .get("excluded")
        .cloned()
        .unwrap_or_else(|| Value::Array(Vec::new()));
    if !excluded.is_array() {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let mut dataflow_gaps = string_array_field(source, "dataflowGapFrontends", "behavior config")?;
    sort_string_values(&mut dataflow_gaps);
    let mut fixtures = Vec::new();
    let mut projected_entries = Vec::new();
    let mut ids = BTreeSet::new();
    for fixture_value in fixture_values {
        let fixture = object(fixture_value, "behavior fixture")?;
        let id = string_field(fixture, "id", "behavior fixture")?;
        if !is_safe_relative_path(&id) || id.contains('/') || !ids.insert(id.to_ascii_lowercase()) {
            return Err("rust provider contract invalid behavior config".to_string());
        }
        let frontend = string_field(fixture, "frontend", "behavior fixture")?;
        let language = string_field(fixture, "language", "behavior fixture")?;
        let source_file = string_field(fixture, "sourceFile", "behavior fixture")?;
        let snapshot = string_field(fixture, "snapshot", "behavior fixture")?;
        let dataflow = bool_field(fixture, "dataflow", "behavior fixture")?;
        if !dataflow
            || source_file != format!("guardrails/contracts/behavior/fixtures/{id}.json")
            || snapshot != format!("guardrails/contracts/behavior/snapshots/{id}.json")
            || !is_safe_relative_path(&source_file)
            || !is_safe_relative_path(&snapshot)
        {
            return Err("rust provider contract invalid behavior config".to_string());
        }
        let basename = basename_posix(&source_file)
            .ok_or_else(|| "rust provider contract invalid behavior config".to_string())?
            .to_string();
        fixtures.push(FixtureInfo {
            id: id.clone(),
            source_file,
            snapshot,
            basename: basename.clone(),
        });
        let mut projected = Map::new();
        projected.insert("id".to_string(), Value::String(id.clone()));
        projected.insert("frontend".to_string(), Value::String(frontend));
        projected.insert("language".to_string(), Value::String(language));
        projected.insert(
            "sourceFile".to_string(),
            Value::String(format!("behavior/fixtures/{id}/{basename}")),
        );
        projected.insert(
            "snapshot".to_string(),
            Value::String(format!("behavior/snapshots/{id}.json")),
        );
        projected.insert("dataflow".to_string(), Value::Bool(dataflow));
        projected_entries.push((id, Value::Object(projected)));
    }
    fixtures.sort_by(|left, right| left.id.cmp(&right.id));
    projected_entries.sort_by(|left, right| left.0.cmp(&right.0));
    let projected_list: Vec<Value> = projected_entries
        .into_iter()
        .map(|(_, value)| value)
        .collect();
    let mut result = Map::new();
    result.insert("version".to_string(), Value::from(2));
    result.insert("fixtures".to_string(), Value::Array(projected_list));
    result.insert("excluded".to_string(), excluded);
    result.insert(
        "dataflowGapFrontends".to_string(),
        Value::Array(dataflow_gaps.into_iter().map(Value::String).collect()),
    );
    Ok((Value::Object(result), fixtures))
}

pub use crate::bundle_render::render_candidate_bundle;

pub use crate::fuzz_contract::project_fuzz_config;
