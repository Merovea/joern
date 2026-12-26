use crate::paths::{is_safe_relative_path, join_posix};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub trait FileOps {
    fn exists(&self, path: &Path) -> bool;
    fn is_empty_dir(&self, path: &Path) -> Result<bool, String>;
    fn create_dir_all(&mut self, path: &Path) -> Result<(), String>;
    fn write_file(&mut self, path: &Path, content: &[u8]) -> Result<(), String>;
    fn remove_dir_all(&mut self, path: &Path) -> Result<(), String>;
    fn rename(&mut self, from: &Path, to: &Path) -> Result<(), String>;
}

pub struct RealFileOps;

impl FileOps for RealFileOps {
    fn exists(&self, path: &Path) -> bool {
        path.exists()
    }

    fn is_empty_dir(&self, path: &Path) -> Result<bool, String> {
        if !path.is_dir() {
            return Err(format!(
                "rust provider export destination is not a directory {}",
                path.display()
            ));
        }
        let mut entries = fs::read_dir(path)
            .map_err(|error| format!("rust provider export read failed: {error}"))?;
        Ok(entries.next().is_none())
    }

    fn create_dir_all(&mut self, path: &Path) -> Result<(), String> {
        fs::create_dir_all(path)
            .map_err(|error| format!("rust provider export mkdir failed: {error}"))
    }

    fn write_file(&mut self, path: &Path, content: &[u8]) -> Result<(), String> {
        fs::write(path, content)
            .map_err(|error| format!("rust provider export write failed: {error}"))
    }

    fn remove_dir_all(&mut self, path: &Path) -> Result<(), String> {
        if path.exists() {
            fs::remove_dir_all(path)
                .map_err(|error| format!("rust provider export cleanup failed: {error}"))?;
        }
        Ok(())
    }

    fn rename(&mut self, from: &Path, to: &Path) -> Result<(), String> {
        fs::rename(from, to)
            .map_err(|error| format!("rust provider export publish failed: {error}"))
    }
}

fn staging_path(destination: &Path) -> Result<PathBuf, String> {
    let file_name = destination
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "rust provider export destination invalid".to_string())?;
    let parent = destination.parent().unwrap_or_else(|| Path::new(""));
    Ok(parent.join(format!("{file_name}.staging")))
}

fn validate_destination<F: FileOps>(ops: &F, destination: &Path) -> Result<(), String> {
    if !ops.exists(destination) {
        return Ok(());
    }
    if ops.is_empty_dir(destination)? {
        Ok(())
    } else {
        Err("rust provider export destination not empty".to_string())
    }
}

fn write_staging<F: FileOps>(
    ops: &mut F,
    staging: &Path,
    entries: &[(String, Vec<u8>)],
) -> Result<(), String> {
    ops.create_dir_all(staging)?;
    for (relative, content) in entries {
        if !is_safe_relative_path(relative) {
            return Err(format!(
                "rust provider contract candidate path unsafe {relative}"
            ));
        }
        let target = join_posix(staging, relative);
        if let Some(parent) = target.parent() {
            ops.create_dir_all(parent)?;
        }
        ops.write_file(&target, content)?;
    }
    Ok(())
}

fn write_and_publish<F: FileOps>(
    ops: &mut F,
    destination: &Path,
    staging: &Path,
    entries: &[(String, Vec<u8>)],
) -> Result<(), String> {
    write_staging(ops, staging, entries)?;
    if ops.exists(destination) {
        ops.remove_dir_all(destination)?;
    }
    ops.rename(staging, destination)
}

pub fn write_bundle_entries<F: FileOps>(
    ops: &mut F,
    destination: &Path,
    entries: &[(String, Vec<u8>)],
) -> Result<(), String> {
    validate_destination(ops, destination)?;
    let staging = staging_path(destination)?;
    if ops.exists(&staging) {
        ops.remove_dir_all(&staging)?;
    }
    let result = write_and_publish(ops, destination, &staging, entries);
    if result.is_err() && ops.exists(&staging) {
        let _ = ops.remove_dir_all(&staging);
    }
    result
}

pub fn write_bundle<F: FileOps>(
    ops: &mut F,
    destination: &Path,
    files: &BTreeMap<String, Vec<u8>>,
) -> Result<(), String> {
    let entries: Vec<(String, Vec<u8>)> = files
        .iter()
        .map(|(relative, content)| (relative.clone(), content.clone()))
        .collect();
    write_bundle_entries(ops, destination, &entries)
}
