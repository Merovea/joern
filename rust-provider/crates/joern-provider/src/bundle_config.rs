use crate::contracts::{array_field, int_field, object, string_field};
use crate::paths::is_safe_relative_path;
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Media {
    Json,
    Text,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Transform {
    Identity,
    BehaviorConfig,
    FuzzConfig,
}

pub struct DirectDef {
    pub id: String,
    pub oracle: String,
    pub candidate: String,
    pub media: Media,
    pub transform: Transform,
}

pub struct BundleDef {
    pub direct: Vec<DirectDef>,
    pub fixtures_pattern: String,
    pub snapshots_pattern: String,
}

fn parse_direct_definition(artifact: &Map<String, Value>) -> Result<DirectDef, String> {
    let expected_keys: BTreeSet<String> = ["candidate", "id", "media", "oracle", "transform"]
        .iter()
        .map(|key| key.to_string())
        .collect();
    let keys: BTreeSet<String> = artifact.keys().cloned().collect();
    if keys != expected_keys {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let id = string_field(artifact, "id", "bundle artifact")?;
    if !is_safe_relative_path(&id) {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let oracle = string_field(artifact, "oracle", "bundle artifact")?;
    let candidate = string_field(artifact, "candidate", "bundle artifact")?;
    if !is_safe_relative_path(&oracle) || !is_safe_relative_path(&candidate) {
        return Err(format!(
            "rust provider contract candidate path unsafe {candidate}"
        ));
    }
    let media = match string_field(artifact, "media", "bundle artifact")?.as_str() {
        "json" => Media::Json,
        "text" => Media::Text,
        _ => return Err("rust provider contract bundle definition invalid".to_string()),
    };
    let transform = match string_field(artifact, "transform", "bundle artifact")?.as_str() {
        "identity" => Transform::Identity,
        "behavior-config" => Transform::BehaviorConfig,
        "fuzz-config" => Transform::FuzzConfig,
        _ => return Err("rust provider contract bundle definition invalid".to_string()),
    };
    if transform != Transform::Identity && media != Media::Json {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(DirectDef {
        id,
        oracle,
        candidate,
        media,
        transform,
    })
}

fn parse_expansion_definition(
    artifact: &Map<String, Value>,
    expected_kind: &str,
    expected_pattern: &str,
) -> Result<(), String> {
    let expected_keys: BTreeSet<String> = ["candidatePattern", "id", "media", "oracleKind"]
        .iter()
        .map(|key| key.to_string())
        .collect();
    let keys: BTreeSet<String> = artifact.keys().cloned().collect();
    if keys != expected_keys
        || string_field(artifact, "oracleKind", "bundle artifact")? != expected_kind
    {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    if string_field(artifact, "candidatePattern", "bundle artifact")? != expected_pattern {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let expected_media = if expected_kind == "behavior-fixtures" {
        "text"
    } else {
        "json"
    };
    if string_field(artifact, "media", "bundle artifact")? != expected_media {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let id = string_field(artifact, "id", "bundle artifact")?;
    if !is_safe_relative_path(&id) {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(())
}

pub(crate) fn parse_bundle_definition(config: &Value) -> Result<BundleDef, String> {
    let config_object = object(config, "port config")?;
    if int_field(config_object, "version", "port config")? != 1 {
        return Err("rust provider contract port config version must be 1".to_string());
    }
    let bundle = object(
        config_object
            .get("bundle")
            .ok_or_else(|| "rust provider contract bundle definition invalid".to_string())?,
        "bundle config",
    )?;
    if int_field(bundle, "version", "bundle config")? != 1
        || bundle.get("candidateManifest")
            != Some(&json!({"path":"manifest.json","provider":"rust","version":1}))
        || bundle.get("snapshotExclusions") != Some(&json!({"META_DATA":["HASH","ROOT"]}))
    {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let artifact_values = array_field(bundle, "artifacts", "bundle config")?;
    if artifact_values.len() != 13 {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let mut direct = Vec::new();
    let mut fixtures_pattern = None;
    let mut snapshots_pattern = None;
    let mut ids = BTreeSet::new();
    for artifact_value in artifact_values {
        let artifact = object(artifact_value, "bundle artifact")?;
        let id = string_field(artifact, "id", "bundle artifact")?;
        if !ids.insert(id.clone()) {
            return Err("rust provider contract bundle definition invalid".to_string());
        }
        if artifact.contains_key("oracleKind") {
            match artifact.get("oracleKind").and_then(Value::as_str) {
                Some("behavior-fixtures") => {
                    parse_expansion_definition(
                        artifact,
                        "behavior-fixtures",
                        "behavior/fixtures/<id>/<basename>",
                    )?;
                    if fixtures_pattern.is_some() {
                        return Err("rust provider contract bundle definition invalid".to_string());
                    }
                    fixtures_pattern = Some("behavior/fixtures/<id>/<basename>".to_string());
                }
                Some("behavior-snapshots") => {
                    parse_expansion_definition(
                        artifact,
                        "behavior-snapshots",
                        "behavior/snapshots/<id>.json",
                    )?;
                    if snapshots_pattern.is_some() {
                        return Err("rust provider contract bundle definition invalid".to_string());
                    }
                    snapshots_pattern = Some("behavior/snapshots/<id>.json".to_string());
                }
                _ => return Err("rust provider contract bundle definition invalid".to_string()),
            }
        } else {
            direct.push(parse_direct_definition(artifact)?);
        }
    }
    if direct.len() != 11 {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(BundleDef {
        direct,
        fixtures_pattern: fixtures_pattern
            .ok_or_else(|| "rust provider contract bundle definition invalid".to_string())?,
        snapshots_pattern: snapshots_pattern
            .ok_or_else(|| "rust provider contract bundle definition invalid".to_string())?,
    })
}
