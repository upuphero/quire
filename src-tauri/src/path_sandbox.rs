use std::path::{Component, Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SandboxError {
    #[error("Vault is not mounted")]
    VaultNotMounted,
    #[error("Invalid vault directory: missing novel.config.yaml at {0}")]
    MissingNovelConfig(String),
    #[error("Invalid relative path: {0}")]
    InvalidRelativePath(String),
    #[error("Path escapes vault root: {0}")]
    PathEscape(String),
    #[error("I/O error resolving path: {0}")]
    Io(#[from] std::io::Error),
}

/// Normalize a relative path string into POSIX lowercase form for stable map keys.
pub fn normalize_rel_key(rel_path: &str) -> String {
    rel_path
        .trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_lowercase()
}

/// Verify that `root` exists, is a directory, and contains `novel.config.yaml`.
pub fn validate_vault_root(root: &Path) -> Result<PathBuf, SandboxError> {
    let canonical = root.canonicalize()?;
    if !canonical.is_dir() {
        return Err(SandboxError::MissingNovelConfig(
            canonical.display().to_string(),
        ));
    }
    let config_file = canonical.join("novel.config.yaml");
    if !config_file.is_file() {
        return Err(SandboxError::MissingNovelConfig(
            canonical.display().to_string(),
        ));
    }
    Ok(canonical)
}

/// Resolve a user/frontend supplied relative path strictly inside `vault_root`.
/// Rejects empty paths, absolute paths, Windows drive prefixes, `..` traversal,
/// and symlinks pointing outside `vault_root`.
pub fn resolve_vault_path(vault_root: &Path, rel_path: &str) -> Result<PathBuf, SandboxError> {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() {
        return Err(SandboxError::InvalidRelativePath("empty path".into()));
    }

    // Reject obvious Windows drive letters or UNC / root prefixes early
    if trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || (trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':')
    {
        return Err(SandboxError::InvalidRelativePath(trimmed.into()));
    }

    let candidate_rel = Path::new(trimmed);
    if candidate_rel.is_absolute() {
        return Err(SandboxError::InvalidRelativePath(trimmed.into()));
    }

    let mut clean_rel = PathBuf::new();
    for comp in candidate_rel.components() {
        match comp {
            Component::Normal(part) => clean_rel.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(SandboxError::PathEscape(trimmed.into()));
            }
        }
    }

    if clean_rel.as_os_str().is_empty() {
        return Err(SandboxError::InvalidRelativePath(trimmed.into()));
    }

    let canonical_root = vault_root.canonicalize()?;
    let joined = canonical_root.join(&clean_rel);

    // If the target exists, verify its canonical path directly.
    // Otherwise walk up to the nearest existing ancestor to prevent symlink escapes.
    if joined.exists() {
        let canonical_target = joined.canonicalize()?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(SandboxError::PathEscape(trimmed.into()));
        }
        Ok(canonical_target)
    } else {
        let mut ancestor = joined.parent();
        while let Some(dir) = ancestor {
            if dir.exists() {
                let canonical_ancestor = dir.canonicalize()?;
                if !canonical_ancestor.starts_with(&canonical_root) {
                    return Err(SandboxError::PathEscape(trimmed.into()));
                }
                let remainder = joined
                    .strip_prefix(dir)
                    .map_err(|_| SandboxError::PathEscape(trimmed.into()))?;
                return Ok(canonical_ancestor.join(remainder));
            }
            ancestor = dir.parent();
        }
        Err(SandboxError::PathEscape(trimmed.into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn allows_valid_relative_and_nested_new_paths() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("novel.config.yaml"), "title: Test\n").unwrap();
        let root = validate_vault_root(dir.path()).unwrap();

        let existing = resolve_vault_path(&root, "novel.config.yaml").unwrap();
        assert!(existing.starts_with(&root));

        let nested_new = resolve_vault_path(&root, "chapters/c001.md").unwrap();
        assert!(nested_new.starts_with(&root));
        assert!(nested_new.ends_with(Path::new("chapters").join("c001.md")));
    }

    #[test]
    fn blocks_traversal_and_absolute_paths() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("novel.config.yaml"), "title: Test\n").unwrap();
        let root = validate_vault_root(dir.path()).unwrap();

        for bad in [
            "",
            "../outside.txt",
            "chapters/../../etc/passwd",
            "/etc/passwd",
            "\\Windows\\System32\\cmd.exe",
            "C:\\Windows\\win.ini",
            "C:chapters/c001.md",
        ] {
            assert!(
                resolve_vault_path(&root, bad).is_err(),
                "expected error for path: {bad}"
            );
        }
    }

    #[test]
    fn rejects_vault_without_novel_config() {
        let dir = tempdir().unwrap();
        assert!(validate_vault_root(dir.path()).is_err());
    }
}
