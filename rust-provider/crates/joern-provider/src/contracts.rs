use crate::bundle_config::{parse_bundle_definition, BundleDef, DirectDef, Media, Transform};
use crate::paths::{basename_posix, is_safe_relative_path, join_posix, validate_candidate_layout};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

pub struct FixtureInfo {
    pub id: String,
    pub source_file: String,
    pub snapshot: String,
    pub basename: String,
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

fn read_normalized_text(root: &Path, relative: &str) -> Result<String, String> {
    let path = join_posix(root, relative);
    let text = fs::read_to_string(&path)
        .map_err(|_| format!("rust provider contract missing {relative}"))?;
    Ok(normalize_text(&text))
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
    if int_field(source, "version", "behavior config")? != 1 {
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
    dataflow_gaps.sort();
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
        if !source_file.starts_with("guardrails/contracts/behavior/fixtures/")
            || !snapshot.starts_with("guardrails/contracts/behavior/snapshots/")
            || !snapshot.ends_with(".json")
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
    result.insert("version".to_string(), Value::from(1));
    result.insert("fixtures".to_string(), Value::Array(projected_list));
    result.insert("excluded".to_string(), excluded);
    result.insert(
        "dataflowGapFrontends".to_string(),
        Value::Array(dataflow_gaps.into_iter().map(Value::String).collect()),
    );
    Ok((Value::Object(result), fixtures))
}

fn validate_fixed_documents(root: &Path) -> Result<(), String> {
    let schema = read_json(root, "guardrails/contracts/cpg-schema.json")?;
    if schema.get("version").and_then(Value::as_i64) != Some(2) {
        return Err("rust provider contract cpg-schema version must be 2".to_string());
    }
    let cli = read_json(root, "guardrails/contracts/behavior/cli.json")?;
    let cli_object = object(&cli, "cli contract")?;
    if int_field(cli_object, "version", "cli contract")? != 1
        || array_field(cli_object, "entries", "cli contract")?.is_empty()
    {
        return Err("rust provider contract invalid cli contract".to_string());
    }
    for relative in [
        "guardrails/port-bar.json",
        "guardrails/ontology.json",
        "guardrails/statecharts/workspace-project.json",
        "guardrails/fuzz/corpus.json",
    ] {
        let document = read_json(root, relative)?;
        let document_object = object(&document, relative)?;
        if int_field(document_object, "version", relative)? != 1 {
            return Err(format!("rust provider contract invalid {relative}"));
        }
        if relative.ends_with("workspace-project.json")
            && string_field(document_object, "id", relative)? != "workspace-project"
        {
            return Err(format!("rust provider contract invalid {relative}"));
        }
    }
    let corpus = read_json(root, "guardrails/fuzz/corpus.json")?;
    let corpus_object = object(&corpus, "fuzz corpus")?;
    if !corpus_object.get("valid").is_some_and(Value::is_object)
        || !corpus_object.get("hostile").is_some_and(Value::is_object)
    {
        return Err("rust provider contract invalid fuzz corpus".to_string());
    }
    Ok(())
}

struct RenderedEntry {
    candidate: String,
    content: Vec<u8>,
}

fn render_direct(root: &Path, definition: &DirectDef) -> Result<Vec<u8>, String> {
    match definition.media {
        Media::Json => {
            let value = read_json(root, &definition.oracle)?;
            let transformed = match definition.transform {
                Transform::Identity => value,
                Transform::BehaviorConfig => project_behavior_config(&value)?.0,
                Transform::FuzzConfig => project_fuzz_config(&value)?,
            };
            Ok(render_json(&transformed)?.into_bytes())
        }
        Media::Text => {
            if definition.transform != Transform::Identity {
                return Err("rust provider contract bundle definition invalid".to_string());
            }
            Ok(read_normalized_text(root, &definition.oracle)?.into_bytes())
        }
    }
}

fn expand_pattern(pattern: &str, fixture: &FixtureInfo) -> String {
    pattern
        .replace("<id>", &fixture.id)
        .replace("<basename>", &fixture.basename)
}

fn render_fixture_entries(
    root: &Path,
    definition: &BundleDef,
    fixtures: &[FixtureInfo],
) -> Result<Vec<RenderedEntry>, String> {
    let mut entries = Vec::new();
    for fixture in fixtures {
        let fixture_candidate = expand_pattern(&definition.fixtures_pattern, fixture);
        let fixture_content = fs::read_to_string(join_posix(root, &fixture.source_file))
            .map_err(|_| format!("rust provider contract missing {}", fixture.source_file))?;
        entries.push(RenderedEntry {
            candidate: fixture_candidate,
            content: normalize_text(&fixture_content).into_bytes(),
        });
        let snapshot_candidate = expand_pattern(&definition.snapshots_pattern, fixture);
        let snapshot_value = read_json(root, &fixture.snapshot)?;
        entries.push(RenderedEntry {
            candidate: snapshot_candidate,
            content: render_json(&snapshot_value)?.into_bytes(),
        });
    }
    Ok(entries)
}

fn validate_fixture_files(root: &Path, fixtures: &[FixtureInfo]) -> Result<(), String> {
    for fixture in fixtures {
        if !join_posix(root, &fixture.source_file).is_file() {
            return Err(format!(
                "rust provider contract missing {}",
                fixture.source_file
            ));
        }
        if !join_posix(root, &fixture.snapshot).is_file() {
            return Err(format!(
                "rust provider contract missing {}",
                fixture.snapshot
            ));
        }
    }
    Ok(())
}

pub fn render_candidate_bundle(root: &Path) -> Result<BTreeMap<String, Vec<u8>>, String> {
    validate_fixed_documents(root)?;
    let port_config = read_json(root, "guardrails/contracts/port/config.json")?;
    let behavior_config = read_json(root, "guardrails/contracts/behavior/config.json")?;
    let behavior_object = object(&behavior_config, "behavior config")?;
    if array_field(behavior_object, "fixtures", "behavior config")?.len() != 13 {
        return Err("rust provider contract behavior fixtures count must be 13".to_string());
    }
    let (_, fixtures) = project_behavior_config(&behavior_config)?;
    validate_fixture_files(root, &fixtures)?;
    let fuzz_config = read_json(root, "guardrails/fuzz/config.json")?;
    project_fuzz_config(&fuzz_config)?;
    let definition = parse_bundle_definition(&port_config)?;
    let mut entries = Vec::new();
    for direct in &definition.direct {
        entries.push(RenderedEntry {
            candidate: direct.candidate.clone(),
            content: render_direct(root, direct)?,
        });
    }
    entries.extend(render_fixture_entries(root, &definition, &fixtures)?);
    let paths: Vec<String> = entries
        .iter()
        .map(|entry| entry.candidate.clone())
        .collect();
    validate_candidate_layout(&paths)?;
    if entries.len() != 37 {
        return Err("rust provider contract bundle artifact count mismatch".to_string());
    }
    let mut rendered = BTreeMap::new();
    for entry in entries {
        rendered.insert(entry.candidate, entry.content);
    }
    Ok(rendered)
}

pub use crate::fuzz_contract::project_fuzz_config;
