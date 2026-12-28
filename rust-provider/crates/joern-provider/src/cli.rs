use crate::{bundle, dst, fuzz, lean, model};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const USAGE: &str = "usage: joern-provider export --source-root <dir> --output <dir> --candidate-repo <dir> --oracle-commit <40hex> | lean-observe --source-root <dir> --output <dir> --implementation-commit <40hex> | model-nightly --source-root <dir> --tlc-jar <file> --report <file> --tlc-log <file> | fuzz-nightly --config <file> --corpus <file> --report <file> --mode smoke|nightly | dst-nightly --config <file> --source-root <dir> --report <file> --mode smoke|nightly";

fn parse_options(args: &[String], allowed: &[&str]) -> Result<BTreeMap<String, String>, String> {
    if !args.len().is_multiple_of(2) {
        return Err("rust provider usage: odd option arguments".to_string());
    }
    let mut options = BTreeMap::new();
    for pair in args.chunks(2) {
        let flag = pair[0].clone();
        let value = pair[1].clone();
        if !flag.starts_with("--")
            || !allowed.contains(&flag.as_str())
            || value.is_empty()
            || options.contains_key(&flag)
        {
            return Err(format!("rust provider usage: invalid option {flag}"));
        }
        options.insert(flag, value);
    }
    Ok(options)
}

fn require(options: &BTreeMap<String, String>, flags: &[&str]) -> Result<(), String> {
    for flag in flags {
        if !options.contains_key(*flag) {
            return Err(format!("rust provider usage: missing option {flag}"));
        }
    }
    Ok(())
}

fn flag<'a>(options: &'a BTreeMap<String, String>, key: &str) -> &'a str {
    options.get(key).map(String::as_str).unwrap_or("")
}

fn print_error(error: &str) -> i32 {
    eprintln!("rust provider failed:\n- {error}");
    1
}

fn run_export(args: &[String]) -> i32 {
    let allowed = [
        "--source-root",
        "--output",
        "--candidate-repo",
        "--oracle-commit",
    ];
    let options = match parse_options(args, &allowed) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    if let Err(error) = require(
        &options,
        &[
            "--source-root",
            "--output",
            "--candidate-repo",
            "--oracle-commit",
        ],
    ) {
        eprintln!("{error}");
        return 2;
    }
    let producer = match std::env::current_exe() {
        Ok(path) => path,
        Err(_) => return print_error("rust provider producer path unavailable"),
    };
    let output = PathBuf::from(flag(&options, "--output"));
    match bundle::export_candidate_bundle(
        Path::new(flag(&options, "--source-root")),
        &output,
        Path::new(flag(&options, "--candidate-repo")),
        flag(&options, "--oracle-commit"),
        &producer,
    ) {
        Ok(paths) => {
            println!(
                "rust provider: exported {} candidate artifacts",
                paths.len()
            );
            0
        }
        Err(error) => print_error(&error),
    }
}

fn number_field(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn run_model(args: &[String]) -> i32 {
    let allowed = ["--source-root", "--tlc-jar", "--report", "--tlc-log"];
    let options = match parse_options(args, &allowed) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    if let Err(error) = require(
        &options,
        &["--source-root", "--tlc-jar", "--report", "--tlc-log"],
    ) {
        eprintln!("{error}");
        return 2;
    }
    match model::run_model_nightly(
        Path::new(flag(&options, "--source-root")),
        Path::new(flag(&options, "--tlc-jar")),
        Path::new(flag(&options, "--report")),
        Path::new(flag(&options, "--tlc-log")),
    ) {
        Ok(summary) => {
            println!(
                "rust provider model: TLC valid, coverage {:.1} / floor {:.1}, {}/{} operators",
                number_field(&summary, "coverage"),
                number_field(&summary, "floor"),
                summary
                    .get("coveredOperators")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                summary
                    .get("expectedOperators")
                    .and_then(Value::as_u64)
                    .unwrap_or(0)
            );
            0
        }
        Err(error) => print_error(&error),
    }
}

fn run_fuzz(args: &[String]) -> i32 {
    let allowed = ["--config", "--corpus", "--report", "--mode"];
    let options = match parse_options(args, &allowed) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    if let Err(error) = require(&options, &["--config", "--corpus", "--report", "--mode"]) {
        eprintln!("{error}");
        return 2;
    }
    match fuzz::run_fuzz_nightly(
        Path::new("."),
        Path::new(flag(&options, "--config")),
        Path::new(flag(&options, "--corpus")),
        Path::new(flag(&options, "--report")),
        flag(&options, "--mode"),
    ) {
        Ok(summary) => {
            println!(
                "rust provider fuzz: {}/{} targets, mode {}",
                summary
                    .get("coveredTargets")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                summary
                    .get("eligibleTargets")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                flag(&options, "--mode")
            );
            0
        }
        Err(error) => print_error(&error),
    }
}

fn run_dst(args: &[String]) -> i32 {
    let allowed = ["--config", "--source-root", "--report", "--mode"];
    let options = match parse_options(args, &allowed) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    if let Err(error) = require(
        &options,
        &["--config", "--source-root", "--report", "--mode"],
    ) {
        eprintln!("{error}");
        return 2;
    }
    match dst::run_dst_nightly(
        Path::new(flag(&options, "--source-root")),
        Path::new(flag(&options, "--config")),
        Path::new(flag(&options, "--report")),
        flag(&options, "--mode"),
    ) {
        Ok(summary) => {
            println!(
                "rust provider dst: {}/{} rules, {}/{} faults, coverage {:.1} / floor {:.1}",
                summary
                    .get("rules")
                    .and_then(|value| value.get("covered"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                summary
                    .get("rules")
                    .and_then(|value| value.get("expected"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                summary
                    .get("faults")
                    .and_then(|value| value.get("covered"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                summary
                    .get("faults")
                    .and_then(|value| value.get("expected"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                number_field(&summary, "coverage"),
                number_field(&summary, "floor")
            );
            0
        }
        Err(error) => print_error(&error),
    }
}

fn run_lean_observe(args: &[String]) -> i32 {
    let allowed = ["--source-root", "--output", "--implementation-commit"];
    let options = match parse_options(args, &allowed) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    if let Err(error) = require(&options, &allowed) {
        eprintln!("{error}");
        return 2;
    }
    match lean::observe_lean(
        Path::new(flag(&options, "--source-root")),
        Path::new(flag(&options, "--output")),
        flag(&options, "--implementation-commit"),
    ) {
        Ok(count) => {
            println!("rust provider lean observations: {count} manifests");
            0
        }
        Err(error) => print_error(&error),
    }
}

pub fn run(args: &[String]) -> i32 {
    if args.is_empty() {
        eprintln!("{USAGE}");
        return 2;
    }
    match args[0].as_str() {
        "export" => run_export(&args[1..]),
        "lean-observe" => run_lean_observe(&args[1..]),
        "model-nightly" => run_model(&args[1..]),
        "fuzz-nightly" => run_fuzz(&args[1..]),
        "dst-nightly" => run_dst(&args[1..]),
        _ => {
            eprintln!("{USAGE}");
            2
        }
    }
}
