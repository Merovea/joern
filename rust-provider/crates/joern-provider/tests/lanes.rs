use joern_provider::dst::run_dst_nightly;
use joern_provider::fuzz::run_fuzz_nightly;
use joern_provider::model::{
    evaluate_tlc_coverage, model_summary, parse_tlc_states, run_model_nightly,
    validate_model_static, ModelSummaryInput,
};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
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

fn coverage_fixture_stdout() -> String {
    [
        "The coverage statistics at 2026-12-25",
        "<Init line 1, col 1 to line 1, col 4>: 1:1",
        "<Acquire line 3, col 1 to line 3, col 10>: 0:0",
        "  line 4, col 8 to line 4, col 20: 0",
        "<Release line 5, col 1 to line 5, col 10>: 2:6",
        "End of statistics.",
        "33 states generated, 9 distinct states found, 0 states left on queue.",
    ]
    .join("\n")
}

fn assert_tlc_coverage_contract(stdout: &str) {
    let coverage = evaluate_tlc_coverage(
        stdout,
        &[
            "Init".to_string(),
            "Acquire".to_string(),
            "Release".to_string(),
            "Missing".to_string(),
        ],
    );
    assert_eq!(coverage.covered, 2);
    assert_eq!(coverage.expected, 4);
    assert_eq!(coverage.coverage, 50.0);
    assert_eq!(parse_tlc_states(stdout), (33, 9));
    assert_eq!(parse_tlc_states("no states"), (0, 0));
    let failed_summary = model_summary(ModelSummaryInput {
        static_result: None,
        tlc_clean: false,
        coverage: 0.0,
        floor: 100.0,
        covered_operators: 0,
        expected_operators: 0,
        states_generated: 0,
        distinct_states: 0,
        violations: &["missing".to_string()],
    });
    assert_eq!(failed_summary["status"], "failed");
}

fn assert_model_drift_and_failure(root: &Path) {
    let temp_model_root = tempdir().unwrap();
    copy_directory(
        &root.join("rust-provider/guardrails/model"),
        &temp_model_root
            .path()
            .join("rust-provider/guardrails/model"),
    );
    let tla_path = temp_model_root
        .path()
        .join("rust-provider/guardrails/model/BundlePublish.tla");
    let tla_text = fs::read_to_string(&tla_path).unwrap();
    fs::write(&tla_path, format!("{tla_text}EXTRA\n")).unwrap();
    let drift_error = match validate_model_static(temp_model_root.path()) {
        Ok(_) => panic!("expected tla drift error"),
        Err(error) => error,
    };
    assert!(drift_error.contains("tla differs from generated text"));
    let report_dir = tempdir().unwrap();
    let report_path = report_dir.path().join("summary.json");
    let log_path = report_dir.path().join("tlc.log");
    let missing_jar = report_dir.path().join("missing.jar");
    let run_error = run_model_nightly(root, &missing_jar, &report_path, &log_path).unwrap_err();
    assert!(!run_error.is_empty());
    let summary: Value = serde_json::from_slice(&fs::read(&report_path).unwrap()).unwrap();
    assert_eq!(summary["status"], "failed");
    assert_eq!(summary["tlcClean"], false);
    assert!(log_path.exists());
}

fn assert_model_operator_contract(static_result: &joern_provider::model::ModelStatic) {
    assert_eq!(static_result.machine.states.len(), 4);
    assert_eq!(static_result.machine.events.len(), 5);
    assert_eq!(static_result.machine.transitions.len(), 9);
    assert_eq!(static_result.machine.rejected.len(), 2);
    assert_eq!(static_result.generated.operator_names.len(), 19);
    assert_eq!(static_result.counts["invariants"], 6);
    let expected_operators = [
        "Init",
        "Acquire",
        "Release",
        "T0",
        "T1",
        "T2",
        "T3",
        "T4",
        "T5",
        "T6",
        "T7",
        "T8",
        "TypeOK",
        "AbsentNoStaging",
        "StagingUnpublished",
        "PublishedComplete",
        "FailedCleaned",
        "NoPublishedWithoutStaging",
        "ClosedStaging",
    ];
    assert_eq!(
        static_result.generated.operator_names,
        expected_operators.map(str::to_string)
    );
}

#[test]
fn bundle_publish_model_static_contract() {
    let root = repo_root();
    let static_result = validate_model_static(&root).unwrap();
    assert_model_operator_contract(&static_result);
    assert_tlc_coverage_contract(&coverage_fixture_stdout());
    assert_model_drift_and_failure(&root);
}

#[test]
fn fuzz_lane_deterministic_and_floor_gated() {
    let root = repo_root();
    let config_path = root.join("rust-provider/guardrails/fuzz/config.json");
    let corpus_path = root.join("rust-provider/guardrails/fuzz/corpus.json");
    let report_dir = tempdir().unwrap();
    let first_report = report_dir.path().join("first.json");
    let second_report = report_dir.path().join("second.json");
    let summary =
        run_fuzz_nightly(&root, &config_path, &corpus_path, &first_report, "nightly").unwrap();
    assert_eq!(summary["status"], "passed");
    assert_eq!(summary["coveredTargets"], 3);
    assert_eq!(summary["eligibleTargets"], 3);
    assert_eq!(summary["targets"].as_array().unwrap().len(), 3);
    for target in summary["targets"].as_array().unwrap() {
        assert_eq!(target["totalInputs"], 150);
        assert_eq!(target["generatedInputs"], 144);
        assert_eq!(target["nightly"], true);
    }
    let summary_second =
        run_fuzz_nightly(&root, &config_path, &corpus_path, &second_report, "nightly").unwrap();
    assert_eq!(summary, summary_second);
    assert_eq!(
        fs::read(&first_report).unwrap(),
        fs::read(&second_report).unwrap()
    );
    let smoke_report = report_dir.path().join("smoke.json");
    let smoke =
        run_fuzz_nightly(&root, &config_path, &corpus_path, &smoke_report, "smoke").unwrap();
    assert_eq!(smoke["coveredTargets"], 3);
    assert_eq!(smoke["targets"][0]["totalInputs"], 18);
    assert_eq!(smoke["targets"][0]["nightly"], false);
    let broken_corpus = tempdir().unwrap();
    let broken_path = broken_corpus.path().join("corpus.json");
    let mut broken: Value = serde_json::from_slice(&fs::read(&corpus_path).unwrap()).unwrap();
    broken["hostile"]["bundle-paths"][0] = Value::String("cli.json".to_string());
    fs::write(&broken_path, serde_json::to_string(&broken).unwrap()).unwrap();
    let broken_report = report_dir.path().join("broken.json");
    let broken_error =
        run_fuzz_nightly(&root, &config_path, &broken_path, &broken_report, "nightly").unwrap_err();
    assert!(broken_error.contains("accepted hostile input"));
    let broken_summary: Value = serde_json::from_slice(&fs::read(&broken_report).unwrap()).unwrap();
    assert_eq!(broken_summary["status"], "failed");
    assert!(run_fuzz_nightly(
        &root,
        &config_path,
        &corpus_path,
        &report_dir.path().join("bad.json"),
        "bogus"
    )
    .is_err());
}

#[test]
fn dst_lane_rules_and_faults() {
    let root = repo_root();
    let config_path = root.join("rust-provider/guardrails/dst/config.json");
    let report_dir = tempdir().unwrap();
    let first_report = report_dir.path().join("first.json");
    let second_report = report_dir.path().join("second.json");
    let summary = run_dst_nightly(&root, &config_path, &first_report, "nightly").unwrap();
    assert_eq!(summary["status"], "passed");
    assert_eq!(summary["coverage"], 100.0);
    assert_eq!(summary["rules"], json!({"covered": 4, "expected": 4}));
    assert_eq!(summary["faults"], json!({"covered": 3, "expected": 3}));
    let scenarios = summary["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.len(), 2);
    let publish = scenarios
        .iter()
        .find(|scenario| scenario["id"] == "bundle-publish")
        .unwrap();
    assert_eq!(publish["seeds"].as_array().unwrap().len(), 8);
    let fault = scenarios
        .iter()
        .find(|scenario| scenario["id"] == "bundle-io-fault")
        .unwrap();
    assert_eq!(fault["seeds"].as_array().unwrap().len(), 0);
    let second_summary = run_dst_nightly(&root, &config_path, &second_report, "nightly").unwrap();
    assert_eq!(summary, second_summary);
    assert_eq!(
        fs::read(&first_report).unwrap(),
        fs::read(&second_report).unwrap()
    );
    let smoke = run_dst_nightly(
        &root,
        &config_path,
        &report_dir.path().join("smoke.json"),
        "smoke",
    )
    .unwrap();
    let smoke_publish = smoke["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|scenario| scenario["id"] == "bundle-publish")
        .unwrap();
    assert_eq!(smoke_publish["seeds"].as_array().unwrap().len(), 4);
    let broken_dir = tempdir().unwrap();
    let broken_config = broken_dir.path().join("config.json");
    let mut broken: Value = serde_json::from_slice(&fs::read(&config_path).unwrap()).unwrap();
    broken["scenarios"][0]["rules"]
        .as_array_mut()
        .unwrap()
        .push(Value::String("artifact-outcome-contract".to_string()));
    broken["scenarios"][0]["faults"] = json!(["clock-jump", "reverse-order", "io-fault"]);
    fs::write(&broken_config, serde_json::to_string(&broken).unwrap()).unwrap();
    let broken_report = report_dir.path().join("broken.json");
    let broken_error =
        run_dst_nightly(&root, &broken_config, &broken_report, "nightly").unwrap_err();
    assert!(broken_error.contains("failed"));
    let broken_summary: Value = serde_json::from_slice(&fs::read(&broken_report).unwrap()).unwrap();
    assert_eq!(broken_summary["status"], "failed");
}
