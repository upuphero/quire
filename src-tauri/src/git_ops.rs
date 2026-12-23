use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitError {
    #[error("Failed to execute git: {0}")]
    Spawn(#[from] std::io::Error),
    #[error("Git repository is not initialized in this vault")]
    NotInitialized,
    #[error("Nothing to commit (working tree clean)")]
    NothingToCommit,
    #[error("Git command failed: {0}")]
    CommandFailed(String),
}

#[derive(Debug, Clone, Serialize)]
pub struct GitStatusInfo {
    pub initialized: bool,
    pub branch: String,
    pub dirty_count: usize,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct CheckpointResult {
    pub commit_hash: String,
    pub message: String,
}

fn run_git(vault_root: &Path, args: &[&str]) -> Result<std::process::Output, GitError> {
    let mut cmd = Command::new("git");
    cmd.current_dir(vault_root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .stdin(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    Ok(cmd.output()?)
}

pub fn git_status_in_vault(vault_root: &Path) -> Result<GitStatusInfo, GitError> {
    if !vault_root.join(".git").exists() {
        return Ok(GitStatusInfo {
            initialized: false,
            branch: String::new(),
            dirty_count: 0,
            ahead: 0,
            behind: 0,
        });
    }

    let output = run_git(vault_root, &["status", "--porcelain=v2", "--branch"])?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(GitError::CommandFailed(stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut branch = String::from("HEAD");
    let mut dirty_count = 0usize;
    let mut ahead = 0usize;
    let mut behind = 0usize;

    for line in stdout.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            branch = head.trim().to_string();
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            for part in ab.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    behind = b.parse().unwrap_or(0);
                }
            }
        } else if !line.starts_with('#') && !line.trim().is_empty() {
            dirty_count += 1;
        }
    }

    Ok(GitStatusInfo {
        initialized: true,
        branch,
        dirty_count,
        ahead,
        behind,
    })
}

pub fn git_checkpoint_in_vault(
    vault_root: &Path,
    message: &str,
) -> Result<CheckpointResult, GitError> {
    if !vault_root.join(".git").exists() {
        return Err(GitError::NotInitialized);
    }

    let status = git_status_in_vault(vault_root)?;
    if status.dirty_count == 0 {
        return Err(GitError::NothingToCommit);
    }

    let trimmed = message.trim();
    let final_msg = if trimmed.is_empty() {
        "checkpoint: save writing progress".to_string()
    } else {
        trimmed.to_string()
    };

    let add_out = run_git(vault_root, &["add", "-A"])?;
    if !add_out.status.success() {
        return Err(GitError::CommandFailed(
            String::from_utf8_lossy(&add_out.stderr).trim().to_string(),
        ));
    }

    let commit_out = run_git(vault_root, &["commit", "-m", &final_msg])?;
    if !commit_out.status.success() {
        let stderr = String::from_utf8_lossy(&commit_out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&commit_out.stdout).trim().to_string();
        let combined = if stderr.is_empty() { stdout } else { stderr };
        if combined.to_lowercase().contains("nothing to commit") {
            return Err(GitError::NothingToCommit);
        }
        return Err(GitError::CommandFailed(combined));
    }

    let rev_out = run_git(vault_root, &["rev-parse", "--short", "HEAD"])?;
    let commit_hash = if rev_out.status.success() {
        String::from_utf8_lossy(&rev_out.stdout).trim().to_string()
    } else {
        String::new()
    };

    Ok(CheckpointResult {
        commit_hash,
        message: final_msg,
    })
}

/// Launch external OS file explorer, terminal, or user-configured Agent CLI inside `vault_root`.
pub fn open_external_in_vault(
    vault_root: &Path,
    target: &str,
    custom_cmd: Option<&str>,
) -> Result<(), String> {
    match target {
        "folder" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("explorer.exe")
                    .arg(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to open Explorer: {e}"))?;
            }
            #[cfg(target_os = "macos")]
            {
                Command::new("open")
                    .arg(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to open Finder: {e}"))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                Command::new("xdg-open")
                    .arg(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to open file manager: {e}"))?;
            }
            Ok(())
        }
        "terminal" => {
            #[cfg(target_os = "windows")]
            {
                let wt = Command::new("wt.exe")
                    .arg("-d")
                    .arg(vault_root)
                    .spawn();
                if wt.is_err() {
                    Command::new("cmd.exe")
                        .args(["/C", "start", "powershell.exe", "-NoExit"])
                        .current_dir(vault_root)
                        .spawn()
                        .map_err(|e| format!("Failed to launch terminal: {e}"))?;
                }
            }
            #[cfg(target_os = "macos")]
            {
                Command::new("open")
                    .args(["-a", "Terminal"])
                    .arg(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch Terminal: {e}"))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                Command::new("x-terminal-emulator")
                    .current_dir(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch terminal: {e}"))?;
            }
            Ok(())
        }
        "agent" => {
            let cmd_str = custom_cmd
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("agy");
            #[cfg(target_os = "windows")]
            {
                // Run via cmd /C start so GUI/CLI launchers don't block Quire
                Command::new("cmd.exe")
                    .args(["/C", "start", "", cmd_str, "."])
                    .current_dir(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch external agent '{cmd_str}': {e}"))?;
            }
            #[cfg(target_os = "macos")]
            {
                let shell_cmd = format!(
                    "export PATH=\"/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH\"; {} .",
                    cmd_str
                );
                Command::new("sh")
                    .args(["-lc", &shell_cmd])
                    .current_dir(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch external agent '{cmd_str}': {e}"))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                Command::new("sh")
                    .args(["-lc", &format!("{cmd_str} .")])
                    .current_dir(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch external agent '{cmd_str}': {e}"))?;
            }
            Ok(())
        }
        other => Err(format!("Unsupported external target: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn reports_uninitialized_directory() {
        let dir = tempdir().unwrap();
        let status = git_status_in_vault(dir.path()).unwrap();
        assert!(!status.initialized);
        assert_eq!(status.dirty_count, 0);
    }

    #[test]
    fn creates_local_checkpoint_and_clears_dirty_count() {
        let dir = tempdir().unwrap();
        let init = run_git(dir.path(), &["init", "-b", "main"]).unwrap();
        assert!(init.status.success());
        run_git(dir.path(), &["config", "user.name", "Test Author"]).unwrap();
        run_git(dir.path(), &["config", "user.email", "author@example.com"]).unwrap();

        fs::write(dir.path().join("c001.md"), "第一章测试内容\n").unwrap();

        let before = git_status_in_vault(dir.path()).unwrap();
        assert!(before.initialized);
        assert_eq!(before.branch, "main");
        assert_eq!(before.dirty_count, 1);

        let cp = git_checkpoint_in_vault(dir.path(), "checkpoint: draft c001").unwrap();
        assert!(!cp.commit_hash.is_empty());
        assert_eq!(cp.message, "checkpoint: draft c001");

        let after = git_status_in_vault(dir.path()).unwrap();
        assert_eq!(after.dirty_count, 0);
    }
}
