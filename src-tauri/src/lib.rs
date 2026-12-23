pub mod fs_atomic;
pub mod git_ops;
pub mod path_sandbox;
pub mod watcher;

use crate::fs_atomic::{
    archive_proposal_in_vault, atomic_write_text_in_vault, list_vault_files_in_vault,
    read_text_with_hash_in_vault, scaffold_vault_template, EchoGuard, FileWithHash, VaultFileEntry,
    WriteResult,
};
use crate::git_ops::{
    git_checkpoint_in_vault, git_status_in_vault, git_sync_ff_only_in_vault,
    open_external_in_vault, open_release_url_in_browser, CheckpointResult, GitError,
    GitStatusInfo, GitSyncResult,
};
use crate::path_sandbox::{validate_vault_root, SandboxError};
use crate::watcher::VaultWatcher;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

const MAX_RECENT_VAULTS: usize = 10;

pub struct AppState {
    pub vault_root: Mutex<Option<PathBuf>>,
    pub echo_guard: Arc<EchoGuard>,
    pub watcher: Mutex<Option<VaultWatcher>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            vault_root: Mutex::new(None),
            echo_guard: Arc::new(EchoGuard::new()),
            watcher: Mutex::new(None),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultInfo {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CommandError {
    pub code: String,
    pub message: String,
    pub current_sha256: Option<String>,
    pub expected_sha256: Option<String>,
}

impl From<fs_atomic::FsError> for CommandError {
    fn from(err: fs_atomic::FsError) -> Self {
        match err {
            fs_atomic::FsError::Conflict {
                current_sha256,
                expected_sha256,
            } => Self {
                code: "CONFLICT".into(),
                message: "Disk file changed since last read".into(),
                current_sha256: Some(current_sha256),
                expected_sha256: Some(expected_sha256),
            },
            fs_atomic::FsError::NotFound(p) => Self {
                code: "NOT_FOUND".into(),
                message: format!("File not found: {p}"),
                current_sha256: None,
                expected_sha256: None,
            },
            fs_atomic::FsError::Sandbox(se) => Self {
                code: "SANDBOX_ERROR".into(),
                message: se.to_string(),
                current_sha256: None,
                expected_sha256: None,
            },
            fs_atomic::FsError::Io(ioe) => Self {
                code: "IO_ERROR".into(),
                message: ioe.to_string(),
                current_sha256: None,
                expected_sha256: None,
            },
        }
    }
}

impl From<SandboxError> for CommandError {
    fn from(err: SandboxError) -> Self {
        Self {
            code: "SANDBOX_ERROR".into(),
            message: err.to_string(),
            current_sha256: None,
            expected_sha256: None,
        }
    }
}

impl From<GitError> for CommandError {
    fn from(err: GitError) -> Self {
        let code = match err {
            GitError::NotInitialized => "GIT_NOT_INITIALIZED",
            GitError::NothingToCommit => "GIT_CLEAN",
            GitError::TimedOut(_) => "GIT_TIMEOUT",
            GitError::Diverged(_) => "GIT_DIVERGED",
            GitError::Spawn(_) | GitError::CommandFailed(_) => "GIT_ERROR",
        };
        Self {
            code: code.into(),
            message: err.to_string(),
            current_sha256: None,
            expected_sha256: None,
        }
    }
}

fn recent_vaults_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("recent_vaults.json"))
}

fn load_recent_vaults(app: &AppHandle) -> Vec<VaultInfo> {
    let Some(path) = recent_vaults_file(app) else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<VaultInfo>>(&raw).unwrap_or_default()
}

fn save_recent_vault(app: &AppHandle, vault: &VaultInfo) {
    let Some(file_path) = recent_vaults_file(app) else {
        return;
    };
    if let Some(parent) = file_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut list = load_recent_vaults(app);
    list.retain(|v| !v.path.eq_ignore_ascii_case(&vault.path));
    list.insert(0, vault.clone());
    list.truncate(MAX_RECENT_VAULTS);
    if let Ok(json) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(file_path, json);
    }
}

fn strip_windows_verbatim_prefix(path: &Path) -> String {
    let s = path.display().to_string();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        s
    }
}

fn mount_vault_internal(
    app: &AppHandle,
    state: &State<'_, AppState>,
    raw_dir: &Path,
    init_template: bool,
) -> Result<VaultInfo, CommandError> {
    if init_template && !raw_dir.join("novel.config.yaml").exists() {
        scaffold_vault_template(raw_dir)?;
    }

    let canonical = validate_vault_root(raw_dir)?;
    let new_watcher = VaultWatcher::start(
        app.clone(),
        canonical.clone(),
        Arc::clone(&state.echo_guard),
    )
    .map_err(|e| CommandError {
        code: "WATCHER_ERROR".into(),
        message: format!("Failed to watch vault directory: {e}"),
        current_sha256: None,
        expected_sha256: None,
    })?;

    if let Ok(mut w) = state.watcher.lock() {
        *w = Some(new_watcher);
    }
    if let Ok(mut vr) = state.vault_root.lock() {
        *vr = Some(canonical.clone());
    }

    let clean_path = strip_windows_verbatim_prefix(&canonical);
    let name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Novel")
        .to_string();
    let info = VaultInfo {
        path: clean_path,
        name,
    };
    save_recent_vault(app, &info);
    Ok(info)
}

fn current_vault_root(state: &State<'_, AppState>) -> Result<PathBuf, CommandError> {
    state
        .vault_root
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .ok_or_else(|| SandboxError::VaultNotMounted.into())
}

#[tauri::command]
fn get_recent_vaults(app: AppHandle) -> Vec<VaultInfo> {
    load_recent_vaults(&app)
        .into_iter()
        .filter(|v| Path::new(&v.path).join("novel.config.yaml").is_file())
        .collect()
}

#[tauri::command]
fn get_active_vault(state: State<'_, AppState>) -> Option<VaultInfo> {
    let root = state.vault_root.lock().ok()?.clone()?;
    Some(VaultInfo {
        path: strip_windows_verbatim_prefix(&root),
        name: root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Novel")
            .to_string(),
    })
}

#[tauri::command]
fn open_vault_path(
    app: AppHandle,
    state: State<'_, AppState>,
    vault_path: String,
    init_template: Option<bool>,
) -> Result<VaultInfo, CommandError> {
    mount_vault_internal(&app, &state, Path::new(&vault_path), init_template.unwrap_or(false))
}

#[tauri::command]
async fn pick_or_init_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    init_template: Option<bool>,
) -> Result<Option<VaultInfo>, CommandError> {
    let (tx, rx) = std::sync::mpsc::channel::<Option<FilePath>>();
    app.dialog()
        .file()
        .set_title(if init_template.unwrap_or(false) {
            "选择用于初始化新小说的文件夹"
        } else {
            "选择小说目录（含 novel.config.yaml）"
        })
        .pick_folder(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten();
    let Some(file_path) = picked else {
        return Ok(None);
    };

    let path_buf = file_path.into_path().map_err(|e| CommandError {
        code: "DIALOG_ERROR".into(),
        message: format!("Unable to resolve selected folder: {e}"),
        current_sha256: None,
        expected_sha256: None,
    })?;

    let info = mount_vault_internal(&app, &state, &path_buf, init_template.unwrap_or(false))?;
    Ok(Some(info))
}

#[tauri::command]
fn list_vault_files(
    state: State<'_, AppState>,
    subdir: Option<String>,
) -> Result<Vec<VaultFileEntry>, CommandError> {
    let root = current_vault_root(&state)?;
    list_vault_files_in_vault(&root, subdir.as_deref()).map_err(Into::into)
}

#[tauri::command]
fn read_text_with_hash(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<FileWithHash, CommandError> {
    let root = current_vault_root(&state)?;
    read_text_with_hash_in_vault(&root, &rel_path).map_err(Into::into)
}

#[tauri::command]
fn atomic_write_text(
    state: State<'_, AppState>,
    rel_path: String,
    content: String,
    expected_sha256: Option<String>,
) -> Result<WriteResult, CommandError> {
    let root = current_vault_root(&state)?;
    atomic_write_text_in_vault(
        &root,
        &rel_path,
        &content,
        expected_sha256.as_deref(),
        &state.echo_guard,
    )
    .map_err(Into::into)
}

#[tauri::command]
fn archive_proposal(
    state: State<'_, AppState>,
    proposal_rel_path: String,
    updated_content: Option<String>,
) -> Result<String, CommandError> {
    let root = current_vault_root(&state)?;
    archive_proposal_in_vault(
        &root,
        &proposal_rel_path,
        updated_content.as_deref(),
        &state.echo_guard,
    )
    .map_err(Into::into)
}

#[tauri::command]
fn git_get_status(state: State<'_, AppState>) -> Result<GitStatusInfo, CommandError> {
    let root = current_vault_root(&state)?;
    git_status_in_vault(&root).map_err(Into::into)
}

#[tauri::command]
fn git_create_checkpoint(
    state: State<'_, AppState>,
    message: String,
) -> Result<CheckpointResult, CommandError> {
    let root = current_vault_root(&state)?;
    git_checkpoint_in_vault(&root, &message).map_err(Into::into)
}

#[tauri::command]
async fn git_sync_ff_only(state: State<'_, AppState>) -> Result<GitSyncResult, CommandError> {
    let root = current_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || git_sync_ff_only_in_vault(&root))
        .await
        .map_err(|e| CommandError {
            code: "GIT_ERROR".into(),
            message: format!("Sync task failed: {e}"),
            current_sha256: None,
            expected_sha256: None,
        })?
        .map_err(Into::into)
}

#[tauri::command]
fn open_in_external(
    state: State<'_, AppState>,
    target: String,
    custom_cmd: Option<String>,
) -> Result<(), CommandError> {
    let root = current_vault_root(&state)?;
    open_external_in_vault(&root, &target, custom_cmd.as_deref()).map_err(|msg| CommandError {
        code: "EXTERNAL_LAUNCH_ERROR".into(),
        message: msg,
        current_sha256: None,
        expected_sha256: None,
    })
}

#[tauri::command]
fn open_release_url(url: String) -> Result<(), CommandError> {
    open_release_url_in_browser(&url).map_err(|msg| CommandError {
        code: "URL_BLOCKED".into(),
        message: msg,
        current_sha256: None,
        expected_sha256: None,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_recent_vaults,
            get_active_vault,
            open_vault_path,
            pick_or_init_vault,
            list_vault_files,
            read_text_with_hash,
            atomic_write_text,
            archive_proposal,
            git_get_status,
            git_create_checkpoint,
            git_sync_ff_only,
            open_in_external,
            open_release_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Quire desktop application");
}
