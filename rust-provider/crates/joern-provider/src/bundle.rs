use crate::contracts::{render_candidate_bundle, render_json};
use crate::manifest::build_manifest;
use crate::writer::{write_bundle, RealFileOps};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn output_outside_repo(candidate_repo: &Path, output: &Path) -> Result<(), String> {
    let repo_real = fs::canonicalize(candidate_repo)
        .map_err(|_| "rust provider candidate repo unavailable".to_string())?;
    let parent = output.parent().unwrap_or_else(|| Path::new("."));
    let parent_real = fs::canonicalize(parent)
        .map_err(|_| "rust provider export output parent missing".to_string())?;
    let file_name = output
        .file_name()
        .ok_or_else(|| "rust provider export destination invalid".to_string())?;
    let absolute: PathBuf = parent_real.join(file_name);
    if absolute.starts_with(&repo_real) {
        return Err("rust provider export output must be outside candidate repo".to_string());
    }
    Ok(())
}

pub fn export_candidate_bundle(
    source_root: &Path,
    output: &Path,
    candidate_repo: &Path,
    oracle_commit: &str,
    producer_path: &Path,
) -> Result<Vec<String>, String> {
    output_outside_repo(candidate_repo, output)?;
    let artifacts = render_candidate_bundle(source_root)?;
    let port_config =
        crate::contracts::read_json(source_root, "guardrails/contracts/port/config.json")?;
    let manifest = build_manifest(
        candidate_repo,
        producer_path,
        &artifacts,
        oracle_commit,
        &port_config,
    )?;
    let manifest_text = render_json(&manifest)?;
    let mut published: BTreeMap<String, Vec<u8>> = artifacts.clone();
    published.insert("manifest.json".to_string(), manifest_text.into_bytes());
    let mut ops = RealFileOps;
    write_bundle(&mut ops, output, &published)?;
    Ok(artifacts.keys().cloned().collect())
}
