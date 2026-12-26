use crate::bundle_config::{ArtifactDef, BundleDef, DirectDef, ExpansionKind, Media, Transform};
use crate::contract_validation::validate_fixed_documents;
use crate::contracts::{
    array_field, normalize_text, object, project_behavior_config, project_fuzz_config, read_json,
    sort_string_values, string_array_field, string_field, FixtureInfo,
};
use crate::ordered_json::{parse_ordered_json, OrderedJson};
use crate::paths::{basename_posix, join_posix, validate_candidate_layout};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

fn read_text(root: &Path, relative: &str) -> Result<String, String> {
    let path = join_posix(root, relative);
    fs::read_to_string(&path).map_err(|_| format!("rust provider contract missing {relative}"))
}

fn render_ordered_file(root: &Path, relative: &str) -> Result<Vec<u8>, String> {
    let text = read_text(root, relative)?;
    let ordered = parse_ordered_json(&text, relative)?;
    Ok(ordered.render().into_bytes())
}

fn normalized_text_file(root: &Path, relative: &str) -> Result<Vec<u8>, String> {
    Ok(normalize_text(&read_text(root, relative)?).into_bytes())
}

fn ordered_field<'a>(
    value: &'a OrderedJson,
    key: &str,
    label: &str,
) -> Result<&'a OrderedJson, String> {
    value
        .get(key)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

fn ordered_string_field(value: &OrderedJson, key: &str, label: &str) -> Result<String, String> {
    ordered_field(value, key, label)?
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

fn ordered_int_field(value: &OrderedJson, key: &str, label: &str) -> Result<i64, String> {
    ordered_field(value, key, label)?
        .as_i64()
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

fn ordered_bool_field(value: &OrderedJson, key: &str, label: &str) -> Result<bool, String> {
    ordered_field(value, key, label)?
        .as_bool()
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

fn ordered_array_field<'a>(
    value: &'a OrderedJson,
    key: &str,
    label: &str,
) -> Result<&'a [OrderedJson], String> {
    ordered_field(value, key, label)?
        .as_array()
        .ok_or_else(|| format!("rust provider contract invalid {label}"))
}

fn ordered_string_array(
    value: &OrderedJson,
    key: &str,
    label: &str,
) -> Result<Vec<String>, String> {
    ordered_array_field(value, key, label)?
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| format!("rust provider contract invalid {label}"))
        })
        .collect()
}

fn project_behavior_ordered(
    value: &OrderedJson,
) -> Result<(OrderedJson, Vec<FixtureInfo>), String> {
    if ordered_int_field(value, "version", "behavior config")? != 2 {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let fixture_values = ordered_array_field(value, "fixtures", "behavior config")?;
    if fixture_values.is_empty() || fixture_values.len() > 13 {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let excluded = ordered_field(value, "excluded", "behavior config")?.clone();
    if excluded.as_array().is_none() {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let mut dataflow_gaps = ordered_string_array(value, "dataflowGapFrontends", "behavior config")?;
    sort_string_values(&mut dataflow_gaps);
    let mut fixtures = Vec::new();
    let mut projected = Vec::new();
    for fixture_value in fixture_values {
        let id = ordered_string_field(fixture_value, "id", "behavior fixture")?;
        let frontend = ordered_string_field(fixture_value, "frontend", "behavior fixture")?;
        let language = ordered_string_field(fixture_value, "language", "behavior fixture")?;
        let source_file = ordered_string_field(fixture_value, "sourceFile", "behavior fixture")?;
        let snapshot = ordered_string_field(fixture_value, "snapshot", "behavior fixture")?;
        let dataflow = ordered_bool_field(fixture_value, "dataflow", "behavior fixture")?;
        let basename = basename_posix(&source_file)
            .ok_or_else(|| "rust provider contract invalid behavior config".to_string())?
            .to_string();
        fixtures.push(FixtureInfo {
            id: id.clone(),
            source_file,
            snapshot,
            basename: basename.clone(),
        });
        projected.push((id.clone(), frontend, language, basename, dataflow));
    }
    fixtures.sort_by(|left, right| left.id.cmp(&right.id));
    projected.sort_by(|left, right| left.0.cmp(&right.0));
    let fixture_list = projected
        .into_iter()
        .map(|(id, frontend, language, basename, dataflow)| {
            OrderedJson::Object(vec![
                ("id".to_string(), OrderedJson::String(id.clone())),
                ("frontend".to_string(), OrderedJson::String(frontend)),
                ("language".to_string(), OrderedJson::String(language)),
                (
                    "sourceFile".to_string(),
                    OrderedJson::String(format!("behavior/fixtures/{id}/{basename}")),
                ),
                (
                    "snapshot".to_string(),
                    OrderedJson::String(format!("behavior/snapshots/{id}.json")),
                ),
                ("dataflow".to_string(), OrderedJson::Bool(dataflow)),
            ])
        })
        .collect();
    let divergence_value = ordered_field(value, "divergences", "behavior config")?;
    if divergence_value.as_array().is_none() {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    let result = OrderedJson::Object(vec![
        ("version".to_string(), OrderedJson::Number(2)),
        ("fixtures".to_string(), OrderedJson::Array(fixture_list)),
        ("excluded".to_string(), excluded),
        (
            "dataflowGapFrontends".to_string(),
            OrderedJson::Array(dataflow_gaps.into_iter().map(OrderedJson::String).collect()),
        ),
    ]);
    Ok((result, fixtures))
}

fn project_fuzz_target_ordered(value: &OrderedJson) -> Result<OrderedJson, String> {
    let min_cpg_inputs = ordered_int_field(value, "minCpgInputs", "fuzz target")?;
    if min_cpg_inputs < 1 {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    Ok(OrderedJson::Object(vec![
        (
            "frontend".to_string(),
            OrderedJson::String(ordered_string_field(value, "frontend", "fuzz target")?),
        ),
        (
            "kind".to_string(),
            OrderedJson::String(ordered_string_field(value, "kind", "fuzz target")?),
        ),
        (
            "language".to_string(),
            OrderedJson::String(ordered_string_field(value, "language", "fuzz target")?),
        ),
        (
            "corpusKeys".to_string(),
            OrderedJson::Array(
                ordered_string_array(value, "corpusKeys", "fuzz target")?
                    .into_iter()
                    .map(OrderedJson::String)
                    .collect(),
            ),
        ),
        (
            "validKeys".to_string(),
            OrderedJson::Array(
                ordered_string_array(value, "validKeys", "fuzz target")?
                    .into_iter()
                    .map(OrderedJson::String)
                    .collect(),
            ),
        ),
        (
            "minCpgInputs".to_string(),
            OrderedJson::Number(min_cpg_inputs),
        ),
    ]))
}

fn project_fuzz_ordered(value: &OrderedJson) -> Result<OrderedJson, String> {
    let cases_per_seed = ordered_int_field(value, "casesPerSeed", "fuzz config")?;
    let nightly_cases_per_seed = ordered_int_field(value, "nightlyCasesPerSeed", "fuzz config")?;
    let max_input_bytes = ordered_int_field(value, "maxInputBytes", "fuzz config")?;
    if ordered_int_field(value, "version", "fuzz config")? != 1
        || cases_per_seed <= 0
        || nightly_cases_per_seed <= 0
        || max_input_bytes <= 0
    {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let seeds = ordered_field(value, "seeds", "fuzz config")?.clone();
    let nightly_seeds = ordered_field(value, "nightlySeeds", "fuzz config")?.clone();
    if seeds.as_array().is_none() || nightly_seeds.as_array().is_none() {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let excluded = ordered_field(value, "excluded", "fuzz config")?.clone();
    if excluded.as_array().is_none() {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let mut targets = Vec::new();
    for target_value in ordered_array_field(value, "targets", "fuzz config")? {
        targets.push(project_fuzz_target_ordered(target_value)?);
    }
    if targets.is_empty() {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    targets.sort_by(|left, right| {
        let left_frontend = left
            .get("frontend")
            .and_then(OrderedJson::as_str)
            .unwrap_or("");
        let right_frontend = right
            .get("frontend")
            .and_then(OrderedJson::as_str)
            .unwrap_or("");
        left_frontend.cmp(right_frontend)
    });
    Ok(OrderedJson::Object(vec![
        ("version".to_string(), OrderedJson::Number(1)),
        ("seeds".to_string(), seeds),
        (
            "casesPerSeed".to_string(),
            OrderedJson::Number(cases_per_seed),
        ),
        ("nightlySeeds".to_string(), nightly_seeds),
        (
            "nightlyCasesPerSeed".to_string(),
            OrderedJson::Number(nightly_cases_per_seed),
        ),
        (
            "maxInputBytes".to_string(),
            OrderedJson::Number(max_input_bytes),
        ),
        (
            "corpus".to_string(),
            OrderedJson::String("fuzz/corpus.json".to_string()),
        ),
        ("targets".to_string(), OrderedJson::Array(targets)),
        ("excluded".to_string(), excluded),
    ]))
}

struct RenderedEntry {
    candidate: String,
    content: Vec<u8>,
}

fn render_direct(root: &Path, definition: &DirectDef) -> Result<Vec<u8>, String> {
    match definition.media {
        Media::Json => {
            let raw = read_text(root, &definition.oracle)?;
            let ordered = parse_ordered_json(&raw, &definition.oracle)?;
            let transformed = match definition.transform {
                Transform::Identity => ordered,
                Transform::BehaviorConfig => {
                    let source = read_json(root, &definition.oracle)?;
                    project_behavior_config(&source)?;
                    project_behavior_ordered(&ordered)?.0
                }
                Transform::FuzzConfig => {
                    let source = read_json(root, &definition.oracle)?;
                    project_fuzz_config(&source)?;
                    project_fuzz_ordered(&ordered)?
                }
            };
            Ok(transformed.render().into_bytes())
        }
        Media::Text => {
            if definition.transform != Transform::Identity {
                return Err("rust provider contract bundle definition invalid".to_string());
            }
            normalized_text_file(root, &definition.oracle)
        }
    }
}

fn expand_pattern(pattern: &str, id: &str, basename: &str) -> String {
    pattern
        .replace("<id>", id)
        .replace("<basename>", basename)
        .replace("<file>", basename)
}

fn fill_behavior_entries(
    root: &Path,
    definition: &BundleDef,
    fixtures: &[FixtureInfo],
    entries: &mut Vec<RenderedEntry>,
) -> Result<(), String> {
    for artifact in &definition.artifacts {
        let ArtifactDef::Expansion(expansion) = artifact else {
            continue;
        };
        if expansion.kind == ExpansionKind::BehaviorFixtures {
            for fixture in fixtures {
                entries.push(RenderedEntry {
                    candidate: expand_pattern(&expansion.pattern, &fixture.id, &fixture.basename),
                    content: normalized_text_file(root, &fixture.source_file)?,
                });
            }
        } else if expansion.kind == ExpansionKind::BehaviorSnapshots {
            for fixture in fixtures {
                entries.push(RenderedEntry {
                    candidate: expand_pattern(&expansion.pattern, &fixture.id, ""),
                    content: render_ordered_file(root, &fixture.snapshot)?,
                });
            }
        }
    }
    Ok(())
}

fn fill_querydb_entries(
    root: &Path,
    definition: &BundleDef,
    entries: &mut Vec<RenderedEntry>,
) -> Result<(), String> {
    let config = read_json(root, "guardrails/contracts/querydb/config.json")?;
    let traversal = read_json(root, "guardrails/contracts/querydb/traversal.json")?;
    let config_object = object(&config, "querydb config")?;
    let scanners = array_field(config_object, "scanners", "querydb config")?;
    let traversal_object = object(&traversal, "querydb traversal")?;
    let traversal_fixture = traversal_object
        .get("fixture")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider contract invalid querydb traversal".to_string())?;
    let traversal_path = string_field(traversal_fixture, "path", "querydb traversal")?;
    for artifact in &definition.artifacts {
        let ArtifactDef::Expansion(expansion) = artifact else {
            continue;
        };
        if expansion.kind == ExpansionKind::QuerydbFixtures {
            for scanner_value in scanners {
                let scanner = object(scanner_value, "querydb scanner")?;
                for relative in string_array_field(scanner, "fixtureFiles", "querydb scanner")? {
                    entries.push(RenderedEntry {
                        candidate: format!("querydb/{relative}"),
                        content: normalized_text_file(
                            root,
                            &format!("guardrails/contracts/querydb/{relative}"),
                        )?,
                    });
                }
            }
            entries.push(RenderedEntry {
                candidate: format!("querydb/{traversal_path}"),
                content: normalized_text_file(
                    root,
                    &format!("guardrails/contracts/querydb/{traversal_path}"),
                )?,
            });
        } else if expansion.kind == ExpansionKind::QuerydbExpected {
            for scanner_value in scanners {
                let scanner = object(scanner_value, "querydb scanner")?;
                let expected = string_field(scanner, "expected", "querydb scanner")?;
                entries.push(RenderedEntry {
                    candidate: format!("querydb/{expected}"),
                    content: render_ordered_file(
                        root,
                        &format!("guardrails/contracts/querydb/{expected}"),
                    )?,
                });
            }
        }
    }
    Ok(())
}

fn fill_cli_entries(
    root: &Path,
    definition: &BundleDef,
    entries: &mut Vec<RenderedEntry>,
) -> Result<(), String> {
    let cli = read_json(root, "guardrails/contracts/behavior/cli.json")?;
    let cli_object = object(&cli, "cli contract")?;
    for artifact in &definition.artifacts {
        let ArtifactDef::Expansion(expansion) = artifact else {
            continue;
        };
        if expansion.kind != ExpansionKind::CliFixtures {
            continue;
        }
        for fixture_value in array_field(cli_object, "fixtures", "cli contract")? {
            let fixture = object(fixture_value, "cli fixture")?;
            let id = string_field(fixture, "id", "cli fixture")?;
            let file = string_field(fixture, "file", "cli fixture")?;
            let basename = basename_posix(&file)
                .ok_or_else(|| "rust provider contract invalid cli contract".to_string())?;
            entries.push(RenderedEntry {
                candidate: expand_pattern(&expansion.pattern, &id, basename),
                content: normalized_text_file(
                    root,
                    &format!("guardrails/contracts/cli/fixtures/{file}"),
                )?,
            });
        }
    }
    Ok(())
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
        crate::contract_validation::validate_behavior_manifest(root, &fixture.source_file)?;
    }
    Ok(())
}

fn expansion_present(definition: &BundleDef, kind: ExpansionKind) -> bool {
    definition.artifacts.iter().any(
        |artifact| matches!(artifact, ArtifactDef::Expansion(expansion) if expansion.kind == kind),
    )
}

pub fn render_candidate_bundle(root: &Path) -> Result<BTreeMap<String, Vec<u8>>, String> {
    validate_fixed_documents(root)?;
    let port_config = read_json(root, "guardrails/contracts/port/config.json")?;
    crate::manifest::parse_conformance_counts(&port_config)?;
    let behavior_config = read_json(root, "guardrails/contracts/behavior/config.json")?;
    let (_, fixtures) = project_behavior_config(&behavior_config)?;
    validate_fixture_files(root, &fixtures)?;
    let fuzz_config = read_json(root, "guardrails/fuzz/config.json")?;
    project_fuzz_config(&fuzz_config)?;
    let definition = crate::bundle_config::parse_bundle_definition(&port_config)?;
    if !expansion_present(&definition, ExpansionKind::BehaviorFixtures)
        || !expansion_present(&definition, ExpansionKind::BehaviorSnapshots)
        || !expansion_present(&definition, ExpansionKind::QuerydbFixtures)
        || !expansion_present(&definition, ExpansionKind::QuerydbExpected)
        || !expansion_present(&definition, ExpansionKind::CliFixtures)
    {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let mut entries = Vec::new();
    for artifact in &definition.artifacts {
        if let ArtifactDef::Direct(direct) = artifact {
            entries.push(RenderedEntry {
                candidate: direct.candidate.clone(),
                content: render_direct(root, direct)?,
            });
        }
    }
    fill_behavior_entries(root, &definition, &fixtures, &mut entries)?;
    fill_querydb_entries(root, &definition, &mut entries)?;
    fill_cli_entries(root, &definition, &mut entries)?;
    let paths: Vec<String> = entries
        .iter()
        .map(|entry| entry.candidate.clone())
        .collect();
    validate_candidate_layout(&paths)?;
    if entries.len() != 134 {
        return Err("rust provider contract bundle artifact count mismatch".to_string());
    }
    let mut rendered = BTreeMap::new();
    for entry in entries {
        rendered.insert(entry.candidate, entry.content);
    }
    Ok(rendered)
}
