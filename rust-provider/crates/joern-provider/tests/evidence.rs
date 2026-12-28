use joern_provider::bundle::export_candidate_bundle;
use joern_provider::contracts::{
    normalize_lf, normalize_text, project_behavior_config, project_fuzz_config, read_json,
    render_candidate_bundle, render_json,
};
use joern_provider::lean::observe_lean;
use joern_provider::manifest::{
    build_manifest, normalized_generator_command, sha256_hex, validate_manifest_header,
};
use joern_provider::paths::{is_safe_relative_path, validate_candidate_layout};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::tempdir;

const GOLDEN_DIRECT_JSON: &[(&str, usize, &str)] = &[
    (
        "behavior/config.json",
        3430,
        "0e78e1d2861d4ee9f97aca73fa4769546d800217c722c73b0f5e6054bd10c702",
    ),
    (
        "cli.json",
        20203,
        "373e1f721ef4b8b3852befcc4daff56ba28472639308d24f1cbab94931cd51ce",
    ),
    (
        "console/contracts.json",
        4540,
        "053c9924c53725ee2c826c218ba4178289371872d723a3fe3bdab5a016326902",
    ),
    (
        "cpg-schema.json",
        357299,
        "6d06d14409942d6fb9300877b85412d75da6deb35d57c44752e877bd68e2c37b",
    ),
    (
        "differential/config.json",
        1564,
        "07159724387cb950b19bbdc4d5c1e4f3467f1861949738a79219d723d34fe535",
    ),
    (
        "differential/fuzz-vectors.json",
        1271,
        "5be04b16dfac74af6f968811ef9c6242456d98778181d56e5e4312179691a132",
    ),
    (
        "fuzz/config.json",
        3408,
        "f157ba06319e3653f6309564eb9cb48cd1f0e4a978b8eea49f1638612d2b7dbc",
    ),
    (
        "fuzz/corpus.json",
        5684,
        "ba38cda3b7a766df67d5f6bd2ad80d3db882d8d6367eb2cc0278cdae339c13cf",
    ),
    (
        "ontology.json",
        13290,
        "a8c37a2fe943374d2bd60728747ff2812510bf569ab69b8c0fd3d3dd80a2641f",
    ),
    (
        "port-bar.json",
        1854,
        "6fff6b0732ec8bc5e6834d1c57920a5bade9c600d09168ca21396b5312efd198",
    ),
    (
        "port/config.json",
        9882,
        "11d808e585991f20cd067e50b3fc55545cc4d820db17d3eb688b072cbb730e3e",
    ),
    (
        "querydb/config.json",
        13158,
        "63e97ba4dd53f95dae1f9d6d686c33be8b2697b6820640f3f24f6ceb8128c87e",
    ),
    (
        "querydb/traversal.json",
        2334,
        "556860b503079ebcd37c74998d1e1acf053ccafee5673f6593f00a48b6f4897e",
    ),
    (
        "serialization/formats.json",
        4538,
        "a7bc4be27082d8e95f7c3ff9b0ff00e11f7de49b6c96e946f675cf22dac97714",
    ),
    (
        "serialization/roundtrips.json",
        51402,
        "508f532c938a83d6f8865cd09b41a8404557bcdb058881bfa3c91ea442faf70f",
    ),
    (
        "statecharts/workspace-project.json",
        2604,
        "dcf4b9c5afdb5a56c1df52d5bb0d237c690ef71de23e3b6a7bb825f1788b0ffe",
    ),
];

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
        "guardrails/scripts/check_cli_contract.py",
        "guardrails/scripts/check-cli-serialization.mjs",
    ] {
        let source = root.join(relative);
        let destination = target.join(relative);
        if source.is_dir() {
            copy_directory(&source, &destination);
        } else {
            fs::create_dir_all(destination.parent().unwrap()).unwrap();
            fs::copy(source, destination).unwrap();
        }
    }
    for relative in ["guardrails/port-bar.json", "guardrails/ontology.json"] {
        let destination = target.join(relative);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        fs::copy(root.join(relative), destination).unwrap();
    }
}

fn git(repo: &Path, arguments: &[&str]) {
    let output = Command::new("git")
        .args([
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "user.name=Test",
        ])
        .args(arguments)
        .current_dir(repo)
        .output()
        .unwrap();
    assert!(output.status.success(), "git {arguments:?}");
}

fn init_repo(repo: &Path) {
    fs::create_dir_all(repo.join("bin")).unwrap();
    fs::write(repo.join("bin/producer"), b"producer-binary\n").unwrap();
    git(repo, &["init"]);
    git(repo, &["add", "."]);
    git(repo, &["commit", "-m", "candidate"]);
}

fn assert_mutation_error(
    root: &Path,
    relative: &str,
    mutate: impl FnOnce(&mut Value),
    expected: &str,
) {
    let path = root.join(relative);
    let original = fs::read_to_string(&path).unwrap();
    let mut value: Value = serde_json::from_str(&original).unwrap();
    mutate(&mut value);
    fs::write(&path, render_json(&value).unwrap()).unwrap();
    let error = render_candidate_bundle(root).unwrap_err();
    fs::write(&path, original).unwrap();
    assert!(error.contains(expected), "{relative}: {error}");
}

fn top_level_order_matches(text: &str, markers: &[&str]) -> bool {
    let mut cursor = 0;
    for marker in markers {
        let Some(offset) = text[cursor..].find(marker) else {
            return false;
        };
        cursor += offset + marker.len();
    }
    true
}

#[test]
fn exports_deterministic_candidate_bundle() {
    let root = repo_root();
    let first = render_candidate_bundle(&root).unwrap();
    let second = render_candidate_bundle(&root).unwrap();
    assert_eq!(first, second);
    assert_eq!(first.len(), 134);
    assert!(first.contains_key("behavior/config.json"));
    assert!(first.contains_key("behavior/fixtures/rust2cpg/rust2cpg.json"));
    assert!(first.contains_key("behavior/snapshots/rust2cpg.json"));
    assert!(first.contains_key("port/config.json"));
    assert!(first.contains_key("model/WorkspaceLifecycle.tla"));
    assert!(first.contains_key("querydb/config.json"));
    assert!(first.contains_key("querydb/expected/c/CopyLoops.json"));
    assert!(first.contains_key("serialization/formats.json"));
    assert!(first.contains_key("console/contracts.json"));
    assert!(first.contains_key("cli/fixtures/flow/flow.c"));
    assert!(first.contains_key("differential/fuzz-vectors.json"));
    let behavior_text = String::from_utf8(first["behavior/config.json"].clone()).unwrap();
    assert!(top_level_order_matches(
        &behavior_text,
        &[
            "\"version\": 2",
            "\"fixtures\": [",
            "\"excluded\": [",
            "\"dataflowGapFrontends\": []"
        ]
    ));
    assert!(!behavior_text.contains("\"providers\""));
    assert!(!behavior_text.contains("\"divergences\""));
    let behavior: Value = serde_json::from_slice(&first["behavior/config.json"]).unwrap();
    let behavior_object = behavior.as_object().unwrap();
    assert_eq!(behavior_object.len(), 4);
    let fixtures = behavior_object["fixtures"].as_array().unwrap();
    assert_eq!(fixtures.len(), 13);
    assert!(fixtures
        .windows(2)
        .all(|pair| pair[0]["id"].as_str() <= pair[1]["id"].as_str()));
    for fixture in fixtures {
        let id = fixture["id"].as_str().unwrap();
        assert_eq!(fixture.as_object().unwrap().len(), 6);
        assert_eq!(fixture["dataflow"], true);
        assert_eq!(
            fixture["sourceFile"],
            format!("behavior/fixtures/{id}/{id}.json")
        );
        assert_eq!(fixture["snapshot"], format!("behavior/snapshots/{id}.json"));
    }
    let fuzz_text = String::from_utf8(first["fuzz/config.json"].clone()).unwrap();
    assert!(top_level_order_matches(
        &fuzz_text,
        &[
            "\"version\": 1",
            "\"seeds\": [",
            "\"casesPerSeed\":",
            "\"nightlySeeds\": [",
            "\"nightlyCasesPerSeed\":",
            "\"maxInputBytes\":",
            "\"corpus\": \"fuzz/corpus.json\"",
            "\"targets\": [",
            "\"excluded\": ["
        ]
    ));
    assert!(!fuzz_text.contains("\"providers\""));
    let fuzz: Value = serde_json::from_slice(&first["fuzz/config.json"]).unwrap();
    assert_eq!(fuzz["corpus"], "fuzz/corpus.json");
    assert_eq!(fuzz["targets"].as_array().unwrap().len(), 13);
    let fixture = String::from_utf8(first["behavior/fixtures/c2cpg/c2cpg.json"].clone()).unwrap();
    assert!(fixture.ends_with('\n'));
    assert!(!fixture.contains('\r'));
    let fixture_value: Value = serde_json::from_str(&fixture).unwrap();
    assert_eq!(fixture_value["version"], 1);
    assert!(fixture_value["files"].as_array().unwrap().len() >= 4);
    let normalized = normalized_generator_command("bin/joern-provider", &"a".repeat(40));
    assert_eq!(normalized[0], "bin/joern-provider");
    assert!(!normalized.join(" ").contains("C:/"));
    assert!(!normalized.join(" ").contains("/tmp/"));
    assert_eq!(sha256_hex(b"").len(), 64);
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
    assert_eq!(rendered.len(), 134);
    assert!(decoy.join("cpg-schema.json").exists());
}

#[test]
fn lean_observations_match_shared_contract() {
    let root = repo_root();
    let output_one = tempdir().unwrap();
    let output_two = tempdir().unwrap();
    let implementation_commit = "e".repeat(40);
    assert_eq!(
        observe_lean(&root, output_one.path(), &implementation_commit).unwrap(),
        15
    );
    assert_eq!(
        observe_lean(&root, output_two.path(), &implementation_commit).unwrap(),
        15
    );
    let mut names_one: Vec<String> = fs::read_dir(output_one.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    let mut names_two: Vec<String> = fs::read_dir(output_two.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    names_one.sort();
    names_two.sort();
    assert_eq!(names_one, names_two);
    assert_eq!(names_one.len(), 15);
    assert!(names_one.contains(&"graph-schema.json".to_string()));
    assert!(names_one.contains(&"serialization-graph-contract.json".to_string()));
    assert!(names_one.contains(&"behavior-snapshot-c2cpg.json".to_string()));
    for name in &names_one {
        assert_eq!(
            fs::read(output_one.path().join(name)).unwrap(),
            fs::read(output_two.path().join(name)).unwrap(),
            "{name}"
        );
    }
    let rendered = render_candidate_bundle(&root).unwrap();
    let manifest_keys = [
        "\"version\": 1",
        "\"implementation\": \"rust-provider\"",
        "\"invariant\":",
        "\"subject\":",
        "\"mode\": \"contract\"",
        "\"implementationCommit\":",
        "\"inputPath\":",
        "\"inputSha256\":",
        "\"data\":",
    ];
    let schema_manifest = fs::read_to_string(output_one.path().join("graph-schema.json")).unwrap();
    assert!(manifest_keys.windows(2).all(
        |pair| schema_manifest.find(pair[0]).unwrap() < schema_manifest.find(pair[1]).unwrap()
    ));
    let schema_value: Value = serde_json::from_str(&schema_manifest).unwrap();
    assert_eq!(
        schema_value["implementationCommit"],
        implementation_commit.as_str()
    );
    assert_eq!(schema_value["invariant"], "graph-schema");
    assert_eq!(schema_value["subject"], "schema");
    assert_eq!(schema_value["mode"], "contract");
    assert_eq!(
        schema_value["inputPath"],
        "guardrails/contracts/cpg-schema.json"
    );
    let expected_schema_sha = sha256_hex(
        normalize_lf(
            &fs::read_to_string(root.join("guardrails/contracts/cpg-schema.json")).unwrap(),
        )
        .as_bytes(),
    );
    assert_eq!(schema_value["inputSha256"], expected_schema_sha.as_str());
    let rendered_schema: Value = serde_json::from_slice(&rendered["cpg-schema.json"]).unwrap();
    assert_eq!(schema_value["data"], rendered_schema);
    let snapshot_manifest =
        fs::read_to_string(output_one.path().join("behavior-snapshot-c2cpg.json")).unwrap();
    let snapshot_value: Value = serde_json::from_str(&snapshot_manifest).unwrap();
    assert_eq!(snapshot_value["invariant"], "behavior-snapshot");
    assert_eq!(snapshot_value["subject"], "behavior-snapshot/c2cpg");
    assert_eq!(
        snapshot_value["implementationCommit"],
        implementation_commit.as_str()
    );
    let expected_snapshot_sha = sha256_hex(
        normalize_lf(
            &fs::read_to_string(root.join("guardrails/contracts/behavior/snapshots/c2cpg.json"))
                .unwrap(),
        )
        .as_bytes(),
    );
    assert_eq!(
        snapshot_value["inputSha256"],
        expected_snapshot_sha.as_str()
    );
    let rendered_snapshot: Value =
        serde_json::from_slice(&rendered["behavior/snapshots/c2cpg.json"]).unwrap();
    assert_eq!(snapshot_value["data"], rendered_snapshot);
    let serialization_manifest =
        fs::read_to_string(output_one.path().join("serialization-graph-contract.json")).unwrap();
    let serialization_value: Value = serde_json::from_str(&serialization_manifest).unwrap();
    assert_eq!(serialization_value["invariant"], "serialization-graph");
    assert_eq!(serialization_value["subject"], "serialization");
    let expected_serialization_sha = sha256_hex(
        normalize_lf(
            &fs::read_to_string(root.join("guardrails/contracts/serialization/roundtrips.json"))
                .unwrap(),
        )
        .as_bytes(),
    );
    assert_eq!(
        serialization_value["inputSha256"],
        expected_serialization_sha.as_str()
    );
    let rendered_serialization: Value =
        serde_json::from_slice(&rendered["serialization/roundtrips.json"]).unwrap();
    assert_eq!(serialization_value["data"], rendered_serialization);
    assert!(observe_lean(&root, output_two.path(), "not-a-commit").is_err());
    let corrupt_tree = tempdir().unwrap();
    copy_contract_sources(&root, corrupt_tree.path());
    fs::write(
        corrupt_tree
            .path()
            .join("guardrails/contracts/cpg-schema.json"),
        b"not json\n",
    )
    .unwrap();
    assert!(observe_lean(
        corrupt_tree.path(),
        output_two.path(),
        &implementation_commit
    )
    .is_err());
    let missing_tree = tempdir().unwrap();
    copy_contract_sources(&root, missing_tree.path());
    fs::remove_file(
        missing_tree
            .path()
            .join("guardrails/contracts/behavior/snapshots/c2cpg.json"),
    )
    .unwrap();
    assert!(observe_lean(
        missing_tree.path(),
        output_two.path(),
        &implementation_commit
    )
    .is_err());
    let fixtures = [
        ("crlf", "a\r\nb\r\n", "a\nb\n"),
        ("lone-cr", "a\rb\r", "a\nb\n"),
        ("no-trailing-lf", "a\nb", "a\nb"),
        ("multiple-trailing-lf", "a\n\n\n", "a\n\n\n"),
    ];
    for (label, input, expected) in fixtures {
        assert_eq!(normalize_lf(input), expected, "{label}");
        assert_eq!(
            sha256_hex(normalize_lf(input).as_bytes()),
            sha256_hex(expected.as_bytes()),
            "{label}"
        );
    }
    assert_eq!(normalize_text("a\r\nb\r\n\r\n"), "a\nb\n");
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
    let artifacts = render_candidate_bundle(&root).unwrap();
    let port_config = read_json(&root, "guardrails/contracts/port/config.json").unwrap();
    let manifest =
        build_manifest(repo, &producer, &artifacts, &oracle_commit, &port_config).unwrap();
    assert!(validate_manifest_header(&manifest).is_ok());
    assert_eq!(manifest["producer"]["path"], "bin/producer");
    assert_eq!(manifest["generatorCommand"][0], "bin/producer");
    assert_eq!(manifest["generatorCommand"].as_array().unwrap().len(), 10);
    assert_eq!(
        manifest["conformance"]["cli"]["contractSha256"],
        sha256_hex(&artifacts["cli.json"])
    );
    assert_eq!(
        manifest["conformance"]["serialization"]["contractSha256"],
        sha256_hex(&artifacts["serialization/formats.json"])
    );
    assert!(!manifest
        .to_string()
        .contains(&repo.to_string_lossy().to_string()));
    fs::write(repo.join("untracked.txt"), b"dirty").unwrap();
    let dirty_error =
        build_manifest(repo, &producer, &artifacts, &oracle_commit, &port_config).unwrap_err();
    assert!(dirty_error.contains("candidate tree dirty"));
    fs::remove_file(repo.join("untracked.txt")).unwrap();
    let outside_producer = outside_tree.path().join("producer");
    fs::write(&outside_producer, b"outside").unwrap();
    let unsafe_error = build_manifest(
        repo,
        &outside_producer,
        &artifacts,
        &oracle_commit,
        &port_config,
    )
    .unwrap_err();
    assert!(unsafe_error.contains("unsafe producer path"));
    let missing_error = build_manifest(
        repo,
        &repo.join("bin/missing"),
        &artifacts,
        &oracle_commit,
        &port_config,
    )
    .unwrap_err();
    assert!(missing_error.contains("producer missing"));
    let bad_commit =
        build_manifest(repo, &producer, &artifacts, "not-a-commit", &port_config).unwrap_err();
    assert!(bad_commit.contains("oracle commit invalid"));
    let output_inside = repo.join("bundle-output");
    let output_error =
        export_candidate_bundle(&root, &output_inside, repo, &oracle_commit, &producer)
            .unwrap_err();
    assert!(output_error.contains("outside candidate repo"));
}

#[test]
fn direct_json_bytes_match_node_oracle() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let mut golden_paths = Vec::new();
    for (relative, length, hash) in GOLDEN_DIRECT_JSON {
        let bytes = rendered.get(*relative).unwrap();
        assert_eq!(bytes.len(), *length, "{relative}");
        assert_eq!(sha256_hex(bytes), *hash, "{relative}");
        golden_paths.push(*relative);
    }
    golden_paths.sort();
    let port_config = read_json(&root, "guardrails/contracts/port/config.json").unwrap();
    let mut direct_json_paths = Vec::new();
    for artifact in port_config["bundle"]["artifacts"].as_array().unwrap() {
        if artifact.get("oracle").is_some() && artifact["media"] == "json" {
            direct_json_paths.push(artifact["candidate"].as_str().unwrap().to_string());
        }
    }
    direct_json_paths.sort();
    assert_eq!(direct_json_paths, golden_paths);
}

#[test]
fn evidence_manifest_conformance_hashes() {
    let root = repo_root();
    let repo_tree = tempdir().unwrap();
    let repo = repo_tree.path();
    init_repo(repo);
    let producer = repo.join("bin/producer");
    let oracle_commit = "b".repeat(40);
    let artifacts = render_candidate_bundle(&root).unwrap();
    let port_config = read_json(&root, "guardrails/contracts/port/config.json").unwrap();
    let manifest =
        build_manifest(repo, &producer, &artifacts, &oracle_commit, &port_config).unwrap();
    assert!(validate_manifest_header(&manifest).is_ok());
    assert_eq!(
        manifest["artifacts"].as_object().unwrap().len(),
        artifacts.len()
    );
    for (relative, content) in &artifacts {
        assert_eq!(
            manifest["artifacts"][relative],
            sha256_hex(content),
            "{relative}"
        );
    }
    let expected = json!({
        "cli": {
            "runnerSha256": sha256_hex(&artifacts["cli/check_cli_contract.py"]),
            "contractSha256": sha256_hex(&artifacts["cli.json"]),
            "probes": port_config["conformance"]["cli"]["counts"]["probes"],
            "commands": port_config["conformance"]["cli"]["counts"]["commands"],
            "workflows": port_config["conformance"]["cli"]["counts"]["workflows"]
        },
        "serialization": {
            "runnerSha256": sha256_hex(&artifacts["serialization/check-cli-serialization.mjs"]),
            "contractSha256": sha256_hex(&artifacts["serialization/formats.json"]),
            "formats": port_config["conformance"]["serialization"]["counts"]["formats"],
            "interchangeFormats": port_config["conformance"]["serialization"]["counts"]["interchangeFormats"],
            "roundTrips": port_config["conformance"]["serialization"]["counts"]["roundTrips"]
        }
    });
    assert_eq!(manifest["conformance"], expected);
    let mut invalid = manifest.clone();
    invalid.as_object_mut().unwrap().remove("conformance");
    assert!(validate_manifest_header(&invalid).is_err());
    let mut invalid = manifest.clone();
    invalid["conformance"]["cli"]
        .as_object_mut()
        .unwrap()
        .remove("runnerSha256");
    assert!(validate_manifest_header(&invalid).is_err());
    let mut invalid = manifest.clone();
    invalid["conformance"]["cli"]["probes"] = json!(-1);
    assert!(validate_manifest_header(&invalid).is_err());
    let mut invalid = manifest.clone();
    invalid["conformance"]["serialization"]["contractSha256"] = json!("0");
    assert!(validate_manifest_header(&invalid).is_err());
}

#[test]
fn rejects_unsupported_bundle_definitions_and_contract_versions() {
    let root = repo_root();
    let temp_source = tempdir().unwrap();
    copy_contract_sources(&root, temp_source.path());
    assert!(render_candidate_bundle(temp_source.path()).is_ok());
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"].as_array_mut().unwrap().pop();
        },
        "bundle definition invalid",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            let artifact = value["bundle"]["artifacts"][0].clone();
            value["bundle"]["artifacts"]
                .as_array_mut()
                .unwrap()
                .push(artifact);
        },
        "bundle definition invalid",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"][0]["transform"] = json!("unsupported");
        },
        "bundle definition invalid",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"][3]["candidatePattern"] =
                json!("behavior/fixtures/<id>/<file>");
        },
        "bundle definition invalid",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"][3]["oracleKind"] = json!("unknown-kind");
        },
        "bundle definition invalid",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"][0]["candidate"] = json!("../outside.json");
        },
        "candidate path unsafe",
    );
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/port/config.json",
        |value| {
            value["bundle"]["artifacts"][1]["id"] = value["bundle"]["artifacts"][0]["id"].clone();
        },
        "bundle definition invalid",
    );
    let version_mutations: [(&str, &str); 14] = [
        (
            "guardrails/contracts/cpg-schema.json",
            "cpg-schema version must be 3",
        ),
        (
            "guardrails/contracts/behavior/config.json",
            "behavior config version must be 2",
        ),
        (
            "guardrails/contracts/behavior/cli.json",
            "cli contract version must be 2",
        ),
        (
            "guardrails/contracts/querydb/config.json",
            "querydb config version must be 1",
        ),
        (
            "guardrails/contracts/querydb/traversal.json",
            "querydb traversal version must be 1",
        ),
        (
            "guardrails/contracts/serialization/formats.json",
            "serialization formats version must be 1",
        ),
        (
            "guardrails/contracts/serialization/roundtrips.json",
            "serialization roundtrips version must be 1",
        ),
        (
            "guardrails/contracts/console/contracts.json",
            "console contract version must be 1",
        ),
        (
            "guardrails/contracts/differential/config.json",
            "differential config version must be 1",
        ),
        (
            "guardrails/contracts/differential/fuzz-vectors.json",
            "differential fuzz vectors version must be 1",
        ),
        (
            "guardrails/fuzz/config.json",
            "invalid guardrails/fuzz/config.json",
        ),
        (
            "guardrails/statecharts/workspace-project.json",
            "invalid guardrails/statecharts/workspace-project.json",
        ),
        (
            "guardrails/contracts/port/config.json",
            "port config version must be 1",
        ),
        (
            "guardrails/contracts/port/config.json",
            "conformance invalid",
        ),
    ];
    for (index, (relative, expected)) in version_mutations.iter().enumerate() {
        let expected_text = *expected;
        if index == 13 {
            assert_mutation_error(
                temp_source.path(),
                relative,
                |value| {
                    value["conformance"]["version"] = json!(2);
                },
                expected_text,
            );
        } else {
            let new_version = if relative.ends_with("cpg-schema.json") {
                2
            } else {
                99
            };
            assert_mutation_error(
                temp_source.path(),
                relative,
                move |value| {
                    value["version"] = json!(new_version);
                },
                expected_text,
            );
        }
    }
    assert_mutation_error(
        temp_source.path(),
        "guardrails/contracts/serialization/roundtrips.json",
        |value| {
            value["graphSnapshot"] = json!("behavior/snapshots/c2cpg.json");
        },
        "invalid serialization roundtrips",
    );
}

#[test]
fn renders_behavior_fixture_expansion() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let relative = "behavior/fixtures/c2cpg/c2cpg.json";
    let expected = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/behavior/fixtures/c2cpg.json"))
            .unwrap(),
    );
    assert_eq!(rendered[relative], expected.into_bytes());
    let fixture_paths = rendered
        .keys()
        .filter(|path| path.starts_with("behavior/fixtures/"))
        .count();
    assert_eq!(fixture_paths, 13);
}

#[test]
fn renders_behavior_snapshot_expansion() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let relative = "behavior/snapshots/c2cpg.json";
    let expected = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/behavior/snapshots/c2cpg.json"))
            .unwrap(),
    );
    assert_eq!(rendered[relative], expected.into_bytes());
    let value: Value = serde_json::from_slice(&rendered[relative]).unwrap();
    assert_eq!(value["version"], 3);
    let snapshot_paths = rendered
        .keys()
        .filter(|path| path.starts_with("behavior/snapshots/"))
        .count();
    assert_eq!(snapshot_paths, 13);
}

#[test]
fn renders_querydb_fixture_expansion() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let relative = "querydb/fixtures/traversal/Fixture.c";
    let expected = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/querydb/fixtures/traversal/Fixture.c"))
            .unwrap(),
    );
    assert_eq!(rendered[relative], expected.into_bytes());
    let fixture_paths = rendered
        .keys()
        .filter(|path| path.starts_with("querydb/fixtures/"))
        .count();
    assert_eq!(fixture_paths, 50);
}

#[test]
fn renders_querydb_expected_expansion() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let relative = "querydb/expected/c/CopyLoops.json";
    let expected = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/querydb/expected/c/CopyLoops.json"))
            .unwrap(),
    );
    assert_eq!(rendered[relative], expected.into_bytes());
    let expected_paths = rendered
        .keys()
        .filter(|path| path.starts_with("querydb/expected/"))
        .count();
    assert_eq!(expected_paths, 37);
}

#[test]
fn renders_cli_fixture_expansion() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let relative = "cli/fixtures/flow/flow.c";
    let expected = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/cli/fixtures/flow/flow.c")).unwrap(),
    );
    assert_eq!(rendered[relative], expected.into_bytes());
    let cli_fixture_paths = rendered
        .keys()
        .filter(|path| path.starts_with("cli/fixtures/"))
        .count();
    assert_eq!(cli_fixture_paths, 1);
}

#[test]
fn renders_identity_transform() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let cli_source = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/behavior/cli.json")).unwrap(),
    );
    assert_eq!(rendered["cli.json"], cli_source.into_bytes());
    let formats_source = normalize_text(
        &fs::read_to_string(root.join("guardrails/contracts/serialization/formats.json")).unwrap(),
    );
    assert_eq!(
        rendered["serialization/formats.json"],
        formats_source.into_bytes()
    );
    let statechart_source = normalize_text(
        &fs::read_to_string(root.join("guardrails/statecharts/workspace-project.json")).unwrap(),
    );
    let statechart_rendered =
        String::from_utf8(rendered["statecharts/workspace-project.json"].clone()).unwrap();
    assert_ne!(statechart_rendered, statechart_source);
    assert!(statechart_rendered.starts_with("{\n  \"version\": 1,"));
    let original: Value = serde_json::from_str(&statechart_source).unwrap();
    let rendered_value: Value = serde_json::from_str(&statechart_rendered).unwrap();
    assert_eq!(original, rendered_value);
}

#[test]
fn renders_behavior_config_transform() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let text = String::from_utf8(rendered["behavior/config.json"].clone()).unwrap();
    assert!(top_level_order_matches(
        &text,
        &[
            "\"version\": 2",
            "\"fixtures\": [",
            "\"excluded\": [",
            "\"dataflowGapFrontends\": []"
        ]
    ));
    assert!(!text.contains("\"providers\""));
    assert!(!text.contains("\"divergences\""));
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["version"], 2);
    assert_eq!(value["dataflowGapFrontends"], json!([]));
    assert_eq!(
        value.as_object().unwrap()["fixtures"]
            .as_array()
            .unwrap()
            .len(),
        13
    );
    assert!(value["fixtures"]
        .as_array()
        .unwrap()
        .iter()
        .all(|fixture| fixture["dataflow"] == true));
}

#[test]
fn renders_fuzz_config_transform() {
    let root = repo_root();
    let rendered = render_candidate_bundle(&root).unwrap();
    let text = String::from_utf8(rendered["fuzz/config.json"].clone()).unwrap();
    assert!(top_level_order_matches(
        &text,
        &[
            "\"version\": 1",
            "\"seeds\": [",
            "\"casesPerSeed\":",
            "\"nightlySeeds\": [",
            "\"nightlyCasesPerSeed\":",
            "\"maxInputBytes\":",
            "\"corpus\": \"fuzz/corpus.json\"",
            "\"targets\": [",
            "\"excluded\": ["
        ]
    ));
    assert!(!text.contains("\"providers\""));
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["corpus"], "fuzz/corpus.json");
    assert_eq!(value["targets"].as_array().unwrap().len(), 13);
    assert!(value["targets"].as_array().unwrap().iter().all(|target| {
        target.as_object().unwrap().len() == 6 && target.get("providers").is_none()
    }));
}

#[test]
fn rejects_missing_extra_partial_artifacts_and_manifest_fields() {
    let root = repo_root();
    let missing_source = tempdir().unwrap();
    copy_contract_sources(&root, missing_source.path());
    fs::remove_file(
        missing_source
            .path()
            .join("guardrails/contracts/querydb/fixtures/c/CopyLoops/Fixture.c"),
    )
    .unwrap();
    let missing_error = render_candidate_bundle(missing_source.path()).unwrap_err();
    assert!(missing_error
        .contains("missing guardrails/contracts/querydb/fixtures/c/CopyLoops/Fixture.c"));
    let extra_source = tempdir().unwrap();
    copy_contract_sources(&root, extra_source.path());
    fs::write(
        extra_source
            .path()
            .join("guardrails/contracts/querydb/fixtures/traversal/Extra.c"),
        b"int extra(void) { return 0; }\n",
    )
    .unwrap();
    let querydb_path = extra_source
        .path()
        .join("guardrails/contracts/querydb/config.json");
    let mut querydb: Value =
        serde_json::from_str(&fs::read_to_string(&querydb_path).unwrap()).unwrap();
    querydb["scanners"][0]["fixtureFiles"]
        .as_array_mut()
        .unwrap()
        .push(json!("fixtures/traversal/Extra.c"));
    fs::write(&querydb_path, render_json(&querydb).unwrap()).unwrap();
    let extra_error = render_candidate_bundle(extra_source.path()).unwrap_err();
    assert!(extra_error.contains("bundle artifact count mismatch"));
    let repo_tree = tempdir().unwrap();
    let repo = repo_tree.path();
    init_repo(repo);
    let producer = repo.join("bin/producer");
    let oracle_commit = "c".repeat(40);
    let artifacts = render_candidate_bundle(&root).unwrap();
    let port_config = read_json(&root, "guardrails/contracts/port/config.json").unwrap();
    let manifest =
        build_manifest(repo, &producer, &artifacts, &oracle_commit, &port_config).unwrap();
    let manifest_mutations: [fn(&mut Value); 7] = [
        |value| {
            value.as_object_mut().unwrap().remove("conformance");
        },
        |value| {
            value.as_object_mut().unwrap().remove("artifacts");
        },
        |value| {
            value["extraField"] = json!(true);
        },
        |value| {
            value["conformance"]["cli"]
                .as_object_mut()
                .unwrap()
                .remove("runnerSha256");
        },
        |value| {
            value["conformance"]["cli"]["probes"] = json!(-1);
        },
        |value| {
            value["conformance"]["serialization"]["contractSha256"] = json!("0");
        },
        |value| {
            value["producer"]["path"] = json!("../outside");
        },
    ];
    for mutate in manifest_mutations {
        let mut invalid = manifest.clone();
        mutate(&mut invalid);
        assert!(validate_manifest_header(&invalid).is_err());
    }
    let mut missing_cli = artifacts.clone();
    missing_cli.remove("cli.json");
    let missing_artifact_error =
        build_manifest(repo, &producer, &missing_cli, &oracle_commit, &port_config).unwrap_err();
    assert!(missing_artifact_error.contains("conformance artifact missing cli.json"));
    assert!(is_safe_relative_path("cli.json"));
    assert!(validate_candidate_layout(&["manifest.json".to_string()]).is_err());
}

#[test]
fn rejects_unsafe_paths_and_contract_drift_legacy() {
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
        "version": 2,
        "fixtures": [{
            "id": "c2cpg",
            "frontend": "c2cpg",
            "language": "c",
            "sourceFile": "guardrails/contracts/behavior/fixtures/c2cpg.json",
            "snapshot": "guardrails/contracts/behavior/snapshots/c2cpg.json",
            "dataflow": true
        }],
        "excluded": [],
        "dataflowGapFrontends": ["rust2cpg", "c2cpg"],
        "divergences": []
    });
    let (projected, fixtures) = project_behavior_config(&behavior).unwrap();
    assert_eq!(fixtures.len(), 1);
    assert_eq!(projected["dataflowGapFrontends"][0], "c2cpg");
    let mut bad_behavior = behavior.clone();
    bad_behavior["fixtures"][0]["sourceFile"] = Value::String("../outside.json".to_string());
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
