use crate::paths::{is_safe_relative_path, relative_posix};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as FmtWrite;
use std::fs;
use std::path::Path;
use std::process::Command;

pub fn is_commit(value: &str) -> bool {
    value.len() == 40
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

pub fn is_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

fn git_output(candidate_repo: &Path, arguments: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(arguments)
        .current_dir(candidate_repo)
        .output()
        .map_err(|_| "rust provider candidate repo unavailable".to_string())?;
    if !output.status.success() {
        return Err("rust provider candidate repo unavailable".to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn producer_relative_path(
    candidate_repo: &Path,
    producer_path: &Path,
) -> Result<(String, Vec<u8>), String> {
    let repo_real = fs::canonicalize(candidate_repo)
        .map_err(|_| "rust provider candidate repo unavailable".to_string())?;
    let producer_real = fs::canonicalize(producer_path)
        .map_err(|_| format!("rust provider producer missing {}", producer_path.display()))?;
    if !producer_real.is_file() {
        return Err(format!(
            "rust provider producer missing {}",
            producer_path.display()
        ));
    }
    let relative = relative_posix(&repo_real, &producer_real).ok_or_else(|| {
        format!(
            "rust provider unsafe producer path {}",
            producer_path.display()
        )
    })?;
    let bytes = fs::read(&producer_real)
        .map_err(|_| format!("rust provider producer missing {}", producer_path.display()))?;
    Ok((relative, bytes))
}

pub fn normalized_generator_command(producer_path: &str, oracle_commit: &str) -> Vec<String> {
    [
        producer_path,
        "export",
        "--source-root",
        "<source-root>",
        "--output",
        "<candidate-bundle>",
        "--candidate-repo",
        "<candidate-repo>",
        "--oracle-commit",
        oracle_commit,
    ]
    .iter()
    .map(|part| part.to_string())
    .collect()
}

pub struct ConformanceCounts {
    pub probes: i64,
    pub commands: i64,
    pub workflows: i64,
    pub formats: i64,
    pub interchange_formats: i64,
    pub round_trips: i64,
}

fn require_manifest_conformance_object(
    value: &Value,
    keys: &[&str],
) -> Result<Map<String, Value>, String> {
    let object = value
        .as_object()
        .ok_or_else(|| "rust provider conformance invalid".to_string())?;
    let expected: BTreeSet<String> = keys.iter().map(|key| key.to_string()).collect();
    if object.keys().cloned().collect::<BTreeSet<String>>() != expected {
        return Err("rust provider conformance invalid".to_string());
    }
    Ok(object.clone())
}

fn require_conformance_count(object: &Map<String, Value>, key: &str) -> Result<i64, String> {
    object
        .get(key)
        .and_then(Value::as_i64)
        .filter(|value| *value >= 0)
        .ok_or_else(|| "rust provider conformance invalid".to_string())
}

fn require_conformance_path(
    object: &Map<String, Value>,
    key: &str,
    expected: &str,
) -> Result<(), String> {
    if object.get(key).and_then(Value::as_str) != Some(expected) {
        return Err("rust provider conformance invalid".to_string());
    }
    Ok(())
}

pub fn parse_conformance_counts(config: &Value) -> Result<ConformanceCounts, String> {
    let config_object = config
        .as_object()
        .ok_or_else(|| "rust provider conformance invalid".to_string())?;
    let conformance_value = config_object
        .get("conformance")
        .ok_or_else(|| "rust provider conformance invalid".to_string())?;
    let conformance = require_manifest_conformance_object(
        conformance_value,
        &["version", "cli", "serialization"],
    )?;
    if conformance.get("version").and_then(Value::as_i64) != Some(1) {
        return Err("rust provider conformance invalid".to_string());
    }
    let cli = require_manifest_conformance_object(
        conformance
            .get("cli")
            .ok_or_else(|| "rust provider conformance invalid".to_string())?,
        &["runner", "contract", "fixtures", "counts"],
    )?;
    require_conformance_path(&cli, "runner", "guardrails/scripts/check_cli_contract.py")?;
    require_conformance_path(&cli, "contract", "cli.json")?;
    require_conformance_path(&cli, "fixtures", "cli/fixtures")?;
    let cli_counts = require_manifest_conformance_object(
        cli.get("counts")
            .ok_or_else(|| "rust provider conformance invalid".to_string())?,
        &["probes", "commands", "workflows"],
    )?;
    let probes = require_conformance_count(&cli_counts, "probes")?;
    let commands = require_conformance_count(&cli_counts, "commands")?;
    let workflows = require_conformance_count(&cli_counts, "workflows")?;
    if (probes, commands, workflows) != (21, 25, 3) {
        return Err("rust provider conformance invalid".to_string());
    }
    let serialization = require_manifest_conformance_object(
        conformance
            .get("serialization")
            .ok_or_else(|| "rust provider conformance invalid".to_string())?,
        &[
            "verifier",
            "contract",
            "roundtrips",
            "graphSnapshot",
            "counts",
        ],
    )?;
    require_conformance_path(
        &serialization,
        "verifier",
        "guardrails/scripts/check-cli-serialization.mjs",
    )?;
    require_conformance_path(&serialization, "contract", "serialization/formats.json")?;
    require_conformance_path(
        &serialization,
        "roundtrips",
        "serialization/roundtrips.json",
    )?;
    require_conformance_path(
        &serialization,
        "graphSnapshot",
        "serialization/roundtrips.json",
    )?;
    let serialization_counts = require_manifest_conformance_object(
        serialization
            .get("counts")
            .ok_or_else(|| "rust provider conformance invalid".to_string())?,
        &["formats", "interchangeFormats", "roundTrips"],
    )?;
    let formats = require_conformance_count(&serialization_counts, "formats")?;
    let interchange_formats =
        require_conformance_count(&serialization_counts, "interchangeFormats")?;
    let round_trips = require_conformance_count(&serialization_counts, "roundTrips")?;
    if (formats, interchange_formats, round_trips) != (9, 8, 7) {
        return Err("rust provider conformance invalid".to_string());
    }
    Ok(ConformanceCounts {
        probes,
        commands,
        workflows,
        formats,
        interchange_formats,
        round_trips,
    })
}

fn required_artifact_bytes<'a>(
    artifacts: &'a BTreeMap<String, Vec<u8>>,
    relative: &str,
) -> Result<&'a [u8], String> {
    artifacts
        .get(relative)
        .map(Vec::as_slice)
        .ok_or_else(|| format!("rust provider conformance artifact missing {relative}"))
}

pub fn build_conformance(
    config: &Value,
    artifacts: &BTreeMap<String, Vec<u8>>,
) -> Result<Value, String> {
    let counts = parse_conformance_counts(config)?;
    let cli_runner = required_artifact_bytes(artifacts, "cli/check_cli_contract.py")?;
    let cli_contract = required_artifact_bytes(artifacts, "cli.json")?;
    let serialization_runner =
        required_artifact_bytes(artifacts, "serialization/check-cli-serialization.mjs")?;
    let serialization_contract = required_artifact_bytes(artifacts, "serialization/formats.json")?;
    Ok(json!({
        "cli": {
            "runnerSha256": sha256_hex(cli_runner),
            "contractSha256": sha256_hex(cli_contract),
            "probes": counts.probes,
            "commands": counts.commands,
            "workflows": counts.workflows
        },
        "serialization": {
            "runnerSha256": sha256_hex(serialization_runner),
            "contractSha256": sha256_hex(serialization_contract),
            "formats": counts.formats,
            "interchangeFormats": counts.interchange_formats,
            "roundTrips": counts.round_trips
        }
    }))
}

pub fn build_manifest(
    candidate_repo: &Path,
    producer_path: &Path,
    artifacts: &BTreeMap<String, Vec<u8>>,
    oracle_commit: &str,
    port_config: &Value,
) -> Result<Value, String> {
    if !is_commit(oracle_commit) {
        return Err("rust provider oracle commit invalid".to_string());
    }
    let implementation_commit = git_output(candidate_repo, &["rev-parse", "HEAD"])?;
    if !is_commit(&implementation_commit) {
        return Err("rust provider candidate repo unavailable".to_string());
    }
    let status = git_output(candidate_repo, &["status", "--porcelain"])?;
    if !status.is_empty() {
        return Err("rust provider candidate tree dirty".to_string());
    }
    let (producer_relative, producer_bytes) =
        producer_relative_path(candidate_repo, producer_path)?;
    let mut artifact_hashes = Map::new();
    for (relative, content) in artifacts {
        artifact_hashes.insert(relative.clone(), Value::String(sha256_hex(content)));
    }
    let conformance = build_conformance(port_config, artifacts)?;
    Ok(json!({
        "version": 1,
        "provider": "rust",
        "implementationCommit": implementation_commit,
        "cleanTree": true,
        "producer": {
            "path": producer_relative,
            "sha256": sha256_hex(&producer_bytes)
        },
        "generatorCommand": normalized_generator_command(&producer_relative, oracle_commit),
        "oracleCommit": oracle_commit,
        "artifacts": Value::Object(artifact_hashes),
        "conformance": conformance
    }))
}

fn validate_manifest_top(manifest: &Map<String, Value>) -> Result<(), String> {
    if manifest.get("version").and_then(Value::as_i64) != Some(1)
        || manifest.get("provider").and_then(Value::as_str) != Some("rust")
        || manifest.get("cleanTree").and_then(Value::as_bool) != Some(true)
    {
        return Err("rust provider manifest invalid".to_string());
    }
    for key in ["implementationCommit", "oracleCommit"] {
        let commit = manifest
            .get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| "rust provider manifest invalid".to_string())?;
        if !is_commit(commit) {
            return Err("rust provider manifest invalid".to_string());
        }
    }
    Ok(())
}

fn validate_manifest_producer(manifest: &Map<String, Value>) -> Result<String, String> {
    let producer = manifest
        .get("producer")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    let expected_producer_keys: BTreeSet<String> = ["path", "sha256"]
        .iter()
        .map(|key| key.to_string())
        .collect();
    if producer.keys().cloned().collect::<BTreeSet<String>>() != expected_producer_keys {
        return Err("rust provider manifest invalid".to_string());
    }
    let producer_path = producer
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    let producer_hash = producer
        .get("sha256")
        .and_then(Value::as_str)
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    if !is_safe_relative_path(producer_path) || !is_hash(producer_hash) {
        return Err("rust provider manifest invalid".to_string());
    }
    Ok(producer_path.to_string())
}

fn validate_manifest_generator(
    manifest: &Map<String, Value>,
    producer_path: &str,
) -> Result<(), String> {
    let generator_command = manifest
        .get("generatorCommand")
        .and_then(Value::as_array)
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    if generator_command.is_empty()
        || !generator_command
            .iter()
            .all(|part| part.as_str().is_some_and(|text| !text.is_empty()))
        || generator_command.first().and_then(Value::as_str) != Some(producer_path)
    {
        return Err("rust provider manifest invalid".to_string());
    }
    Ok(())
}

fn validate_manifest_artifacts(manifest: &Map<String, Value>) -> Result<(), String> {
    let artifacts = manifest
        .get("artifacts")
        .and_then(Value::as_object)
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    if artifacts.is_empty()
        || !artifacts
            .iter()
            .all(|(path, hash)| is_safe_relative_path(path) && hash.as_str().is_some_and(is_hash))
    {
        return Err("rust provider manifest invalid".to_string());
    }
    Ok(())
}

fn validate_manifest_conformance(manifest: &Map<String, Value>) -> Result<(), String> {
    let conformance = require_manifest_conformance_object(
        manifest
            .get("conformance")
            .ok_or_else(|| "rust provider manifest invalid".to_string())?,
        &["cli", "serialization"],
    )?;
    let cli = require_manifest_conformance_object(
        conformance
            .get("cli")
            .ok_or_else(|| "rust provider manifest invalid".to_string())?,
        &[
            "runnerSha256",
            "contractSha256",
            "probes",
            "commands",
            "workflows",
        ],
    )?;
    let serialization = require_manifest_conformance_object(
        conformance
            .get("serialization")
            .ok_or_else(|| "rust provider manifest invalid".to_string())?,
        &[
            "runnerSha256",
            "contractSha256",
            "formats",
            "interchangeFormats",
            "roundTrips",
        ],
    )?;
    for object in [&cli, &serialization] {
        for key in ["runnerSha256", "contractSha256"] {
            if !object.get(key).and_then(Value::as_str).is_some_and(is_hash) {
                return Err("rust provider manifest invalid".to_string());
            }
        }
        for (_, value) in object.iter() {
            if let Some(number) = value.as_i64() {
                if number < 0 {
                    return Err("rust provider manifest invalid".to_string());
                }
            }
        }
    }
    for key in ["probes", "commands", "workflows"] {
        if cli.get(key).and_then(Value::as_i64).is_none() {
            return Err("rust provider manifest invalid".to_string());
        }
    }
    for key in ["formats", "interchangeFormats", "roundTrips"] {
        if serialization.get(key).and_then(Value::as_i64).is_none() {
            return Err("rust provider manifest invalid".to_string());
        }
    }
    Ok(())
}

pub fn validate_manifest_header(value: &Value) -> Result<(), String> {
    let manifest = value
        .as_object()
        .ok_or_else(|| "rust provider manifest invalid".to_string())?;
    let expected_keys: BTreeSet<String> = [
        "artifacts",
        "cleanTree",
        "conformance",
        "generatorCommand",
        "implementationCommit",
        "oracleCommit",
        "producer",
        "provider",
        "version",
    ]
    .iter()
    .map(|key| key.to_string())
    .collect();
    if manifest.keys().cloned().collect::<BTreeSet<String>>() != expected_keys {
        return Err("rust provider manifest invalid".to_string());
    }
    validate_manifest_top(manifest)?;
    let producer_path = validate_manifest_producer(manifest)?;
    validate_manifest_generator(manifest, &producer_path)?;
    validate_manifest_artifacts(manifest)?;
    validate_manifest_conformance(manifest)?;
    Ok(())
}
