use crate::contracts::{normalize_lf, render_candidate_bundle};
use crate::manifest::sha256_hex;
use crate::ordered_json::{parse_ordered_json, OrderedJson};
use serde_json::Value;
use std::fs;
use std::path::Path;

const IMPLEMENTATION: &str = "rust-provider";

fn is_commit(value: &str) -> bool {
    value.len() == 40
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn parse_artifact(bytes: &[u8], relative: &str) -> Result<(OrderedJson, Value), String> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| format!("rust provider lean artifact invalid UTF-8 {relative}"))?;
    let ordered = parse_ordered_json(text, relative)?;
    let value: Value = serde_json::from_str(text)
        .map_err(|_| format!("rust provider lean artifact invalid JSON {relative}"))?;
    Ok((ordered, value))
}

fn parse_committed(root: &Path, relative: &str) -> Result<(OrderedJson, Value), String> {
    let path = root.join(relative);
    let text = fs::read_to_string(&path)
        .map_err(|_| format!("rust provider lean contract missing {relative}"))?;
    let ordered = parse_ordered_json(&text, relative)?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|_| format!("rust provider lean contract invalid JSON {relative}"))?;
    Ok((ordered, value))
}

fn input_sha256(source_root: &Path, relative: &str) -> Result<String, String> {
    let text = fs::read_to_string(source_root.join(relative))
        .map_err(|_| format!("rust provider lean contract missing {relative}"))?;
    Ok(sha256_hex(normalize_lf(&text).as_bytes()))
}

fn manifest_entry(
    implementation_commit: &str,
    invariant: &str,
    subject: &str,
    mode: &str,
    input_path: &str,
    input_sha: &str,
    data: OrderedJson,
) -> OrderedJson {
    OrderedJson::Object(vec![
        ("version".to_string(), OrderedJson::Number(1)),
        (
            "implementation".to_string(),
            OrderedJson::String(IMPLEMENTATION.to_string()),
        ),
        (
            "invariant".to_string(),
            OrderedJson::String(invariant.to_string()),
        ),
        (
            "subject".to_string(),
            OrderedJson::String(subject.to_string()),
        ),
        ("mode".to_string(), OrderedJson::String(mode.to_string())),
        (
            "implementationCommit".to_string(),
            OrderedJson::String(implementation_commit.to_string()),
        ),
        (
            "inputPath".to_string(),
            OrderedJson::String(input_path.to_string()),
        ),
        (
            "inputSha256".to_string(),
            OrderedJson::String(input_sha.to_string()),
        ),
        ("data".to_string(), data),
    ])
}

fn verify_rendered(
    source_root: &Path,
    rendered: &std::collections::BTreeMap<String, Vec<u8>>,
    artifact_relative: &str,
    committed_relative: &str,
) -> Result<OrderedJson, String> {
    let artifact_bytes = rendered
        .get(artifact_relative)
        .ok_or_else(|| format!("rust provider lean artifact missing {artifact_relative}"))?;
    let (ordered, value) = parse_artifact(artifact_bytes, artifact_relative)?;
    let (_, committed_value) = parse_committed(source_root, committed_relative)?;
    if value != committed_value {
        return Err(format!(
            "rust provider lean contract mismatch {committed_relative}"
        ));
    }
    Ok(ordered)
}

pub fn observe_lean(
    source_root: &Path,
    output: &Path,
    implementation_commit: &str,
) -> Result<usize, String> {
    if !is_commit(implementation_commit) {
        return Err("rust provider lean observation implementation commit invalid".to_string());
    }
    let rendered = render_candidate_bundle(source_root)?;
    let mut manifests: Vec<(String, OrderedJson)> = Vec::new();
    let schema_relative = "guardrails/contracts/cpg-schema.json";
    let schema_ordered =
        verify_rendered(source_root, &rendered, "cpg-schema.json", schema_relative)?;
    manifests.push((
        "graph-schema.json".to_string(),
        manifest_entry(
            implementation_commit,
            "graph-schema",
            "schema",
            "contract",
            schema_relative,
            &input_sha256(source_root, schema_relative)?,
            schema_ordered,
        ),
    ));
    let mut snapshot_ids: Vec<String> = rendered
        .keys()
        .filter_map(|relative| {
            relative
                .strip_prefix("behavior/snapshots/")
                .and_then(|name| name.strip_suffix(".json"))
                .map(str::to_string)
        })
        .collect();
    snapshot_ids.sort();
    if snapshot_ids.len() != 13 {
        return Err("rust provider lean snapshot count mismatch".to_string());
    }
    for snapshot_id in snapshot_ids {
        let artifact_relative = format!("behavior/snapshots/{snapshot_id}.json");
        let committed_relative =
            format!("guardrails/contracts/behavior/snapshots/{snapshot_id}.json");
        let ordered = verify_rendered(
            source_root,
            &rendered,
            &artifact_relative,
            &committed_relative,
        )?;
        manifests.push((
            format!("behavior-snapshot-{snapshot_id}.json"),
            manifest_entry(
                implementation_commit,
                "behavior-snapshot",
                &format!("behavior-snapshot/{snapshot_id}"),
                "contract",
                &committed_relative,
                &input_sha256(source_root, &committed_relative)?,
                ordered,
            ),
        ));
    }
    let serialization_relative = "guardrails/contracts/serialization/roundtrips.json";
    let serialization_ordered = verify_rendered(
        source_root,
        &rendered,
        "serialization/roundtrips.json",
        serialization_relative,
    )?;
    manifests.push((
        "serialization-graph-contract.json".to_string(),
        manifest_entry(
            implementation_commit,
            "serialization-graph",
            "serialization",
            "contract",
            serialization_relative,
            &input_sha256(source_root, serialization_relative)?,
            serialization_ordered,
        ),
    ));
    if output.exists() {
        fs::remove_dir_all(output)
            .map_err(|_| "rust provider lean output cleanup failed".to_string())?;
    }
    fs::create_dir_all(output).map_err(|_| "rust provider lean output mkdir failed".to_string())?;
    let count = manifests.len();
    for (filename, manifest) in manifests {
        fs::write(output.join(filename), manifest.render())
            .map_err(|_| "rust provider lean observation write failed".to_string())?;
    }
    Ok(count)
}
