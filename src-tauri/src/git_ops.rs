use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};
use thiserror::Error;

const GIT_SYNC_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Error)]
pub enum GitError {
    #[error("Failed to execute git: {0}")]
    Spawn(#[from] std::io::Error),
    #[error("Git repository is not initialized in this vault")]
    NotInitialized,
    #[error("Nothing to commit (working tree clean)")]
    NothingToCommit,
    #[error("Git command timed out after {0}s")]
    TimedOut(u64),
    #[error("Sync aborted safely due to diverged branches or non-fast-forward history: {0}")]
    Diverged(String),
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
    pub has_upstream: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CheckpointResult {
    pub commit_hash: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GitSyncResult {
    pub pulled: String,
    pub pushed: String,
}

/// Build an augmented PATH string so macOS GUI apps launched from Finder/Dock
/// can discover Homebrew, user-local CLIs (`git`, `agy`, `dsh`), and Cargo binaries.
fn augmented_path_env() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let current = std::env::var("PATH").unwrap_or_default();
        let home = std::env::var("HOME").unwrap_or_default();
        let mut extras = vec![
            "/opt/homebrew/bin".to_string(),
            "/opt/homebrew/sbin".to_string(),
            "/usr/local/bin".to_string(),
        ];
        if !home.is_empty() {
            extras.push(format!("{home}/.local/bin"));
            extras.push(format!("{home}/.cargo/bin"));
        }
        let mut parts: Vec<String> = extras
            .into_iter()
            .filter(|p| !current.split(':').any(|c| c == p))
            .collect();
        if !current.is_empty() {
            parts.push(current);
        }
        return Some(parts.join(":"));
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

fn configure_git_command(vault_root: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(vault_root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(path_env) = augmented_path_env() {
        cmd.env("PATH", path_env);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd
}

fn run_git_with_timeout(
    vault_root: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Output, GitError> {
    let mut child = configure_git_command(vault_root, args).spawn()?;
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let stdout_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stdout_pipe.take() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe.take() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait()? {
            Some(status) => break status,
            None => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(GitError::TimedOut(timeout.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(40));
            }
        }
    };

    let stdout = stdout_handle.join().unwrap_or_default();
    let stderr = stderr_handle.join().unwrap_or_default();

    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn run_git(vault_root: &Path, args: &[&str]) -> Result<Output, GitError> {
    run_git_with_timeout(vault_root, args, Duration::from_secs(15))
}

pub fn git_status_in_vault(vault_root: &Path) -> Result<GitStatusInfo, GitError> {
    if !vault_root.join(".git").exists() {
        return Ok(GitStatusInfo {
            initialized: false,
            branch: String::new(),
            dirty_count: 0,
            ahead: 0,
            behind: 0,
            has_upstream: false,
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
    let mut has_upstream = false;

    for line in stdout.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            branch = head.trim().to_string();
        } else if line.starts_with("# branch.upstream ") {
            has_upstream = true;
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
        has_upstream,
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

/// Safe non-interactive sync: `git pull --ff-only` followed by `git push`,
/// strictly bounded by 30s timeout and `GIT_TERMINAL_PROMPT=0` / `BatchMode=yes`.
/// Aborts cleanly on diverged histories without entering rebase/merge conflict states.
pub fn git_sync_ff_only_in_vault(vault_root: &Path) -> Result<GitSyncResult, GitError> {
    if !vault_root.join(".git").exists() {
        return Err(GitError::NotInitialized);
    }

    let status = git_status_in_vault(vault_root)?;
    if status.dirty_count > 0 {
        return Err(GitError::CommandFailed(
            "工作区有未存档的本地变更，请先点击「保存本地存档点」再执行同步。".into(),
        ));
    }
    if !status.has_upstream {
        return Err(GitError::CommandFailed(
            "当前分支尚未关联远程 upstream，请先在终端执行一次 git push -u origin main。".into(),
        ));
    }

    let pull_out = run_git_with_timeout(vault_root, &["pull", "--ff-only"], GIT_SYNC_TIMEOUT)?;
    if !pull_out.status.success() {
        let stderr = String::from_utf8_lossy(&pull_out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&pull_out.stdout).trim().to_string();
        let combined = if stderr.is_empty() { stdout } else { stderr };
        let lower = combined.to_lowercase();
        if lower.contains("not possible to fast-forward")
            || lower.contains("diverging")
            || lower.contains("divergent")
        {
            return Err(GitError::Diverged(combined));
        }
        return Err(GitError::CommandFailed(combined));
    }
    let pulled = String::from_utf8_lossy(&pull_out.stdout).trim().to_string();

    let push_out = run_git_with_timeout(vault_root, &["push"], GIT_SYNC_TIMEOUT)?;
    if !push_out.status.success() {
        let stderr = String::from_utf8_lossy(&push_out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&push_out.stdout).trim().to_string();
        let combined = if stderr.is_empty() { stdout } else { stderr };
        let lower = combined.to_lowercase();
        if lower.contains("non-fast-forward") || lower.contains("fetch first") {
            return Err(GitError::Diverged(combined));
        }
        return Err(GitError::CommandFailed(combined));
    }
    let pushed = {
        let err = String::from_utf8_lossy(&push_out.stderr).trim().to_string();
        let out = String::from_utf8_lossy(&push_out.stdout).trim().to_string();
        if !out.is_empty() { out } else { err }
    };

    Ok(GitSyncResult { pulled, pushed })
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
                Command::new("cmd.exe")
                    .args(["/C", "start", "", cmd_str, "."])
                    .current_dir(vault_root)
                    .spawn()
                    .map_err(|e| format!("Failed to launch external agent '{cmd_str}': {e}"))?;
            }
            #[cfg(target_os = "macos")]
            {
                let mut cmd = Command::new("sh");
                cmd.args(["-lc", &format!("{cmd_str} .")])
                    .current_dir(vault_root);
                if let Some(path_env) = augmented_path_env() {
                    cmd.env("PATH", path_env);
                }
                cmd.spawn()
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

const ALLOWED_RELEASE_PREFIX: &str = "https://github.com/upuphero/quire/releases";

/// Validate and open an official Quire GitHub Releases URL in the OS default browser.
/// Strictly restricted to the official Releases prefix to prevent arbitrary URL execution.
pub fn open_release_url_in_browser(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with(ALLOWED_RELEASE_PREFIX) {
        return Err("Blocked URL: only official Quire GitHub Releases URLs are allowed".into());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid URL characters".into());
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn setup_git_user(dir: &Path) {
        run_git(dir, &["config", "user.name", "Test Author"]).unwrap();
        run_git(dir, &["config", "user.email", "author@example.com"]).unwrap();
    }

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
        setup_git_user(dir.path());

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

    #[test]
    fn sync_ff_only_succeeds_on_fast_forward_and_aborts_safely_on_divergence() {
        let remote = tempdir().unwrap();
        assert!(run_git(remote.path(), &["init", "--bare", "-b", "main"])
            .unwrap()
            .status
            .success());

        let work_a = tempdir().unwrap();
        assert!(run_git(work_a.path(), &["init", "-b", "main"])
            .unwrap()
            .status
            .success());
        setup_git_user(work_a.path());
        run_git(
            work_a.path(),
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        )
        .unwrap();

        fs::write(work_a.path().join("c001.md"), "v1\n").unwrap();
        git_checkpoint_in_vault(work_a.path(), "init c001").unwrap();
        assert!(run_git(work_a.path(), &["push", "-u", "origin", "main"])
            .unwrap()
            .status
            .success());

        // Clone into work_b to simulate a second device
        let work_b = tempdir().unwrap();
        assert!(run_git(
            work_b.path(),
            &["clone", remote.path().to_str().unwrap(), "."]
        )
        .unwrap()
        .status
        .success());
        setup_git_user(work_b.path());

        // Fast-forward push from work_a then pull+push from work_b
        fs::write(work_a.path().join("c001.md"), "v2 from A\n").unwrap();
        git_checkpoint_in_vault(work_a.path(), "update from A").unwrap();
        git_sync_ff_only_in_vault(work_a.path()).unwrap();

        git_sync_ff_only_in_vault(work_b.path()).unwrap();
        assert_eq!(
            fs::read_to_string(work_b.path().join("c001.md"))
                .unwrap()
                .trim(),
            "v2 from A"
        );

        // Now create a genuine divergence between work_a and work_b
        fs::write(work_a.path().join("c001.md"), "diverged A\n").unwrap();
        git_checkpoint_in_vault(work_a.path(), "diverge A").unwrap();
        git_sync_ff_only_in_vault(work_a.path()).unwrap();

        fs::write(work_b.path().join("c001.md"), "diverged B\n").unwrap();
        git_checkpoint_in_vault(work_b.path(), "diverge B").unwrap();

        let err = git_sync_ff_only_in_vault(work_b.path()).unwrap_err();
        assert!(
            matches!(err, GitError::Diverged(_)),
            "expected Diverged error, got: {err}"
        );
        // Ensure repository is NOT stuck in merge/rebase state
        assert!(!work_b.path().join(".git/MERGE_HEAD").exists());
        assert!(!work_b.path().join(".git/rebase-merge").exists());
    }

    #[test]
    fn release_url_validator_blocks_non_release_urls() {
        assert!(open_release_url_in_browser("https://evil.example.com/payload").is_err());
        assert!(open_release_url_in_browser("javascript:alert(1)").is_err());
        assert!(open_release_url_in_browser(
            "https://github.com/upuphero/quire/releases/tag/v0.1.0 & calc.exe"
        )
        .is_err());
    }
}
