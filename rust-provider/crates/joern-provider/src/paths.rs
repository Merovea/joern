use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

fn has_drive_prefix(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

pub fn is_safe_relative_path(value: &str) -> bool {
    if value.is_empty() || value.contains('\\') || value.starts_with('/') || has_drive_prefix(value)
    {
        return false;
    }
    value
        .split('/')
        .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

pub fn basename_posix(value: &str) -> Option<&str> {
    value
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty())
}

pub fn validate_candidate_layout(paths: &[String]) -> Result<(), String> {
    let mut seen: BTreeMap<String, String> = BTreeMap::new();
    for path in paths {
        if path.eq_ignore_ascii_case("manifest.json") {
            return Err(format!(
                "rust provider contract candidate path reserved {path}"
            ));
        }
        if !is_safe_relative_path(path) {
            return Err(format!(
                "rust provider contract candidate path unsafe {path}"
            ));
        }
        let key = path.to_ascii_lowercase();
        if let Some(previous) = seen.get(&key) {
            if previous == path {
                return Err(format!(
                    "rust provider contract candidate path duplicate {path}"
                ));
            }
            return Err(format!(
                "rust provider contract candidate path case collision {path}"
            ));
        }
        seen.insert(key, path.clone());
    }
    Ok(())
}

pub fn join_posix(base: &Path, relative: &str) -> PathBuf {
    let mut output = base.to_path_buf();
    for segment in relative.split('/') {
        output.push(segment);
    }
    output
}

pub fn relative_posix(root: &Path, target: &Path) -> Option<String> {
    let relative = target.strip_prefix(root).ok()?;
    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(value) => parts.push(value.to_str()?.to_string()),
            _ => return None,
        }
    }
    let joined = parts.join("/");
    if is_safe_relative_path(&joined) {
        Some(joined)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::{is_safe_relative_path, join_posix, relative_posix, validate_candidate_layout};
    use std::path::Path;

    #[test]
    fn safe_relative_paths_reject_platform_and_traversal_forms() {
        for value in [
            "",
            ".",
            "..",
            "../outside",
            "D:/outside",
            "//server/share",
            "a\\b",
            "a//b",
        ] {
            assert!(!is_safe_relative_path(value), "{value}");
        }
        assert!(is_safe_relative_path("manifest.json"));
        assert!(validate_candidate_layout(&["manifest.json".to_string()]).is_err());
        for value in [
            "cli.json",
            "behavior/config.json",
            "behavior/fixtures/c2cpg/c2cpg.c",
        ] {
            assert!(is_safe_relative_path(value), "{value}");
        }
    }

    #[test]
    fn candidate_layout_rejects_duplicates_collisions_and_reserved_manifest() {
        assert!(validate_candidate_layout(&[
            "cli.json".to_string(),
            "cpg-schema.json".to_string()
        ])
        .is_ok());
        assert!(
            validate_candidate_layout(&["cli.json".to_string(), "cli.json".to_string()])
                .unwrap_err()
                .contains("duplicate")
        );
        assert!(
            validate_candidate_layout(&["cli.json".to_string(), "CLI.json".to_string()])
                .unwrap_err()
                .contains("case collision")
        );
        assert!(validate_candidate_layout(&["manifest.json".to_string()])
            .unwrap_err()
            .contains("reserved"));
    }

    #[test]
    fn posix_join_and_relative_are_safe() {
        let root = Path::new("root");
        assert_eq!(join_posix(root, "a/b.json"), root.join("a").join("b.json"));
        assert_eq!(
            relative_posix(Path::new("C:/repo"), Path::new("C:/repo/bin/producer"))
                .unwrap_or_default(),
            "bin/producer"
        );
    }
}
