import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface VaultInfo {
  path: string;
  name: string;
}

export interface FileWithHash {
  rel_path: string;
  content: string;
  sha256: string;
}

export interface WriteResult {
  rel_path: string;
  sha256: string;
}

export interface VaultFileEntry {
  rel_path: string;
  name: string;
  is_dir: boolean;
  modified_ms: number;
}

export interface FsChangedPayload {
  paths: string[];
}

export interface GitStatusInfo {
  initialized: boolean;
  branch: string;
  dirty_count: number;
  ahead: number;
  behind: number;
  has_upstream: boolean;
}

export interface CheckpointResult {
  commit_hash: string;
  message: string;
}

export interface GitSyncResult {
  pulled: string;
  pushed: string;
}

export type ExternalTarget = "terminal" | "folder" | "agent";

export interface TauriCommandError {
  code: "CONFLICT" | "NOT_FOUND" | "SANDBOX_ERROR" | "IO_ERROR" | "WATCHER_ERROR" | "DIALOG_ERROR" | string;
  message: string;
  current_sha256?: string | null;
  expected_sha256?: string | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isConflictError(err: unknown): err is TauriCommandError {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "CONFLICT"
  );
}

export async function getRecentVaults(): Promise<VaultInfo[]> {
  return invoke<VaultInfo[]>("get_recent_vaults");
}

export async function getActiveVault(): Promise<VaultInfo | null> {
  return invoke<VaultInfo | null>("get_active_vault");
}

export async function openVaultPath(
  vaultPath: string,
  initTemplate = false
): Promise<VaultInfo> {
  return invoke<VaultInfo>("open_vault_path", {
    vaultPath,
    initTemplate,
  });
}

export async function pickOrInitVault(initTemplate = false): Promise<VaultInfo | null> {
  return invoke<VaultInfo | null>("pick_or_init_vault", { initTemplate });
}

export async function listVaultFiles(subdir?: string): Promise<VaultFileEntry[]> {
  return invoke<VaultFileEntry[]>("list_vault_files", { subdir: subdir ?? null });
}

export async function readTextWithHash(relPath: string): Promise<FileWithHash> {
  return invoke<FileWithHash>("read_text_with_hash", { relPath });
}

export async function atomicWriteText(
  relPath: string,
  content: string,
  expectedSha256?: string
): Promise<WriteResult> {
  return invoke<WriteResult>("atomic_write_text", {
    relPath,
    content,
    expectedSha256: expectedSha256 ?? null,
  });
}

export async function archiveProposal(
  proposalRelPath: string,
  updatedContent?: string
): Promise<string> {
  return invoke<string>("archive_proposal", {
    proposalRelPath,
    updatedContent: updatedContent ?? null,
  });
}

export async function gitGetStatus(): Promise<GitStatusInfo> {
  return invoke<GitStatusInfo>("git_get_status");
}

export async function gitCreateCheckpoint(message: string): Promise<CheckpointResult> {
  return invoke<CheckpointResult>("git_create_checkpoint", { message });
}

export async function gitSyncFfOnly(): Promise<GitSyncResult> {
  return invoke<GitSyncResult>("git_sync_ff_only");
}

export async function openInExternal(
  target: ExternalTarget,
  customCmd?: string
): Promise<void> {
  return invoke<void>("open_in_external", {
    target,
    customCmd: customCmd ?? null,
  });
}

export async function openReleaseUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  return invoke<void>("open_release_url", { url });
}

export async function getCurrentAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return "0.1.0";
  try {
    return await getVersion();
  } catch {
    return "0.1.0";
  }
}

export async function listenVaultFsChanges(
  handler: (payload: FsChangedPayload) => void
): Promise<UnlistenFn> {
  return listen<FsChangedPayload>("novel://fs-changed", (event) => {
    handler(event.payload);
  });
}
