use joern_provider::bundle::export_candidate_bundle;
use joern_provider::ordered_json::OrderedJson;
use joern_provider::writer::{write_bundle_entries, FileOps, RealFileOps};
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

fn write_marker(scenario: &str, dependency: &str, handler: &str, test_name: &str) {
    let directory = repo_root().join("rust-provider/target/reports/chaos/runtime");
    fs::create_dir_all(&directory).unwrap();
    let marker = OrderedJson::Object(vec![
        ("version".to_string(), OrderedJson::Number(1)),
        ("lane".to_string(), OrderedJson::String("chaos".to_string())),
        (
            "scenario".to_string(),
            OrderedJson::String(scenario.to_string()),
        ),
        (
            "dependency".to_string(),
            OrderedJson::String(dependency.to_string()),
        ),
        (
            "handler".to_string(),
            OrderedJson::String(handler.to_string()),
        ),
        (
            "testName".to_string(),
            OrderedJson::String(test_name.to_string()),
        ),
        (
            "suiteClass".to_string(),
            OrderedJson::String("rust-provider-chaos".to_string()),
        ),
    ]);
    fs::write(directory.join(format!("{scenario}.json")), marker.render()).unwrap();
}

fn staging_path(destination: &Path) -> PathBuf {
    let file_name = destination.file_name().unwrap().to_str().unwrap();
    destination
        .parent()
        .unwrap_or_else(|| Path::new(""))
        .join(format!("{file_name}.staging"))
}

#[test]
fn chaos_missing_source() {
    let candidate_tree = tempdir().unwrap();
    let repo = candidate_tree.path();
    init_repo(repo);
    let output_tree = tempdir().unwrap();
    let output = output_tree.path().join("exported");
    let missing_source = candidate_tree.path().join("does-not-exist");
    let error = export_candidate_bundle(
        &missing_source,
        &output,
        repo,
        &"a".repeat(40),
        &repo.join("bin/producer"),
    )
    .unwrap_err();
    assert!(error.contains("rust provider contract missing"));
    assert!(!output.exists());
    assert!(!staging_path(&output).exists());
    write_marker(
        "rust-export-missing-source",
        "filesystem",
        "missing-source",
        "chaos_missing_source",
    );
}

#[test]
fn chaos_corrupt_contract() {
    let root = repo_root();
    let source_tree = tempdir().unwrap();
    copy_contract_sources(&root, source_tree.path());
    fs::write(
        source_tree
            .path()
            .join("guardrails/contracts/cpg-schema.json"),
        b"not json\n",
    )
    .unwrap();
    let candidate_tree = tempdir().unwrap();
    let repo = candidate_tree.path();
    init_repo(repo);
    let output_tree = tempdir().unwrap();
    let output = output_tree.path().join("exported");
    let error = export_candidate_bundle(
        source_tree.path(),
        &output,
        repo,
        &"b".repeat(40),
        &repo.join("bin/producer"),
    )
    .unwrap_err();
    assert!(error.contains("rust provider contract invalid JSON"));
    assert!(!output.exists());
    assert!(!staging_path(&output).exists());
    write_marker(
        "rust-export-corrupt-contract",
        "contract",
        "corrupt-contract",
        "chaos_corrupt_contract",
    );
}

#[test]
fn chaos_unsafe_output() {
    let root = repo_root();
    let candidate_tree = tempdir().unwrap();
    let repo = candidate_tree.path();
    init_repo(repo);
    let output = repo.join("exported-inside-repo");
    let error = export_candidate_bundle(
        &root,
        &output,
        repo,
        &"c".repeat(40),
        &repo.join("bin/producer"),
    )
    .unwrap_err();
    assert_eq!(
        error,
        "rust provider export output must be outside candidate repo"
    );
    assert!(!output.exists());
    assert!(!staging_path(&output).exists());
    write_marker(
        "rust-export-unsafe-output",
        "filesystem",
        "unsafe-output",
        "chaos_unsafe_output",
    );
}

#[test]
fn chaos_nonempty_destination() {
    let root = repo_root();
    let candidate_tree = tempdir().unwrap();
    let repo = candidate_tree.path();
    init_repo(repo);
    let output_tree = tempdir().unwrap();
    let output = output_tree.path().join("exported");
    fs::create_dir_all(&output).unwrap();
    let sentinel = output.join("sentinel.txt");
    fs::write(&sentinel, b"keep me\n").unwrap();
    let error = export_candidate_bundle(
        &root,
        &output,
        repo,
        &"d".repeat(40),
        &repo.join("bin/producer"),
    )
    .unwrap_err();
    assert_eq!(error, "rust provider export destination not empty");
    assert_eq!(fs::read(&sentinel).unwrap(), b"keep me\n");
    assert!(!staging_path(&output).exists());
    write_marker(
        "rust-export-nonempty-destination",
        "filesystem",
        "nonempty-destination",
        "chaos_nonempty_destination",
    );
}

enum Fault {
    FirstWrite,
    LateWrite,
    Cleanup,
    Rename,
}

struct FaultingFileOps {
    inner: RealFileOps,
    fault: Fault,
    destination: PathBuf,
    writes: usize,
    cleanup_failed: bool,
}

impl FileOps for FaultingFileOps {
    fn exists(&self, path: &Path) -> bool {
        self.inner.exists(path)
    }

    fn is_empty_dir(&self, path: &Path) -> Result<bool, String> {
        self.inner.is_empty_dir(path)
    }

    fn create_dir_all(&mut self, path: &Path) -> Result<(), String> {
        self.inner.create_dir_all(path)
    }

    fn write_file(&mut self, path: &Path, content: &[u8]) -> Result<(), String> {
        self.writes += 1;
        if matches!(self.fault, Fault::FirstWrite) && self.writes == 1 {
            return Err("injected first write failure".to_string());
        }
        if matches!(self.fault, Fault::LateWrite) && self.writes == 3 {
            return Err("injected late write failure".to_string());
        }
        self.inner.write_file(path, content)
    }

    fn remove_dir_all(&mut self, path: &Path) -> Result<(), String> {
        if matches!(self.fault, Fault::Cleanup) && path == self.destination && !self.cleanup_failed
        {
            self.cleanup_failed = true;
            return Err("injected cleanup failure".to_string());
        }
        self.inner.remove_dir_all(path)
    }

    fn rename(&mut self, from: &Path, to: &Path) -> Result<(), String> {
        if matches!(self.fault, Fault::Rename) {
            return Err("injected publish rename failure".to_string());
        }
        self.inner.rename(from, to)
    }
}

fn assert_no_destination_content(destination: &Path) {
    if destination.exists() {
        let entries: Vec<_> = fs::read_dir(destination).unwrap().collect();
        assert!(
            entries.is_empty(),
            "destination must not contain partial artifacts"
        );
    }
}

#[test]
fn chaos_publish_io_fault() {
    let entries = vec![
        ("manifest.json".to_string(), b"{}\n".to_vec()),
        ("cpg-schema.json".to_string(), b"{\"version\":3}\n".to_vec()),
        ("nested/artifact.txt".to_string(), b"artifact\n".to_vec()),
    ];
    let fault_cases = [
        (Fault::FirstWrite, false),
        (Fault::LateWrite, false),
        (Fault::Cleanup, true),
        (Fault::Rename, false),
    ];
    for (fault, precreate_destination) in fault_cases {
        let output_tree = tempdir().unwrap();
        let destination = output_tree.path().join("exported");
        if precreate_destination {
            fs::create_dir_all(&destination).unwrap();
        }
        let mut ops = FaultingFileOps {
            inner: RealFileOps,
            fault,
            destination: destination.clone(),
            writes: 0,
            cleanup_failed: false,
        };
        let result = write_bundle_entries(&mut ops, &destination, &entries);
        assert!(result.is_err());
        assert_no_destination_content(&destination);
        assert!(!staging_path(&destination).exists());
        assert!(!destination.join("manifest.json").exists());
    }
    write_marker(
        "rust-publish-io-fault",
        "publish",
        "publish-io-fault",
        "chaos_publish_io_fault",
    );
}
