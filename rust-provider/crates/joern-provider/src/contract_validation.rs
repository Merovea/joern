use crate::contracts::{array_field, int_field, object, read_json, string_field};
use crate::ordered_json::parse_ordered_json;
use crate::paths::{is_safe_relative_path, join_posix};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

fn keys_match(value: &Map<String, Value>, expected: &[&str]) -> bool {
    let expected_keys: BTreeSet<String> = expected.iter().map(|key| key.to_string()).collect();
    value.keys().cloned().collect::<BTreeSet<String>>() == expected_keys
}

fn require_keys(
    value: &Map<String, Value>,
    expected: &[&str],
    message: &str,
) -> Result<(), String> {
    if keys_match(value, expected) {
        Ok(())
    } else {
        Err(message.to_string())
    }
}

fn require_version(value: &Map<String, Value>, expected: i64, message: &str) -> Result<(), String> {
    if int_field(value, "version", "contract")? == expected {
        Ok(())
    } else {
        Err(message.to_string())
    }
}

fn require_hex_digest(object: &Map<String, Value>, key: &str, message: &str) -> Result<(), String> {
    let value = string_field(object, key, "contract")?;
    if value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    {
        Ok(())
    } else {
        Err(message.to_string())
    }
}

fn validate_schema(root: &std::path::Path) -> Result<(), String> {
    let schema = read_json(root, "guardrails/contracts/cpg-schema.json")?;
    let schema_object = object(&schema, "schema contract")?;
    require_version(
        schema_object,
        3,
        "rust provider contract cpg-schema version must be 3",
    )?;
    require_keys(
        schema_object,
        &[
            "version",
            "cpgVersion",
            "nodeTypes",
            "edgeTypes",
            "properties",
            "languages",
            "operators",
            "nodeProperties",
            "propertyTypes",
            "propertyDefaults",
            "edgeProperties",
            "edgeEndpoints",
        ],
        "rust provider contract invalid cpg-schema",
    )?;
    let edge_endpoints_value = schema_object
        .get("edgeEndpoints")
        .ok_or_else(|| "rust provider contract invalid cpg-schema".to_string())?;
    let edge_endpoints = object(edge_endpoints_value, "schema contract")?;
    require_keys(
        edge_endpoints,
        &["edges", "source"],
        "rust provider contract invalid cpg-schema",
    )?;
    if string_field(edge_endpoints, "source", "schema contract")? != "GraphSchema neighboraccessors"
        || edge_endpoints
            .get("edges")
            .and_then(Value::as_object)
            .is_none_or(|edges| edges.len() != 34)
    {
        return Err("rust provider contract invalid cpg-schema".to_string());
    }
    Ok(())
}

fn validate_behavior_config(root: &std::path::Path) -> Result<(), String> {
    let behavior = read_json(root, "guardrails/contracts/behavior/config.json")?;
    let behavior_object = object(&behavior, "behavior config")?;
    require_version(
        behavior_object,
        2,
        "rust provider contract behavior config version must be 2",
    )?;
    require_keys(
        behavior_object,
        &[
            "version",
            "fixtures",
            "excluded",
            "dataflowGapFrontends",
            "divergences",
        ],
        "rust provider contract invalid behavior config",
    )?;
    let fixtures = array_field(behavior_object, "fixtures", "behavior config")?;
    if fixtures.len() != 13 {
        return Err("rust provider contract behavior fixtures count must be 13".to_string());
    }
    for fixture_value in fixtures {
        let fixture = object(fixture_value, "behavior fixture")?;
        if fixture.get("dataflow").and_then(Value::as_bool) != Some(true) {
            return Err(
                "rust provider contract behavior fixture dataflow must be true".to_string(),
            );
        }
    }
    if !behavior_object.get("excluded").is_some_and(Value::is_array)
        || !behavior_object
            .get("dataflowGapFrontends")
            .is_some_and(Value::is_array)
        || !behavior_object
            .get("divergences")
            .is_some_and(Value::is_array)
    {
        return Err("rust provider contract invalid behavior config".to_string());
    }
    Ok(())
}

fn validate_cli(root: &std::path::Path) -> Result<(), String> {
    let cli = read_json(root, "guardrails/contracts/behavior/cli.json")?;
    let cli_object = object(&cli, "cli contract")?;
    require_version(
        cli_object,
        2,
        "rust provider contract cli contract version must be 2",
    )?;
    require_keys(
        cli_object,
        &["version", "entries", "fixtures", "commands", "workflows"],
        "rust provider contract invalid cli contract",
    )?;
    if array_field(cli_object, "entries", "cli contract")?.len() != 21
        || array_field(cli_object, "fixtures", "cli contract")?.len() != 1
        || array_field(cli_object, "commands", "cli contract")?.len() != 25
        || array_field(cli_object, "workflows", "cli contract")?.len() != 3
    {
        return Err("rust provider contract invalid cli contract".to_string());
    }
    Ok(())
}

fn validate_querydb_config(root: &std::path::Path) -> Result<(), String> {
    let config = read_json(root, "guardrails/contracts/querydb/config.json")?;
    let config_object = object(&config, "querydb config")?;
    require_version(
        config_object,
        1,
        "rust provider contract querydb config version must be 1",
    )?;
    require_keys(
        config_object,
        &["version", "traversal", "canonical", "scanners"],
        "rust provider contract invalid querydb config",
    )?;
    if string_field(config_object, "traversal", "querydb config")? != "traversal.json" {
        return Err("rust provider contract invalid querydb config".to_string());
    }
    let scanners = array_field(config_object, "scanners", "querydb config")?;
    if scanners.len() != 37 {
        return Err("rust provider contract invalid querydb config".to_string());
    }
    for scanner_value in scanners {
        let scanner = object(scanner_value, "querydb scanner")?;
        let id = string_field(scanner, "id", "querydb scanner")?;
        if id.is_empty() || !is_safe_relative_path(&id) {
            return Err("rust provider contract invalid querydb config".to_string());
        }
        let fixture_files = array_field(scanner, "fixtureFiles", "querydb scanner")?;
        if fixture_files.is_empty()
            || !fixture_files.iter().all(|entry| {
                entry.as_str().is_some_and(|file| {
                    is_safe_relative_path(file) && file.starts_with("fixtures/")
                })
            })
        {
            return Err("rust provider contract invalid querydb config".to_string());
        }
        let expected = string_field(scanner, "expected", "querydb scanner")?;
        if !is_safe_relative_path(&expected) || !expected.starts_with("expected/") {
            return Err("rust provider contract invalid querydb config".to_string());
        }
    }
    let traversal = read_json(root, "guardrails/contracts/querydb/traversal.json")?;
    let traversal_object = object(&traversal, "querydb traversal")?;
    require_version(
        traversal_object,
        1,
        "rust provider contract querydb traversal version must be 1",
    )?;
    require_keys(
        traversal_object,
        &["version", "fixture", "cases"],
        "rust provider contract invalid querydb traversal",
    )?;
    let fixture_value = traversal_object
        .get("fixture")
        .ok_or_else(|| "rust provider contract invalid querydb traversal".to_string())?;
    let fixture = object(fixture_value, "querydb traversal")?;
    let fixture_path = string_field(fixture, "path", "querydb traversal")?;
    if !is_safe_relative_path(&fixture_path) || !fixture_path.starts_with("fixtures/") {
        return Err("rust provider contract invalid querydb traversal".to_string());
    }
    require_hex_digest(
        fixture,
        "sha256",
        "rust provider contract invalid querydb traversal",
    )?;
    if array_field(traversal_object, "cases", "querydb traversal")?.len() != 8 {
        return Err("rust provider contract invalid querydb traversal".to_string());
    }
    Ok(())
}

fn validate_serialization_contracts(root: &std::path::Path) -> Result<(), String> {
    let formats = read_json(root, "guardrails/contracts/serialization/formats.json")?;
    let formats_object = object(&formats, "serialization formats")?;
    require_version(
        formats_object,
        1,
        "rust provider contract serialization formats version must be 1",
    )?;
    require_keys(
        formats_object,
        &["version", "fixture", "formats", "roundTrips"],
        "rust provider contract invalid serialization formats",
    )?;
    let fixture_value = formats_object
        .get("fixture")
        .ok_or_else(|| "rust provider contract invalid serialization formats".to_string())?;
    let fixture = object(fixture_value, "serialization formats")?;
    require_keys(
        fixture,
        &["id", "fixtureFile"],
        "rust provider contract invalid serialization formats",
    )?;
    if string_field(fixture, "id", "serialization formats")? != "serialization-oracle"
        || string_field(fixture, "fixtureFile", "serialization formats")?
            != "cli/fixtures/flow/flow.c"
    {
        return Err("rust provider contract invalid serialization formats".to_string());
    }
    let format_entries = array_field(formats_object, "formats", "serialization formats")?;
    let interchange = format_entries
        .iter()
        .filter(|item| {
            item.get("scope")
                .and_then(Value::as_str)
                .is_some_and(|scope| scope.starts_with("interchange-"))
        })
        .count();
    if format_entries.len() != 9
        || interchange != 8
        || array_field(formats_object, "roundTrips", "serialization formats")?.len() != 7
    {
        return Err("rust provider contract invalid serialization formats".to_string());
    }
    let roundtrips = read_json(root, "guardrails/contracts/serialization/roundtrips.json")?;
    let roundtrips_object = object(&roundtrips, "serialization roundtrips")?;
    require_version(
        roundtrips_object,
        1,
        "rust provider contract serialization roundtrips version must be 1",
    )?;
    require_keys(
        roundtrips_object,
        &[
            "version",
            "fixtureId",
            "sourceFixture",
            "graph",
            "graphDigest",
            "nodeCount",
            "edgeCount",
            "nodeLabelCounts",
            "edgeLabelCounts",
            "roundTrips",
            "observations",
        ],
        "rust provider contract invalid serialization roundtrips",
    )?;
    if string_field(roundtrips_object, "fixtureId", "serialization roundtrips")?
        != "serialization-oracle"
        || string_field(
            roundtrips_object,
            "sourceFixture",
            "serialization roundtrips",
        )? != "cli/fixtures/flow/flow.c"
    {
        return Err("rust provider contract invalid serialization roundtrips".to_string());
    }
    let graph_value = roundtrips_object
        .get("graph")
        .ok_or_else(|| "rust provider contract invalid serialization roundtrips".to_string())?;
    let graph = object(graph_value, "serialization roundtrips")?;
    require_keys(
        graph,
        &["nodes", "edges", "nodeCounts", "edgeCounts"],
        "rust provider contract invalid serialization roundtrips",
    )?;
    if !graph.get("nodes").is_some_and(Value::is_array)
        || !graph.get("edges").is_some_and(Value::is_array)
        || !graph.get("nodeCounts").is_some_and(Value::is_object)
        || !graph.get("edgeCounts").is_some_and(Value::is_object)
    {
        return Err("rust provider contract invalid serialization roundtrips".to_string());
    }
    require_hex_digest(
        roundtrips_object,
        "graphDigest",
        "rust provider contract invalid serialization roundtrips",
    )?;
    if roundtrips_object
        .get("roundTrips")
        .and_then(Value::as_array)
        .is_none_or(|entries| entries.len() != 7)
        || !roundtrips_object
            .get("observations")
            .is_some_and(Value::is_object)
    {
        return Err("rust provider contract invalid serialization roundtrips".to_string());
    }
    Ok(())
}

fn validate_console_contract(root: &std::path::Path) -> Result<(), String> {
    let console = read_json(root, "guardrails/contracts/console/contracts.json")?;
    let console_object = object(&console, "console contract")?;
    require_version(
        console_object,
        1,
        "rust provider contract console contract version must be 1",
    )?;
    require_keys(
        console_object,
        &["version", "contracts"],
        "rust provider contract invalid console contract",
    )?;
    if array_field(console_object, "contracts", "console contract")?.len() != 8 {
        return Err("rust provider contract invalid console contract".to_string());
    }
    Ok(())
}

fn validate_differential_contracts(root: &std::path::Path) -> Result<(), String> {
    let config = read_json(root, "guardrails/contracts/differential/config.json")?;
    let config_object = object(&config, "differential config")?;
    require_version(
        config_object,
        1,
        "rust provider contract differential config version must be 1",
    )?;
    require_keys(
        config_object,
        &["version", "lanes", "propertyIds", "budgets"],
        "rust provider contract invalid differential config",
    )?;
    if array_field(config_object, "lanes", "differential config")?.len() != 5
        || array_field(config_object, "propertyIds", "differential config")?.len() != 4
        || !config_object.get("budgets").is_some_and(Value::is_object)
    {
        return Err("rust provider contract invalid differential config".to_string());
    }
    let vectors = read_json(root, "guardrails/contracts/differential/fuzz-vectors.json")?;
    let vectors_object = object(&vectors, "differential fuzz vectors")?;
    require_version(
        vectors_object,
        1,
        "rust provider contract differential fuzz vectors version must be 1",
    )?;
    require_keys(
        vectors_object,
        &["version", "source", "bytecode"],
        "rust provider contract invalid differential fuzz vectors",
    )?;
    if !vectors_object.get("source").is_some_and(Value::is_array)
        || !vectors_object.get("bytecode").is_some_and(Value::is_array)
    {
        return Err("rust provider contract invalid differential fuzz vectors".to_string());
    }
    Ok(())
}

fn validate_other_documents(root: &std::path::Path) -> Result<(), String> {
    for relative in [
        "guardrails/port-bar.json",
        "guardrails/ontology.json",
        "guardrails/statecharts/workspace-project.json",
        "guardrails/fuzz/corpus.json",
        "guardrails/fuzz/config.json",
    ] {
        let document = read_json(root, relative)?;
        let document_object = object(&document, relative)?;
        require_version(
            document_object,
            1,
            &format!("rust provider contract invalid {relative}"),
        )?;
        if relative.ends_with("workspace-project.json")
            && string_field(document_object, "id", relative)? != "workspace-project"
        {
            return Err(format!("rust provider contract invalid {relative}"));
        }
    }
    let corpus = read_json(root, "guardrails/fuzz/corpus.json")?;
    let corpus_object = object(&corpus, "fuzz corpus")?;
    if !corpus_object.get("valid").is_some_and(Value::is_object)
        || !corpus_object.get("hostile").is_some_and(Value::is_object)
    {
        return Err("rust provider contract invalid fuzz corpus".to_string());
    }
    Ok(())
}

pub(crate) fn validate_fixed_documents(root: &std::path::Path) -> Result<(), String> {
    validate_schema(root)?;
    validate_behavior_config(root)?;
    validate_cli(root)?;
    validate_querydb_config(root)?;
    validate_serialization_contracts(root)?;
    validate_console_contract(root)?;
    validate_differential_contracts(root)?;
    validate_other_documents(root)?;
    Ok(())
}

fn validate_manifest_file_entry(file_value: &Value, paths: &mut Vec<String>) -> Result<(), String> {
    let file = object(file_value, "behavior manifest")?;
    require_keys(
        file,
        &["content", "path"],
        "rust provider contract invalid behavior manifest",
    )?;
    let path = string_field(file, "path", "behavior manifest")?;
    let content = string_field(file, "content", "behavior manifest")?;
    if !is_safe_relative_path(&path)
        || content.trim().is_empty()
        || paths.iter().any(|existing| existing == &path)
    {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    paths.push(path);
    Ok(())
}

fn validate_manifest_error_input(value: &Value, paths: &[String]) -> Result<(), String> {
    let error_input = object(value, "behavior manifest")?;
    require_keys(
        error_input,
        &["content", "expectedOutcome", "path"],
        "rust provider contract invalid behavior manifest",
    )?;
    let content = string_field(error_input, "content", "behavior manifest")?;
    let path = string_field(error_input, "path", "behavior manifest")?;
    let outcome = string_field(error_input, "expectedOutcome", "behavior manifest")?;
    if content.trim().is_empty()
        || !is_safe_relative_path(&path)
        || paths.iter().any(|existing| existing == &path)
        || !matches!(outcome.as_str(), "cpg" | "rejected")
    {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    Ok(())
}

fn validate_manifest_options(value: &Value) -> Result<Vec<String>, String> {
    let options = object(value, "behavior manifest")?;
    require_keys(
        options,
        &["ignoredPaths"],
        "rust provider contract invalid behavior manifest",
    )?;
    let ignored_values = array_field(options, "ignoredPaths", "behavior manifest")?;
    let mut ignored_paths = Vec::new();
    for entry in ignored_values {
        let text = entry
            .as_str()
            .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?;
        let prefix = text
            .strip_suffix('/')
            .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?;
        if !is_safe_relative_path(prefix) || ignored_paths.iter().any(|existing| existing == text) {
            return Err("rust provider contract invalid behavior manifest".to_string());
        }
        ignored_paths.push(text.to_string());
    }
    if ignored_paths.is_empty() {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    Ok(ignored_paths)
}

fn validate_manifest_semantics(value: &Value) -> Result<(), String> {
    let semantics = value
        .as_array()
        .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?;
    if semantics.len() != 1 {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    let entry = object(&semantics[0], "behavior manifest")?;
    require_keys(
        entry,
        &["regex"],
        "rust provider contract invalid behavior manifest",
    )?;
    if string_field(entry, "regex", "behavior manifest")? != ".*[Ss][Aa][Nn][Ii][Tt][Ii][Zz][Ee].*"
    {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    Ok(())
}

pub(crate) fn validate_behavior_manifest(root: &Path, relative: &str) -> Result<(), String> {
    let path = join_posix(root, relative);
    let text = fs::read_to_string(&path)
        .map_err(|_| format!("rust provider contract missing {relative}"))?;
    parse_ordered_json(&text, relative)?;
    let manifest = read_json(root, relative)?;
    let manifest_object = object(&manifest, "behavior manifest")?;
    require_keys(
        manifest_object,
        &["errorInput", "files", "options", "semantics", "version"],
        "rust provider contract invalid behavior manifest",
    )?;
    require_version(
        manifest_object,
        1,
        "rust provider contract behavior manifest version must be 1",
    )?;
    let ignored_paths = validate_manifest_options(
        manifest_object
            .get("options")
            .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?,
    )?;
    let files = array_field(manifest_object, "files", "behavior manifest")?;
    if files.len() < 4 {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    let mut paths = Vec::new();
    for file in files {
        validate_manifest_file_entry(file, &mut paths)?;
    }
    if !paths.iter().any(|file_path| {
        ignored_paths
            .iter()
            .any(|prefix| file_path.starts_with(prefix))
    }) {
        return Err("rust provider contract invalid behavior manifest".to_string());
    }
    validate_manifest_error_input(
        manifest_object
            .get("errorInput")
            .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?,
        &paths,
    )?;
    validate_manifest_semantics(
        manifest_object
            .get("semantics")
            .ok_or_else(|| "rust provider contract invalid behavior manifest".to_string())?,
    )?;
    Ok(())
}
