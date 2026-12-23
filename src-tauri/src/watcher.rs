use crate::fs_atomic::{sha256_file, EchoGuard};
use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct FsChangedPayload {
    pub paths: Vec<String>,
}

pub struct VaultWatcher {
    _debouncer: Debouncer<RecommendedWatcher>,
}

fn should_ignore_rel_path(rel_posix: &str) -> bool {
    let lower = rel_posix.to_lowercase();
    if lower.is_empty()
        || lower == ".git"
        || lower.starts_with(".git/")
        || lower.contains("/.git/")
        || lower == "node_modules"
        || lower.starts_with("node_modules/")
        || lower.contains("/node_modules/")
        || lower.ends_with(".tmp")
    {
        return true;
    }

    // Ignore hidden temp files like .c001.md.<uuid>.tmp
    if let Some(file_name) = lower.rsplit('/').next() {
        if file_name.starts_with('.') && file_name.ends_with(".tmp") {
            return true;
        }
    }
    false
}

impl VaultWatcher {
    pub fn start(
        app: AppHandle,
        vault_root: PathBuf,
        echo_guard: Arc<EchoGuard>,
    ) -> Result<Self, notify::Error> {
        let root_for_cb = vault_root.clone();
        let mut debouncer = new_debouncer(
            Duration::from_millis(200),
            move |res: DebounceEventResult| {
                let Ok(events) = res else {
                    return;
                };

                let mut changed = BTreeSet::new();
                for event in events {
                    let Ok(rel_os) = event.path.strip_prefix(&root_for_cb) else {
                        continue;
                    };
                    let rel_posix = rel_os.to_string_lossy().replace('\\', "/");
                    if should_ignore_rel_path(&rel_posix) {
                        continue;
                    }

                    // Suppress self-induced write echoes by comparing against pre-registered hashes
                    if event.path.is_file() {
                        if let Ok(hash) = sha256_file(&event.path) {
                            if echo_guard.is_echo(&rel_posix, &hash) {
                                continue;
                            }
                        }
                    }

                    changed.insert(rel_posix);
                }

                if !changed.is_empty() {
                    let payload = FsChangedPayload {
                        paths: changed.into_iter().collect(),
                    };
                    let _ = app.emit("novel://fs-changed", payload);
                }
            },
        )?;

        debouncer
            .watcher()
            .watch(Path::new(&vault_root), RecursiveMode::Recursive)?;

        Ok(Self {
            _debouncer: debouncer,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::should_ignore_rel_path;

    #[test]
    fn ignores_git_and_tmp_paths() {
        assert!(should_ignore_rel_path(".git/objects/12/abcd"));
        assert!(should_ignore_rel_path("chapters/.c001.md.9f8a.tmp"));
        assert!(should_ignore_rel_path("novel.config.yaml.tmp"));
        assert!(!should_ignore_rel_path("chapters/c001.md"));
        assert!(!should_ignore_rel_path("proposals/c001_draft_20261222_220000.md"));
    }
}
