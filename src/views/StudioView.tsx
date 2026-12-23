import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Copy,
  FolderSync,
  GitBranch,
  GitCommitHorizontal,
  GripVertical,
  Inbox,
  Loader2,
  PanelLeft,
  PanelRight,
  PenLine,
  Plus,
  RefreshCw,
  Settings,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NovelEditor, type QuoteJumpRequest } from "@/components/editor/NovelEditor";
import { RightStudioDrawer } from "@/components/studio/RightStudioDrawer";
import { buildAgentPrompt } from "@/lib/agentPrompts";
import { cn } from "@/lib/cn";
import { exportWebNovelPlainText } from "@/lib/exporter";
import type { ChapterFrontmatter, ChapterStatus, NovelLanguage } from "@/lib/schemas";
import {
  atomicWriteText,
  gitCreateCheckpoint,
  gitGetStatus,
  gitSyncFfOnly,
  isConflictError,
  listVaultFiles,
  listenVaultFsChanges,
  openReleaseUrl,
  readTextWithHash,
  type GitStatusInfo,
} from "@/lib/tauriApi";
import { checkForGitHubUpdate } from "@/lib/updater";
import { countBilingualWords } from "@/lib/wordCount";
import {
  appendChapterToConfigYaml,
  archiveChapterInConfigYaml,
  mergeFrontmatterAndBody,
  parseChapterDocument,
  parseNovelConfig,
  reorderChapterInConfigYaml,
  restoreArchivedChapterInConfigYaml,
} from "@/lib/yamlMerge";
import { useUiStore, type ChapterMetaSummary } from "@/stores/uiStore";
import { InboxView } from "@/views/InboxView";
import { StoryBibleView } from "@/views/StoryBibleView";

const STATUS_LABELS: Record<ChapterStatus, { label: string; badge: string }> = {
  outline: { label: "大纲", badge: "bg-stone-100 text-stone-600" },
  draft: { label: "草稿", badge: "bg-amber-100/80 text-amber-800" },
  revising: { label: "精修", badge: "bg-sky-100 text-sky-800" },
  final: { label: "定稿", badge: "bg-emerald-100 text-emerald-800" },
};

function formatChapterOrder(index: number, lang: NovelLanguage): string {
  return lang === "en" ? `Ch.${index + 1}` : `第 ${index + 1} 章`;
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "conflict" | "error";

interface ActiveChapterDoc {
  id: string;
  relPath: string;
  rawFrontmatter: string | null;
  frontmatter: ChapterFrontmatter;
  body: string;
  baseSha256: string;
  reloadCounter: number;
}

export function StudioView() {
  const {
    activeVault,
    activeView,
    novelConfig,
    novelConfigRaw,
    novelConfigSha,
    chapterSummaries,
    selectedChapterId,
    leftSidebarOpen,
    rightSidebarOpen,
    languageOverride,
    pendingProposals,
    customAgentCmd,
    appVersion,
    updateInfo,
    setActiveView,
    setNovelConfigState,
    setChapterSummaries,
    upsertChapterSummary,
    setSelectedChapterId,
    toggleLeftSidebar,
    toggleRightSidebar,
    setRightTab,
    setLanguageOverride,
    setPendingProposals,
    setCustomAgentCmd,
    setUpdateInfo,
    resetVaultState,
  } = useUiStore();

  const [chapterDoc, setChapterDoc] = useState<ActiveChapterDoc | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [externalConflictNotice, setExternalConflictNotice] = useState(false);
  const [fsRefreshTick, setFsRefreshTick] = useState(0);

  // Drag-and-drop chapter reordering state
  const [dragSource, setDragSource] = useState<{ volIdx: number; chapterId: string } | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [archivedSectionOpen, setArchivedSectionOpen] = useState(false);

  // Quote jump highlighting state
  const [quoteJump, setQuoteJump] = useState<QuoteJumpRequest | null>(null);
  const [quoteToast, setQuoteToast] = useState<string | null>(null);

  // Publish export copy state
  const [exportCopied, setExportCopied] = useState(false);

  // Finalized chapter sync-state quick banner
  const [showFinalSyncPrompt, setShowFinalSyncPrompt] = useState(false);
  const [finalSyncCopied, setFinalSyncCopied] = useState(false);

  // Git footer bar state
  const [gitStatus, setGitStatus] = useState<GitStatusInfo | null>(null);
  const [checkpointOpen, setCheckpointOpen] = useState(false);
  const [checkpointMsg, setCheckpointMsg] = useState("");
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [gitFeedback, setGitFeedback] = useState<string | null>(null);
  const [gitFeedbackError, setGitFeedbackError] = useState(false);

  // Settings modal & manual update check state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckNote, setUpdateCheckNote] = useState<string | null>(null);

  const isDirtyRef = useRef(false);
  const isComposingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const chapterDocRef = useRef<ActiveChapterDoc | null>(null);

  useEffect(() => {
    chapterDocRef.current = chapterDoc;
  }, [chapterDoc]);

  const refreshGitStatus = useCallback(async () => {
    try {
      const status = await gitGetStatus();
      setGitStatus(status);
    } catch {
      setGitStatus(null);
    }
  }, []);

  const refreshPendingProposals = useCallback(async () => {
    try {
      const files = await listVaultFiles("proposals");
      const active = files
        .filter((f) => !f.is_dir && (f.name.endsWith(".md") || f.name.endsWith(".yaml")))
        .map((f) => f.rel_path);
      setPendingProposals(active);
    } catch {
      setPendingProposals([]);
    }
  }, [setPendingProposals]);

  const loadVaultConfigAndTree = useCallback(async () => {
    const cfgFile = await readTextWithHash("novel.config.yaml");
    const parsed = parseNovelConfig(cfgFile.content);
    setNovelConfigState(parsed, cfgFile.content, cfgFile.sha256);

    const activeIds = parsed.volumes.flatMap((v) => v.chapters);
    const allIds = [...new Set([...activeIds, ...parsed.archived_chapters])];
    const summaries: Record<string, ChapterMetaSummary> = {};

    await Promise.all(
      allIds.map(async (id) => {
        try {
          const chFile = await readTextWithHash(`chapters/${id}.md`);
          const { frontmatter } = parseChapterDocument(chFile.content, id);
          summaries[id] = {
            id,
            title: frontmatter.title,
            status: frontmatter.status,
            language: frontmatter.language,
          };
        } catch {
          summaries[id] = {
            id,
            title: "未创建正文",
            status: "outline",
          };
        }
      })
    );

    setChapterSummaries(summaries);
    const currentSelected = useUiStore.getState().selectedChapterId;
    if (!currentSelected || !activeIds.includes(currentSelected)) {
      setSelectedChapterId(activeIds[0] ?? null);
    }
  }, [setNovelConfigState, setChapterSummaries, setSelectedChapterId]);

  const loadChapterById = useCallback(
    async (chapterId: string, bumpCounter = false) => {
      const relPath = `chapters/${chapterId}.md`;
      try {
        const file = await readTextWithHash(relPath);
        const parsed = parseChapterDocument(file.content, chapterId);
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setShowFinalSyncPrompt(false);
        setSaveState("saved");
        setSaveError(null);
        setChapterDoc((prev) => ({
          id: chapterId,
          relPath,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatter: parsed.frontmatter,
          body: parsed.body,
          baseSha256: file.sha256,
          reloadCounter: bumpCounter ? (prev?.reloadCounter ?? 0) + 1 : 0,
        }));
        upsertChapterSummary({
          id: chapterId,
          title: parsed.frontmatter.title,
          status: parsed.frontmatter.status,
          language: parsed.frontmatter.language,
        });
      } catch {
        const nowIso = new Date().toISOString();
        const fallbackFm: ChapterFrontmatter = {
          id: chapterId,
          title: "未命名章节",
          status: "outline",
          language: novelConfig?.default_language ?? "zh",
          updated_at: nowIso,
        };
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setShowFinalSyncPrompt(false);
        setSaveState("idle");
        setChapterDoc({
          id: chapterId,
          relPath,
          rawFrontmatter: null,
          frontmatter: fallbackFm,
          body: "",
          baseSha256: "",
          reloadCounter: 0,
        });
      }
    },
    [novelConfig?.default_language, upsertChapterSummary]
  );

  useEffect(() => {
    if (!activeVault) return;
    void loadVaultConfigAndTree();
    void refreshPendingProposals();
    void refreshGitStatus();
  }, [activeVault, loadVaultConfigAndTree, refreshPendingProposals, refreshGitStatus]);

  useEffect(() => {
    if (!selectedChapterId) {
      setChapterDoc(null);
      return;
    }
    void loadChapterById(selectedChapterId, false);
  }, [selectedChapterId, loadChapterById]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    listenVaultFsChanges(({ paths }) => {
      const lowerPaths = paths.map((p) => p.toLowerCase());
      setFsRefreshTick((n) => n + 1);
      void refreshGitStatus();

      if (lowerPaths.some((p) => p.startsWith("proposals/"))) {
        void refreshPendingProposals();
      }

      if (lowerPaths.includes("novel.config.yaml")) {
        void loadVaultConfigAndTree();
      }

      const active = chapterDocRef.current;
      if (active && lowerPaths.includes(active.relPath.toLowerCase())) {
        if (!isDirtyRef.current && !isComposingRef.current) {
          void loadChapterById(active.id, true);
        } else {
          setExternalConflictNotice(true);
          setSaveState("conflict");
        }
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [loadChapterById, loadVaultConfigAndTree, refreshGitStatus, refreshPendingProposals]);

  const flushSave = useCallback(
    async (docToSave: ActiveChapterDoc, forceOverwrite = false): Promise<string> => {
      if (isComposingRef.current && !forceOverwrite) {
        return docToSave.baseSha256;
      }

      setSaveState("saving");
      setSaveError(null);

      const updatedAt = new Date().toISOString();
      const nextFm: ChapterFrontmatter = {
        ...docToSave.frontmatter,
        updated_at: updatedAt,
      };
      const fullMarkdown = mergeFrontmatterAndBody(
        docToSave.rawFrontmatter,
        nextFm,
        docToSave.body
      );

      try {
        const res = await atomicWriteText(
          docToSave.relPath,
          fullMarkdown,
          forceOverwrite ? undefined : docToSave.baseSha256 || undefined
        );
        const reparsed = parseChapterDocument(fullMarkdown, docToSave.id);
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setSaveState("saved");
        setChapterDoc((prev) =>
          prev && prev.id === docToSave.id
            ? {
                ...prev,
                rawFrontmatter: reparsed.rawFrontmatter,
                frontmatter: reparsed.frontmatter,
                baseSha256: res.sha256,
              }
            : prev
        );
        upsertChapterSummary({
          id: docToSave.id,
          title: nextFm.title,
          status: nextFm.status,
          language: nextFm.language,
        });
        void refreshGitStatus();
        return res.sha256;
      } catch (err) {
        if (isConflictError(err)) {
          setExternalConflictNotice(true);
          setSaveState("conflict");
        } else {
          setSaveState("error");
          setSaveError(
            typeof err === "object" && err !== null && "message" in err
              ? String((err as { message: unknown }).message)
              : String(err)
          );
        }
        return docToSave.baseSha256;
      }
    },
    [refreshGitStatus, upsertChapterSummary]
  );

  const ensureCurrentChapterSaved = useCallback(async (): Promise<string> => {
    const active = chapterDocRef.current;
    if (!active) return "";
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!isDirtyRef.current && active.baseSha256) {
      return active.baseSha256;
    }
    return flushSave(active, false);
  }, [flushSave]);

  const scheduleAutoSave = useCallback(
    (nextDoc: ActiveChapterDoc) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      isDirtyRef.current = true;
      setSaveState("dirty");
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        if (!isComposingRef.current) {
          void flushSave(nextDoc, false);
        }
      }, 800);
    },
    [flushSave]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleBodyChange = useCallback(
    (nextBody: string) => {
      setChapterDoc((prev) => {
        if (!prev) return prev;
        const nextDoc: ActiveChapterDoc = { ...prev, body: nextBody };
        scheduleAutoSave(nextDoc);
        return nextDoc;
      });
    },
    [scheduleAutoSave]
  );

  const handleMetaUpdate = useCallback(
    (patch: Partial<ChapterFrontmatter>) => {
      if (patch.status === "final") {
        setShowFinalSyncPrompt(true);
        setFinalSyncCopied(false);
      }
      setChapterDoc((prev) => {
        if (!prev) return prev;
        const nextDoc: ActiveChapterDoc = {
          ...prev,
          frontmatter: { ...prev.frontmatter, ...patch },
        };
        scheduleAutoSave(nextDoc);
        return nextDoc;
      });
    },
    [scheduleAutoSave]
  );

  const handleCreateChapter = useCallback(
    async (volumeIndex: number) => {
      if (!novelConfig || !novelConfigRaw) return;
      try {
        const { updatedYaml, newChapterId } = appendChapterToConfigYaml(
          novelConfigRaw,
          volumeIndex
        );
        const nowIso = new Date().toISOString();
        const initialChapterContent = mergeFrontmatterAndBody(
          null,
          {
            id: newChapterId,
            title: "未命名章节",
            status: "outline",
            language: novelConfig.default_language,
            updated_at: nowIso,
          },
          ""
        );

        await atomicWriteText(`chapters/${newChapterId}.md`, initialChapterContent);
        await atomicWriteText(
          "novel.config.yaml",
          updatedYaml,
          novelConfigSha || undefined
        );

        await loadVaultConfigAndTree();
        setSelectedChapterId(newChapterId);
        setActiveView("studio");
        void refreshGitStatus();
      } catch (err) {
        setSaveError(formatUnknownError(err));
        setSaveState("error");
      }
    },
    [
      novelConfig,
      novelConfigRaw,
      novelConfigSha,
      loadVaultConfigAndTree,
      setSelectedChapterId,
      setActiveView,
      refreshGitStatus,
    ]
  );

  // Drag-and-drop reorder handler (updates novel.config.yaml without touching disk filenames)
  const handleDropChapter = useCallback(
    async (toVolIdx: number, toChIdx: number) => {
      if (!dragSource || !novelConfigRaw) {
        setDragSource(null);
        setDragOverTarget(null);
        return;
      }
      const { volIdx: fromVolIdx, chapterId } = dragSource;
      setDragSource(null);
      setDragOverTarget(null);

      const updatedYaml = reorderChapterInConfigYaml(
        novelConfigRaw,
        fromVolIdx,
        chapterId,
        toVolIdx,
        toChIdx
      );
      if (updatedYaml === novelConfigRaw) return;

      try {
        await atomicWriteText(
          "novel.config.yaml",
          updatedYaml,
          novelConfigSha || undefined
        );
        await loadVaultConfigAndTree();
        setFsRefreshTick((n) => n + 1);
        void refreshGitStatus();
      } catch (err) {
        setSaveError(formatUnknownError(err));
      }
    },
    [dragSource, novelConfigRaw, novelConfigSha, loadVaultConfigAndTree, refreshGitStatus]
  );

  // Soft-archive chapter handler (moves ID to archived_chapters, preserves files)
  const handleSoftArchiveChapter = useCallback(
    async (volIdx: number, chapterId: string) => {
      if (!novelConfigRaw) return;
      try {
        const updatedYaml = archiveChapterInConfigYaml(novelConfigRaw, volIdx, chapterId);
        await atomicWriteText(
          "novel.config.yaml",
          updatedYaml,
          novelConfigSha || undefined
        );
        await loadVaultConfigAndTree();
        setFsRefreshTick((n) => n + 1);
        void refreshGitStatus();
      } catch (err) {
        setSaveError(formatUnknownError(err));
      }
    },
    [novelConfigRaw, novelConfigSha, loadVaultConfigAndTree, refreshGitStatus]
  );

  const handleRestoreArchivedChapter = useCallback(
    async (chapterId: string) => {
      if (!novelConfigRaw) return;
      try {
        const updatedYaml = restoreArchivedChapterInConfigYaml(novelConfigRaw, chapterId, 0);
        await atomicWriteText(
          "novel.config.yaml",
          updatedYaml,
          novelConfigSha || undefined
        );
        await loadVaultConfigAndTree();
        setSelectedChapterId(chapterId);
        setActiveView("studio");
        setFsRefreshTick((n) => n + 1);
        void refreshGitStatus();
      } catch (err) {
        setSaveError(formatUnknownError(err));
      }
    },
    [
      novelConfigRaw,
      novelConfigSha,
      loadVaultConfigAndTree,
      setSelectedChapterId,
      setActiveView,
      refreshGitStatus,
    ]
  );

  const activeLanguage: NovelLanguage = useMemo(() => {
    if (languageOverride) return languageOverride;
    if (chapterDoc?.frontmatter.language) return chapterDoc.frontmatter.language;
    return novelConfig?.default_language ?? "zh";
  }, [languageOverride, chapterDoc?.frontmatter.language, novelConfig?.default_language]);

  const wordStats = useMemo(
    () => countBilingualWords(chapterDoc?.body ?? ""),
    [chapterDoc?.body]
  );

  const chapterGlobalIndex = useMemo(() => {
    const map = new Map<string, number>();
    let cursor = 0;
    for (const vol of novelConfig?.volumes ?? []) {
      for (const chId of vol.chapters) {
        map.set(chId, cursor++);
      }
    }
    return map;
  }, [novelConfig]);

  const chapterTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, summary] of Object.entries(chapterSummaries)) {
      map[id] = summary.title;
    }
    return map;
  }, [chapterSummaries]);

  const currentOrderLabel = useMemo(() => {
    if (!chapterDoc) return "";
    const idx = chapterGlobalIndex.get(chapterDoc.id) ?? 0;
    return formatChapterOrder(idx, activeLanguage);
  }, [chapterDoc, chapterGlobalIndex, activeLanguage]);

  async function handleCopyPublishExport() {
    if (!chapterDoc) return;
    const text = exportWebNovelPlainText(
      chapterDoc.body,
      novelConfig?.export_preset,
      activeLanguage
    );
    try {
      await navigator.clipboard.writeText(text);
      setExportCopied(true);
      window.setTimeout(() => setExportCopied(false), 2000);
    } catch {
      setSaveError("复制发布稿失败：请检查系统剪贴板权限。");
    }
  }

  async function handleCopyFinalSyncPrompt() {
    if (!chapterDoc) return;
    const sha = await ensureCurrentChapterSaved();
    const prompt = buildAgentPrompt("sync-state", {
      chapterId: chapterDoc.id,
      chapterTitle: chapterDoc.frontmatter.title,
      chapterOrderLabel: currentOrderLabel,
      baseSha256: sha,
    });
    await navigator.clipboard.writeText(prompt);
    setFinalSyncCopied(true);
    window.setTimeout(() => setFinalSyncCopied(false), 2500);
  }

  async function handleCreateCheckpoint() {
    setCheckpointBusy(true);
    setGitFeedback(null);
    setGitFeedbackError(false);
    try {
      await ensureCurrentChapterSaved();
      const defaultMsg = chapterDoc
        ? `checkpoint: update ${chapterDoc.id} (${chapterDoc.frontmatter.title})`
        : "checkpoint: save novel progress";
      const res = await gitCreateCheckpoint(checkpointMsg.trim() || defaultMsg);
      setCheckpointMsg("");
      setCheckpointOpen(false);
      setGitFeedback(`已存档 ${res.commit_hash}: ${res.message}`);
      await refreshGitStatus();
      window.setTimeout(() => setGitFeedback(null), 4000);
    } catch (err) {
      setGitFeedbackError(true);
      setGitFeedback(formatUnknownError(err));
    } finally {
      setCheckpointBusy(false);
    }
  }

  async function handleSafeGitSync() {
    setSyncBusy(true);
    setGitFeedback(null);
    setGitFeedbackError(false);
    try {
      await ensureCurrentChapterSaved();
      await gitSyncFfOnly();
      setGitFeedback("安全同步完成（git pull --ff-only && git push）");
      await refreshGitStatus();
      await loadVaultConfigAndTree();
      setFsRefreshTick((n) => n + 1);
      window.setTimeout(() => setGitFeedback(null), 4000);
    } catch (err) {
      setGitFeedbackError(true);
      setGitFeedback(formatUnknownError(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleManualUpdateCheck() {
    setCheckingUpdate(true);
    setUpdateCheckNote(null);
    try {
      const info = await checkForGitHubUpdate(appVersion);
      if (!info) {
        setUpdateCheckNote("暂时无法连接 GitHub（离线或网络受限）。");
      } else {
        setUpdateInfo(info);
        setUpdateCheckNote(
          info.hasUpdate
            ? `发现新版本 v${info.latestVersion}，点击即可前往下载。`
            : `当前 v${appVersion} 已是最新版本。`
        );
      }
    } finally {
      setCheckingUpdate(false);
    }
  }

  const handleVaultMutated = useCallback(() => {
    setFsRefreshTick((n) => n + 1);
    void refreshPendingProposals();
    void loadVaultConfigAndTree();
    void refreshGitStatus();
    if (chapterDocRef.current) {
      void loadChapterById(chapterDocRef.current.id, true);
    }
  }, [loadChapterById, loadVaultConfigAndTree, refreshGitStatus, refreshPendingProposals]);

  const handleJumpToChapterReview = useCallback(
    (chId: string) => {
      setSelectedChapterId(chId);
      setActiveView("studio");
      setRightTab("reviews");
    },
    [setActiveView, setRightTab, setSelectedChapterId]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-stone-50 text-stone-900">
      {/* 主工作区 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左栏：动态卷章目录树（支持拖拽调序与软归档） */}
        {leftSidebarOpen && (
          <aside className="flex w-64 shrink-0 flex-col border-r border-stone-200 bg-stone-100/70">
            <div className="flex items-center justify-between border-b border-stone-200 px-3.5 py-3">
              <button
                type="button"
                onClick={resetVaultState}
                title="切换小说目录"
                className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left transition hover:bg-stone-200/70"
              >
                <BookMarked className="h-4 w-4 shrink-0 text-stone-700" />
                <span className="truncate text-sm font-semibold text-stone-900">
                  {novelConfig?.title ?? activeVault?.name ?? "Quire"}
                </span>
              </button>
              <button
                type="button"
                onClick={toggleLeftSidebar}
                title="折叠目录栏"
                className="rounded-md p-1 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            </div>

            {/* 三视图导航：写作台 / 收件箱 / 故事圣经 */}
            <div className="grid grid-cols-3 gap-1 border-b border-stone-200/80 p-2">
              <button
                type="button"
                onClick={() => setActiveView("studio")}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  activeView === "studio"
                    ? "bg-stone-900 text-white"
                    : "text-stone-600 hover:bg-stone-200/70"
                )}
              >
                <PenLine className="h-3 w-3" />
                写作
              </button>
              <button
                type="button"
                onClick={() => setActiveView("inbox")}
                className={cn(
                  "relative inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  activeView === "inbox"
                    ? "bg-stone-900 text-white"
                    : "text-stone-600 hover:bg-stone-200/70"
                )}
              >
                <Inbox className="h-3 w-3" />
                收件箱
                {pendingProposals.length > 0 && (
                  <span className="inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white">
                    {pendingProposals.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveView("bible")}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                  activeView === "bible"
                    ? "bg-stone-900 text-white"
                    : "text-stone-600 hover:bg-stone-200/70"
                )}
              >
                <BookOpen className="h-3 w-3" />
                圣经
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-2.5 py-3">
              {(novelConfig?.volumes ?? []).map((vol, volIdx) => (
                <div
                  key={vol.id}
                  className="mb-4"
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between px-2">
                    <span className="truncate text-xs font-semibold tracking-wide text-stone-500">
                      {vol.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCreateChapter(volIdx)}
                      title="在此卷末尾新建章节"
                      className="rounded p-0.5 text-stone-400 transition hover:bg-stone-200 hover:text-stone-900"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <ul className="space-y-0.5">
                    {vol.chapters.map((chId, chIdx) => {
                      const summary = chapterSummaries[chId];
                      const globalIdx = chapterGlobalIndex.get(chId) ?? 0;
                      const statusInfo =
                        STATUS_LABELS[summary?.status ?? "outline"] ??
                        STATUS_LABELS.draft;
                      const isSelected =
                        activeView === "studio" && selectedChapterId === chId;
                      const dropKey = `${volIdx}:${chIdx}`;

                      return (
                        <li
                          key={chId}
                          draggable
                          onDragStart={() => setDragSource({ volIdx, chapterId: chId })}
                          onDragEnd={() => {
                            setDragSource(null);
                            setDragOverTarget(null);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverTarget(dropKey);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handleDropChapter(volIdx, chIdx);
                          }}
                          className={cn(
                            "group relative rounded-lg transition",
                            dragOverTarget === dropKey && "border-t-2 border-sky-500"
                          )}
                        >
                          <div
                            className={cn(
                              "flex w-full items-center gap-1 rounded-lg px-1.5 py-1.5 text-left text-sm transition",
                              isSelected
                                ? "bg-white font-medium text-stone-950 shadow-xs ring-1 ring-stone-200"
                                : "text-stone-700 hover:bg-stone-200/50"
                            )}
                          >
                            <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-stone-300 opacity-0 transition group-hover:opacity-100" />
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedChapterId(chId);
                                setActiveView("studio");
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="text-[11px] text-stone-400">
                                {formatChapterOrder(
                                  globalIdx,
                                  novelConfig?.default_language ?? "zh"
                                )}
                                <span className="ml-1.5 font-mono text-[10px]">
                                  {chId}
                                </span>
                              </div>
                              <div className="truncate text-xs font-medium">
                                {summary?.title || "未命名章节"}
                              </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              <span
                                className={cn(
                                  "rounded px-1.5 py-0.5 text-[10px] font-medium",
                                  statusInfo.badge
                                )}
                              >
                                {statusInfo.label}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleSoftArchiveChapter(volIdx, chId);
                                }}
                                title="软归档此章（不删磁盘文件，可随时恢复）"
                                className="rounded p-0.5 text-stone-400 opacity-0 transition hover:bg-stone-200 hover:text-stone-800 group-hover:opacity-100"
                              >
                                <Archive className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {/* 拖到本卷末尾的放置区 */}
                  {dragSource && (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverTarget(`${volIdx}:end`);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        void handleDropChapter(volIdx, vol.chapters.length);
                      }}
                      className={cn(
                        "mt-1 h-4 rounded border border-dashed text-center text-[10px] text-stone-400",
                        dragOverTarget === `${volIdx}:end`
                          ? "border-sky-500 bg-sky-50 text-sky-700"
                          : "border-transparent"
                      )}
                    >
                      {dragOverTarget === `${volIdx}:end` ? "放置到本卷末尾" : ""}
                    </div>
                  )}
                </div>
              ))}

              {/* 已软归档章节折叠区 */}
              {(novelConfig?.archived_chapters.length ?? 0) > 0 && (
                <div className="mt-4 border-t border-stone-200/80 pt-3">
                  <button
                    type="button"
                    onClick={() => setArchivedSectionOpen((v) => !v)}
                    className="flex w-full items-center gap-1 px-1.5 text-[11px] font-medium text-stone-500 hover:text-stone-800"
                  >
                    {archivedSectionOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>
                      已软归档章节（{novelConfig?.archived_chapters.length}）
                    </span>
                  </button>
                  {archivedSectionOpen && (
                    <ul className="mt-1.5 space-y-1">
                      {novelConfig?.archived_chapters.map((archId) => (
                        <li
                          key={archId}
                          className="flex items-center justify-between rounded-lg bg-stone-200/50 px-2.5 py-1.5 text-xs text-stone-500"
                        >
                          <div className="min-w-0 truncate">
                            <span className="mr-1.5 font-mono text-[10px]">
                              {archId}
                            </span>
                            <span>{chapterSummaries[archId]?.title || archId}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRestoreArchivedChapter(archId)}
                            title="恢复至第一卷末尾"
                            className="shrink-0 rounded p-1 text-stone-500 hover:bg-white hover:text-stone-900"
                          >
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* 主内容切换：InboxView / StoryBibleView / StudioView */}
        {activeView === "inbox" ? (
          <div className="flex min-w-0 flex-1 flex-col">
            {!leftSidebarOpen && (
              <div className="flex h-11 items-center gap-2 border-b border-stone-200 bg-white px-4">
                <button
                  type="button"
                  onClick={toggleLeftSidebar}
                  className="rounded-md p-1 text-stone-500 hover:bg-stone-100"
                >
                  <PanelLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("studio")}
                  className="text-xs font-medium text-stone-600 hover:text-stone-900"
                >
                  ← 返回写作台
                </button>
              </div>
            )}
            <InboxView
              pendingProposalPaths={pendingProposals}
              fsRefreshTick={fsRefreshTick}
              onVaultMutated={handleVaultMutated}
              onJumpToChapterReview={handleJumpToChapterReview}
            />
          </div>
        ) : activeView === "bible" ? (
          <div className="flex min-w-0 flex-1 flex-col">
            {!leftSidebarOpen && (
              <div className="flex h-11 items-center gap-2 border-b border-stone-200 bg-white px-4">
                <button
                  type="button"
                  onClick={toggleLeftSidebar}
                  className="rounded-md p-1 text-stone-500 hover:bg-stone-100"
                >
                  <PanelLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("studio")}
                  className="text-xs font-medium text-stone-600 hover:text-stone-900"
                >
                  ← 返回写作台
                </button>
              </div>
            )}
            <StoryBibleView
              novelConfig={novelConfig}
              chapterTitles={chapterTitleMap}
              fsRefreshTick={fsRefreshTick}
              onVaultMutated={handleVaultMutated}
            />
          </div>
        ) : (
          <>
            {/* 中栏：沉浸式写作主区 */}
            <div className="flex min-w-0 flex-1 flex-col bg-white">
              <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stone-200/80 px-4">
                <div className="flex min-w-0 items-center gap-2">
                  {!leftSidebarOpen && (
                    <button
                      type="button"
                      onClick={toggleLeftSidebar}
                      title="展开目录栏"
                      className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
                    >
                      <PanelLeft className="h-4 w-4" />
                    </button>
                  )}
                  {chapterDoc && (
                    <>
                      <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-xs text-stone-500">
                        {chapterDoc.id}
                      </span>
                      <input
                        type="text"
                        value={chapterDoc.frontmatter.title}
                        onChange={(e) => handleMetaUpdate({ title: e.target.value })}
                        aria-label="章节标题"
                        className="min-w-0 bg-transparent text-sm font-semibold text-stone-900 focus:outline-none"
                      />
                      <select
                        value={chapterDoc.frontmatter.status}
                        onChange={(e) =>
                          handleMetaUpdate({
                            status: e.target.value as ChapterStatus,
                          })
                        }
                        aria-label="章节状态"
                        className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs text-stone-700 focus:border-stone-400 focus:outline-none"
                      >
                        <option value="outline">大纲</option>
                        <option value="draft">草稿</option>
                        <option value="revising">精修</option>
                        <option value="final">定稿</option>
                      </select>
                    </>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2.5 text-xs">
                  {chapterDoc && (
                    <div
                      title={`核心字词 ${wordStats.coreTotal.toLocaleString()}（汉字 ${wordStats.hanzi.toLocaleString()} + 英文词 ${wordStats.latinWords.toLocaleString()}） | 含标点 ${wordStats.netChars.toLocaleString()}（网文口径，标点符号 ${wordStats.punctuation.toLocaleString()}）`}
                      className="cursor-help rounded-md bg-stone-100/80 px-2 py-1 font-mono text-[11px] text-stone-600"
                    >
                      {activeLanguage === "zh"
                        ? `${wordStats.coreTotal.toLocaleString()} 字`
                        : `${wordStats.coreTotal.toLocaleString()} words`}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setLanguageOverride(activeLanguage === "zh" ? "en" : "zh")
                    }
                    className="rounded-md border border-stone-200 px-2 py-1 font-mono text-[11px] text-stone-600 transition hover:bg-stone-100"
                    title="切换中英文视图排版"
                  >
                    {activeLanguage.toUpperCase()}
                  </button>

                  {chapterDoc && (
                    <button
                      type="button"
                      onClick={() => void handleCopyPublishExport()}
                      title="复制剥离 Markdown 并自动补齐两个全角空格缩进的网文发布纯文本"
                      className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-[11px] font-medium text-stone-700 transition hover:bg-stone-100"
                    >
                      {exportCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-emerald-700">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-stone-500" />
                          <span>复制发布稿</span>
                        </>
                      )}
                    </button>
                  )}

                  <SaveStatusBadge state={saveState} error={saveError} />

                  <button
                    type="button"
                    onClick={() => setActiveView("inbox")}
                    className="relative inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-stone-700 transition hover:bg-stone-100"
                    title="打开清样收件箱审阅 AI 提案"
                  >
                    <Inbox className="h-3.5 w-3.5" />
                    {pendingProposals.length > 0 && (
                      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
                        {pendingProposals.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={toggleRightSidebar}
                    title="切换右侧辅助抽屉"
                    className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
                  >
                    <PanelRight className="h-4 w-4" />
                  </button>
                </div>
              </header>

              {showFinalSyncPrompt && chapterDoc && (
                <div className="flex items-center justify-between border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900">
                  <span>
                    本章已切换为<strong>定稿</strong>，建议交由外部 Agent 提取分章快照与伏笔变更。
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyFinalSyncPrompt()}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 font-medium text-white hover:bg-emerald-800"
                    >
                      {finalSyncCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          已复制 sync-state 指令
                        </>
                      ) : (
                        <>
                          <ClipboardCopy className="h-3.5 w-3.5" />
                          复制定稿同步指令
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowFinalSyncPrompt(false)}
                      className="text-emerald-700 hover:underline"
                    >
                      关闭
                    </button>
                  </div>
                </div>
              )}

              {externalConflictNotice && chapterDoc && (
                <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      磁盘文件 <code className="font-mono">{chapterDoc.relPath}</code>{" "}
                      已被外部编辑器修改，当前未自动覆盖你的输入。
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadChapterById(chapterDoc.id, true)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100"
                    >
                      <FolderSync className="h-3.5 w-3.5" />
                      以磁盘为准重载
                    </button>
                    <button
                      type="button"
                      onClick={() => void flushSave(chapterDoc, true)}
                      className="rounded-md bg-amber-700 px-2.5 py-1 font-medium text-white hover:bg-amber-800"
                    >
                      强制覆盖保存
                    </button>
                  </div>
                </div>
              )}

              {quoteToast && (
                <div className="border-b border-stone-200 bg-stone-50 px-4 py-1.5 text-center text-xs text-stone-600">
                  {quoteToast}
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-6 py-10">
                {chapterDoc ? (
                  <div className="mx-auto max-w-[44rem]">
                    <NovelEditor
                      documentKey={`${chapterDoc.id}:${chapterDoc.reloadCounter}`}
                      markdownBody={chapterDoc.body}
                      language={activeLanguage}
                      highlightQuote={quoteJump}
                      onChange={handleBodyChange}
                      onCompositionChange={(composing) => {
                        isComposingRef.current = composing;
                      }}
                      onQuoteJumpResult={(found) => {
                        if (!found) {
                          setQuoteToast("未在当前正文中找到精确匹配的摘录句子（可能已被修改）。");
                          window.setTimeout(() => setQuoteToast(null), 3000);
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-stone-400">
                    从左侧选择一个章节，或点击卷标题旁的 + 创建新章节。
                  </div>
                )}
              </div>
            </div>

            {rightSidebarOpen && (
              <RightStudioDrawer
                chapterId={chapterDoc?.id ?? null}
                chapterTitle={chapterDoc?.frontmatter.title ?? ""}
                chapterOrderLabel={currentOrderLabel}
                chapterBaseSha256={chapterDoc?.baseSha256 ?? ""}
                novelConfig={novelConfig}
                pendingProposalPaths={pendingProposals}
                fsRefreshTick={fsRefreshTick}
                onEnsureChapterSaved={ensureCurrentChapterSaved}
                onJumpToQuote={(quote) =>
                  setQuoteJump({ text: quote, nonce: Date.now() })
                }
                onProposalsChanged={() => {
                  setFsRefreshTick((n) => n + 1);
                  void refreshPendingProposals();
                  void refreshGitStatus();
                }}
              />
            )}
          </>
        )}
      </div>

      {/* 底部细状态栏：Git 指示灯 + Checkpoint + 安全 FF 同步 + 设置 */}
      <footer className="flex h-9 shrink-0 items-center justify-between border-t border-stone-200 bg-stone-100/90 px-4 text-[11px] text-stone-600">
        <div className="flex min-w-0 items-center gap-3">
          {gitStatus?.initialized ? (
            <>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-stone-700">
                <GitBranch className="h-3.5 w-3.5 text-stone-500" />
                {gitStatus.branch || "main"}
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5",
                  gitStatus.dirty_count > 0 ? "text-amber-700" : "text-emerald-700"
                )}
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    gitStatus.dirty_count > 0 ? "bg-amber-500" : "bg-emerald-500"
                  )}
                />
                {gitStatus.dirty_count > 0
                  ? `${gitStatus.dirty_count} 项未存档`
                  : "已全部存档"}
              </span>
              {gitStatus.has_upstream && (gitStatus.ahead > 0 || gitStatus.behind > 0) && (
                <span className="shrink-0 font-mono text-[10px] text-stone-500">
                  ↑{gitStatus.ahead} ↓{gitStatus.behind}
                </span>
              )}
            </>
          ) : (
            <span className="shrink-0 text-stone-400">Git 未初始化</span>
          )}
          {gitFeedback && (
            <span
              title={gitFeedback}
              className={cn(
                "truncate",
                gitFeedbackError ? "font-medium text-rose-700" : "text-stone-700"
              )}
            >
              {gitFeedback}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {updateInfo?.hasUpdate && (
            <button
              type="button"
              onClick={() => void openReleaseUrl(updateInfo.releaseUrl)}
              title={`点击在浏览器中打开 ${updateInfo.releaseName} 下载页`}
              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-900 transition hover:bg-amber-100"
            >
              <span>发现新版本 v{updateInfo.latestVersion} · 前往下载</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}

          {gitStatus?.initialized && checkpointOpen ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={checkpointMsg}
                onChange={(e) => setCheckpointMsg(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateCheckpoint();
                  if (e.key === "Escape") setCheckpointOpen(false);
                }}
                placeholder="存档说明（留空自动生成）"
                className="w-52 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-stone-800 focus:border-stone-500 focus:outline-none"
                autoFocus
              />
              <button
                type="button"
                disabled={checkpointBusy}
                onClick={() => void handleCreateCheckpoint()}
                className="rounded bg-stone-900 px-2 py-0.5 font-medium text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {checkpointBusy ? "提交中…" : "确认存档"}
              </button>
              <button
                type="button"
                onClick={() => setCheckpointOpen(false)}
                className="px-1 text-stone-500 hover:text-stone-800"
              >
                取消
              </button>
            </div>
          ) : (
            gitStatus?.initialized && (
              <>
                <button
                  type="button"
                  disabled={gitStatus.dirty_count === 0}
                  onClick={() => setCheckpointOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-0.5 font-medium text-stone-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <GitCommitHorizontal className="h-3.5 w-3.5" />
                  本地存档
                </button>
                <button
                  type="button"
                  disabled={syncBusy || !gitStatus.has_upstream || gitStatus.dirty_count > 0}
                  onClick={() => void handleSafeGitSync()}
                  title={
                    !gitStatus.has_upstream
                      ? "请先在终端关联远程分支 (git push -u origin main)"
                      : gitStatus.dirty_count > 0
                        ? "请先保存本地存档点再同步"
                        : "安全快进同步 (git pull --ff-only && git push，30s 超时保护)"
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-0.5 font-medium text-stone-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RefreshCw className={cn("h-3 w-3", syncBusy && "animate-spin")} />
                  {syncBusy ? "同步中…" : "安全同步"}
                </button>
              </>
            )
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="工作台设置"
            className="rounded-md p-1 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>

      {/* 轻量设置弹窗 */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/35 p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-stone-100 pb-3">
              <h2 className="text-sm font-semibold text-stone-900">Quire 工作台设置</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-stone-400 hover:text-stone-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-stone-600">
                  当前挂载书库路径（Vault Root）
                </label>
                <div className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-2 font-mono text-[11px] text-stone-600">
                  {activeVault?.path}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-600">
                  外部 Agent 唤起命令
                </label>
                <input
                  type="text"
                  value={customAgentCmd}
                  onChange={(e) => setCustomAgentCmd(e.target.value)}
                  placeholder="agy"
                  className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 font-mono text-xs focus:border-stone-400 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-stone-400">
                  可设为 <code className="font-mono">agy</code>、<code className="font-mono">dsh</code>、
                  <code className="font-mono">cursor</code> 或任意本地 CLI 命令，macOS 下已自动补齐 Homebrew/用户 PATH。
                </p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-stone-600">
                  版本与更新检查
                </label>
                <div className="flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-3 py-2">
                  <div>
                    <span className="font-mono font-semibold text-stone-800">
                      Quire v{appVersion}
                    </span>
                    {updateCheckNote && (
                      <div className="mt-0.5 text-[11px] text-stone-500">
                        {updateCheckNote}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {updateInfo?.hasUpdate && (
                      <button
                        type="button"
                        onClick={() => void openReleaseUrl(updateInfo.releaseUrl)}
                        className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                      >
                        下载 v{updateInfo.latestVersion}
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={checkingUpdate}
                      onClick={() => void handleManualUpdateCheck()}
                      className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                    >
                      {checkingUpdate ? "检查中…" : "检查更新"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg bg-stone-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatUnknownError(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

function SaveStatusBadge({
  state,
  error,
}: {
  state: SaveState;
  error: string | null;
}) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1 text-stone-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        保存中
      </span>
    );
  }
  if (state === "dirty") {
    return <span className="text-amber-600">待保存…</span>;
  }
  if (state === "conflict") {
    return <span className="font-medium text-amber-700">外部变更冲突</span>;
  }
  if (state === "error") {
    return (
      <span className="font-medium text-red-600" title={error ?? "保存失败"}>
        保存失败
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" />
        已原子保存
      </span>
    );
  }
  return null;
}
