use crate::path_sandbox::{normalize_rel_key, resolve_vault_path, SandboxError};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};
use thiserror::Error;
use uuid::Uuid;

const ECHO_TTL: Duration = Duration::from_millis(1500);

#[derive(Debug, Error)]
pub enum FsError {
    #[error(transparent)]
    Sandbox(#[from] SandboxError),
    #[error("CONFLICT: disk sha256 ({current_sha256}) != expected ({expected_sha256})")]
    Conflict {
        current_sha256: String,
        expected_sha256: String,
    },
    #[error("File not found: {0}")]
    NotFound(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize)]
pub struct FileWithHash {
    pub rel_path: String,
    pub content: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WriteResult {
    pub rel_path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VaultFileEntry {
    pub rel_path: String,
    pub name: String,
    pub is_dir: bool,
    pub modified_ms: u64,
}

/// Pre-registered write-echo suppression cache keyed by normalized relative path.
/// Entries are registered BEFORE writing to disk to prevent notify thread races.
#[derive(Debug, Default)]
pub struct EchoGuard {
    entries: Mutex<HashMap<String, Vec<(String, Instant)>>>,
}

impl EchoGuard {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, rel_path: &str, sha256: &str) {
        self.register_at(rel_path, sha256, Instant::now());
    }

    pub fn register_at(&self, rel_path: &str, sha256: &str, now: Instant) {
        let key = normalize_rel_key(rel_path);
        if let Ok(mut guard) = self.entries.lock() {
            let list = guard.entry(key).or_default();
            list.retain(|(_, ts)| now.saturating_duration_since(*ts) <= ECHO_TTL);
            list.push((sha256.to_lowercase(), now));
        }
    }

    pub fn is_echo(&self, rel_path: &str, sha256: &str) -> bool {
        self.is_echo_at(rel_path, sha256, Instant::now())
    }

    pub fn is_echo_at(&self, rel_path: &str, sha256: &str, now: Instant) -> bool {
        let key = normalize_rel_key(rel_path);
        let needle = sha256.to_lowercase();
        if let Ok(mut guard) = self.entries.lock() {
            if let Some(list) = guard.get_mut(&key) {
                list.retain(|(_, ts)| now.saturating_duration_since(*ts) <= ECHO_TTL);
                let matched = list.iter().any(|(h, _)| *h == needle);
                if list.is_empty() {
                    guard.remove(&key);
                }
                return matched;
            }
        }
        false
    }
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn sha256_file(path: &Path) -> Result<String, std::io::Error> {
    let bytes = fs::read(path)?;
    Ok(sha256_bytes(&bytes))
}

pub fn read_text_with_hash_in_vault(
    vault_root: &Path,
    rel_path: &str,
) -> Result<FileWithHash, FsError> {
    let resolved = resolve_vault_path(vault_root, rel_path)?;
    if !resolved.is_file() {
        return Err(FsError::NotFound(rel_path.into()));
    }
    let bytes = fs::read(&resolved)?;
    let sha256 = sha256_bytes(&bytes);
    let content = String::from_utf8_lossy(&bytes).into_owned();
    Ok(FileWithHash {
        rel_path: rel_path.replace('\\', "/"),
        content,
        sha256,
    })
}

fn rename_with_windows_retry(tmp_path: &Path, target_path: &Path) -> Result<(), std::io::Error> {
    let delays_ms: &[u64] = &[20, 50, 100, 200, 300];
    let mut last_err: Option<std::io::Error> = None;

    for attempt in 0..=delays_ms.len() {
        match fs::rename(tmp_path, target_path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                let raw = err.raw_os_error();
                let is_transient_win_lock = cfg!(windows)
                    && (err.kind() == std::io::ErrorKind::PermissionDenied
                        || raw == Some(5)
                        || raw == Some(32));
                if is_transient_win_lock && attempt < delays_ms.len() {
                    std::thread::sleep(Duration::from_millis(delays_ms[attempt]));
                    last_err = Some(err);
                    continue;
                }
                return Err(err);
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::Other, "atomic rename failed after retries")
    }))
}

/// Atomically write UTF-8 text into `vault_root/rel_path` with:
/// 1) Vault path sandbox enforcement
/// 2) SHA-256 optimistic concurrency check
/// 3) Pre-write echo suppression registration
/// 4) Same-directory hidden random `.tmp` + `sync_all()` + rename (with Windows retries)
pub fn atomic_write_text_in_vault(
    vault_root: &Path,
    rel_path: &str,
    content: &str,
    expected_sha256: Option<&str>,
    echo_guard: &EchoGuard,
) -> Result<WriteResult, FsError> {
    let target_path = resolve_vault_path(vault_root, rel_path)?;

    if let Some(expected) = expected_sha256 {
        let trimmed_expected = expected.trim();
        if target_path.exists() {
            let current_sha256 = sha256_file(&target_path)?;
            if !current_sha256.eq_ignore_ascii_case(trimmed_expected) {
                return Err(FsError::Conflict {
                    current_sha256,
                    expected_sha256: trimmed_expected.to_string(),
                });
            }
        } else if !trimmed_expected.is_empty() {
            return Err(FsError::Conflict {
                current_sha256: String::new(),
                expected_sha256: trimmed_expected.to_string(),
            });
        }
    }

    let parent = target_path
        .parent()
        .ok_or_else(|| SandboxError::InvalidRelativePath(rel_path.into()))?;
    fs::create_dir_all(parent)?;

    let bytes = content.as_bytes();
    let new_sha256 = sha256_bytes(bytes);

    // Pre-register BEFORE writing so notify watcher threads cannot race ahead
    echo_guard.register(rel_path, &new_sha256);

    let file_name = target_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp_name = format!(".{}.{}.tmp", file_name, Uuid::new_v4().simple());
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> Result<(), std::io::Error> {
        let mut tmp_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        tmp_file.write_all(bytes)?;
        tmp_file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(FsError::Io(err));
    }

    if let Err(err) = rename_with_windows_retry(&tmp_path, &target_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(FsError::Io(err));
    }

    Ok(WriteResult {
        rel_path: rel_path.replace('\\', "/"),
        sha256: new_sha256,
    })
}

pub fn list_vault_files_in_vault(
    vault_root: &Path,
    subdir: Option<&str>,
) -> Result<Vec<VaultFileEntry>, FsError> {
    let target_dir: PathBuf = match subdir {
        Some(sub) if !sub.trim().is_empty() => resolve_vault_path(vault_root, sub)?,
        _ => vault_root.canonicalize()?,
    };

    if !target_dir.exists() {
        return Ok(Vec::new());
    }

    let canonical_root = vault_root.canonicalize()?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&target_dir)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.ends_with(".tmp") {
            continue;
        }
        let metadata = entry.metadata()?;
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let rel = path
            .strip_prefix(&canonical_root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        entries.push(VaultFileEntry {
            rel_path: rel,
            name,
            is_dir: metadata.is_dir(),
            modified_ms,
        });
    }

    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

pub fn archive_proposal_in_vault(
    vault_root: &Path,
    proposal_rel: &str,
    updated_content: Option<&str>,
    echo_guard: &EchoGuard,
) -> Result<String, FsError> {
    let norm = normalize_rel_key(proposal_rel);
    if !norm.starts_with("proposals/") || norm.starts_with("proposals/archive/") {
        return Err(SandboxError::InvalidRelativePath(proposal_rel.into()).into());
    }
    let src_path = resolve_vault_path(vault_root, proposal_rel)?;
    if !src_path.is_file() {
        return Err(FsError::NotFound(proposal_rel.into()));
    }

    let file_name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| SandboxError::InvalidRelativePath(proposal_rel.into()))?;
    let archive_rel = format!("proposals/archive/{}", file_name);

    let final_content = match updated_content {
        Some(c) => c.to_string(),
        None => fs::read_to_string(&src_path)?,
    };

    atomic_write_text_in_vault(vault_root, &archive_rel, &final_content, None, echo_guard)?;
    fs::remove_file(&src_path)?;
    Ok(archive_rel)
}

/// Initialize a minimal Quire novel scaffold inside an empty or fresh directory.
pub fn scaffold_vault_template(vault_root: &Path) -> Result<(), FsError> {
    fs::create_dir_all(vault_root)?;
    for sub in [
        "chapters",
        "blueprints",
        "characters",
        "worldbuilding",
        "style",
        "state/snapshots",
        "proposals/archive",
    ] {
        fs::create_dir_all(vault_root.join(sub))?;
    }

    let files: &[(&str, &str)] = &[
        (
            ".gitignore",
            ".DS_Store\nThumbs.db\n*.tmp\n.*.tmp\n",
        ),
        (
            "novel.config.yaml",
            "title: \"未命名小说\"\nauthor: \"Author\"\ndefault_language: \"zh\"\nnext_chapter_seq: 2\nexport_preset:\n  paragraph_indent: \"　　\"\n  blank_line_between_paragraphs: false\nvolumes:\n  - id: \"vol01\"\n    title: \"第一卷\"\n    chapters:\n      - \"c001\"\narchived_chapters: []\n",
        ),
        (
            "chapters/c001.md",
            "---\nid: c001\ntitle: \"序幕\"\nstatus: draft\nlanguage: zh\nupdated_at: \"2026-12-22T00:00:00Z\"\n---\n\n在这里开始写下第一段。\n",
        ),
        (
            "style/banned-phrases.yaml",
            "phrases:\n  - \"嘴角勾起一抹\"\n  - \"空气仿佛凝固\"\n  - \"倒吸一口凉气\"\n",
        ),
        (
            "state/foreshadowing.yaml",
            "items: []\n",
        ),
        (
            "state/arc_summaries.md",
            "# 分卷滚动摘要\n\n## 第一卷\n- 尚待补充。\n",
        ),
    ];

    for (rel, content) in files {
        let dest = vault_root.join(rel);
        if !dest.exists() {
            fs::write(dest, content)?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_write_read_and_optimistic_lock_conflict() {
        let dir = tempdir().unwrap();
        scaffold_vault_template(dir.path()).unwrap();
        let guard = EchoGuard::new();

        let initial = read_text_with_hash_in_vault(dir.path(), "chapters/c001.md").unwrap();
        assert!(initial.content.contains("在这里开始写下第一段"));

        // Matching expected_sha256 succeeds
        let written = atomic_write_text_in_vault(
            dir.path(),
            "chapters/c001.md",
            "---\nid: c001\ntitle: \"序幕\"\nstatus: draft\n---\n\n新的第一段。\n",
            Some(&initial.sha256),
            &guard,
        )
        .unwrap();
        assert_ne!(written.sha256, initial.sha256);

        // Stale expected_sha256 triggers ConflictError
        let err = atomic_write_text_in_vault(
            dir.path(),
            "chapters/c001.md",
            "overwrite attempt",
            Some(&initial.sha256),
            &guard,
        )
        .unwrap_err();
        assert!(matches!(err, FsError::Conflict { .. }));

        // No stray .tmp files left behind
        for entry in fs::read_dir(dir.path().join("chapters")).unwrap() {
            let name = entry.unwrap().file_name().to_string_lossy().into_owned();
            assert!(!name.ends_with(".tmp"), "stray tmp file found: {name}");
        }
    }

    #[test]
    fn echo_guard_pre_registration_and_expiry() {
        let guard = EchoGuard::new();
        let t0 = Instant::now();
        guard.register_at("chapters\\c001.md", "abc123", t0);

        assert!(guard.is_echo_at("chapters/c001.md", "ABC123", t0 + Duration::from_millis(500)));
        assert!(!guard.is_echo_at("chapters/c001.md", "other", t0 + Duration::from_millis(500)));
        assert!(!guard.is_echo_at(
            "chapters/c001.md",
            "abc123",
            t0 + Duration::from_millis(1600)
        ));
    }

    #[test]
    fn archive_proposal_moves_atomically() {
        let dir = tempdir().unwrap();
        scaffold_vault_template(dir.path()).unwrap();
        let guard = EchoGuard::new();

        atomic_write_text_in_vault(
            dir.path(),
            "proposals/c001_draft_20261222_220000.md",
            "draft body",
            None,
            &guard,
        )
        .unwrap();

        let archived = archive_proposal_in_vault(
            dir.path(),
            "proposals/c001_draft_20261222_220000.md",
            Some("accepted draft body"),
            &guard,
        )
        .unwrap();
        assert_eq!(archived, "proposals/archive/c001_draft_20261222_220000.md");
        assert!(!dir
            .path()
            .join("proposals/c001_draft_20261222_220000.md")
            .exists());
        let read_back = read_text_with_hash_in_vault(dir.path(), &archived).unwrap();
        assert_eq!(read_back.content, "accepted draft body");
    }
}
