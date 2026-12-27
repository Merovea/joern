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

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ExpansionKind {
    BehaviorFixtures,
    BehaviorSnapshots,
    QuerydbFixtures,
    QuerydbExpected,
    CliFixtures,
}

pub struct DirectDef {
    pub id: String,
    pub oracle: String,
    pub candidate: String,
    pub media: Media,
    pub transform: Transform,
}

pub struct ExpansionDef {
    pub id: String,
    pub kind: ExpansionKind,
    pub pattern: String,
    pub media: Media,
}

pub enum ArtifactDef {
    Direct(DirectDef),
    Expansion(ExpansionDef),
}

pub struct BundleDef {
    pub artifacts: Vec<ArtifactDef>,
}

fn parse_media(value: &str) -> Result<Media, String> {
    match value {
        "json" => Ok(Media::Json),
        "text" => Ok(Media::Text),
        _ => Err("rust provider contract bundle definition invalid".to_string()),
    }
}

fn parse_transform(value: &str) -> Result<Transform, String> {
    match value {
        "identity" => Ok(Transform::Identity),
        "behavior-config" => Ok(Transform::BehaviorConfig),
        "fuzz-config" => Ok(Transform::FuzzConfig),
        _ => Err("rust provider contract bundle definition invalid".to_string()),
    }
}

fn keys_match(artifact: &Map<String, Value>, expected: &[&str]) -> bool {
    let expected_keys: BTreeSet<String> = expected.iter().map(|key| key.to_string()).collect();
    artifact.keys().cloned().collect::<BTreeSet<String>>() == expected_keys
}

fn parse_direct_definition(artifact: &Map<String, Value>) -> Result<DirectDef, String> {
    if !keys_match(
        artifact,
        &["candidate", "id", "media", "oracle", "transform"],
    ) {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let id = string_field(artifact, "id", "bundle artifact")?;
    if !is_safe_relative_path(&id) || id.contains('/') {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let oracle = string_field(artifact, "oracle", "bundle artifact")?;
    let candidate = string_field(artifact, "candidate", "bundle artifact")?;
    if !is_safe_relative_path(&oracle) || !is_safe_relative_path(&candidate) {
        return Err(format!(
            "rust provider contract candidate path unsafe {candidate}"
        ));
    }
    let media = parse_media(&string_field(artifact, "media", "bundle artifact")?)?;
    let transform = parse_transform(&string_field(artifact, "transform", "bundle artifact")?)?;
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

fn expansion_spec(kind_name: &str) -> Option<(ExpansionKind, &'static str, Media)> {
    match kind_name {
        "behavior-fixtures" => Some((
            ExpansionKind::BehaviorFixtures,
            "behavior/fixtures/<id>/<basename>",
            Media::Text,
        )),
        "behavior-snapshots" => Some((
            ExpansionKind::BehaviorSnapshots,
            "behavior/snapshots/<id>.json",
            Media::Json,
        )),
        "querydb-fixtures" => Some((
            ExpansionKind::QuerydbFixtures,
            "querydb/fixtures/<id>/<basename>",
            Media::Text,
        )),
        "querydb-expected" => Some((
            ExpansionKind::QuerydbExpected,
            "querydb/expected/<id>.json",
            Media::Json,
        )),
        "cli-fixtures" => Some((
            ExpansionKind::CliFixtures,
            "cli/fixtures/<id>/<file>",
            Media::Text,
        )),
        _ => None,
    }
}

fn parse_expansion_definition(artifact: &Map<String, Value>) -> Result<ExpansionDef, String> {
    if !keys_match(artifact, &["candidatePattern", "id", "media", "oracleKind"]) {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let kind_name = string_field(artifact, "oracleKind", "bundle artifact")?;
    let Some((kind, expected_pattern, expected_media)) = expansion_spec(&kind_name) else {
        return Err("rust provider contract bundle definition invalid".to_string());
    };
    if string_field(artifact, "candidatePattern", "bundle artifact")? != expected_pattern {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let media = parse_media(&string_field(artifact, "media", "bundle artifact")?)?;
    if media != expected_media {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let id = string_field(artifact, "id", "bundle artifact")?;
    if !is_safe_relative_path(&id) || id.contains('/') {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(ExpansionDef {
        id,
        kind,
        pattern: expected_pattern.to_string(),
        media,
    })
}

fn validate_snapshot_exclusions(bundle: &Map<String, Value>) -> Result<(), String> {
    if bundle.get("snapshotExclusions") != Some(&json!({"META_DATA":["HASH","ROOT"]})) {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(())
}

pub(crate) fn parse_bundle_definition(config: &Value) -> Result<BundleDef, String> {
    let config_object = object(config, "port config")?;
    if int_field(config_object, "version", "port config")? != 1 {
        return Err("rust provider contract port config version must be 1".to_string());
    }
    let bundle_value = config_object
        .get("bundle")
        .ok_or_else(|| "rust provider contract bundle definition invalid".to_string())?;
    let bundle = object(bundle_value, "bundle config")?;
    if int_field(bundle, "version", "bundle config")? != 1
        || bundle.get("candidateManifest")
            != Some(&json!({"path":"manifest.json","provider":"rust","version":1}))
    {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    validate_snapshot_exclusions(bundle)?;
    let artifact_values = array_field(bundle, "artifacts", "bundle config")?;
    if artifact_values.len() != 25 {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    let mut artifacts = Vec::new();
    let mut ids = BTreeSet::new();
    let mut expansion_kinds = BTreeSet::new();
    let mut direct_count = 0;
    for artifact_value in artifact_values {
        let artifact = object(artifact_value, "bundle artifact")?;
        let id = string_field(artifact, "id", "bundle artifact")?;
        if !ids.insert(id.to_ascii_lowercase()) {
            return Err("rust provider contract bundle definition invalid".to_string());
        }
        if artifact.contains_key("oracleKind") {
            let definition = parse_expansion_definition(artifact)?;
            if !expansion_kinds.insert(definition.kind) {
                return Err("rust provider contract bundle definition invalid".to_string());
            }
            artifacts.push(ArtifactDef::Expansion(definition));
        } else {
            direct_count += 1;
            artifacts.push(ArtifactDef::Direct(parse_direct_definition(artifact)?));
        }
    }
    if direct_count != 20 || expansion_kinds.len() != 5 {
        return Err("rust provider contract bundle definition invalid".to_string());
    }
    Ok(BundleDef { artifacts })
}
