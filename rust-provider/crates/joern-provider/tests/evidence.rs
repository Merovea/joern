use joern_provider::bundle::export_candidate_bundle;
use joern_provider::contracts::{
    project_behavior_config, project_fuzz_config, render_candidate_bundle,
};
use joern_provider::manifest::{
    build_manifest, normalized_generator_command, sha256_hex, validate_manifest_header,
};
use joern_provider::paths::{is_safe_relative_path, validate_candidate_layout};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::tempdir;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn copy_directory(source: &Path, target: &Path) {
    fs::create_dir_all(target).unwrap();
    for entry in fs::read_dir(source).unwrap() {
        let entry = entry.unwrap();
        let next_target = target.join(entry.file_name());
        if entry.path().is_dir() {
            copy_directory(&entry.path(), &next_target);
        } else {
            fs::copy(entry.path(), next_target).unwrap();
        }
    }
}

fn copy_contract_sources(root: &Path, target: &Path) {
    for relative in [
        "guardrails/contracts",
        "guardrails/fuzz",
        "guardrails/model",
        "guardrails/statecharts",
    ] {
        copy_directory(&root.join(relative), &target.join(relative));
    }
    for relative in ["guardrails/port-bar.json", "guardrails/ontology.json"] {
        let destination = target.join(relative);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        fs::copy(root.join(relative), destination).unwrap();
    }
}

fn git(repo: &Path, arguments: &[&str]) {
    let status = Command::new("git")
        .args([
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "user.name=Test",
        ])
        .args(arguments)
        .current_dir(repo)
        .status()
        .unwrap();
    assert!(status.success(), "git {arguments:?}");
}

fn init_repo(repo: &Path) {
    fs::create_dir_all(repo.join("bin")).unwrap();
    fs::write(repo.join("bin/producer"), b"producer-binary\n").unwrap();
    git(repo, &["init"]);
    git(repo, &["add", "."]);
    git(repo, &["commit", "-m", "candidate"]);
}

#[test]
fn exports_deterministic_candidate_bundle() {
    let root = repo_root();
    let first = render_candidate_bundle(&root).unwrap();
    let second = render_candidate_bundle(&root).unwrap();
    assert_eq!(first, second);
    assert_eq!(first.len(), 37);
    assert!(first.contains_key("behavior/config.json"));
    assert!(first.contains_key("behavior/fixtures/rust2cpg/rust2cpg.rs"));
    assert!(first.contains_key("behavior/snapshots/rust2cpg.json"));
    assert!(first.contains_key("port/config.json"));
    assert!(first.contains_key("model/WorkspaceLifecycle.tla"));
    let behavior: Value = serde_json::from_slice(&first["behavior/config.json"]).unwrap();
    let behavior_object = behavior.as_object().unwrap();
    assert_eq!(behavior_object.len(), 4);
    assert_eq!(behavior_object["fixtures"].as_array().unwrap().len(), 13);
    assert!(behavior_object["dataflowGapFrontends"]
        .as_array()
        .unwrap()
        .windows(2)
        .all(|pair| pair[0].as_str() <= pair[1].as_str()));
    let fuzz: Value = serde_json::from_slice(&first["fuzz/config.json"]).unwrap();
    assert_eq!(fuzz["corpus"], "fuzz/corpus.json");
    assert_eq!(fuzz["targets"].as_array().unwrap().len(), 13);
    let fixture = String::from_utf8(first["behavior/fixtures/c2cpg/c2cpg.c"].clone()).unwrap();
    assert!(fixture.ends_with('\n'));
    assert!(!fixture.contains("\r"));
    let normalized = normalized_generator_command("bin/joern-provider", &"a".repeat(40));
    assert_eq!(normalized[0], "bin/joern-provider");
    assert!(!normalized.join(" ").contains("C:/"));
    assert!(!normalized.join(" ").contains("/tmp/"));
    assert_eq!(sha256_hex(b"").len(), 64);
}

#[test]
fn rejects_dirty_or_unsafe_provenance() {
    let root = repo_root();
    let repo_tree = tempdir().unwrap();
    let outside_tree = tempdir().unwrap();
    let repo = repo_tree.path();
    init_repo(repo);
    let producer = repo.join("bin/producer");
    let oracle_commit = "a".repeat(40);
    let mut artifacts = BTreeMap::new();
    artifacts.insert("cli.json".to_string(), b"{}\n".to_vec());
    let manifest = build_manifest(repo, &producer, &artifacts, &oracle_commit).unwrap();
    assert!(validate_manifest_header(&manifest).is_ok());
    assert_eq!(manifest["producer"]["path"], "bin/producer");
    assert_eq!(manifest["generatorCommand"][0], "bin/producer");
    assert_eq!(manifest["generatorCommand"].as_array().unwrap().len(), 10);
    assert_eq!(manifest["artifacts"]["cli.json"], sha256_hex(b"{}\n"));
    assert!(!manifest
        .to_string()
        .contains(&repo.to_string_lossy().to_string()));
    fs::write(repo.join("untracked.txt"), b"dirty").unwrap();
    let dirty_error = build_manifest(repo, &producer, &artifacts, &oracle_commit).unwrap_err();
    assert!(dirty_error.contains("candidate tree dirty"));
    fs::remove_file(repo.join("untracked.txt")).unwrap();
    let outside_producer = outside_tree.path().join("producer");
    fs::write(&outside_producer, b"outside").unwrap();
    let unsafe_error =
        build_manifest(repo, &outside_producer, &artifacts, &oracle_commit).unwrap_err();
    assert!(unsafe_error.contains("unsafe producer path"));
    let missing_error =
        build_manifest(repo, &repo.join("bin/missing"), &artifacts, &oracle_commit).unwrap_err();
    assert!(missing_error.contains("producer missing"));
    let bad_commit = build_manifest(repo, &producer, &artifacts, "not-a-commit").unwrap_err();
    assert!(bad_commit.contains("oracle commit invalid"));
    let output_inside = repo.join("bundle-output");
    let output_error =
        export_candidate_bundle(&root, &output_inside, repo, &oracle_commit, &producer)
            .unwrap_err();
    assert!(output_error.contains("outside candidate repo"));
}

#[test]
fn ignores_decoy_oracle_bundle() {
    let root = repo_root();
    let temp_source = tempdir().unwrap();
    copy_contract_sources(&root, temp_source.path());
    let decoy = temp_source.path().join("oracle-bundle");
    fs::create_dir_all(&decoy).unwrap();
    fs::write(decoy.join("manifest.json"), b"{\"provider\":\"copied\"}\n").unwrap();
    fs::write(decoy.join("cpg-schema.json"), b"corrupt").unwrap();
    let rendered = render_candidate_bundle(temp_source.path()).unwrap();
    let baseline = render_candidate_bundle(&root).unwrap();
    assert_eq!(rendered, baseline);
    assert_eq!(rendered.len(), 37);
    assert!(decoy.join("cpg-schema.json").exists());
}

#[test]
fn rejects_unsafe_paths_and_contract_drift() {
    assert!(is_safe_relative_path("behavior/config.json"));
    for value in [
        "",
        "..",
        "../outside",
        "D:/outside",
        "//server/share",
        "a\\b",
        "a//b",
        ".",
    ] {
        assert!(!is_safe_relative_path(value), "{value}");
    }
    assert!(is_safe_relative_path("manifest.json"));
    assert!(validate_candidate_layout(&["manifest.json".to_string()]).is_err());
    assert!(validate_candidate_layout(&["cli.json".to_string(), "cli.json".to_string()]).is_err());
    assert!(validate_candidate_layout(&["cli.json".to_string(), "CLI.json".to_string()]).is_err());
    let behavior = json!({
        "version": 1,
        "fixtures": [{
            "id": "c2cpg",
            "frontend": "c2cpg",
            "language": "c",
            "sourceFile": "guardrails/contracts/behavior/fixtures/c2cpg.c",
            "snapshot": "guardrails/contracts/behavior/snapshots/c2cpg.json",
            "dataflow": true
        }],
        "excluded": [],
        "dataflowGapFrontends": ["rust2cpg", "c2cpg"]
    });
    let (projected, fixtures) = project_behavior_config(&behavior).unwrap();
    assert_eq!(fixtures.len(), 1);
    assert_eq!(projected["dataflowGapFrontends"][0], "c2cpg");
    let mut bad_behavior = behavior.clone();
    bad_behavior["fixtures"][0]["sourceFile"] = Value::String("../outside.c".to_string());
    assert!(project_behavior_config(&bad_behavior).is_err());
    let fuzz = json!({
        "version": 1,
        "seeds": [1],
        "casesPerSeed": 1,
        "nightlySeeds": [2],
        "nightlyCasesPerSeed": 2,
        "maxInputBytes": 128,
        "corpus": "guardrails/fuzz/corpus.json",
        "targets": [{
            "frontend": "c2cpg",
            "kind": "source",
            "language": "c",
            "corpusKeys": ["c2cpg"],
            "validKeys": ["c2cpg"],
            "minCpgInputs": 2
        }],
        "excluded": []
    });
    let projected_fuzz = project_fuzz_config(&fuzz).unwrap();
    assert_eq!(projected_fuzz["corpus"], "fuzz/corpus.json");
    let mut bad_fuzz = fuzz.clone();
    bad_fuzz["targets"] = Value::String("bad".to_string());
    assert!(project_fuzz_config(&bad_fuzz).is_err());
}
