use crate::contracts::{array_field, int_field, object, string_array_field, string_field};
use serde_json::{Map, Value};

fn positive_int_array_field(
    object: &Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<(), String> {
    let items = array_field(object, key, label)?;
    if items.is_empty()
        || !items
            .iter()
            .all(|item| item.as_i64().is_some_and(|number| number > 0))
    {
        return Err(format!("rust provider contract invalid {label}"));
    }
    Ok(())
}

fn parse_fuzz_target(target_value: &Value) -> Result<Value, String> {
    let target = object(target_value, "fuzz target")?;
    let mut projected = Map::new();
    projected.insert(
        "frontend".to_string(),
        Value::String(string_field(target, "frontend", "fuzz target")?),
    );
    projected.insert(
        "kind".to_string(),
        Value::String(string_field(target, "kind", "fuzz target")?),
    );
    projected.insert(
        "language".to_string(),
        Value::String(string_field(target, "language", "fuzz target")?),
    );
    projected.insert(
        "corpusKeys".to_string(),
        Value::Array(
            string_array_field(target, "corpusKeys", "fuzz target")?
                .into_iter()
                .map(Value::String)
                .collect(),
        ),
    );
    projected.insert(
        "validKeys".to_string(),
        Value::Array(
            string_array_field(target, "validKeys", "fuzz target")?
                .into_iter()
                .map(Value::String)
                .collect(),
        ),
    );
    let min_cpg_inputs = int_field(target, "minCpgInputs", "fuzz target")?;
    if min_cpg_inputs < 1 {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    projected.insert("minCpgInputs".to_string(), Value::from(min_cpg_inputs));
    Ok(Value::Object(projected))
}

pub fn project_fuzz_config(value: &Value) -> Result<Value, String> {
    let source = object(value, "fuzz config")?;
    if int_field(source, "version", "fuzz config")? != 1 {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    positive_int_array_field(source, "seeds", "fuzz config")?;
    positive_int_array_field(source, "nightlySeeds", "fuzz config")?;
    let cases_per_seed = int_field(source, "casesPerSeed", "fuzz config")?;
    let nightly_cases_per_seed = int_field(source, "nightlyCasesPerSeed", "fuzz config")?;
    let max_input_bytes = int_field(source, "maxInputBytes", "fuzz config")?;
    if cases_per_seed <= 0 || nightly_cases_per_seed <= 0 || max_input_bytes <= 0 {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let excluded = source
        .get("excluded")
        .cloned()
        .unwrap_or_else(|| Value::Array(Vec::new()));
    if !excluded.is_array() {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let target_values = array_field(source, "targets", "fuzz config")?;
    if target_values.is_empty() {
        return Err("rust provider contract invalid fuzz config".to_string());
    }
    let mut targets = Vec::new();
    for target_value in target_values {
        targets.push(parse_fuzz_target(target_value)?);
    }
    targets.sort_by(|left, right| {
        let left_frontend = left.get("frontend").and_then(Value::as_str).unwrap_or("");
        let right_frontend = right.get("frontend").and_then(Value::as_str).unwrap_or("");
        left_frontend.cmp(right_frontend)
    });
    let mut result = Map::new();
    result.insert("version".to_string(), Value::from(1));
    result.insert("seeds".to_string(), source.get("seeds").cloned().unwrap());
    result.insert("casesPerSeed".to_string(), Value::from(cases_per_seed));
    result.insert(
        "nightlySeeds".to_string(),
        source.get("nightlySeeds").cloned().unwrap(),
    );
    result.insert(
        "nightlyCasesPerSeed".to_string(),
        Value::from(nightly_cases_per_seed),
    );
    result.insert("maxInputBytes".to_string(), Value::from(max_input_bytes));
    result.insert(
        "corpus".to_string(),
        Value::String("fuzz/corpus.json".to_string()),
    );
    result.insert("targets".to_string(), Value::Array(targets));
    result.insert("excluded".to_string(), excluded);
    Ok(Value::Object(result))
}
