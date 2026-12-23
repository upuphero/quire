import { ArrowUpRight, BookOpen, FolderOpen, FolderPlus, History } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getRecentVaults,
  isTauriRuntime,
  openReleaseUrl,
  openVaultPath,
  pickOrInitVault,
  type VaultInfo,
} from "@/lib/tauriApi";
import { useUiStore } from "@/stores/uiStore";

interface WelcomeVaultViewProps {
  onVaultMounted: (vault: VaultInfo) => void;
}

export function WelcomeVaultView({ onVaultMounted }: WelcomeVaultViewProps) {
  const [recentVaults, setRecentVaults] = useState<VaultInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inTauri = isTauriRuntime();
  const appVersion = useUiStore((s) => s.appVersion);
  const updateInfo = useUiStore((s) => s.updateInfo);

  useEffect(() => {
    if (!inTauri) return;
    getRecentVaults()
      .then(setRecentVaults)
      .catch(() => setRecentVaults([]));
  }, [inTauri]);

  async function handlePick(initTemplate: boolean) {
    setError(null);
    setBusy(true);
    try {
      const mounted = await pickOrInitVault(initTemplate);
      if (mounted) {
        onVaultMounted(mounted);
      }
    } catch (err) {
      const msg =
        typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : String(err);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenRecent(path: string) {
    setError(null);
    setBusy(true);
    try {
      const mounted = await openVaultPath(path, false);
      onVaultMounted(mounted);
    } catch (err) {
      const msg =
        typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : String(err);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-stone-50 px-6 py-12 text-stone-900">
      <div className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="mb-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-stone-900 text-amber-100">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight">Quire · 书帖</h1>
                <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-stone-500">
                  v{appVersion}
                </span>
              </div>
              <p className="text-sm text-stone-500">
                本地优先、纯文本与 Git 驱动的长篇小说创作工作台
              </p>
            </div>
          </div>

          {updateInfo?.hasUpdate && (
            <button
              type="button"
              onClick={() => void openReleaseUrl(updateInfo.releaseUrl)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
            >
              <span>发现新版本 v{updateInfo.latestVersion}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {!inTauri && (
          <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
            当前运行在纯浏览器预览模式，无法调用桌面原生文件沙箱。请通过{" "}
            <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
              pnpm tauri dev
            </code>{" "}
            启动完整桌面端。
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={!inTauri || busy}
            onClick={() => handlePick(false)}
            className="flex flex-col items-start gap-2 rounded-xl border border-stone-200 bg-stone-900 p-4 text-left text-stone-50 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderOpen className="h-5 w-5 text-amber-200" />
            <div>
              <div className="text-sm font-medium">打开已有小说目录</div>
              <div className="mt-0.5 text-xs text-stone-300">
                挂载包含 novel.config.yaml 的书库
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={!inTauri || busy}
            onClick={() => handlePick(true)}
            className="flex flex-col items-start gap-2 rounded-xl border border-stone-200 bg-white p-4 text-left text-stone-900 transition hover:border-stone-400 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderPlus className="h-5 w-5 text-stone-700" />
            <div>
              <div className="text-sm font-medium">初始化新小说目录</div>
              <div className="mt-0.5 text-xs text-stone-500">
                在空文件夹自动生成标准目录脚手架
              </div>
            </div>
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {error}
          </div>
        )}

        {recentVaults.length > 0 && (
          <section className="mt-8 border-t border-stone-100 pt-6">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-stone-500">
              <History className="h-3.5 w-3.5" />
              <span>最近打开的书库</span>
            </div>
            <ul className="space-y-1.5">
              {recentVaults.map((vault) => (
                <li key={vault.path}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleOpenRecent(vault.path)}
                    className="flex w-full items-center justify-between rounded-lg border border-transparent px-3 py-2 text-left transition hover:border-stone-200 hover:bg-stone-50"
                  >
                    <span className="text-sm font-medium text-stone-800">
                      {vault.name}
                    </span>
                    <span className="max-w-[65%] truncate font-mono text-xs text-stone-400">
                      {vault.path}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
